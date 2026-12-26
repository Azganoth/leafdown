use std::sync::Arc;

use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair};
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request},
};
use serde_json::Value;
use tower::ServiceExt;

use super::*;
use crate::hosting::contract::{Access, Operation};
use crate::hosting_security::{PairingAction, SecureHost, SharedRoot};

const ADDRESS: &str = "127.0.0.1:8787";

fn root() -> SharedRoot {
    SharedRoot {
        id: Uuid::new_v4(),
        name: "Books".into(),
        write: true,
        organize: true,
    }
}

fn start(admin: &HostingSecurity, root: SharedRoot) -> SecureHost {
    admin.start(ADDRESS.parse().unwrap(), vec![root]).unwrap()
}

async fn read(reply: Response) -> Value {
    assert_eq!(reply.status(), StatusCode::OK);
    let bytes = to_bytes(reply.into_body(), 4096).await.unwrap();
    assert!(
        !std::str::from_utf8(&bytes)
            .unwrap()
            .contains("easyConfiguration")
    );
    serde_json::from_slice(&bytes).unwrap()
}

fn key() -> EcdsaKeyPair {
    EcdsaKeyPair::generate(&ECDSA_P256_SHA256_FIXED_SIGNING).unwrap()
}

fn sign(key: &EcdsaKeyPair, message: &str) -> String {
    STANDARD.encode(key.sign(&SystemRandom::new(), message.as_bytes()).unwrap())
}

fn challenge(id: Uuid) -> Value {
    json!({"kind":"challenge", "id":id, "nonce":STANDARD.encode([1;32])})
}

pub(crate) struct TestBrowser {
    policy: Policy,
    router: Router,
}

impl SecureHost {
    pub(crate) fn test_browser(&self) -> TestBrowser {
        TestBrowser {
            policy: self.policy.clone(),
            router: self.wrap(Router::new().route("/protected", axum::routing::any(|| async {}))),
        }
    }
}

impl TestBrowser {
    fn request(&self, method: Method, path: &str) -> axum::http::request::Builder {
        Request::builder()
            .method(method)
            .uri(path)
            .header(
                header::HOST,
                self.policy.origin.strip_prefix("https://").unwrap(),
            )
            .header(header::ORIGIN, &self.policy.origin)
    }

