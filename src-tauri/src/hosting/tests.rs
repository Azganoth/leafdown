use crate::{mutation::files::Root, test_utils::TestDirectory, text_encoding::DocumentEncoding};

#[test]
fn transactional_publication() {
    let temp = TestDirectory::new("document-host");
    let root = Root::new(temp.path.clone()).unwrap();
    assert!(root.writable);
    let scope = root.scope().unwrap();
    let source = scope.resolve("a.md", false).unwrap();
    let created = source
        .write("text", None, Some(DocumentEncoding::UTF8))
        .unwrap();
    assert_eq!(source.read().unwrap().revision, created);
    let updated = source
        .write("next", Some(&created), Some(DocumentEncoding::UTF8))
        .unwrap();
    let target = scope.resolve("b.md", false).unwrap();
    source.organize(Some(&target), &updated).unwrap();
    let rev = target.read().unwrap().revision;
    target.organize(None, &rev).unwrap();
    assert!(!temp.path("b.md").exists());
    let folder = scope.resolve("docs", true).unwrap();
    folder.mkdir().unwrap();
    temp.write_file("docs/sub/b.md");
    let tree = scope.tree("docs", |_, _| Ok(())).unwrap();
    tree.apply(&scope, Some("archive")).unwrap();
    assert_eq!(
        fs::read(temp.path("archive/sub/b.md")).unwrap(),
        b"# Test\n"
    );
    let tree = scope.tree("archive", |_, _| Ok(())).unwrap();
    tree.apply(&scope, None).unwrap();
}

use std::{
    fs,
    net::{TcpListener, TcpStream},
    time::Duration,
};

use super::{HostError, Hosting, Settings, Status};
use reqwest::{Client, Method, StatusCode, header};

fn settings(dir: &TestDirectory) -> Settings {
    Settings {
        folder: dir.path.clone(),
        write: true,
        organize: true,
        open_label: "Open".into(),
        stop_label: "Stop".into(),
        quit_label: "Quit".into(),
    }
}

fn start(host: &Hosting, dir: &TestDirectory) -> Status {
    host.start(
        &settings(dir),
        Root::new(dir.path.clone()).unwrap(),
        0,
        || Ok(()),
    )
    .unwrap()
}

fn client() -> Client {
    Client::builder()
        .no_proxy()
        .tls_danger_accept_invalid_certs(true)
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap()
}

fn request(
    client: &Client,
    status: &Status,
    method: Method,
    path: &str,
) -> reqwest::RequestBuilder {
    client
        .request(method, format!("{}/{path}", status.url))
        .bearer_auth(status.token)
}

#[test]
fn one_listener_only_after_tray_and_shutdown_closes_connections() {
    let dir = TestDirectory::new("host-start");
    let host = Hosting::default();
    assert!(host.status().is_none());
    let addr = TcpListener::bind(("127.0.0.1", 0))
        .unwrap()
        .local_addr()
        .unwrap();
    let mut failed_address = None;
    let result = host.start_with(
        &settings(&dir),
        Root::new(dir.path.clone()).unwrap(),
        0,
        |address, roots| {
            assert!(address.ip().is_loopback());
            assert_ne!(address.port(), 0);
            assert_eq!(roots.len(), 1);
            assert!(TcpListener::bind(address).is_err());
            failed_address = Some(address);
            Err(HostError::Transport)
        },
        || panic!("no tray before transport initialization"),
    );
    assert!(matches!(result, Err(HostError::Transport)));
    assert!(TcpListener::bind(failed_address.unwrap()).is_ok());
    assert!(host.status().is_none());
    let launch = |tray: fn() -> Result<(), HostError>| {
        host.start(
            &settings(&dir),
            Root::new(dir.path.clone()).unwrap(),
            addr.port(),
            tray,
        )
    };
    assert!(matches!(
        launch(|| Err(HostError::Tray)),
        Err(HostError::Tray)
    ));
    let other = TcpListener::bind(addr).unwrap();
    assert!(matches!(launch(|| Ok(())), Err(HostError::Listener)));
    assert!(host.status().is_none());
    drop(other);
    dir.write_file("notes.md");
    let status = launch(|| Ok(())).unwrap();
    let open = TcpStream::connect(addr).unwrap();
    assert!(matches!(launch(|| Ok(())), Err(HostError::AlreadyRunning)));
    assert_eq!(status.url, host.status().unwrap().url);
    host.drain();
    assert!(matches!(
        launch(|| panic!("tray still installed")),
        Err(HostError::AlreadyRunning)
    ));
    assert!(host.finish_stop(|| {}));
    assert!(host.status().is_none());
    assert!(TcpStream::connect_timeout(&addr, Duration::from_millis(100)).is_err());
    drop(open);
    assert!(TcpListener::bind(addr).is_ok());
}

