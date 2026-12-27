use axum::{
    body::{Body, to_bytes},
    http::{HeaderValue, Method, Request, StatusCode, header},
    response::Response,
    routing::any,
};
use serde_json::Value;
use tokio_rustls::{
    TlsConnector,
    rustls::{ClientConfig, RootCertStore, pki_types::ServerName},
};
use tower::ServiceExt;

use super::*;

mod assistant;
mod pairing;

const ADDRESS: &str = "127.0.0.1:8787";
const ORIGIN: &str = "https://127.0.0.1:8787";
const READ: Permissions = Permissions {
    read: true,
    write: false,
    move_entries: false,
    delete: false,
};

struct Fixture {
    app: HostingSecurity,
    host: SecureHost,
    root: Uuid,
}

impl Fixture {
    fn new() -> Self {
        let app = HostingSecurity::default();
        let root = Uuid::new_v4();
        let host = app
            .start(
                ADDRESS.parse().unwrap(),
                vec![
                    SharedRoot {
                        id: root,
                        name: "Books".into(),
                        write: true,
                        organize: true,
                    },
                    SharedRoot {
                        id: Uuid::new_v4(),
                        name: "Notes".into(),
                        write: false,
                        organize: false,
                    },
                ],
            )
            .unwrap();
        Self { app, host, root }
    }

    fn request(&self, client: Client, permissions: Permissions) -> GrantRequest {
        GrantRequest {
            host: self.host.policy.host,
            root: self.root,
            name: "Reader".into(),
            client,
            permissions,
        }
    }

    fn grant(&self, client: Client, permissions: Permissions) -> IssuedGrant {
        self.app.issue(self.request(client, permissions)).unwrap()
    }

    fn access(&self, operation: Operation) -> Access<'static> {
        Access {
            root: self.root,
            operation,
            path: "docs/book.md",
            destination: (operation == Operation::Move).then_some("new/book.md"),
        }
    }

    fn router(&self) -> Router {
        self.host.wrap(
            Router::new()
                .route("/protected", any(|| async { StatusCode::NO_CONTENT }))
                .route(
                    "/failure",
                    any(|| async { (StatusCode::BAD_REQUEST, "C:/Private/path.md") }),
                ),
        )
    }
}

fn bearer(token: &str) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(header::HOST, HeaderValue::from_static(ADDRESS));
    headers.insert(
        header::AUTHORIZATION,
        format!("Bearer {token}").parse().unwrap(),
    );
    headers
}

#[test]
fn scope_is_a_single_root_and_only_the_selected_operations() {
    use Operation::*;
    let f = Fixture::new();
    let operations = [
        List,
        Read,
        Asset,
        Create,
        Update,
        CreateDirectory,
        Move,
        Delete,
    ];
    let none = Permissions {
        read: false,
        ..READ
    };
    for (permissions, allowed) in [
        (READ, vec![List, Read, Asset]),
        (
            Permissions {
                write: true,
                ..none
            },
            vec![Create, Update, CreateDirectory],
        ),
        (
            Permissions {
                move_entries: true,
                ..none
            },
            vec![Move],
        ),
        (
            Permissions {
                delete: true,
                ..none
            },
            vec![Delete],
        ),
    ] {
        let issued = f.grant(Client::Desktop, permissions);
        let headers = bearer(&issued.credential);
        let policy = f.host.policy();
        for op in operations {
            let access = f.access(op);
            assert_eq!(
                policy.authorize(&headers, access).is_ok(),
                allowed.contains(&op),
                "{op:?}"
            );
            assert_eq!(
                policy.authorize(
                    &headers,
                    Access {
                        root: Uuid::new_v4(),
                        ..access
                    }
                ),
                Err(SecurityError::Forbidden)
            );
            assert_eq!(
                policy.authorize(&HeaderMap::new(), access),
                Err(SecurityError::Unauthenticated)
            );
        }
    }
}

