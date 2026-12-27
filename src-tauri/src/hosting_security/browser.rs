use std::time::Instant;

use axum::{
    Json, Router,
    extract::{Path, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::json;
use subtle::ConstantTimeEq;
use uuid::Uuid;

use super::{Client, GRANT_LIFETIME, Grant, Policy, SecurityError, digest, now, secret};
use crate::hosting::contract::MERMAID_RENDERER;

const SESSION: &str = "__Host-Leafdown";
const ATTRIBUTES: &str = "Path=/; Secure; HttpOnly; SameSite=Strict";
pub(super) const CSRF: &str = "x-leafdown-csrf";
const SITE: &str = "sec-fetch-site";

type Result<T> = std::result::Result<T, SecurityError>;

pub(super) fn single<'a>(headers: &'a HeaderMap, name: &str) -> Result<Option<&'a str>> {
    let mut values = headers.get_all(name).iter();
    let first = values.next();
    if values.next().is_some() {
        return Err(SecurityError::Forbidden);
    }
    first
        .map(|value| value.to_str().map_err(|_| SecurityError::Forbidden))
        .transpose()
}

pub(super) fn credential<'a>(headers: &'a HeaderMap, scheme: &str) -> Result<&'a str> {
    single(headers, "authorization")?
        .and_then(|value| value.split_once(' '))
        .filter(|(name, _)| name.eq_ignore_ascii_case(scheme))
        .map(|(_, token)| token.trim_start_matches(' '))
        .filter(|token| !token.is_empty())
        .ok_or(SecurityError::Unauthenticated)
}

fn cookie(headers: &HeaderMap, id: Uuid) -> Result<&str> {
    let name = format!("{SESSION}-{id}");
    let mut values = single(headers, "cookie")?
        .unwrap_or_default()
        .split(';')
        .filter_map(|pair| pair.trim().split_once('='))
        .filter_map(|(key, value)| (key == name).then_some(value));
    let token = values.next().ok_or(SecurityError::Unauthenticated)?;
    if values.next().is_some() {
        return Err(SecurityError::Unauthenticated);
    }
    Ok(token)
}

impl Policy {
    pub(super) fn check_origin(&self, headers: &HeaderMap, mutation: bool) -> Result<()> {
        let origin = single(headers, "origin")?;
        let site = single(headers, SITE)?;
        if single(headers, "host")? != self.origin.strip_prefix("https://")
            || site.is_some_and(|site| site != "same-origin")
            || origin.is_some_and(|origin| origin != self.origin)
            || (origin.is_none() && (mutation || site.is_none()))
        {
            return Err(SecurityError::Forbidden);
        }
        Ok(())
    }

    pub(super) fn authenticate(&self, headers: &HeaderMap, mutation: bool) -> Result<Grant> {
        let (token, client) = if headers.contains_key(header::AUTHORIZATION) {
            if self.audience == Client::Browser
                || headers.contains_key(header::COOKIE)
                || headers.contains_key(header::ORIGIN)
                || headers.contains_key(SITE)
                || single(headers, "host")? != self.origin.strip_prefix("https://")
            {
                return Err(SecurityError::Unauthenticated);
            }
            (credential(headers, "Bearer")?, self.audience)
        } else {
            if self.audience == Client::Assistant {
                return Err(SecurityError::Unauthenticated);
            }
            if !headers.contains_key(header::COOKIE) {
                return Err(SecurityError::Unauthenticated);
            }
            self.check_origin(headers, mutation)?;
            // Cookies span ports. Require the independent proof even for reads.
            let id = single(headers, CSRF)?
                .and_then(|proof| proof.split_once('.'))
                .and_then(|(id, _)| Uuid::parse_str(id).ok())
                .ok_or(SecurityError::Forbidden)?;
            (cookie(headers, id)?, Client::Browser)
        };
        let key = digest(token);
        self.with_host(|run| {
            if client == Client::Assistant {
                return run.assistant_grant(&key);
            }
            let grant = run
                .grants
                .get(&key)
                .filter(|g| g.live() && !g.pairing && g.request.client == client)
                .ok_or(SecurityError::Unauthenticated)?;
            if client == Client::Browser {
                let expected = grant.browser_proof.ok_or(SecurityError::Unauthenticated)?;
                let proof = single(headers, CSRF)?.ok_or(SecurityError::Forbidden)?;
                if !bool::from(expected.ct_eq(&digest(proof))) {
                    return Err(SecurityError::Forbidden);
                }
            }
            Ok(grant.clone())
        })
    }

