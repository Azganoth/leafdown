use std::time::{Duration, Instant};

use axum::{
    Form, Json, Router,
    extract::{DefaultBodyLimit, Request, State, rejection::FormRejection},
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{MethodRouter, get, post},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

use super::{
    Access, ActiveHost, Client, Grant, Policy, SecureHost, Security, SecurityError,
    browser::{credential, single, status},
    digest, now, secret,
};

const TOKEN_LIFETIME: Duration = Duration::from_mins(15);
const TOKENS_PER_GRANT: usize = 8;
const TOKEN_PATH: &str = "/oauth/token";
const AUTHORIZE_PATH: &str = "/oauth/authorize";

pub(super) struct Token {
    grant_key: [u8; 32],
    deadline: Instant,
    expires_at: u64,
    write: bool,
}

impl Token {
    fn live(&self) -> bool {
        Instant::now() < self.deadline && now() < self.expires_at
    }
}

#[cfg(test)]
#[test]
fn both_expiry_clocks_limit_assistant_tokens() {
    let mut token = Token {
        grant_key: [0; 32],
        deadline: Instant::now() + TOKEN_LIFETIME,
        expires_at: now() + TOKEN_LIFETIME.as_secs(),
        write: false,
    };
    assert!(token.live());
    token.expires_at = now();
    assert!(!token.live());
    token.expires_at += TOKEN_LIFETIME.as_secs();
    token.deadline = Instant::now();
    assert!(!token.live());
}

impl ActiveHost {
    pub(super) fn assistant_grant(&self, key: &[u8; 32]) -> Result<Grant, SecurityError> {
        let token = self
            .tokens
            .get(key)
            .filter(|token| token.live())
            .ok_or(SecurityError::Unauthenticated)?;
        let mut grant = self
            .grants
            .get(&token.grant_key)
            .filter(|g| g.live() && g.request.client == Client::Assistant)
            .cloned()
            .ok_or(SecurityError::Unauthenticated)?;
        grant.request.permissions.write &= token.write;
        Ok(grant)
    }
}

#[derive(Clone)]
pub(crate) struct AssistantAccess {
    resource: Resource,
    pub(crate) write: bool,
}

impl AssistantAccess {
    pub(crate) fn insufficient_scope(&self) -> Response {
        let challenge = format!(
            r#"Bearer error="insufficient_scope", scope="read write", resource_metadata="{}""#,
            self.resource.metadata,
        );
        (
            StatusCode::FORBIDDEN,
            [(header::WWW_AUTHENTICATE, challenge)],
        )
            .into_response()
    }

    pub(crate) fn authorize(
        &self,
        headers: &HeaderMap,
        access: Access<'_>,
    ) -> Result<(), SecurityError> {
        self.resource.policy.authorize(headers, access)
    }

    pub(crate) fn failure(&self, error: SecurityError) -> Response {
        self.resource.failure(error)
    }
}

#[derive(Clone)]
struct Resource {
    policy: Policy,
    root: Uuid,
    url: String,
    metadata: String,
}

impl Resource {
    fn failure(&self, error: SecurityError) -> Response {
        if error == SecurityError::Unauthenticated {
            let challenge = format!(
                r#"Bearer resource_metadata="{}", scope="read""#,
                self.metadata
            );
            return (
                StatusCode::UNAUTHORIZED,
                [(header::WWW_AUTHENTICATE, challenge)],
            )
                .into_response();
        }
        status(error).into_response()
    }
}

pub(super) fn routes(host: &SecureHost, root: Uuid, endpoint: MethodRouter) -> Router {
    let path = format!("/mcp/{root}");
    let metadata = format!("/.well-known/oauth-protected-resource{path}");
    let origin = host.origin();
    let resource = Resource {
        policy: Policy {
            audience: Client::Assistant,
            ..host.policy.clone()
        },
        root,
        url: format!("{origin}{path}"),
        metadata: format!("{origin}{metadata}"),
    };
    let oauth = Router::new()
        .route(&metadata, get(protected_resource))
        .route("/.well-known/oauth-authorization-server", get(issuer))
        .route(TOKEN_PATH, post(exchange))
        .route(
            AUTHORIZE_PATH,
            get(|| async { OAuthError("unsupported_response_type") }),
        )
        .layer(DefaultBodyLimit::max(8192))
        .with_state(resource.clone());
    Router::new()
        .route(&path, endpoint)
        .route_layer(middleware::from_fn_with_state(
            resource.clone(),
            authenticate,
        ))
        .merge(oauth)
        .layer(middleware::from_fn_with_state(resource, check_request))
}

async fn check_request(State(resource): State<Resource>, request: Request, next: Next) -> Response {
    let headers = request.headers();
    if single(headers, "host") != Ok(resource.policy.origin.strip_prefix("https://"))
        || headers.contains_key(header::ORIGIN)
        || headers.contains_key("sec-fetch-site")
        || headers.contains_key(header::COOKIE)
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    if request.uri().query().is_some() {
        return StatusCode::BAD_REQUEST.into_response();
    }
    next.run(request).await
}

async fn authenticate(
    State(resource): State<Resource>,
    mut request: Request,
    next: Next,
) -> Response {
    let grant = match resource.policy.authenticate(request.headers(), false) {
        Ok(grant) if grant.request.root == resource.root => grant,
        Ok(_) => return resource.failure(SecurityError::Unauthenticated),
        Err(error) => return resource.failure(error),
    };
    request.extensions_mut().insert(AssistantAccess {
        resource,
        write: grant.request.permissions.write,
    });
    next.run(request).await
}

async fn protected_resource(State(resource): State<Resource>) -> Response {
    Json(json!({
        "resource": resource.url,
        "authorization_servers": [resource.policy.origin],
        "scopes_supported": ["read", "write"],
        "bearer_methods_supported": ["header"],
    }))
    .into_response()
}

async fn issuer(State(resource): State<Resource>) -> Response {
    let origin = resource.policy.origin;
    // MCP SDKs validate this URL even for pre-registered clients that never use a redirect.
    Json(json!({
        "issuer": origin,
        "authorization_endpoint": format!("{origin}{AUTHORIZE_PATH}"),
        "token_endpoint": format!("{origin}{TOKEN_PATH}"),
        "token_endpoint_auth_methods_supported": ["client_secret_basic"],
        "grant_types_supported": ["client_credentials"],
        "response_types_supported": [],
        "scopes_supported": ["read", "write"],
    }))
    .into_response()
}

#[derive(Deserialize)]
struct TokenRequest {
    grant_type: String,
    resource: String,
    scope: Option<String>,
    client_id: Option<String>,
    client_secret: Option<String>,
    client_assertion: Option<String>,
}

#[derive(Clone, Copy)]
pub(super) struct OAuthError(&'static str);

impl IntoResponse for OAuthError {
    fn into_response(self) -> Response {
        let body = Json(json!({"error": self.0}));
        let mut response = if self.0 == "invalid_client" {
            (
                StatusCode::UNAUTHORIZED,
                [(header::WWW_AUTHENTICATE, "Basic realm=\"Leafdown\"")],
                body,
            )
                .into_response()
        } else {
            (StatusCode::BAD_REQUEST, body).into_response()
        };
        response.extensions_mut().insert(self);
        response
    }
}

async fn exchange(
    State(resource): State<Resource>,
    headers: HeaderMap,
    form: Result<Form<TokenRequest>, FormRejection>,
) -> Result<Response, OAuthError> {
    let Form(form) = form.map_err(|_| OAuthError("invalid_request"))?;
    if form.grant_type != "client_credentials" {
        return Err(OAuthError("unsupported_grant_type"));
    }
    if form.resource != resource.url {
        return Err(OAuthError("invalid_target"));
    }
    let invalid = OAuthError("invalid_client");
    let basic = credential(&headers, "Basic")
        .ok()
        .and_then(|s| STANDARD.decode(s).ok())
        .and_then(|s| String::from_utf8(s).ok())
        .ok_or(invalid)?;
    let (id, credential) = basic.split_once(':').ok_or(invalid)?;
    if form
        .client_id
        .is_some_and(|value| !value.is_empty() && value != id)
        || form.client_secret.is_some_and(|s| !s.is_empty())
        || form.client_assertion.is_some_and(|s| !s.is_empty())
    {
        return Err(OAuthError("invalid_request"));
    }
    let grant_key = digest(credential);
    let write = match form.scope.as_deref().unwrap_or("read") {
        "" | "read" => false,
        "read write" | "write read" => true,
        _ => return Err(OAuthError("invalid_scope")),
    };
    let result = resource.policy.with_host(|run| {
        let grant = run
            .grants
            .get(&grant_key)
            .filter(|g| {
                g.live()
                    && g.request.client == Client::Assistant
                    && g.request.root == resource.root
                    && g.id.to_string() == id
            })
            .ok_or(SecurityError::Unauthenticated)?;
        if write && !grant.request.permissions.write {
            return Err(SecurityError::Forbidden);
        }
        run.tokens
            .retain(|_, token| token.live() && run.grants.contains_key(&token.grant_key));
        if run
            .tokens
            .values()
            .filter(|token| token.grant_key == grant_key)
            .count()
            >= TOKENS_PER_GRANT
        {
            return Ok(StatusCode::TOO_MANY_REQUESTS.into_response());
        }
        let access_token = secret().map_err(|_| SecurityError::Unavailable)?;
        let issued = now();
        let expires_at = (issued + TOKEN_LIFETIME.as_secs()).min(grant.expires_at);
        run.tokens.insert(
            digest(&access_token),
            Token {
                grant_key,
                deadline: Instant::now() + TOKEN_LIFETIME,
                expires_at,
                write,
            },
        );
        Ok((
            [(header::PRAGMA, "no-cache")],
            Json(json!({
                "access_token": access_token,
                "token_type": "Bearer",
                "scope": if write { "read write" } else { "read" },
                "expires_in": expires_at.saturating_sub(issued),
            })),
        )
            .into_response())
    });
    match result {
        Ok(response) => Ok(response),
        Err(SecurityError::Unauthenticated) => Err(invalid),
        Err(SecurityError::Forbidden) => Err(OAuthError("invalid_scope")),
        Err(SecurityError::Unavailable) => Ok(StatusCode::SERVICE_UNAVAILABLE.into_response()),
    }
}