#[test]
fn authenticated_https_preserves_bytes_links_and_conditional_mutations() {
    let dir = TestDirectory::new("host-https");
    let host = Hosting::default();
    let status = start(&host, &dir);
    let http = client();
    let bytes = b"\xef\xbb\xbf# Heading\r\n![Map](../map.png)\r\n";
    let image = include_bytes!("../../icons/32x32.png");
    dir.write_file_with_content("map.png", image);
    tauri::async_runtime::block_on(async {
        let call = |method, path| request(&http, &status, method, path);
        let folder = "directories?path=docs";
        let doc = "documents?path=docs/a.md";
        let create = |path| call(Method::PUT, path).header(header::IF_NONE_MATCH, "*");
        assert_eq!(
            create(folder).send().await.unwrap().status(),
            StatusCode::CREATED
        );
        assert_eq!(
            create(doc)
                .body(bytes.as_slice())
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::CREATED
        );
        assert_eq!(
            create(doc).send().await.unwrap().status(),
            StatusCode::PRECONDITION_FAILED
        );
        let read = call(Method::GET, doc).send().await.unwrap();
        let original = read.headers()[header::ETAG].clone();
        assert_eq!(read.bytes().await.unwrap().as_ref(), bytes);
        let list = call(Method::GET, folder).send().await.unwrap();
        assert!(list.text().await.unwrap().contains("docs/a.md"));
        let asset = call(Method::GET, "assets?path=docs/../map.png")
            .send()
            .await
            .unwrap();
        assert_eq!(asset.bytes().await.unwrap().as_ref(), image);
        assert_eq!(
            call(Method::PUT, doc).send().await.unwrap().status(),
            StatusCode::PRECONDITION_REQUIRED
        );
        let updated = b"\xef\xbb\xbfupdated\r\n";
        let response = call(Method::PUT, doc)
            .header(header::IF_MATCH, &original)
            .body(updated.as_slice())
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        let revision = response.headers()[header::ETAG].clone();
        assert_eq!(
            call(Method::PUT, doc)
                .header(header::IF_MATCH, original)
                .body(bytes.as_slice())
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::PRECONDITION_FAILED
        );
        dir.write_file_with_content("occupied.md", "keep");
        assert_eq!(
            call(
                Method::POST,
                "documents?path=docs/a.md&destination=occupied.md"
            )
            .header(header::IF_MATCH, &revision)
            .send()
            .await
            .unwrap()
            .status(),
            StatusCode::PRECONDITION_FAILED
        );
        assert_eq!(fs::read(dir.path("occupied.md")).unwrap(), b"keep");
        assert_eq!(fs::read(dir.path("docs/a.md")).unwrap(), updated);
        assert_eq!(
            call(Method::POST, "documents?path=docs/a.md&destination=b.md")
                .header(header::IF_MATCH, revision)
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::NO_CONTENT
        );
        assert_eq!(
            call(Method::PUT, "documents?path=occupied.md")
                .header(header::IF_MATCH, "\"wrong\"")
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::PRECONDITION_FAILED
        );
        assert_eq!(fs::read(dir.path("b.md")).unwrap(), updated);
        assert_eq!(fs::read(dir.path("occupied.md")).unwrap(), b"keep");
        for path in ["documents?path=b.md", folder] {
            let read = call(Method::GET, path).send().await.unwrap();
            let tag = read.headers()[header::ETAG].clone();
            assert_eq!(
                call(Method::DELETE, path)
                    .header(header::IF_MATCH, tag)
                    .send()
                    .await
                    .unwrap()
                    .status(),
                StatusCode::NO_CONTENT
            );
        }
        assert!(!dir.path("docs").exists());
    });
    host.shutdown();
}