    fn pair(&self, headers: &HeaderMap) -> Result<Response> {
        self.check_origin(headers, true)?;
        if single(headers, CSRF)? != Some("pair") {
            return Err(SecurityError::Forbidden);
        }
        let key = digest(credential(headers, "Bearer")?);
        self.with_host(|run| {
            let grant = run
                .grants
                .get(&key)
                .filter(|grant| {
                    grant.live() && grant.pairing && grant.request.client == Client::Browser
                })
                .cloned()
                .ok_or(SecurityError::Unauthenticated)?;
            let response = start_session(run, grant.id, grant.request, None)?;
            run.grants.remove(&key);
            Ok(response)
        })
    }

    fn session(&self, method: Method, headers: &HeaderMap) -> Result<Response> {
        if method == Method::POST {
            return self.pair(headers);
        }
        if headers.contains_key(header::AUTHORIZATION) {
            return Err(SecurityError::Unauthenticated);
        }
        let grant = self.authenticate(headers, method == Method::DELETE)?;
        if method == Method::DELETE {
            self.security
                .revoke(grant.id)
                .map_err(|_| SecurityError::Unavailable)?;
            Ok((
                [(
                    header::SET_COOKIE,
                    format!("{SESSION}-{}=; Max-Age=0; {ATTRIBUTES}", grant.id),
                )],
                StatusCode::NO_CONTENT,
            )
                .into_response())
        } else {
            self.with_host(|run| session(run, &grant, None, None))
        }
    }
}

pub(super) fn start_session(
    run: &mut super::ActiveHost,
    id: Uuid,
    request: super::GrantRequest,
    device: Option<&super::devices::Enrollment>,
) -> Result<Response> {
    let token = secret().map_err(|_| SecurityError::Unavailable)?;
    let nonce = secret().map_err(|_| SecurityError::Unavailable)?;
    let mut set_cookie = HeaderValue::from_str(&format!("{SESSION}-{id}={token}; {ATTRIBUTES}"))
        .map_err(|_| SecurityError::Unavailable)?;
    set_cookie.set_sensitive(true);
    let proof = format!("{id}.{nonce}");
    let grant = Grant {
        id,
        device: device.map(|item| item.id()),
        request,
        pairing: false,
        browser_proof: Some(digest(&proof)),
        deadline: Instant::now() + GRANT_LIFETIME,
        expires_at: (now() + GRANT_LIFETIME.as_secs())
            .min(run.certificate_expires_at)
            .min(device.map_or(u64::MAX, |item| item.expires_at())),
    };
    let mut response = session(run, &grant, Some(&proof), device)?;
    response
        .headers_mut()
        .insert(header::SET_COOKIE, set_cookie);
    run.grants.insert(digest(&token), grant);
    Ok(response)
}

fn session(
    run: &super::ActiveHost,
    grant: &Grant,
    proof: Option<&str>,
    device: Option<&super::devices::Enrollment>,
) -> Result<Response> {
    let root = run
        .roots
        .iter()
        .find(|root| root.id == grant.request.root)
        .ok_or(SecurityError::Forbidden)?;
    Ok(Json(json!({
        "name": root.name,
        "root": grant.request.root,
        "permissions": grant.request.permissions,
        "offlineVersion": 1,
        "expiresAt": grant.expires_at,
        "csrf": proof,
        "device": device.map(|item| item.receipt()),
    }))
    .into_response())
}

async fn desktop_session(
    State(policy): State<Policy>,
    Path(root): Path<Uuid>,
    headers: HeaderMap,
) -> std::result::Result<Response, StatusCode> {
    let grant = policy.authenticate(&headers, false).map_err(status)?;
    if grant.request.client != Client::Desktop
        || grant.request.root != root
        || !grant.request.permissions.read
    {
        return Err(StatusCode::FORBIDDEN);
    }
    policy
        .with_host(|run| session(run, &grant, None, None))
        .map_err(status)
}