    async fn send(&self, body: Value) -> Response {
        self.router
            .clone()
            .oneshot(
                self.request(Method::POST, "/auth/devices")
                    .header(header::CONTENT_TYPE, "application/json")
                    .header(browser::CSRF, "device")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap()
    }

    async fn enroll(&self, key: &EcdsaKeyPair) -> Uuid {
        let app = &self.policy.security;
        let summary = app.summary().unwrap().unwrap();
        let shared = &summary.roots[0];
        let root = shared.id;

        app.update_pairing(self.policy.host, PairingAction::Open { root })
            .unwrap();
        let request = |method| {
            self.request(method, "/auth/requests")
                .header(browser::CSRF, "request")
        };
        let pending = self
            .router
            .clone()
            .oneshot(
                request(Method::POST)
                    .header("x-leafdown-public-key", STANDARD.encode(key.public_key()))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let pending = read(pending).await;
        let token = pending["token"].as_str().unwrap();
        let summary = serde_json::to_value(app.summary().unwrap()).unwrap();
        let waiting = &summary["pairing"]["requests"][0];
        assert_eq!(waiting["canRemember"], true);
        let remember = |name: &str| PairingAction::Remember {
            request: serde_json::from_value(waiting["id"].clone()).unwrap(),
            name: name.into(),
            permissions: Permissions {
                read: true,
                write: shared.write,
                delete: false,
                move_entries: false,
            },
        };
        assert_eq!(
            app.update_pairing(self.policy.host, remember("  ")),
            Err(AdminError::InvalidGrant)
        );
        app.update_pairing(self.policy.host, remember("Tablet"))
            .unwrap();
        let approved = self
            .router
            .clone()
            .oneshot(
                request(Method::PUT)
                    .header(header::AUTHORIZATION, format!("Bearer {token}"))
                    .header(
                        "x-leafdown-signature",
                        sign(key, &format!("Leafdown enroll v1\n{token}")),
                    )
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let response = read(approved).await;
        let id = serde_json::from_value(response["device"]["id"].clone()).unwrap();
        let list = serde_json::to_value(app.1.current().unwrap()).unwrap();
        assert_eq!(list[0]["name"], "Tablet");
        assert_eq!(list[0]["folder"], shared.name);
        assert_eq!(list[0]["easyConfiguration"], summary["easyConfiguration"]);
        assert_eq!(list[0]["id"], response["device"]["id"]);
        assert!(
            !list
                .to_string()
                .contains(&STANDARD.encode(key.public_key()))
        );
        assert!(
            !list
                .to_string()
                .contains(response["device"]["installation"].as_str().unwrap())
        );
        id
    }

    async fn proof(&self, id: Uuid, key: &EcdsaKeyPair) -> Value {
        let reply = read(self.send(challenge(id)).await).await;
        assert_eq!(reply["run"], self.policy.host.to_string());
        let device = self.policy.security.1.load(id).unwrap();
        let challenge = reply["challenge"].as_str().unwrap();
        let transcript = device.transcript(self.policy.host, &STANDARD.encode([1; 32]), challenge);
        verify(
            &device.installation,
            &format!("Leafdown host v1\n{transcript}"),
            reply["signature"].as_str().unwrap(),
        )
        .unwrap();
        json!({"kind":"renew", "challenge":challenge, "signature":sign(key, &format!("Leafdown browser v1\n{transcript}"))})
    }

    async fn credentials(&self, reply: Response) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::HOST,
            self.policy
                .origin
                .strip_prefix("https://")
                .unwrap()
                .parse()
                .unwrap(),
        );
        headers.insert(header::ORIGIN, self.policy.origin.parse().unwrap());
        headers.insert(
            header::COOKIE,
            reply.headers()[header::SET_COOKIE]
                .to_str()
                .unwrap()
                .split(';')
                .next()
                .unwrap()
                .parse()
                .unwrap(),
        );
        let session = read(reply).await;
        headers.insert(
            browser::CSRF,
            session["csrf"].as_str().unwrap().parse().unwrap(),
        );
        headers
    }

    pub(crate) async fn remember(&self) -> Remembered {
        let key = key();
        let id = self.enroll(&key).await;
        Remembered { id, key }
    }

    pub(crate) async fn reconnect(&self, device: &Remembered) -> HeaderMap {
        let proof = self.proof(device.id, &device.key).await;
        let headers = self.credentials(self.send(proof).await).await;
        self.assert_access(&headers, true);
        headers
    }

    pub(crate) fn assert_access(&self, headers: &HeaderMap, allowed: bool) {
        assert_eq!(self.policy.authenticate(headers, false).is_ok(), allowed);
    }

    pub(crate) async fn denied(&self, device: &Remembered) {
        assert_eq!(
            self.send(challenge(device.id)).await.status(),
            StatusCode::FORBIDDEN
        );
    }
}

pub(crate) struct Remembered {
    id: Uuid,
    key: EcdsaKeyPair,
}

impl Remembered {
    pub(crate) fn revoke(&self, admin: &HostingSecurity) {
        admin.revoke_device(self.id).unwrap();
    }
}

#[tokio::test]
async fn browser_only_grants_are_fresh_single_use_and_revocable_across_runs() {
    let admin = HostingSecurity::default();
    let folder = root();
    let host = start(&admin, folder.clone());
    let client = host.test_browser();
    let key = key();
    let id = client.enroll(&key).await;
    let old = client.proof(id, &key).await;
    let fingerprint = host.fingerprint().to_owned();
    let run = host.policy.host;
    drop(host);
    assert!(!admin.active_for_test());
    let app = HostingSecurity(Default::default(), Arc::clone(&admin.1));
    let host = start(&app, folder.clone());
    let client = host.test_browser();
    assert_ne!(fingerprint, host.fingerprint());
    assert_ne!(run, host.policy.host);
    assert_eq!(client.send(old).await.status(), StatusCode::FORBIDDEN);
    assert!(app.summary().unwrap().unwrap().grants.is_empty());
    let request = client.proof(id, &key).await;
    let reply = client.send(request.clone()).await;
    let headers = client.credentials(reply).await;
    let access = |operation| Access {
        operation,
        path: "Book.md",
        root: folder.id,
        destination: None,
    };
    assert!(
        host.policy()
            .authorize(&headers, access(Operation::Update))
            .is_ok()
    );
    assert!(
        host.policy()
            .authorize(&headers, access(Operation::Delete))
            .is_err()
    );
    assert!(
        host.policy_for(Client::Assistant)
            .authorize(&headers, access(Operation::Read))
            .is_err()
    );
    assert_eq!(client.send(request).await.status(), StatusCode::FORBIDDEN);
    let pending = client.proof(id, &key).await;
    app.revoke_device(id).unwrap();
    assert!(
        host.policy()
            .authorize(&headers, access(Operation::Read))
            .is_err()
    );
    assert_eq!(client.send(pending).await.status(), StatusCode::FORBIDDEN);
    drop(host);
    let host = start(&admin, folder);
    let client = host.test_browser();
    assert!(admin.1.current().unwrap().is_empty());
    assert_eq!(
        client.send(challenge(id)).await.status(),
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn same_address_and_folder_name_cannot_substitute_for_scope_or_installation() {
    let app = HostingSecurity::default();
    let folder = root();
    let host = start(&app, folder.clone());
    let client = host.test_browser();
    let id = client.enroll(&key()).await;
    drop(host);
    for other in [
        root(),
        SharedRoot {
            write: false,
            ..folder.clone()
        },
    ] {
        let host = start(&app, other);
        let client = host.test_browser();
        assert_eq!(
            client.send(challenge(id)).await.status(),
            StatusCode::FORBIDDEN
        );
    }
    let changed = app
        .start("127.0.0.1:8788".parse().unwrap(), vec![folder.clone()])
        .unwrap();
    assert_eq!(
        changed.test_browser().send(challenge(id)).await.status(),
        StatusCode::FORBIDDEN
    );
    drop(changed);
    let host = start(&app, folder);
    let client = host.test_browser();
    assert_eq!(client.send(challenge(id)).await.status(), StatusCode::OK);
    app.1.lose_installation();
    assert_eq!(
        client.send(challenge(id)).await.status(),
        StatusCode::FORBIDDEN
    );
    assert!(app.1.installation(false).is_err());
    app.1.installation(true).unwrap();
    assert_eq!(
        client.send(challenge(id)).await.status(),
        StatusCode::FORBIDDEN
    );
    drop(host);
    app.revoke_device(id).unwrap();
    assert!(app.1.current().unwrap().is_empty());
    assert!(!app.active_for_test());
}

#[tokio::test]
async fn invalid_signatures_and_expired_challenges_or_enrollments_fail_closed() {
    let app = HostingSecurity::default();
    let folder = root();
    let host = start(&app, folder.clone());
    let client = host.test_browser();
    let browser = key();
    let id = client.enroll(&browser).await;
    let wrong = client.proof(id, &key()).await;
    assert_eq!(client.send(wrong).await.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        client
            .send(json!({"kind":"forget", "id":id, "signature":"invalid"}))
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    let expired = client.proof(id, &browser).await;
    app.0
        .lock()
        .unwrap()
        .as_mut()
        .unwrap()
        .challenges
        .pending
        .values_mut()
        .for_each(|item| item.deadline = Instant::now());
    assert_eq!(client.send(expired).await.status(), StatusCode::FORBIDDEN);
    let pending = client.proof(id, &browser).await;
    let mut device = app.1.load(id).unwrap();
    device.info.easy_configuration = Some(Uuid::new_v4());
    app.1.save(&device).unwrap();
    assert_eq!(client.send(pending).await.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        client.send(challenge(id)).await.status(),
        StatusCode::FORBIDDEN
    );
    device.info.easy_configuration = None;
    device.created_at = now() + 120 - ENROLLMENT_LIFETIME.as_secs();
    device.info.expires_at = device.created_at + ENROLLMENT_LIFETIME.as_secs();
    app.1.save(&device).unwrap();
    let fresh = client.proof(id, &browser).await;
    let session = read(client.send(fresh).await).await;
    assert_eq!(session["expiresAt"], device.info.expires_at);
    let request = client.proof(id, &browser).await;
    device.created_at -= 120;
    device.info.expires_at -= 120;
    app.1.save(&device).unwrap();
    assert_eq!(client.send(request).await.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        client.send(challenge(id)).await.status(),
        StatusCode::FORBIDDEN
    );
    assert!(app.1.current().unwrap().is_empty());
}