#[test]
fn rejects_unauthenticated_and_escaping_requests_without_disclosing_names() {
    let base = TestDirectory::new("host-denied");
    let dir = TestDirectory::new("host-private");
    let outside = base.write_file("outside.md");
    let inside = dir.write_file("inside.md");
    fs::hard_link(&outside, dir.path("alias.md")).unwrap();
    let host = Hosting::default();
    let mut config = settings(&dir);
    config.write = false;
    config.organize = false;
    let status = host
        .start(&config, Root::new(dir.path.clone()).unwrap(), 0, || Ok(()))
        .unwrap();
    let http = client();
    tauri::async_runtime::block_on(async {
        for (method, path) in [
            (Method::GET, "directories"),
            (Method::GET, "documents?path=inside.md"),
            (Method::PUT, "documents?path=inside.md"),
            (Method::GET, "assets?path=map.png"),
        ] {
            let response = http
                .request(method, format!("{}/{path}", status.url))
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
            assert!(response.bytes().await.unwrap().is_empty());
        }
        for path in [
            "documents?path=../outside.md",
            "documents?path=C%3A%5Cfoo.md",
            "documents?path=alias.md",
            "documents?path=..%2Foutside.md",
            "documents?path=/outside.md",
            "assets?path=../icon.png",
            "directories?path=.git",
        ] {
            let response = request(&http, &status, Method::GET, path)
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::FORBIDDEN, "{path}");
            assert!(response.bytes().await.unwrap().is_empty());
        }
        for method in [Method::PUT, Method::DELETE] {
            assert_eq!(
                request(&http, &status, method, "documents?path=inside.md")
                    .send()
                    .await
                    .unwrap()
                    .status(),
                StatusCode::FORBIDDEN
            );
        }
        assert_eq!(
            request(&http, &status, Method::GET, "directories")
                .header(header::ORIGIN, "https://elsewhere.example")
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
    });
    host.shutdown();
    assert_eq!(fs::read(inside).unwrap(), b"# Test\n");
    assert_eq!(fs::read(outside).unwrap(), b"# Test\n");
}