pub(super) fn status(error: SecurityError) -> StatusCode {
    match error {
        SecurityError::Unauthenticated => StatusCode::UNAUTHORIZED,
        SecurityError::Forbidden => StatusCode::FORBIDDEN,
        SecurityError::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
    }
}

async fn browser_session(
    State(policy): State<Policy>,
    method: Method,
    headers: HeaderMap,
) -> std::result::Result<Response, StatusCode> {
    if method == Method::DELETE {
        return tokio::task::spawn_blocking(move || policy.session(method, &headers))
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
            .map_err(status);
    }
    policy.session(method, &headers).map_err(status)
}

async fn require_access(State(policy): State<Policy>, request: Request, next: Next) -> Response {
    let mutation = !matches!(*request.method(), Method::GET | Method::HEAD);
    match policy.authenticate(request.headers(), mutation) {
        Ok(_) => next.run(request).await,
        Err(error) => status(error).into_response(),
    }
}

async fn protect_response(
    State(policy): State<Policy>,
    mut request: Request,
    next: Next,
) -> Response {
    for (name, value) in request.headers_mut() {
        if matches!(
            name.as_str(),
            "authorization" | "cookie" | CSRF | "x-leafdown-signature"
        ) {
            value.set_sensitive(true);
        }
    }
    let bundled = request.method() == Method::GET
        && (matches!(request.uri().path(), "/" | "/sw.js")
            || request.uri().path().starts_with("/assets/"));
    let renderer = bundled && request.uri().path() == MERMAID_RENDERER;
    let mut response = if request.uri().authority().is_some()
        || (request.uri().path().starts_with("/auth/") && request.uri().query().is_some())
    {
        StatusCode::BAD_REQUEST.into_response()
    } else if bundled
        && single(request.headers(), "host") != Ok(policy.origin.strip_prefix("https://"))
    {
        StatusCode::FORBIDDEN.into_response()
    } else {
        next.run(request).await
    };
    if !response.status().is_success()
        && response
            .extensions()
            .get::<super::assistant::OAuthError>()
            .is_none()
    {
        let mut empty = response.status().into_response();
        for name in [header::WWW_AUTHENTICATE, header::ALLOW] {
            if let Some(value) = response.headers_mut().remove(&name) {
                empty.headers_mut().insert(name, value);
            }
        }
        response = empty;
    }
    let renderer = renderer && response.status().is_success();
    let headers = response.headers_mut();
    headers.remove(header::ACCESS_CONTROL_ALLOW_ORIGIN);
    headers.remove(header::ACCESS_CONTROL_ALLOW_CREDENTIALS);
    for (name, value) in [
        ("cache-control", "no-store"),
        (
            "content-security-policy",
            if renderer {
                // The embedded meta policy pins both inline scripts by hash and denies network access.
                "frame-ancestors 'self'; sandbox allow-scripts"
            } else if bundled {
                "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
            } else {
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; sandbox"
            },
        ),
        ("cross-origin-resource-policy", "same-origin"),
        (
            "referrer-policy",
            if bundled && !renderer {
                "same-origin"
            } else {
                "no-referrer"
            },
        ),
        ("x-content-type-options", "nosniff"),
        (
            "x-frame-options",
            if renderer { "SAMEORIGIN" } else { "DENY" },
        ),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    response
}

pub(super) fn protect(router: Router, policy: Policy, assistant: Router) -> Router {
    let sessions = Router::new()
        .route(
            "/auth/devices",
            post(super::devices::handle).layer(axum::extract::DefaultBodyLimit::max(1024)),
        )
        .route("/api/v1/{root}/session", get(desktop_session))
        .route(
            "/auth/requests",
            post(super::pairing::handle)
                .put(super::pairing::handle)
                .delete(super::pairing::handle),
        )
        .route(
            "/auth/session",
            post(browser_session)
                .get(browser_session)
                .delete(browser_session),
        )
        .with_state(policy.clone());
    router
        .route_layer(middleware::from_fn_with_state(
            policy.clone(),
            require_access,
        ))
        .merge(sessions)
        .merge(assistant)
        .layer(middleware::from_fn_with_state(policy, protect_response))
}
