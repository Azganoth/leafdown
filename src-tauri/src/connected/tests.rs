use std::{
    fs,
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
};

use super::*;
use crate::{
    hosting::tests::{security_fixture, security_fixture_at},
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
        operation: None,
        assets: None,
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
    let entries = first.send(get("directories", "")).await.unwrap();
    let listing: Vec<serde_json::Value> =
        serde_json::from_slice(&STANDARD.decode(entries.body).unwrap()).unwrap();
    assert!(
        listing
            .iter()
            .any(|entry| entry["path"] == "one.md" && entry["paired"] == true)
    );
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

#[tokio::test]
async fn remote_images_require_a_saved_image_in_the_granted_document_and_a_public_destination() {
    let dir = TestDirectory::new("connected-remote-image");
    let admin = HostingSecurity::default();
    let (secure, id, _, _, shutdown) =
        security_fixture(Root::new(dir.path.clone()).unwrap(), &admin);
    let client = desktop(&admin, format!("{}/api/v1/{id}", secure.origin()));
    dir.write_file_with_content("one.md", "![test][id]\n\n[id]: https://127.0.0.1/test.png\n\n[link](https://example.test/other.png)\n\n`![code](https://example.test/code.png)`\n");
    let load = |path, target| Request {
        method: "POST".into(),
        body: Some(STANDARD.encode(target)),
        ..get("remote-images", path)
    };
    for (path, target, code) in [
        ("one.md", "https://127.0.0.1/test.png", 403),
        ("one.md", "https://example.test/other.png", 422),
        ("one.md", "https://example.test/code.png", 422),
        ("one.md", "https://example.test/new.png", 422),
        ("../one.md", "https://example.test/new.png", 403),
        ("missing.md", "https://example.test/new.png", 404),
    ] {
        assert_eq!(client.send(load(path, target)).await.unwrap().status, code);
    }
    shutdown();
}

#[tokio::test]
async fn retry_keeps_the_committed_revision_and_rechecks_assets_and_drawings() {
    let dir = TestDirectory::new("connected-retry");
    let admin = HostingSecurity::default();
    let (secure, id, _, _, shutdown) =
        security_fixture(Root::new(dir.path.clone()).unwrap(), &admin);
    let url = format!("{}/api/v1/{id}", secure.origin());
    let client = desktop(&admin, url.clone());
    let other = desktop(&admin, url);
    let path = dir.write_file("one.md");
    let image = include_bytes!("../../icons/32x32.png");
    let map = dir.write_file_with_content("map.png", image);
    let original = client
        .send(get("documents", "one.md"))
        .await
        .unwrap()
        .revision;
    let checks = STANDARD.encode(
        serde_json::to_vec(&[("map.png", crate::document::fingerprint_bytes(image))]).unwrap(),
    );
    let update = |operation, revision, contents: &str| Request {
        method: "PUT".into(),
        revision,
        operation: Some(operation),
        assets: Some(checks.clone()),
        body: Some(STANDARD.encode(contents)),
        ..get("documents", "one.md")
    };
    let first = Uuid::new_v4();
    let save = || update(first, original.clone(), "one");
    let renamed = dir.path("renamed.png");
    fs::rename(&map, &renamed).unwrap();
    assert_eq!(client.send(save()).await.unwrap().status, 409);
    dir.write_file_with_content("map.png", b"changed");
    assert_eq!(client.send(save()).await.unwrap().status, 409);
    fs::remove_file(&map).unwrap();
    assert_eq!(client.send(save()).await.unwrap().status, 409);
    assert_eq!(fs::read(&path).unwrap(), b"# Test\n");
    fs::rename(renamed, &map).unwrap();
    let committed = client.send(save()).await.unwrap();
    assert_eq!(committed.status, 204);
    dir.write_file_with_content("map.png", b"replaced while acknowledgement was lost");
    assert_eq!(other.send(save()).await.unwrap().status, 409);
    assert_eq!(
        other
            .send(update(first, original.clone(), "different input"))
            .await
            .unwrap()
            .status,
        412
    );
    assert_eq!(fs::read(&path).unwrap(), b"one");
    dir.write_file_with_content("map.png", image);
    let retry = other.send(save()).await.unwrap();
    assert!(retry.replayed && !committed.replayed);
    assert_eq!(retry.revision, committed.revision);
    assert_eq!(
        other
            .send(update(first, original, "other"))
            .await
            .unwrap()
            .status,
        412
    );
    let second = Uuid::new_v4();
    let next = || update(second, committed.revision.clone(), "two");
    let drawing = dir.write_file_with_content("one.md.drawing.json",br#"{"format":"leafdown-drawing","version":1,"id":"s","owner":"one.md","frames":[],"objects":[],"assets":[]}"#);
    assert_eq!(client.send(next()).await.unwrap().status, 412);
    assert_eq!(fs::read(&path).unwrap(), b"one");
    assert!(crate::document::drawing::verified(&path).unwrap().is_some());
    fs::remove_file(drawing).unwrap();
    let moved = other
        .send(Request {
            method: "POST".into(),
            destination: Some("new.md".into()),
            revision: committed.revision.clone(),
            ..get("documents", "one.md")
        })
        .await
        .unwrap();
    assert_eq!(moved.status, 204);
    assert_eq!(client.send(next()).await.unwrap().status, 404);
    assert_eq!(fs::read(dir.path("new.md")).unwrap(), b"one");
    assert!(!path.exists());
    shutdown();
}

#[test]
#[ignore = "requires the standalone build, Node and Chrome via pnpm test:connected"]
fn connected_browser_smoke_draft_recovery() {
    let dir = TestDirectory::new("draft-recovery");
    let files = ["North.md", "South.md"];
    for name in files {
        dir.write_file_with_content(name, "Original\n");
    }
    let mut process = Command::new("node")
        .current_dir("..")
        .args(["--import", "tsx", "scripts/draftRecoverySmoke.ts"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = process.stdin.take().unwrap();
    let mut lines = BufReader::new(process.stdout.take().unwrap()).lines();
    let admin = HostingSecurity::default();
    let root = || Root::new(dir.path.clone()).unwrap();
    let (first, _, _, address, stop) = security_fixture(root(), &admin);
    let setup = |origin: &str, host: &HostingSecurity| {
        serde_json::json!({
            "origin":origin,
            "certificate":STANDARD.encode(host.test_certificate()),
            "codes":files.map(|_|host.test_token(Audience::Browser)),
        })
    };
    let original = setup(first.origin(), &admin);
    writeln!(input, "{original}").unwrap();
    assert_eq!(lines.next().unwrap().unwrap(), "pending");
    stop();
    drop(first);
    for name in files {
        assert_eq!(fs::read_to_string(dir.path(name)).unwrap(), "Original\n");
    }
    let (renewed, _, _, _, stop) = security_fixture_at(root(), &admin, address);
    let other = HostingSecurity::default();
    let (replacement, _, _, _, stop_other) = security_fixture(root(), &other);
    let next = setup(renewed.origin(), &admin);
    let changed = setup(replacement.origin(), &other);
    assert_eq!(original["origin"], next["origin"]);
    assert_ne!(original["certificate"], next["certificate"]);
    assert_ne!(next["origin"], changed["origin"]);
    writeln!(input, "{next}\n{changed}").unwrap();
    assert!(process.wait().unwrap().success());
    stop_other();
    stop();
    for name in files {
        let saved = fs::read_to_string(dir.path(name)).unwrap();
        assert_eq!(saved.trim(), format!("Original synced {name}"));
        let recovered = fs::read_to_string(dir.path(&format!("Recovered-{name}"))).unwrap();
        assert_eq!(
            recovered.trim(),
            format!("Original synced {name} local draft")
        );
    }
}

#[test]
#[ignore = "requires the standalone build, Node and Chrome via pnpm test:connected"]
fn connected_browser_smoke() {
    let dir = TestDirectory::new("connected-chrome");
    let move_path = "Field notes and observations before the move.md";
    dir.write_file_with_content(move_path, "# Move\n");
    dir.write_file_with_content("Pair.md", "# Pair\n");
    dir.write_file_with_content("Conflict.md", "# Conflict test\n\nStart\n");
    dir.write_file_with_content("A%20B.md", "# Percent\n");
    dir.write_file_with_content("A B.md", "# Space\n");
    dir.write_file_with_content(
        "Links.md",
        "# Links\n\n[Literal](A%20B.md)\n\n[[A%20B.md]]\n\n![Remote](https://127.0.0.1/test.png)\n\n```mermaid\ngraph LR\nA-->B\n```\n",
    );
    dir.write_file_with_content("Welcome.md", "# Welcome\n\n[Notes](sub/Notes.md)\n");
    dir.write_file_with_content(
        "sub/Notes.md",
        "# Notes\n\n![Map](../map.png)\n\nOriginal\n",
    );
    dir.write_file_with_content("map.png", include_bytes!("../../icons/32x32.png"));
    dir.write_file_with_content(
        "sub/Trip.md",
        "# Trip\n\n![Route][map]\n\n[map]: ../map.png\n\n![External](https://127.0.0.1/test.png)\n",
    );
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
        "movePath":move_path,
        "mobileCode":admin.test_token(Audience::Browser),
        "mobileReconnectCode":admin.test_token(Audience::Browser),
        "certificate":STANDARD.encode(admin.test_certificate())
    });
    writeln!(input, "{setup}").unwrap();
    let mut line = String::new();
    output.read_line(&mut line).unwrap();
    assert_eq!(line.trim(), "mobile");
    tauri::async_runtime::block_on(async {
        let doc = client.send(get("documents", "Conflict.md")).await.unwrap();
        let published = client
            .send(Request {
                method: "PUT".into(),
                revision: doc.revision,
                body: Some(STANDARD.encode("From Desktop")),
                ..get("documents", "Conflict.md")
            })
            .await
            .unwrap();
        assert_eq!(published.status, 204);
    });
    writeln!(input, "mobile updated").unwrap();
    line.clear();
    output.read_line(&mut line).unwrap();
    assert_eq!(line.trim(), "saved");
    assert_eq!(fs::read(dir.path("Conflict.md")).unwrap(), b"From Desktop");
    assert!(
        fs::read_to_string(dir.path("Recovered.md"))
            .unwrap()
            .contains("Mobile draft!")
    );
    if std::env::var("LEAFDOWN_TEST_OFFLINE").as_deref() == Ok("1") {
        let mobile = fs::read_to_string(dir.path("Welcome.md")).unwrap();
        assert!(mobile.contains("keep me"));
        assert!(mobile.contains("Last line"));
        assert_eq!(mobile.matches("After restart").count(), 1);
    }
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
    writeln!(input, "{}", admin.test_token(Audience::Browser)).unwrap();
    line.clear();
    output.read_line(&mut line).unwrap();
    assert_eq!(line.trim(), "pending");
    tauri::async_runtime::block_on(async {
        let doc = client.send(get("documents", move_path)).await.unwrap();
        let moved = client
            .send(Request {
                method: "POST".into(),
                destination: Some("Moved.md".into()),
                revision: doc.revision,
                ..get("documents", move_path)
            })
            .await
            .unwrap();
        assert_eq!(moved.status, 204);
    });
    dir.write_file_with_content("Pair.md.drawing.json",br#"{"format":"leafdown-drawing","version":1,"id":"s","owner":"Pair.md","frames":[],"objects":[],"assets":[]}"#);
    writeln!(input, "ready").unwrap();
    assert!(process.wait().unwrap().success());
    assert!(!dir.path(move_path).exists());
    assert_eq!(fs::read(dir.path("Moved.md")).unwrap(), b"# Move\n");
    assert_eq!(fs::read(dir.path("Pair.md")).unwrap(), b"# Pair\n");
    assert!(
        crate::document::drawing::verified(&dir.path("Pair.md"))
            .unwrap()
            .is_some()
    );
    assert_eq!(
        fs::read(dir.path("sub/Notes.md")).unwrap(),
        b"# Desktop version\n"
    );
    let saved = fs::read_to_string(dir.path("Draft.md")).unwrap();
    assert_eq!(
        saved.trim(),
        "New article\n\nFirst offline\n\nSecond offline"
    );
    shutdown();
}
