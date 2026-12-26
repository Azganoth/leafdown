use std::fs;

use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{RequestBuilder, Response, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;

use super::{Client, Fixture, HostingSecurity, IssuedGrant, Permissions, READ};
use crate::{
    document,
    hosting::tests::{security_fixture, trusted_client},
    mutation::files::Root,
    revision_history::{CaptureOptions, History},
    test_utils::TestDirectory,
    text_encoding::DocumentEncoding,
};

const WRITE: Permissions = Permissions {
    write: true,
    ..READ
};
const ACCEPT: &str = "application/json, text/event-stream";

struct Assistant {
    host: Fixture,
    router: axum::Router,
    http: reqwest::Client,
    endpoint: String,
}

impl Assistant {
    fn start(dir: &TestDirectory) -> (Self, impl FnOnce() + use<>) {
        let app = HostingSecurity::default();
        let (host, root, router, _, stop) =
            security_fixture(Root::new(dir.path.clone()).unwrap(), &app);
        let http = trusted_client(&app.test_certificate());
        let endpoint = format!("{}/mcp/{root}", host.origin());
        (
            Self {
                host: Fixture { app, host, root },
                router,
                http,
                endpoint,
            },
            stop,
        )
    }

    fn exchange(&self, issued: &IssuedGrant, resource: &str, scope: &str) -> RequestBuilder {
        self.http
            .post(format!("{}/oauth/token", self.host.host.origin()))
            .basic_auth(issued.grant.id, Some(&issued.credential))
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .body(format!(
                "grant_type=client_credentials&resource={resource}&scope={scope}"
            ))
    }

    async fn token(&self, issued: &IssuedGrant, scope: &str) -> String {
        let response = self
            .exchange(issued, &self.endpoint, scope)
            .send()
            .await
            .unwrap();
        let data = success(response).await;
        assert_eq!(data["token_type"], "Bearer");
        assert_eq!(data["scope"], scope.replace('+', " "));
        assert!((1..=900).contains(&data["expires_in"].as_u64().unwrap()));
        data["access_token"].as_str().unwrap().to_owned()
    }

    fn post(&self) -> RequestBuilder {
        self.http
            .post(&self.endpoint)
            .header(header::ACCEPT, ACCEPT)
            .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
    }

    fn rpc(&self, token: &str, method: &str, params: Value) -> RequestBuilder {
        self.post().bearer_auth(token).body(
            json!({
                "jsonrpc":"2.0", "id":1, "method":method, "params":params,
            })
            .to_string(),
        )
    }

    async fn call(&self, token: &str, name: &str, args: Value) -> Value {
        let response = self
            .rpc(
                token,
                "tools/call",
                json!({"name": name, "arguments": args}),
            )
            .send()
            .await
            .unwrap();
        let data = success(response).await;
        assert_eq!(data["id"], 1);
        let result = &data["result"];
        let body: Value =
            serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(result["isError"], body.get("error").is_some());
        body
    }
}

async fn success(response: Response) -> Value {
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    serde_json::from_slice(&response.bytes().await.unwrap()).unwrap()
}

#[tokio::test]
async fn discovery_requires_a_dedicated_client_secret_and_exact_resource() {
    let dir = TestDirectory::new("assistant-auth");
    let (a, stop) = Assistant::start(&dir);
    let origin = a.host.host.origin();
    let metadata = format!(
        "{origin}/.well-known/oauth-protected-resource/mcp/{}",
        a.host.root
    );
    let challenge = a.post().body("invalid").send().await.unwrap();
    assert_eq!(challenge.status(), StatusCode::UNAUTHORIZED);
    assert!(
        challenge.headers()[header::WWW_AUTHENTICATE]
            .to_str()
            .unwrap()
            .contains(&metadata)
    );
    assert!(challenge.bytes().await.unwrap().is_empty());
    let info = success(a.http.get(metadata).send().await.unwrap()).await;
    assert_eq!(info["resource"], a.endpoint);
    assert_eq!(info["authorization_servers"], json!([origin]));
    let info = success(
        a.http
            .get(format!("{origin}/.well-known/oauth-authorization-server"))
            .send()
            .await
            .unwrap(),
    )
    .await;
    assert_eq!(info["issuer"], origin);
    assert_eq!(
        info["authorization_endpoint"],
        format!("{origin}/oauth/authorize")
    );
    assert_eq!(info["token_endpoint"], format!("{origin}/oauth/token"));
    for p in [
        Permissions {
            delete: true,
            ..READ
        },
        Permissions {
            move_entries: true,
            ..READ
        },
        Permissions {
            read: false,
            ..WRITE
        },
    ] {
        assert!(
            a.host
                .app
                .issue(a.host.request(Client::Assistant, p))
                .is_err()
        );
    }
    for client in [Client::Desktop, Client::Browser, Client::Assistant] {
        let grant = a.host.grant(client, READ);
        let denied = a
            .rpc(&grant.credential, "tools/list", json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(denied.status(), StatusCode::UNAUTHORIZED);
        if client != Client::Assistant {
            let denied = a
                .exchange(&grant, &a.endpoint, "read")
                .send()
                .await
                .unwrap();
            assert_eq!(denied.status(), StatusCode::UNAUTHORIZED);
            assert_eq!(
                denied.text().await.unwrap(),
                r#"{"error":"invalid_client"}"#
            );
        }
    }
    let grant = a.host.grant(Client::Assistant, READ);
    for (resource, scope, reason) in [
        (origin, "read", "invalid_target"),
        (&a.endpoint[..], "read+write", "invalid_scope"),
        (&a.endpoint[..], "delete", "invalid_scope"),
    ] {
        let denied = a.exchange(&grant, resource, scope).send().await.unwrap();
        assert_eq!(denied.status(), StatusCode::BAD_REQUEST);
        assert_eq!(
            denied.text().await.unwrap(),
            json!({"error":reason}).to_string()
        );
    }
    let token = a.token(&grant, "read").await;
    let mut headers = super::bearer(&token);
    headers.insert(
        header::HOST,
        origin.strip_prefix("https://").unwrap().parse().unwrap(),
    );
    let policy = a.host.host.policy_for(Client::Assistant);
    let read = a.host.access(super::Operation::Read);
    policy.authorize(&headers, read).unwrap();
    for denied in [
        super::Access {
            root: super::Uuid::new_v4(),
            ..read
        },
        a.host.access(super::Operation::Asset),
        a.host.access(super::Operation::Update),
    ] {
        assert_eq!(
            policy.authorize(&headers, denied),
            Err(super::SecurityError::Forbidden)
        );
    }
    let api = format!("{origin}/api/v1/{}/directories", a.host.root);
    for url in [api, format!("{origin}/auth/session")] {
        let response = a.http.get(url).bearer_auth(&token).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }
    let serialized = serde_json::to_string(&a.host.app.summary().unwrap()).unwrap();
    assert!(!serialized.contains(&token) && !serialized.contains(&grant.credential));
    a.host.app.revoke(grant.grant.id).unwrap();
    assert_eq!(
        policy.authorize(&headers, read),
        Err(super::SecurityError::Unauthenticated)
    );
    for retry in [
        a.rpc(&token, "tools/list", json!({})),
        a.exchange(&grant, &a.endpoint, "read"),
    ] {
        assert_eq!(
            retry.send().await.unwrap().status(),
            StatusCode::UNAUTHORIZED
        );
    }
    stop();
}

#[tokio::test]
async fn revocation_while_waiting_for_publication_returns_a_fresh_challenge() {
    use std::{
        pin::pin,
        task::{Context, Waker},
    };

    let dir = TestDirectory::new("assistant-revoke");
    let (a, stop) = Assistant::start(&dir);
    let grant = a.host.grant(Client::Assistant, WRITE);
    let token = a.token(&grant, "read+write").await;
    let url = reqwest::Url::parse(&a.endpoint).unwrap();
    let request = axum::http::Request::post(url.path())
        .header(
            header::HOST,
            a.host.host.origin().strip_prefix("https://").unwrap(),
        )
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::ACCEPT, ACCEPT)
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .body(axum::body::Body::from(
            json!({
                "jsonrpc":"2.0", "id":1, "method":"tools/call",
                "params":{"name":"create","arguments":{"path":"late.md","content":"canceled"}}
            })
            .to_string(),
        ))
        .unwrap();
    let mut pending = pin!(a.router.clone().oneshot(request));
    {
        // The Windows mutex is recursive on this thread. Only the worker must wait.
        let _guard = crate::mutation::acquire().unwrap();
        assert!(
            pending
                .as_mut()
                .poll(&mut Context::from_waker(Waker::noop()))
                .is_pending()
        );
        a.host.app.revoke(grant.grant.id).unwrap();
    }
    let response = pending.await.unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    assert!(
        response.headers()[header::WWW_AUTHENTICATE]
            .to_str()
            .unwrap()
            .contains("resource_metadata")
    );
    assert!(!dir.path("late.md").exists());
    stop();
}

#[tokio::test]
async fn oauth_accepts_extension_parameters_and_rejects_ambiguous_credentials() {
    let dir = TestDirectory::new("assistant-oauth");
    let (a, stop) = Assistant::start(&dir);
    let grant = a.host.grant(Client::Assistant, WRITE);
    let basic = STANDARD.encode(format!("{}:{}", grant.grant.id, grant.credential));
    let exchange = |parameters: &str| {
        a.http
            .post(format!("{}/oauth/token", a.host.host.origin()))
            .header(header::AUTHORIZATION, format!("basic  {basic}"))
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .body(format!(
                "grant_type=client_credentials&resource={}&{parameters}",
                a.endpoint
            ))
    };
    let data = success(exchange("scope=&extension=x").send().await.unwrap()).await;
    assert_eq!(data["scope"], "read");
    let token = data["access_token"].as_str().unwrap();
    let response = a
        .post()
        .header(header::AUTHORIZATION, format!("bearer  {token}"))
        .body(r#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(success(response).await["id"], 2);
    for invalid in [
        "scope=read&scope=write",
        "client_secret=other",
        "client_assertion=other",
    ] {
        let response = exchange(invalid).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }
    stop();
}

#[tokio::test]
async fn streamable_http_validates_every_message_and_scopes_tool_discovery() {
    let dir = TestDirectory::new("assistant-stream");
    let (a, stop) = Assistant::start(&dir);
    let grant = a.host.grant(Client::Assistant, WRITE);
    let token = a.token(&grant, "read").await;
    let init = a.rpc(&token, "initialize", json!({"protocolVersion":"2025-11-25","clientInfo":{"name":"tool","version":"1"},"capabilities":{}}));
    let reply = success(init.send().await.unwrap()).await;
    assert_eq!(reply["result"]["protocolVersion"], "2025-11-25");
    let old = a.rpc(
        &token,
        "initialize",
        json!({"protocolVersion":"2025-03-26"}),
    );
    let negotiated = success(old.send().await.unwrap()).await;
    assert_eq!(negotiated["result"]["protocolVersion"], "2025-11-25");
    let notice = a
        .post()
        .bearer_auth(&token)
        .header("MCP-Protocol-Version", "2025-11-25")
        .body(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(notice.status(), StatusCode::ACCEPTED);
    assert!(notice.bytes().await.unwrap().is_empty());
    let tools = || a.rpc(&token, "tools/list", json!({}));
    let list = success(tools().send().await.unwrap()).await;
    assert_eq!(
        list["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect::<Vec<_>>(),
        ["list", "search", "read"]
    );
    let response = a
        .http
        .get(&a.endpoint)
        .bearer_auth(&token)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(response.headers()[header::ALLOW], "POST");
    let forbidden = StatusCode::FORBIDDEN;
    for (req, code) in [
        (
            tools().header(header::ORIGIN, "https://foreign.test"),
            forbidden,
        ),
        (tools().header(header::COOKIE, "a=b"), forbidden),
        (tools().header(header::HOST, "other.test"), forbidden),
        (
            tools().header("MCP-Protocol-Version", "bad"),
            StatusCode::BAD_REQUEST,
        ),
        (tools().body("[]"), StatusCode::BAD_REQUEST),
        (
            tools().header("MCP-Protocol-Version", "2025-03-26"),
            StatusCode::BAD_REQUEST,
        ),
        (
            a.http
                .post(&a.endpoint)
                .bearer_auth(&token)
                .header(header::ACCEPT, "application/json"),
            StatusCode::NOT_ACCEPTABLE,
        ),
        (
            a.http
                .post(&a.endpoint)
                .bearer_auth(&token)
                .header(header::ACCEPT, ACCEPT),
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
        ),
    ] {
        let response = req.send().await.unwrap();
        assert_eq!(response.status(), code);
        assert!(response.bytes().await.unwrap().is_empty());
    }
    let denied = a
        .rpc(
            &token,
            "tools/call",
            json!({"name":"create","arguments":{"path":"bad.md","content":"private"}}),
        )
        .send()
        .await
        .unwrap();
    assert_eq!(denied.status(), forbidden);
    assert!(
        denied.headers()[header::WWW_AUTHENTICATE]
            .to_str()
            .unwrap()
            .contains("insufficient_scope")
    );
    assert!(!dir.path("bad.md").exists());
    stop();
    assert!(tools().send().await.is_err());
}

#[tokio::test]
async fn windowless_assistant_and_connected_writes_share_revisions_and_desktop_conflicts() {
    let dir = TestDirectory::new("assistant-edits");
    let (a, stop) = Assistant::start(&dir);
    let token = a
        .token(&a.host.grant(Client::Assistant, WRITE), "read+write")
        .await;
    let created = a
        .call(
            &token,
            "create",
            json!({"path":"book.md","content":"start"}),
        )
        .await;
    let path = dir.path("book.md");
    let opened = document::read_markdown_file(&path, None).unwrap();
    let desktop = a.host.grant(Client::Desktop, WRITE);
    let url = format!(
        "{}/api/v1/{}/documents?path=book.md",
        a.host.host.origin(),
        a.host.root
    );
    let read = || a.http.get(&url).bearer_auth(&desktop.credential).send();
    let save = |tag| {
        a.http
            .put(&url)
            .bearer_auth(&desktop.credential)
            .header(header::IF_MATCH, tag)
            .body("from desktop")
            .send()
    };
    let original = read().await.unwrap().headers()[header::ETAG].clone();
    assert_eq!(
        original,
        format!("\"{}\"", created["revision"].as_str().unwrap())
    );
    let edit = json!({"path":"book.md","content":"assistant","revision":created["revision"]});
    let updated = a.call(&token, "update", edit).await;
    assert_eq!(
        save(original).await.unwrap().status(),
        StatusCode::PRECONDITION_FAILED
    );
    let remote = read().await.unwrap();
    let next = remote.headers()[header::ETAG].clone();
    assert_eq!(remote.text().await.unwrap(), "assistant");
    assert_eq!(
        document::read_markdown_file(&path, None).unwrap().content,
        "assistant"
    );
    let result = document::save_with_history(
        History::new(Some(dir.path("history"))),
        path.to_str().unwrap().into(),
        "my draft".into(),
        DocumentEncoding::UTF8,
        Some(opened.metadata),
        None,
        Some(CaptureOptions {
            expected_fingerprint: Some(opened.fingerprint),
            ..Default::default()
        }),
    )
    .await;
    assert!(matches!(
        result,
        Err(document::SaveMarkdownFileError::ExternalModification { .. })
    ));
    assert_eq!(fs::read_to_string(&path).unwrap(), "assistant");
    assert_eq!(save(next).await.unwrap().status(), StatusCode::NO_CONTENT);
    let stale = json!({"revision":updated["revision"],"path":"book.md","content":"stale"});
    assert_eq!(a.call(&token, "update", stale).await["error"], "conflict");
    assert_eq!(
        a.call(&token, "read", json!({"path":"book.md"})).await["content"],
        "from desktop"
    );
    stop();
}

#[tokio::test]
async fn organization_checks_source_destination_and_companions_without_rewriting_links() {
    let dir = TestDirectory::new("assistant-organize");
    let bytes = b"\xef\xbb\xbf[ref](ref.md)\r\n";
    let path = dir.write_file_with_content("notes.md", bytes);
    let reference = dir.write_file_with_content("ref.md", "[notes](notes.md)");
    let (a, stop) = Assistant::start(&dir);
    let client = a.host.grant(Client::Assistant, WRITE);
    let token = a.token(&client, "read+write").await;
    let read = || a.call(&token, "read", json!({"path":"notes.md"}));
    let book = read().await;
    let copy = |destination: &str| json!({"path":"notes.md","destination":destination,"revision":book["revision"]});
    assert_eq!(
        a.call(&token, "create_folder", json!({"path":"archive"}))
            .await["path"],
        "archive"
    );
    let target = "archive/copy.md";
    let reader = a.token(&client, "read").await;
    let denied = a
        .rpc(
            &reader,
            "tools/call",
            json!({"name":"copy","arguments":copy(target)}),
        )
        .send()
        .await
        .unwrap();
    assert_eq!(denied.status(), StatusCode::FORBIDDEN);
    for tool in [
        "move",
        "rename",
        "delete",
        "rewrite_links",
        "clipboard",
        "shell",
    ] {
        assert_eq!(a.call(&token, tool, copy(target)).await["error"], "denied");
    }
    assert!(!dir.path(target).exists());
    assert_eq!(
        a.call(&token, "copy", copy("../outside.md")).await["error"],
        "denied"
    );
    assert_eq!(
        a.call(&token, "read", json!({"path":"C:/private.md"}))
            .await["error"],
        "denied"
    );
    assert_eq!(
        a.call(&token, "copy", copy("ref.md")).await["error"],
        "conflict"
    );
    assert_eq!(a.call(&token, "copy", copy(target)).await["path"], target);
    assert_eq!(fs::read(dir.path(target)).unwrap(), bytes);
    assert_eq!(
        a.call(&token, "list", json!({"path":"archive"})).await["entries"][0]["path"],
        target
    );
    let matches = a
        .call(&token, "search", json!({"path":"","query":"[ref]"}))
        .await;
    assert_eq!(matches["entries"].as_array().unwrap().len(), 2);
    dir.write_file_with_content("notes.md.drawing.json", "{}");
    let paired = read().await;
    assert_eq!(paired["hasCompanion"], true);
    for tool in ["copy", "update"] {
        let mut args = if tool == "copy" {
            copy("second.md")
        } else {
            json!({"path":"notes.md","content":"bad"})
        };
        args["revision"] = paired["revision"].clone();
        assert!(a.call(&token, tool, args).await.get("error").is_some());
    }
    assert!(!dir.path("second.md").exists());
    assert_eq!(fs::read(path).unwrap(), bytes);
    assert_eq!(fs::read_to_string(reference).unwrap(), "[notes](notes.md)");
    stop();
}