#[test]
fn service_edit_races_native_move_and_confirmed_copy() {
    use crate::{
        document::{copy::write_copy, drawing, fingerprint_bytes},
        folder::duplicate,
        revision_history::History,
    };
    use std::{sync::Barrier, thread};

    let dir = TestDirectory::new("host-race");
    let local = TestDirectory::new("host-history");
    let history = History::new(Some(local.path("history")));
    let host = Hosting::default();
    let status = start(&host, &dir);
    let http = client();
    let path = dir.write_file_with_content("notes.md", "base");
    let archive = dir.create_directory("archive");
    let race = |native: &mut dyn FnMut()| {
        let endpoint = "documents?path=notes.md";
        let read = tauri::async_runtime::block_on(async {
            request(&http, &status, Method::GET, endpoint).send().await
        })
        .unwrap();
        let etag = read.headers()[header::ETAG].clone();
        let edit = request(&http, &status, Method::PUT, endpoint)
            .header(header::IF_MATCH, etag)
            .body("remote");
        let barrier = Barrier::new(2);
        thread::scope(|scope| {
            let other = scope.spawn(|| {
                barrier.wait();
                tauri::async_runtime::block_on(async { edit.send().await })
                    .unwrap()
                    .status()
            });
            barrier.wait();
            native();
            other.join().unwrap()
        })
    };
    let mut copied = false;
    let result = race(&mut || {
        let request = serde_json::from_value(serde_json::json!({
            "path":path,"content":"snapshot","encoding":{"name":"UTF-8","bom":false},
            "confirmation":{"path":path,"fingerprint":fingerprint_bytes(b"base")}
        }))
        .unwrap();
        copied = write_copy(&history, &Default::default(), &Default::default(), request).is_ok();
    });
    assert!(matches!(
        (copied, result),
        (true, StatusCode::PRECONDITION_FAILED) | (false, StatusCode::NO_CONTENT)
    ));
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        if copied { "snapshot" } else { "remote" }
    );

    let companion = br#"{"format":"leafdown-drawing","version":1,"id":"s","owner":"notes.md","frames":[],"objects":[],"assets":[]}"#;
    dir.write_file_with_content("notes.md.drawing.json", companion);
    let before = fs::read(&path).unwrap();
    let result = race(&mut || {
        let request = serde_json::from_value(serde_json::json!({
            "folderPath":dir.path,"path":path,"directory":false,"ignoredDirectories":[],
            "mode":"move","destination":{"parent":archive,"protectedPaths":[]}
        }))
        .unwrap();
        assert!(matches!(
            duplicate::transfer_for_test(request, history.clone(), |_, _, _| true),
            Ok(duplicate::Outcome::Moved { .. })
        ));
    });
    assert!(!result.is_success());
    assert!(!path.exists() && !drawing::sibling(&path).exists());
    let moved = archive.join("notes.md");
    assert_eq!(fs::read(&moved).unwrap(), before);
    assert_eq!(drawing::verified(&moved).unwrap().unwrap(), companion);
    host.shutdown();
}

#[test]
fn directory_revision_protects_hidden_descendants_and_conflicts_rollback_the_tree() {
    let dir = TestDirectory::new("host-tree");
    dir.write_file("book/a.md");
    let hidden = dir.write_file_with_content("book/.notes.md", "old");
    let root = Root::new(dir.path.clone()).unwrap();
    let scope = root.scope().unwrap();
    let tree = scope.tree("book", |_, _| Ok(())).unwrap();
    fs::write(&hidden, "new").unwrap();
    assert!(tree.apply(&scope, Some("archive")).is_err());
    assert!(!dir.path("archive").exists());
    assert_eq!(fs::read(hidden).unwrap(), b"new");
    let tree = scope.tree("book", |_, _| Ok(())).unwrap();
    dir.write_file("book/new.md");
    let paths: Vec<_> = tree.children().collect();
    assert_eq!(paths, vec![("book/.notes.md", false), ("book/a.md", false)]);
    assert_ne!(
        tree.revision(),
        scope.tree("book", |_, _| Ok(())).unwrap().revision()
    );
    assert!(tree.apply(&scope, None).is_err());
    assert_eq!(fs::read(dir.path("book/a.md")).unwrap(), b"# Test\n");
    dir.write_file("book/.git/config");
    assert!(scope.tree("book", |_, _| Ok(())).is_err());
}

