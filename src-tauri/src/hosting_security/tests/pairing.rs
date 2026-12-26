use std::{
    fs,
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
};

use super::*;
use crate::{
    hosting::tests::security_fixture_at, mutation::files::Root, test_utils::TestDirectory,
};

const URL: &str = "/auth/requests";

#[test]
#[ignore = "requires the standalone build, Node and Chrome via pnpm test:connected"]
fn connected_browser_smoke_approval() {
    let original = TestDirectory::new("pair-original");
    let other = TestDirectory::new("pair-other");
    for dir in [&original, &other] {
        dir.write_file_with_content("Book.md", "# Book\n\nText\n");
    }
    let mut child = Command::new("node")
        .current_dir("..")
        .args(["--import", "tsx", "scripts/approvalSmoke.ts"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let output = BufReader::new(child.stdout.take().unwrap());
    let mut lines = output.lines();
    let admin = HostingSecurity::default();
    let mut address = ([127, 0, 0, 1], 0).into();
    let mut fingerprint = String::new();
    for (dir, writable, decisions) in [
        (&original, true, ["deny", "write"].as_slice()),
        (&other, true, ["write"].as_slice()),
        (
            &original,
            true,
            ["read", "write", "write", "remember", "remember"].as_slice(),
        ),
        (&other, true, [].as_slice()),
        (&original, false, [].as_slice()),
        (&original, true, ["remember"].as_slice()),
        (&original, true, [].as_slice()),
    ] {
        let mut folder = Root::new(dir.path.clone()).unwrap();
        folder.writable &= writable;
        let (secure, root, _, bound, stop) = security_fixture_at(folder, &admin, address);
        assert_ne!(secure.fingerprint(), fingerprint);
        fingerprint = secure.fingerprint().to_owned();
        address = bound;
        let host = secure.policy.host;
        if !decisions.is_empty() {
            admin
                .update_pairing(host, PairingAction::Open { root })
                .unwrap();
        }
        let setup = serde_json::json!({
            "origin":secure.origin(),
            "certificate":base64::engine::general_purpose::STANDARD.encode(admin.test_certificate())
        });
        writeln!(input, "{setup}").unwrap();
        for decision in decisions {
            let comparison = lines.next().unwrap().unwrap();
            let summary = serde_json::to_value(admin.summary().unwrap()).unwrap();
            let requests = summary["pairing"]["requests"].as_array().unwrap();
            let item = requests
                .iter()
                .find(|item| item["comparison"] == comparison)
                .unwrap();
            let request = serde_json::from_value(item["id"].clone()).unwrap();
            let action = if *decision == "deny" {
                assert_eq!(requests.len(), 2);
                PairingAction::Deny { request }
            } else if *decision == "remember" {
                assert_eq!(item["canRemember"], true);
                PairingAction::Remember {
                    request,
                    name: "Personal tablet".into(),
                    permissions: Permissions {
                        write: true,
                        ..READ
                    },
                }
            } else {
                PairingAction::Approve {
                    request,
                    permissions: Permissions {
                        write: *decision == "write",
                        ..READ
                    },
                }
            };
            admin.update_pairing(host, action).unwrap();
        }
        assert_eq!(lines.next().unwrap().unwrap(), "closed");
        let lost = (decisions == ["remember"]).then(|| {
            let summary = admin.summary().unwrap().unwrap();
            let devices: Vec<_> = summary
                .grants
                .iter()
                .filter_map(|grant| grant.device)
                .collect();
            assert_eq!(devices.len(), 1);
            devices[0]
        });
        stop();
        drop(secure);
        if let Some(device) = lost {
            assert!(!admin.active_for_test());
            admin.revoke_device(device).unwrap();
        }
    }
    assert!(child.wait().unwrap().success());
    let saved = fs::read_to_string(original.path("Book.md")).unwrap();
    assert_eq!(saved.matches("Pending marker").count(), 1);
    assert_eq!(saved.matches("Remembered marker").count(), 1);
    assert!(!saved.contains("Revoked marker"));
    assert_eq!(
        fs::read_to_string(other.path("Book.md")).unwrap(),
        "# Book\n\nText\n"
    );
}

fn headers(token: Option<&str>) -> HeaderMap {
    let mut headers = token.map(bearer).unwrap_or_default();
    headers.insert(header::HOST, HeaderValue::from_static(ADDRESS));
    headers.insert(header::ORIGIN, HeaderValue::from_static(ORIGIN));
    headers.insert("x-leafdown-csrf", HeaderValue::from_static("request"));
    headers
}

fn update(f: &Fixture, action: PairingAction) -> Result<(), AdminError> {
    f.app.update_pairing(f.host.policy.host, action)
}

fn open(f: &Fixture) {
    update(f, PairingAction::Open { root: f.root }).unwrap();
}

async fn pending(f: &Fixture) -> (Uuid, String, HeaderMap) {
    let response = send(&f.router(), Method::POST, URL, headers(None)).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    assert!(!response.headers().contains_key(header::SET_COOKIE));
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 1024).await.unwrap()).unwrap();
    let token = body["token"].as_str().unwrap();
    let comparison = body["comparison"].as_str().unwrap();
    assert_eq!(comparison.len(), 6);
    assert_eq!(token.len(), 43);
    let summary = serde_json::to_value(f.app.summary().unwrap()).unwrap();
    assert!(!summary.to_string().contains(token));
    let requests = summary["pairing"]["requests"].as_array().unwrap();
    let item = requests
        .iter()
        .find(|r| r["comparison"] == comparison)
        .unwrap();
    assert_eq!(item.as_object().unwrap().len(), 3);
    (
        serde_json::from_value(item["id"].clone()).unwrap(),
        comparison.to_owned(),
        headers(Some(token)),
    )
}

