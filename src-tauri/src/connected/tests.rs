use std::{
    fs,
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
};

use super::*;
use crate::{
    hosting::tests::security_fixture,
    hosting_security::{Client as Audience, HostingSecurity},
    mutation::files::Root,
    test_utils::TestDirectory,
};

fn get(kind: &str, path: &str) -> Request {
    Request {
        kind: kind.into(),
        method: "GET".into(),
        path: path.into(),
        destination: None,
        revision: None,
        body: None,
    }
}

fn desktop(host: &HostingSecurity, url: String) -> ClientSession {
    ClientSession::new(Connection {
        url,
        token: host.test_credential(),
        certificate: Some(STANDARD.encode(host.test_certificate())),
    })
    .unwrap()
}

#[tokio::test]
async fn desktop_validates_transport_and_carries_drawing_in_a_conditional_move() {
    let dir = TestDirectory::new("desktop-connected");
    let admin = HostingSecurity::default();
    let (secure, id, _, _, shutdown) =
        security_fixture(Root::new(dir.path.clone()).unwrap(), &admin);
    let url = format!("{}/api/v1/{id}", secure.origin());
    for invalid in [
        url.clone(),
        format!("{url}?q=ignored"),
        url.replace("https:", "http:"),
        url.replace("127.0.0.1", "10.0.0.1"),
        url.replace("127.0.0.1", "user@localhost"),
    ] {
        assert!(
            ClientSession::new(Connection {
                url: invalid,
                token: admin.test_credential(),
                certificate: None
            })
            .is_err()
        );
    }
    let first = desktop(&admin, url.clone());
    let second = desktop(&admin, url);
    let session = first.send(get("session", "")).await.unwrap();
    assert_eq!(session.status, 200);
    let data: serde_json::Value =
        serde_json::from_slice(&STANDARD.decode(session.body).unwrap()).unwrap();
    assert_eq!(data["name"], "Books");
    assert_eq!(data["permissions"]["write"], true);
    let text = b"[link](other.md)\r\n";
    dir.write_file_with_content("one.md", text);
    dir.write_file_with_content("ref.md", "[one](one.md)");
    let bytes=br#"{"format":"leafdown-drawing","version":1,"id":"s","owner":"one.md","frames":[],"objects":[],"assets":[]}"#;
    dir.write_file_with_content("one.md.drawing.json", bytes);
    dir.create_directory("sub");
    let doc = first.send(get("documents", "one.md")).await.unwrap();
    assert!(doc.paired);
    let move_to = |revision| Request {
        method: "POST".into(),
        destination: Some("sub/two.md".into()),
        revision,
        ..get("documents", "one.md")
    };
    dir.write_file_with_content("one.md.drawing.json", [bytes.as_slice(), b"\n"].concat());
    assert_eq!(first.send(move_to(doc.revision)).await.unwrap().status, 412);
    assert!(dir.path("one.md").exists());
    let next = first.send(get("documents", "one.md")).await.unwrap();
    let alias = dir.path("alias.json");
    fs::hard_link(dir.path("one.md.drawing.json"), &alias).unwrap();
    let refused = first.send(move_to(next.revision.clone())).await.unwrap();
    assert_eq!(refused.status, 403);
    assert_eq!(fs::read(dir.path("one.md")).unwrap(), text);
    assert_eq!(
        fs::read(dir.path("one.md.drawing.json")).unwrap(),
        [bytes.as_slice(), b"\n"].concat()
    );
    assert!(!dir.path("sub/two.md").exists() && !dir.path("sub/two.md.drawing.json").exists());
    fs::remove_file(alias).unwrap();
    dir.write_file_with_content("sub/two.md.drawing.json", b"occupied");
    assert_eq!(
        first
            .send(move_to(next.revision.clone()))
            .await
            .unwrap()
            .status,
        412
    );
    assert!(!dir.path("sub/two.md").exists());
    fs::remove_file(dir.path("sub/two.md.drawing.json")).unwrap();
    let moved = first.send(move_to(next.revision)).await.unwrap();
    assert_eq!(moved.status, 204);
    assert!(!dir.path("one.md").exists() && !dir.path("one.md.drawing.json").exists());
    let read = second.send(get("documents", "sub/two.md")).await.unwrap();
    assert!(read.paired);
    assert_eq!(read.revision, moved.revision);
    assert_eq!(STANDARD.decode(read.body).unwrap(), text);
    assert_eq!(fs::read(dir.path("ref.md")).unwrap(), b"[one](one.md)");
    let drawing = crate::document::drawing::verified(&dir.path("sub/two.md"))
        .unwrap()
        .unwrap();
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&drawing).unwrap()["owner"],
        "two.md"
    );
    shutdown();
    assert!(second.send(get("documents", "sub/two.md")).await.is_err());
}

#[test]
#[ignore = "requires the standalone build, Node and Chrome via pnpm test:connected"]
fn connected_browser_smoke() {
    let dir = TestDirectory::new("connected-chrome");
    dir.write_file_with_content("Welcome.md", "# Welcome\n\n[Notes](sub/Notes.md)\n");
    dir.write_file_with_content(
        "sub/Notes.md",
        "# Notes\n\n![Map](../map.png)\n\nOriginal\n",
    );
    dir.write_file_with_content("map.png", include_bytes!("../../icons/32x32.png"));
    dir.write_file_with_content("Guide.md", "---\ntitle: Original\n---\n\n# Guide\n\n::: details Read more\nVisible on request.\n:::\n\n- [ ] Task\n\n[[sub/Notes#Notes]]\n");
    dir.write_file_with_content("Guide.md.drawing.json",
        br#"{"format":"leafdown-drawing","version":1,"id":"s","owner":"Guide.md","frames":[],"objects":[],"assets":[]}"#);
    let admin = HostingSecurity::default();
    let (secure, id, _, _, shutdown) =
        security_fixture(Root::new(dir.path.clone()).unwrap(), &admin);
    let url = format!("{}/api/v1/{id}", secure.origin());
    let client = desktop(&admin, url);
    let mut process = Command::new("node")
        .current_dir("..")
        .args(["--import", "tsx", "scripts/connectedSmoke.ts"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = process.stdin.take().unwrap();
    let mut output = BufReader::new(process.stdout.take().unwrap());
    let setup = serde_json::json!({
        "origin":secure.origin(),
        "code":admin.test_token(Audience::Browser),
        "mobileCode":admin.test_token(Audience::Browser),
        "certificate":STANDARD.encode(admin.test_certificate())
    });
    writeln!(input, "{setup}").unwrap();
    let mut line = String::new();
    output.read_line(&mut line).unwrap();
    assert_eq!(line.trim(), "saved");
    tauri::async_runtime::block_on(async {
        let seen = client.send(get("documents", "sub/Notes.md")).await.unwrap();
        assert!(
            String::from_utf8(STANDARD.decode(seen.body).unwrap())
                .unwrap()
                .contains("Browser edit")
        );
        let change = client
            .send(Request {
                method: "PUT".into(),
                revision: seen.revision,
                body: Some(STANDARD.encode("# Desktop version\n")),
                ..get("documents", "sub/Notes.md")
            })
            .await
            .unwrap();
        assert_eq!(change.status, 204);
    });
    writeln!(input, "updated").unwrap();
    assert!(process.wait().unwrap().success());
    assert_eq!(
        fs::read(dir.path("sub/Notes.md")).unwrap(),
        b"# Desktop version\n"
    );
    assert!(
        fs::read_to_string(dir.path("Draft.md"))
            .unwrap()
            .contains("New article")
    );
    shutdown();
}