#[test]
fn both_move_paths_are_checked_and_follow_up_writes_stay_separate() {
    let f = Fixture::new();
    let issued = f.grant(
        Client::Desktop,
        Permissions {
            move_entries: true,
            ..READ
        },
    );
    let headers = bearer(&issued.credential);
    let policy = f.host.policy();
    let access = f.access(Operation::Move);
    policy.authorize(&headers, access).unwrap();
    for path in [
        "", "..", "a/../b", "C:/notes", "/abs", "a\\b", "./test", "a//b", "a\0.md", "a:stream",
    ] {
        for denied in [
            Access { path, ..access },
            Access {
                destination: Some(path),
                ..access
            },
        ] {
            assert_eq!(
                policy.authorize(&headers, denied),
                Err(SecurityError::Forbidden)
            );
        }
    }
    assert_eq!(
        policy.authorize(
            &headers,
            Access {
                destination: None,
                ..access
            }
        ),
        Err(SecurityError::Forbidden)
    );
    for _ in 0..2 {
        let edit = Access {
            path: "referrer.md",
            ..f.access(Operation::Update)
        };
        assert_eq!(
            policy.authorize(&headers, edit),
            Err(SecurityError::Forbidden)
        );
    }
}

#[test]
fn grants_are_bound_to_their_client_and_a_live_host() {
    let f = Fixture::new();
    let policy = f.host.policy();
    let assistant = f.host.policy_for(Client::Assistant);
    let read = f.access(Operation::Read);
    for client in [Client::Browser, Client::Desktop, Client::Assistant] {
        let issued = f.grant(client, READ);
        let headers = bearer(&issued.credential);
        assert_eq!(
            policy.authorize(&headers, read).is_ok(),
            client == Client::Desktop
        );
        assert_eq!(
            assistant.authorize(&headers, read),
            Err(SecurityError::Unauthenticated)
        );
        let summary = serde_json::to_string(&f.app.summary().unwrap()).unwrap();
        assert!(!summary.contains(&issued.credential));
    }
    let mut request = f.request(
        Client::Desktop,
        Permissions {
            write: true,
            ..READ
        },
    );
    let roots = f.app.summary().unwrap().unwrap().roots;
    request.root = roots[1].id;
    assert!(matches!(
        f.app.issue(request.clone()),
        Err(AdminError::InvalidGrant)
    ));
    request.root = Uuid::new_v4();
    assert!(matches!(
        f.app.issue(request.clone()),
        Err(AdminError::InvalidGrant)
    ));
    let headers = bearer(&f.grant(Client::Desktop, READ).credential);
    drop(f.host);
    assert!(f.app.summary().unwrap().is_none());
    let next = f.app.start(ADDRESS.parse().unwrap(), roots).unwrap();
    assert_eq!(
        policy.authorize(&headers, read),
        Err(SecurityError::Unavailable)
    );
    assert_eq!(
        next.policy().authorize(&headers, read),
        Err(SecurityError::Unauthenticated)
    );
    assert!(matches!(f.app.issue(request), Err(AdminError::HostChanged)));
}

#[test]
fn root_caps_apply_independently_to_writes_and_organization() {
    let f = Fixture::new();
    for (write, organize) in [(true, false), (false, true)] {
        {
            let mut app = f.app.0.lock().unwrap();
            let root = &mut app.as_mut().unwrap().roots[0];
            root.write = write;
            root.organize = organize;
        }
        for (permissions, allowed) in [
            (
                Permissions {
                    write: true,
                    ..READ
                },
                write,
            ),
            (
                Permissions {
                    move_entries: true,
                    ..READ
                },
                organize,
            ),
            (
                Permissions {
                    delete: true,
                    ..READ
                },
                organize,
            ),
        ] {
            assert_eq!(
                f.app.issue(f.request(Client::Desktop, permissions)).is_ok(),
                allowed
            );
        }
    }
}