#[tokio::test]
async fn approval_reserves_capacity_until_cancellation_or_redemption() {
    let f = Fixture::new();
    for _ in 1..MAX_GRANTS {
        f.grant(Client::Desktop, READ);
    }
    open(&f);
    let (first, _, client) = pending(&f).await;
    let (second, _, waiting) = pending(&f).await;
    let approve = |request| {
        update(
            &f,
            PairingAction::Approve {
                request,
                permissions: READ,
            },
        )
    };
    approve(first).unwrap();
    assert_eq!(approve(second), Err(AdminError::LimitReached));
    assert!(matches!(
        f.app.issue(f.request(Client::Browser, READ)),
        Err(AdminError::LimitReached)
    ));
    assert_eq!(
        send(&f.router(), Method::DELETE, URL, client)
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    approve(second).unwrap();
    assert_eq!(
        send(&f.router(), Method::PUT, URL, waiting).await.status(),
        StatusCode::OK
    );
    assert_eq!(f.app.summary().unwrap().unwrap().grants.len(), MAX_GRANTS);
}

#[tokio::test]
async fn only_the_approved_browser_can_claim_the_exact_grant_once() {
    let f = Fixture::new();
    let app = f.router();
    open(&f);
    let (first, number, one) = pending(&f).await;
    assert_eq!(
        update(
            &f,
            PairingAction::Remember {
                request: first,
                name: "Unrequested".into(),
                permissions: READ,
            }
        ),
        Err(AdminError::InvalidGrant)
    );
    let (second, other, two) = pending(&f).await;
    assert_ne!(number, other);
    assert_eq!(
        send(&app, Method::PUT, URL, one.clone()).await.status(),
        StatusCode::ACCEPTED
    );
    assert_eq!(
        send(&app, Method::PUT, URL, one.clone()).await.status(),
        StatusCode::TOO_MANY_REQUESTS
    );
    update(
        &f,
        PairingAction::Approve {
            request: second,
            permissions: READ,
        },
    )
    .unwrap();
    assert_eq!(
        update(
            &f,
            PairingAction::Approve {
                request: second,
                permissions: Permissions {
                    write: true,
                    ..READ
                }
            }
        ),
        Err(AdminError::PairingChanged)
    );
    for token in [
        other,
        second.to_string(),
        f.grant(Client::Browser, READ).credential,
    ] {
        assert_eq!(
            send(&app, Method::PUT, URL, headers(Some(&token)))
                .await
                .status(),
            StatusCode::UNAUTHORIZED
        );
    }
    let mut foreign = two.clone();
    foreign.insert(
        header::ORIGIN,
        HeaderValue::from_static("https://127.0.0.1:9999"),
    );
    assert_eq!(
        send(&app, Method::PUT, URL, foreign).await.status(),
        StatusCode::FORBIDDEN
    );
    update(&f, PairingAction::Deny { request: first }).unwrap();
    assert_eq!(
        send(&app, Method::PUT, URL, one).await.status(),
        StatusCode::UNAUTHORIZED
    );
    let reply = send(&app, Method::PUT, URL, two.clone()).await;
    assert_eq!(reply.status(), StatusCode::OK);
    assert_eq!(
        send(&app, Method::PUT, URL, two).await.status(),
        StatusCode::UNAUTHORIZED
    );
    let mut session = headers(None);
    let cookie = reply.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap();
    session.insert(header::COOKIE, cookie.parse().unwrap());
    let result: Value =
        serde_json::from_slice(&to_bytes(reply.into_body(), 2048).await.unwrap()).unwrap();
    assert_eq!(result["root"], f.root.to_string());
    assert_eq!(result["permissions"], serde_json::to_value(READ).unwrap());
    let policy = f.host.policy();
    assert!(
        policy
            .authorize(&session, f.access(Operation::Read))
            .is_err()
    );
    session.insert(
        "x-leafdown-csrf",
        result["csrf"].as_str().unwrap().parse().unwrap(),
    );
    policy
        .authorize(&session, f.access(Operation::Read))
        .unwrap();
    assert!(
        policy
            .authorize(&session, f.access(Operation::Update))
            .is_err()
    );
    f.app.revoke(second).unwrap();
    assert!(
        policy
            .authorize(&session, f.access(Operation::Read))
            .is_err()
    );
}

#[tokio::test]
async fn window_limits_attempts_checks_scope_and_rejects_stale_decisions() {
    let f = Fixture::new();
    let app = f.router();
    assert_eq!(
        send(&app, Method::POST, URL, headers(None)).await.status(),
        StatusCode::FORBIDDEN
    );
    let root = f.app.summary().unwrap().unwrap().roots[1].id;
    update(&f, PairingAction::Open { root }).unwrap();
    assert_eq!(
        update(&f, PairingAction::Open { root: f.root }),
        Err(AdminError::PairingChanged)
    );
    for key in ["host", "origin", "x-leafdown-csrf"] {
        let mut missing = headers(None);
        missing.remove(key);
        assert_eq!(
            send(&app, Method::POST, URL, missing).await.status(),
            StatusCode::FORBIDDEN
        );
    }
    assert_eq!(
        send(&app, Method::POST, "/auth/requests?key=x", headers(None))
            .await
            .status(),
        StatusCode::BAD_REQUEST
    );
    for _ in 0..8 {
        let (request, _, client) = pending(&f).await;
        for permissions in [
            Permissions {
                write: true,
                ..READ
            },
            Permissions {
                delete: true,
                ..READ
            },
            Permissions {
                read: false,
                ..READ
            },
        ] {
            assert_eq!(
                update(
                    &f,
                    PairingAction::Approve {
                        request,
                        permissions
                    }
                ),
                Err(AdminError::InvalidGrant)
            );
        }
        update(
            &f,
            PairingAction::Approve {
                request,
                permissions: READ,
            },
        )
        .unwrap();
        assert_eq!(
            send(&app, Method::DELETE, URL, client.clone())
                .await
                .status(),
            StatusCode::NO_CONTENT
        );
        assert_eq!(
            send(&app, Method::PUT, URL, client).await.status(),
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            update(
                &f,
                PairingAction::Approve {
                    request,
                    permissions: READ
                }
            ),
            Err(AdminError::PairingChanged)
        );
    }
    assert_eq!(
        send(&app, Method::POST, URL, headers(None)).await.status(),
        StatusCode::TOO_MANY_REQUESTS
    );
    assert!(f.app.summary().unwrap().unwrap().grants.is_empty());
}

#[tokio::test]
async fn closing_expiry_and_shutdown_discard_unclaimed_approvals() {
    let f = Fixture::new();
    let app = f.router();
    open(&f);
    let window = serde_json::to_value(f.app.summary().unwrap()).unwrap()["pairing"]["id"].clone();
    let (request, _, first) = pending(&f).await;
    update(
        &f,
        PairingAction::Approve {
            request,
            permissions: READ,
        },
    )
    .unwrap();
    let close = || PairingAction::Close {
        window: serde_json::from_value(window.clone()).unwrap(),
    };
    update(&f, close()).unwrap();
    open(&f);
    assert_eq!(update(&f, close()), Err(AdminError::PairingChanged));
    assert_eq!(
        send(&app, Method::PUT, URL, first).await.status(),
        StatusCode::UNAUTHORIZED
    );
    let (request, _, second) = pending(&f).await;
    update(
        &f,
        PairingAction::Approve {
            request,
            permissions: READ,
        },
    )
    .unwrap();
    f.app
        .0
        .lock()
        .unwrap()
        .as_mut()
        .unwrap()
        .pairing
        .as_mut()
        .unwrap()
        .deadline = Instant::now();
    assert_eq!(
        send(&app, Method::PUT, URL, second).await.status(),
        StatusCode::FORBIDDEN
    );
    assert!(f.app.summary().unwrap().unwrap().pairing.is_none());
    open(&f);
    let (request, _, third) = pending(&f).await;
    update(
        &f,
        PairingAction::Approve {
            request,
            permissions: READ,
        },
    )
    .unwrap();
    let old = f.host.policy.host;
    let roots = f.app.summary().unwrap().unwrap().roots;
    drop(f.host);
    let host = f.app.start(ADDRESS.parse().unwrap(), roots).unwrap();
    assert_eq!(
        f.app
            .update_pairing(old, PairingAction::Open { root: f.root }),
        Err(AdminError::HostChanged)
    );
    f.app
        .update_pairing(host.policy.host, PairingAction::Open { root: f.root })
        .unwrap();
    assert_eq!(
        send(&app, Method::PUT, URL, third.clone()).await.status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(
        send(
            &host.wrap(Router::new().route("/protected", any(|| async {}))),
            Method::PUT,
            URL,
            third
        )
        .await
        .status(),
        StatusCode::UNAUTHORIZED
    );
}