#[test]
fn shutdown_drains_accepted_publication_before_dropping_security() {
    use super::server::Bound;
    use axum::{Router, routing::get};
    use std::sync::{Arc, mpsc};
    let dir = TestDirectory::new("host-drain");
    let root = Root::new(dir.path.clone()).unwrap();
    let bound = Bound::bind(0).unwrap();
    let address = bound.address;
    let security = super::HostingSecurity::default()
        .start(
            address,
            vec![super::development::SharedRoot {
                id: root.host_id(),
                name: "test".into(),
                write: true,
                organize: false,
            }],
        )
        .unwrap();
    let policy = Arc::downgrade(&security.grant);
    let (accepted, ready) = mpsc::channel();
    let (resume, wait) = mpsc::channel();
    let gate = Arc::new(std::sync::Mutex::new(wait));
    let root = Arc::new(root);
    let router = Router::new().route(
        "/",
        get(move || async move {
            tokio::task::spawn_blocking(move || {
                accepted.send(()).unwrap();
                gate.lock().unwrap().recv().unwrap();
                assert!(policy.upgrade().is_some());
                root.scope()
                    .unwrap()
                    .resolve("saved.md", false)
                    .unwrap()
                    .write("saved", None, None)
                    .unwrap();
            })
            .await
            .unwrap();
        }),
    );
    let server = bound.serve(router, security.acceptor()).unwrap();
    let client_thread = std::thread::spawn(move || {
        let _ = tauri::async_runtime::block_on(async {
            client().get(format!("https://{address}/")).send().await
        });
    });
    ready.recv_timeout(Duration::from_secs(5)).unwrap();
    let stop = std::thread::spawn(move || {
        server.shutdown();
        drop(security);
    });
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    while TcpStream::connect_timeout(&address, Duration::from_millis(50)).is_ok() {
        assert!(std::time::Instant::now() < deadline);
        std::thread::yield_now();
    }
    assert!(!stop.is_finished());
    resume.send(()).unwrap();
    stop.join().unwrap();
    client_thread.join().unwrap();
    assert_eq!(fs::read(dir.path("saved.md")).unwrap(), b"saved");
}

#[test]
fn desktop_copy_holds_publication_until_the_complete_directory_is_visible() {
    use std::{sync::mpsc, thread};

    use crate::{folder::duplicate, revision_history::History};

    let dir = TestDirectory::new("host-copy");
    let local = TestDirectory::new("host-history");
    let history = History::new(Some(local.path("history")));
    let source = dir.create_directory("book");
    dir.write_file("book/a.md");
    dir.create_directory("book/sub");
    let target = dir.create_directory("copies");
    let host = Hosting::default();
    let status = start(&host, &dir);
    let http = client();
    let response = tauri::async_runtime::block_on(async {
        request(&http, &status, Method::GET, "documents?path=book/a.md")
            .send()
            .await
            .unwrap()
    });
    let edit = request(
        &http,
        &status,
        Method::POST,
        "documents?path=book/a.md&destination=book/sub/a.md",
    )
    .header(header::IF_MATCH, &response.headers()[header::ETAG]);
    let transfer = serde_json::from_value(serde_json::json!({
        "folderPath":dir.path,"path":source,"directory":true,"ignoredDirectories":[],
        "mode":"include","destination":{"parent":target,"protectedPaths":[]}
    }))
    .unwrap();
    let (ready, staged) = mpsc::channel();
    let (finish, published) = mpsc::channel();
    let copy = thread::spawn(move || {
        duplicate::transfer_for_test(transfer, history, |path, _, files| {
            if path == source && files == 1 {
                ready.send(()).unwrap();
                published.recv_timeout(Duration::from_secs(5)).unwrap();
            }
            true
        })
    });
    staged.recv_timeout(Duration::from_secs(5)).unwrap();
    let (send, result) = mpsc::channel();
    let remote = thread::spawn(move || {
        send.send(tauri::async_runtime::block_on(async {
            edit.send().await.unwrap().status()
        }))
        .unwrap();
    });
    assert!(matches!(
        result.recv_timeout(Duration::from_millis(250)),
        Err(mpsc::RecvTimeoutError::Timeout)
    ));
    finish.send(()).unwrap();
    assert!(matches!(
        copy.join().unwrap(),
        Ok(duplicate::Outcome::Copied { .. })
    ));
    remote.join().unwrap();
    assert_eq!(result.recv().unwrap(), StatusCode::NO_CONTENT);
    assert!(dir.path("copies/book/a.md").exists());
    assert!(!dir.path("copies/book/sub/a.md").exists());
    assert!(!dir.path("book/a.md").exists());
    assert!(dir.path("book/sub/a.md").exists());
    host.shutdown();
}