#[test]
fn every_retry_rechecks_revocation_and_both_expiry_clocks() {
    let f = Fixture::new();
    let policy = f.host.policy();
    let write = f.access(Operation::Update);
    for reason in ["revoked", "elapsed", "wall"] {
        let issued = f.grant(
            Client::Desktop,
            Permissions {
                write: true,
                ..READ
            },
        );
        let headers = bearer(&issued.credential);
        policy.authorize(&headers, write).unwrap();
        if reason == "revoked" {
            f.app.revoke(issued.grant.id).unwrap();
        } else {
            let mut active = f.app.0.lock().unwrap();
            let grant = active
                .as_mut()
                .unwrap()
                .grants
                .get_mut(&digest(&issued.credential))
                .unwrap();
            if reason == "elapsed" {
                grant.deadline = Instant::now()
            } else {
                grant.expires_at = now()
            }
        }
        assert_eq!(
            policy.authorize(&headers, write),
            Err(SecurityError::Unauthenticated)
        );
    }
}

#[test]
fn revocation_waits_for_publication_then_blocks_the_next_write() {
    use std::{sync::mpsc, thread};

    let f = Fixture::new();
    let policy = f.host.policy();
    let write = f.access(Operation::Update);
    let permissions = Permissions {
        write: true,
        ..READ
    };
    let revoked = f.grant(Client::Desktop, permissions);
    let headers = bearer(&revoked.credential);
    let other = bearer(&f.grant(Client::Desktop, permissions).credential);
    let admin = f.app.clone();
    let (attempt, started) = mpsc::channel();
    let (done, finished) = mpsc::channel();

    let publication = crate::mutation::acquire().unwrap();
    policy.authorize(&headers, write).unwrap();
    let worker = thread::spawn(move || {
        attempt.send(()).unwrap();
        done.send(admin.revoke(revoked.grant.id)).unwrap();
    });
    started.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(
        finished.recv_timeout(Duration::from_millis(150)),
        Err(mpsc::RecvTimeoutError::Timeout)
    );
    policy.authorize(&headers, write).unwrap();
    drop(publication);
    finished
        .recv_timeout(Duration::from_secs(5))
        .unwrap()
        .unwrap();
    worker.join().unwrap();

    let _publication = crate::mutation::acquire().unwrap();
    assert_eq!(
        policy.authorize(&headers, write),
        Err(SecurityError::Unauthenticated)
    );
    policy.authorize(&other, write).unwrap();
}

async fn send(app: &Router, method: Method, url: &str, headers: HeaderMap) -> Response {
    let mut request = Request::builder()
        .method(method)
        .uri(url)
        .body(Body::empty())
        .unwrap();
    *request.headers_mut() = headers;
    app.clone().oneshot(request).await.unwrap()
}

async fn pair(app: &Router, credential: &str) -> HeaderMap {
    pair_at(app, credential, ADDRESS, ORIGIN).await
}

async fn pair_at(app: &Router, credential: &str, address: &str, origin: &str) -> HeaderMap {
    let mut headers = bearer(credential);
    headers.insert(header::HOST, address.parse().unwrap());
    headers.insert(header::ORIGIN, origin.parse().unwrap());
    headers.insert("x-leafdown-csrf", HeaderValue::from_static("pair"));
    let response = send(app, Method::POST, "/auth/session", headers.clone()).await;
    assert_eq!(response.status(), StatusCode::OK);
    let cookie = &response.headers()[header::SET_COOKIE];
    assert!(cookie.is_sensitive());
    let set = cookie.to_str().unwrap();
    assert!(set.starts_with("__Host-Leafdown-"));
    assert!(set.ends_with("; Path=/; Secure; HttpOnly; SameSite=Strict"));
    assert!(!set.contains(credential));
    let value = set.split(';').next().unwrap().parse().unwrap();
    let body = to_bytes(response.into_body(), 2048).await.unwrap();
    let session: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        send(app, Method::POST, "/auth/session", headers.clone())
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    headers.remove(header::AUTHORIZATION);
    headers.insert(header::COOKIE, value);
    headers.insert(
        "x-leafdown-csrf",
        session["csrf"].as_str().unwrap().parse().unwrap(),
    );
    headers
}

#[tokio::test]
async fn restarting_on_the_same_address_invalidates_cookies_and_pending_pairing_codes() {
    let f = Fixture::new();
    let old = f.router();
    let pending = f.grant(Client::Browser, READ);
    let session = pair(&old, &f.grant(Client::Browser, READ).credential).await;
    let summary = f.app.summary().unwrap().unwrap();
    drop(f.host);

    let host = f
        .app
        .start(ADDRESS.parse().unwrap(), summary.roots)
        .unwrap();
    assert_ne!(host.fingerprint(), summary.fingerprint);
    let current = host.wrap(Router::new().route("/protected", any(|| async { StatusCode::OK })));
    assert_eq!(
        send(&old, Method::GET, "/protected", session.clone())
            .await
            .status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(
        send(&current, Method::GET, "/protected", session)
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let mut login = bearer(&pending.credential);
    login.insert(header::ORIGIN, HeaderValue::from_static(ORIGIN));
    login.insert("x-leafdown-csrf", HeaderValue::from_static("pair"));
    let response = send(&current, Method::POST, "/auth/session", login).await;
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    assert!(!response.headers().contains_key(header::SET_COOKIE));
    assert!(f.app.summary().unwrap().unwrap().grants.is_empty());
}

#[tokio::test]
async fn certificate_deadline_caps_pairing_and_later_sessions() {
    let f = Fixture::new();
    let app = f.router();
    let until = now() + 120;
    f.app
        .0
        .lock()
        .unwrap()
        .as_mut()
        .unwrap()
        .certificate_expires_at = until;
    let first = f.grant(Client::Browser, READ);
    assert_eq!(first.grant.expires_at, until);
    let headers = pair(&app, &first.credential).await;
    let pending = f.grant(Client::Browser, READ);
    assert!(
        f.app
            .summary()
            .unwrap()
            .unwrap()
            .grants
            .iter()
            .all(|g| g.expires_at == until)
    );
    f.app
        .0
        .lock()
        .unwrap()
        .as_mut()
        .unwrap()
        .certificate_expires_at = now();
    assert!(matches!(
        f.app.issue(f.request(Client::Desktop, READ)),
        Err(AdminError::CertificateExpired)
    ));
    assert_eq!(
        send(&app, Method::GET, "/protected", headers)
            .await
            .status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
    let mut login = bearer(&pending.credential);
    login.insert(header::ORIGIN, HeaderValue::from_static(ORIGIN));
    login.insert("x-leafdown-csrf", HeaderValue::from_static("pair"));
    assert_eq!(
        send(&app, Method::POST, "/auth/session", login)
            .await
            .status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
}

#[tokio::test]
async fn cookies_on_the_same_hostname_are_insufficient_even_for_a_read() {
    let f = Fixture::new();
    let router = f.router();
    let first = f.grant(Client::Browser, READ);
    let mut one = pair(&router, &first.credential).await;
    let mut two = pair(&router, &f.grant(Client::Browser, READ).credential).await;
    let cookies = format!(
        "{}; {}",
        one[header::COOKIE].to_str().unwrap(),
        two[header::COOKIE].to_str().unwrap()
    );
    for headers in [&mut one, &mut two] {
        headers.insert(header::COOKIE, cookies.parse().unwrap());
        assert_eq!(
            send(&router, Method::GET, "/protected", headers.clone())
                .await
                .status(),
            StatusCode::NO_CONTENT
        );
    }
    let mut stolen = one.clone();
    stolen.remove("x-leafdown-csrf");
    for url in ["/protected", "/auth/session"] {
        assert_eq!(
            send(&router, Method::GET, url, stolen.clone())
                .await
                .status(),
            StatusCode::FORBIDDEN
        );
    }
    stolen.insert(
        "x-leafdown-csrf",
        format!("{}.incorrect", first.grant.id).parse().unwrap(),
    );
    assert_eq!(
        send(&router, Method::GET, "/protected", stolen)
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    f.app.revoke(first.grant.id).unwrap();
    assert_eq!(
        send(&router, Method::GET, "/protected", one).await.status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&router, Method::GET, "/protected", two).await.status(),
        StatusCode::NO_CONTENT
    );
}

#[tokio::test]
async fn bundled_client_can_load_before_pairing_but_document_routes_require_access() {
    let f = Fixture::new();
    let router = f.host.wrap(
        Router::new()
            .route("/api/v1/docs", any(|| async { StatusCode::OK }))
            .fallback(|| async { StatusCode::OK }),
    );
    let mut headers = HeaderMap::new();
    headers.insert(header::HOST, HeaderValue::from_static(ADDRESS));
    for url in [
        "/",
        "/sw.js",
        "/assets/app.webmanifest",
        "/assets/main.js",
        "/assets/other.html",
    ] {
        assert_eq!(
            send(&router, Method::GET, url, HeaderMap::new())
                .await
                .status(),
            StatusCode::FORBIDDEN
        );
        let response = send(&router, Method::GET, url, headers.clone()).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::REFERRER_POLICY], "same-origin");
        assert_eq!(response.headers()[header::X_FRAME_OPTIONS], "DENY");
        assert!(
            response.headers()[header::CONTENT_SECURITY_POLICY]
                .to_str()
                .unwrap()
                .contains("default-src 'self'")
        );
    }
    let renderer = "/assets/mermaid-renderer.html";
    let denied = send(&router, Method::GET, renderer, HeaderMap::new()).await;
    assert_eq!(denied.status(), StatusCode::FORBIDDEN);
    assert_eq!(denied.headers()[header::X_FRAME_OPTIONS], "DENY");
    let response = send(&router, Method::GET, renderer, headers.clone()).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::X_FRAME_OPTIONS], "SAMEORIGIN");
    assert_eq!(response.headers()[header::REFERRER_POLICY], "no-referrer");
    assert_eq!(
        response.headers()[header::CONTENT_SECURITY_POLICY],
        "frame-ancestors 'self'; sandbox allow-scripts"
    );
    assert_eq!(
        send(&router, Method::GET, "/api/v1/docs", headers)
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn browser_session_is_single_use_origin_checked_and_revocable() {
    let f = Fixture::new();
    let app = f.router();
    let issued = f.grant(
        Client::Browser,
        Permissions {
            write: true,
            ..READ
        },
    );
    let pairing = bearer(&issued.credential);
    assert_eq!(
        send(&app, Method::POST, "/auth/session", pairing)
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    let headers = pair(&app, &issued.credential).await;
    let update = f.access(Operation::Update);
    let policy = f.host.policy();
    policy.authorize(&headers, update).unwrap();
    assert_eq!(
        f.host
            .policy_for(Client::Assistant)
            .authorize(&headers, update),
        Err(SecurityError::Unauthenticated)
    );
    assert_eq!(
        send(&app, Method::PUT, "/protected", headers.clone())
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    let mut read = headers.clone();
    read.remove(header::ORIGIN);
    read.insert("sec-fetch-site", HeaderValue::from_static("same-origin"));
    assert_eq!(
        send(&app, Method::GET, "/auth/session", read.clone())
            .await
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        send(&app, Method::GET, "/protected", read).await.status(),
        StatusCode::NO_CONTENT
    );
    for (name, value) in [
        ("host", "other.test"),
        ("origin", "null"),
        ("origin", "https://127.0.0.1:4444"),
        ("x-leafdown-csrf", "other"),
        ("sec-fetch-site", "cross-site"),
        ("authorization", "Bearer invalid"),
        ("origin", ""),
        ("x-leafdown-csrf", ""),
    ] {
        let mut invalid = headers.clone();
        if value.is_empty() {
            invalid.remove(name);
        } else {
            invalid.insert(name, HeaderValue::from_static(value));
        }
        assert!(
            !send(&app, Method::PUT, "/protected", invalid.clone())
                .await
                .status()
                .is_success()
        );
        assert!(policy.authorize(&invalid, update).is_err());
    }
    for name in ["origin", "cookie", "x-leafdown-csrf", "host"] {
        let mut duplicate = headers.clone();
        duplicate.append(name, headers[name].clone());
        assert!(policy.authorize(&duplicate, update).is_err());
    }
    f.app.revoke(issued.grant.id).unwrap();
    assert_eq!(
        policy.authorize(&headers, update),
        Err(SecurityError::Unauthenticated)
    );
    assert_eq!(
        send(&app, Method::GET, "/protected", headers)
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn logout_requires_csrf_and_invalidates_the_session() {
    let f = Fixture::new();
    let app = f.router();
    let mut headers = pair(&app, &f.grant(Client::Browser, READ).credential).await;
    let csrf = headers.remove("x-leafdown-csrf").unwrap();
    assert_eq!(
        send(&app, Method::DELETE, "/auth/session", headers.clone())
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    headers.insert("x-leafdown-csrf", csrf);
    let result = send(&app, Method::DELETE, "/auth/session", headers.clone()).await;
    assert_eq!(result.status(), StatusCode::NO_CONTENT);
    assert!(
        result.headers()[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .contains("Max-Age=0")
    );
    assert_eq!(
        send(&app, Method::GET, "/protected", headers)
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn authentication_precedes_handlers_and_errors_do_not_reflect_secrets_or_host_paths() {
    let f = Fixture::new();
    let app = f.router();
    let issued = f.grant(Client::Desktop, READ);
    let headers = bearer(&issued.credential);
    let query = format!("/protected?token={}", issued.credential);
    assert_eq!(
        send(&app, Method::GET, &query, HeaderMap::new())
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let mut duplicate = headers.clone();
    duplicate.append(
        header::AUTHORIZATION,
        headers[header::AUTHORIZATION].clone(),
    );
    assert!(
        !send(&app, Method::GET, "/protected", duplicate)
            .await
            .status()
            .is_success()
    );
    let failure = send(&app, Method::GET, "/failure", headers).await;
    assert_eq!(failure.status(), StatusCode::BAD_REQUEST);
    for (name, expected) in [
        ("cache-control", "no-store"),
        ("x-content-type-options", "nosniff"),
        ("cross-origin-resource-policy", "same-origin"),
        ("referrer-policy", "no-referrer"),
    ] {
        assert_eq!(failure.headers()[name], expected);
    }
    assert!(
        to_bytes(failure.into_body(), 1000)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn tls_accepts_only_trusted_connections_and_never_starts_off_loopback() {
    let f = Fixture::new();
    let summary = f.app.summary().unwrap().unwrap();
    assert_eq!(f.host.fingerprint(), summary.fingerprint);
    assert!(
        HostingSecurity::default()
            .start("0.0.0.0:8787".parse().unwrap(), summary.roots.clone())
            .is_err()
    );
    assert!(
        HostingSecurity::default()
            .start("192.0.2.1:8787".parse().unwrap(), summary.roots)
            .is_err()
    );
    let mut roots = RootCertStore::empty();
    let acceptor = f.host.acceptor();
    let (a, b) = tokio::io::duplex(8192);
    let name = ServerName::IpAddress("127.0.0.1".parse::<std::net::IpAddr>().unwrap().into());
    let connect = |roots| {
        TlsConnector::from(Arc::new(
            ClientConfig::builder_with_provider(Arc::new(
                tokio_rustls::rustls::crypto::aws_lc_rs::default_provider(),
            ))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_root_certificates(roots)
            .with_no_client_auth(),
        ))
    };
    let untrusted = connect(roots.clone());
    let (client, _) = tokio::join!(untrusted.connect(name.clone(), a), acceptor.accept(b));
    assert!(client.is_err());
    let cert = tokio_rustls::rustls::pki_types::CertificateDer::from(
        base64::engine::general_purpose::STANDARD
            .decode(summary.certificate)
            .unwrap(),
    );
    roots.add(cert).unwrap();
    let (a, b) = tokio::io::duplex(8192);
    let trusted = connect(roots);
    let (client, server) = tokio::join!(trusted.connect(name, a), acceptor.accept(b));
    assert!(server.is_ok());
    let stream = client.unwrap();
    let cert = &stream.get_ref().1.peer_certificates().unwrap()[0];
    assert_eq!(
        crate::document::fingerprint_bytes(cert),
        summary.fingerprint
    );
}

#[tokio::test]
async fn running_listener_rechecks_revoked_and_expired_writes_without_a_window() {
    use crate::{
        hosting::tests::{security_fixture, trusted_client},
        mutation::files::Root,
        test_utils::TestDirectory,
    };

    let dir = TestDirectory::new("hosting-retry");
    let path = dir.write_file_with_content("notes.md", "initial");
    let app = HostingSecurity::default();
    let (host, root, _, bound, shutdown) =
        security_fixture(Root::new(dir.path.clone()).unwrap(), &app);
    let f = Fixture { app, host, root };
    let client = trusted_client(&f.app.test_certificate());
    let url = format!("https://{bound}/api/v1/{root}/documents?path=notes.md");
    let reader = f.grant(Client::Desktop, READ);
    for (revoke, expected) in [(true, "first"), (false, "second")] {
        let response = client
            .get(&url)
            .bearer_auth(&reader.credential)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        let revision = response.headers()[header::ETAG].clone();
        let body = response.text().await.unwrap();
        assert!(!body.contains(&reader.credential));
        let writer = f.grant(
            Client::Desktop,
            Permissions {
                write: true,
                ..READ
            },
        );
        let save = |etag: HeaderValue| {
            client
                .put(&url)
                .bearer_auth(&writer.credential)
                .header(header::IF_MATCH, etag)
                .body(expected)
                .send()
        };
        let saved = save(revision.clone()).await.unwrap();
        assert_eq!(saved.status(), StatusCode::NO_CONTENT);
        let latest = saved.headers()[header::ETAG].clone();
        if revoke {
            let admin = f.app.clone();
            tokio::task::spawn_blocking(move || admin.revoke(writer.grant.id))
                .await
                .unwrap()
                .unwrap();
        } else {
            f.app
                .0
                .lock()
                .unwrap()
                .as_mut()
                .unwrap()
                .grants
                .get_mut(&digest(&writer.credential))
                .unwrap()
                .deadline = Instant::now();
        }
        for tag in [revision, latest] {
            let retry = save(tag).await.unwrap();
            assert_eq!(retry.status(), StatusCode::UNAUTHORIZED);
            assert!(retry.bytes().await.unwrap().is_empty());
        }
        assert_eq!(std::fs::read_to_string(&path).unwrap(), expected);
    }
    shutdown();
}

#[tokio::test]
async fn connected_grants_with_embedded_server() {
    use crate::{
        mutation::files::Root,
        test_utils::{TestDirectory, create_directory_symlink},
    };
    use std::fs;

    let dir = TestDirectory::new("grant-embedded");
    let external = TestDirectory::new("grant-outside");
    external.write_file_with_content("outside.md", "outside");
    dir.write_file_with_content("notes.md", "old");
    dir.write_file_with_content("occupied.md", "occupied");
    dir.write_file_with_content("ref.md", "[note](notes.md)");
    dir.write_file_with_content("nested/child.md", "child");
    let admin = HostingSecurity::default();
    let (secure, id, router, bound, shutdown) =
        crate::hosting::tests::security_fixture(Root::new(dir.path.clone()).unwrap(), &admin);
    let f = Fixture {
        app: admin.clone(),
        host: secure,
        root: id,
    };
    let address = bound.to_string();
    let origin = format!("https://{address}");
    let bearer = |token: &str| {
        let mut h = bearer(token);
        h.insert(header::HOST, address.parse().unwrap());
        h
    };
    let url = |path: &str| format!("/api/v1/{}/{path}", f.root);
    let move_grant = f.grant(
        Client::Desktop,
        Permissions {
            move_entries: true,
            ..READ
        },
    );
    let headers = bearer(&move_grant.credential);
    let tag = |resp: Response| {
        assert_eq!(resp.status(), StatusCode::OK);
        resp.headers()[header::ETAG].clone()
    };
    let doc = url("documents?path=notes.md");
    let refer = url("documents?path=ref.md");
    let folder = url("directories?path=nested");
    let rev = tag(send(&router, Method::GET, &doc, headers.clone()).await);
    let ref_rev = tag(send(&router, Method::GET, &refer, headers.clone()).await);
    let folder_rev = tag(send(&router, Method::GET, &folder, headers.clone()).await);
    let mut moving = headers.clone();
    moving.insert(header::IF_MATCH, rev.clone());
    for target in ["..%2Fescape.md", "occupied.md", "C%3A%5Cfile.md"] {
        let failure = send(
            &router,
            Method::POST,
            &format!("{doc}&destination={target}"),
            moving.clone(),
        )
        .await;
        assert!(failure.status().is_client_error());
        assert!(
            to_bytes(failure.into_body(), 1024)
                .await
                .unwrap()
                .is_empty()
        );
        assert_eq!(fs::read(dir.path("notes.md")).unwrap(), b"old");
        assert_eq!(fs::read(dir.path("occupied.md")).unwrap(), b"occupied");
    }
    match create_directory_symlink(&external.path, &dir.path("nested/redirect")) {
        Ok(()) => {
            let mut transfer = headers.clone();
            transfer.insert(header::IF_MATCH, folder_rev);
            let failed = send(
                &router,
                Method::POST,
                &format!("{folder}&destination=moved"),
                transfer,
            )
            .await;
            assert_eq!(failed.status(), StatusCode::FORBIDDEN);
            assert!(to_bytes(failed.into_body(), 1024).await.unwrap().is_empty());
            assert!(!dir.path("moved").exists());
            assert_eq!(fs::read(dir.path("nested/child.md")).unwrap(), b"child");
            assert_eq!(fs::read(external.path("outside.md")).unwrap(), b"outside");
            assert!(
                send(
                    &router,
                    Method::GET,
                    &url("documents?path=nested/redirect/outside.md"),
                    headers.clone()
                )
                .await
                .status()
                .is_client_error()
            );
        }
        Err(error) if error.raw_os_error() == Some(1314) => {}
        Err(error) => panic!("creating redirect: {error}"),
    }
    assert_eq!(
        send(
            &router,
            Method::POST,
            &format!("{doc}&destination=book.md"),
            moving
        )
        .await
        .status(),
        StatusCode::NO_CONTENT
    );
    for _ in 0..2 {
        let req = Request::builder()
            .uri(&refer)
            .method(Method::PUT)
            .header(header::HOST, &address)
            .header(header::AUTHORIZATION, &headers[header::AUTHORIZATION])
            .header(header::IF_MATCH, &ref_rev)
            .body(Body::from("[note](book.md)"))
            .unwrap();
        assert_eq!(
            router.clone().oneshot(req).await.unwrap().status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(fs::read(dir.path("ref.md")).unwrap(), b"[note](notes.md)");
        assert_eq!(fs::read(dir.path("book.md")).unwrap(), b"old");
    }
    let browser = f.grant(
        Client::Browser,
        Permissions {
            write: true,
            ..READ
        },
    );
    let mut cookie = pair_at(&router, &browser.credential, &address, &origin).await;
    let book = url("documents?path=book.md");
    let rev = tag(send(&router, Method::GET, &book, cookie.clone()).await);
    cookie.insert(header::IF_MATCH, rev);
    let update = |headers: HeaderMap| {
        let mut req = Request::builder()
            .uri(&book)
            .method(Method::PUT)
            .body(Body::from("approved"))
            .unwrap();
        *req.headers_mut() = headers;
        router.clone().oneshot(req)
    };
    let mut no_csrf = cookie.clone();
    no_csrf.remove("x-leafdown-csrf");
    assert_eq!(
        update(no_csrf).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        update(cookie.clone()).await.unwrap().status(),
        StatusCode::NO_CONTENT
    );
    f.app.revoke(browser.grant.id).unwrap();
    assert_eq!(
        update(cookie).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(fs::read(dir.path("book.md")).unwrap(), b"approved");
    let stale = f.host.policy();
    shutdown();
    drop(f.host);
    assert!(f.app.summary().unwrap().is_none());
    assert!(tokio::net::TcpStream::connect(bound).await.is_err());
    assert!(
        stale
            .authorize(
                &headers,
                Access {
                    root: id,
                    path: "book.md",
                    operation: Operation::Read,
                    destination: None
                }
            )
            .is_err()
    );
}
