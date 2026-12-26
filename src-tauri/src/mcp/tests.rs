use std::{
    fs,
    path::Path,
    sync::{Barrier, mpsc},
    thread,
};

use serde_json::{Value, json};

use super::{Error, Server, local_setup, serve};
use crate::{
    document::{self, drawing},
    folder, mutation,
    revision_history::{CaptureOptions, History},
    test_utils::{TestDirectory, create_directory_symlink, create_file_symlink},
    text_encoding::DocumentEncoding,
};

fn server(root: &Path, flags: &[&str]) -> Server {
    Server::new(std::iter::once(root.as_os_str().to_owned()).chain(flags.iter().map(Into::into)))
        .unwrap()
}

fn read(server: &Server, path: &str) -> Value {
    server.call("read", &json!({"path":path})).unwrap()
}

impl Server {
    fn call(&self, name: &str, args: &Value) -> super::Result<Value> {
        self.session().call(name, args)
    }
}

#[test]
fn setup_reports_native_capabilities_for_a_folder_and_rejects_invalid_roots() {
    let root = TestDirectory::new("mcp setup notes");
    let folder = root.path.to_str().unwrap().to_owned();
    let config = local_setup(folder).unwrap();
    assert_eq!(
        Path::new(&config.executable),
        std::env::current_exe().unwrap()
    );
    assert_eq!(config.writable, server(&root.path, &[]).root.writable);

    assert!(matches!(
        local_setup("missing relative folder".into()),
        Err(super::SetupError::InvalidFolder)
    ));
}

#[test]
fn handshake_precedes_tool_calls_and_only_configured_grants_are_advertised() {
    let root = TestDirectory::new("mcp-stdio");
    let server = server(&root.path, &[]);
    let mut output = Vec::new();
    let input = br#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}
{"jsonrpc":"2.0","id":"a","method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"tests","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"create","arguments":{"path":"a.md","content":"private"}}}
{"jsonrpc":"2.0","id":4,"method":"ping"}
"#;
    serve(&server, &input[..], &mut output).unwrap();
    let text = String::from_utf8(output).unwrap();
    assert!(!text.contains("private") && !text.contains("mcp-stdio"));
    let replies: Vec<Value> = text
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(replies.len(), 5);
    assert_eq!(replies[0]["error"]["code"], -32600);
    assert_eq!(replies[1]["id"], "a");
    assert_eq!(replies[1]["result"]["capabilities"], json!({"tools":{}}));
    let names: Vec<_> = replies[2]["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["list", "search", "read"]);
    assert_eq!(replies[3]["result"]["isError"], true);
    assert_eq!(replies[4]["result"], json!({}));
    assert!(!root.path("a.md").exists());
}

#[test]
fn grants_are_independent_and_organization_only_copies_saved_plain_markdown() {
    let root = TestDirectory::new("mcp-grants");
    let create = server(&root.path, &["--create"]);
    let org = server(&root.path, &["--organize"]);
    let source = json!({"path":"a.md","content":"[link](next.md)\r\n"});
    let created = create.call("create", &source).unwrap();
    assert_eq!(create.call("create", &source), Err(Error::Conflict));
    let revision = &created["revision"];
    let copy = json!({"path":"a.md","destination":"notes/b.md","revision":revision});
    let update = json!({"path":"a.md","content":"changed","revision":revision});
    assert_eq!(create.call("copy", &copy), Err(Error::Denied));
    assert_eq!(org.call("create", &source), Err(Error::Denied));
    for s in [&create, &org] {
        assert_eq!(s.call("update", &update), Err(Error::Denied));
    }
    let all = server(&root.path, &["--create", "--organize", "--update"]);
    for name in [
        "delete",
        "rename",
        "move",
        "clipboard",
        "shell",
        "open",
        "trash",
        "rewrite_links",
    ] {
        assert_eq!(all.call(name, &source), Err(Error::Denied));
    }
    org.call("create_folder", &json!({"path":"notes"})).unwrap();
    org.call("copy", &copy).unwrap();
    assert_eq!(org.call("copy", &copy), Err(Error::Conflict));
    assert_eq!(
        fs::read(root.path("notes/b.md")).unwrap(),
        b"[link](next.md)\r\n"
    );
    assert_ne!(*revision, read(&org, "notes/b.md")["revision"]);
    all.call("update", &update).unwrap();
    assert_eq!(all.call("update", &update), Err(Error::Conflict));
    assert_eq!(org.call("copy", &copy), Err(Error::Conflict));
    assert_eq!(read(&org, "a.md")["content"], "changed");
    assert!(!root.path("a.md.drawing.json").exists());
}

#[test]
fn confinement_applies_to_discovery_direct_access_and_both_ends_of_copies() {
    let root = TestDirectory::new("mcp-root");
    let outside = TestDirectory::new("mcp-private");
    let private = outside.write_file("secret.md");
    root.write_file("folder/note.MD");
    root.write_file("folder/private.txt");
    root.write_file(".git/secret.md");
    fs::hard_link(&private, root.path("alias.md")).unwrap();
    let _ = create_directory_symlink(&outside.path, &root.path("redirect"));
    let _ = create_file_symlink(&private, &root.path("link.md"));
    let s = server(&root.path, &["--create", "--organize", "--update"]);
    let list = s.call("list", &json!({"path":""})).unwrap();
    assert_eq!(list["entries"], json!([{"path":"folder","kind":"folder"}]));
    let search = s
        .call("search", &json!({"path":"","query":"Test"}))
        .unwrap();
    assert_eq!(
        search["entries"],
        json!([{"path":"folder/note.MD","kind":"document"}])
    );
    let rev = &read(&s, "folder/note.MD")["revision"];
    for path in [
        "../secret.md",
        "a/../../b.md",
        "/a.md",
        "C:/a.md",
        r"\\host\share\a.md",
        r"folder\bad.md",
        "alias.md",
        "link.md",
        "redirect/secret.md",
        ".GIT/secret.md",
        "folder/private.txt",
        "a.md:stream.md",
        "NUL.md",
        "folder/./note.MD",
        "folder/note.MD.",
    ] {
        assert!(s.call("read", &json!({"path":path})).is_err(), "{path}");
        assert!(
            s.call("update", &json!({"path":path,"content":"x","revision":rev}))
                .is_err(),
            "{path}"
        );
        assert!(
            s.call(
                "copy",
                &json!({"path":path,"destination":"bad.md","revision":rev})
            )
            .is_err(),
            "{path}"
        );
        if path != "link.md" || root.path("link.md").is_symlink() {
            assert!(
                s.call(
                    "copy",
                    &json!({"path":"folder/note.MD","destination":path,"revision":rev})
                )
                .is_err(),
                "{path}"
            );
        }
    }
    assert!(
        s.call("create", &json!({"path":"redirect/bad.md","content":"x"}))
            .is_err()
    );
    assert!(s.call("create_folder", &json!({"path":"../bad"})).is_err());
    assert!(!outside.path("bad.md").exists());
    assert_eq!(fs::read(private).unwrap(), b"# Test\n");
    assert!(Server::new([root.path("redirect").into_os_string()].into_iter()).is_err());
}

#[test]
fn search_budgets_failed_decodes_and_skips_companion_reads() {
    let root = TestDirectory::new("mcp-search-budget");
    let server = server(&root.path, &[]);
    root.write_file_with_content("one.md", [0xff; 4]);
    root.write_file_with_content("two.md", [0xff; 4]);
    let result = super::discover(&server.session(), "", Some("ok"), 7).unwrap();
    assert_eq!(result["truncated"], true);
    assert_eq!(result["skipped"], 1);
    root.write_file_with_content("notes/file.md", "ok");
    root.create_directory("notes/file.md.drawing.json");
    let result = super::discover(&server.session(), "notes", Some("ok"), 2).unwrap();
    assert_eq!(result["truncated"], false);
    assert_eq!(
        result["entries"],
        json!([{"path":"notes/file.md","kind":"document"}])
    );
}

#[test]
fn revisions_cover_encoding_companion_and_existing_file_identity() {
    let root = TestDirectory::new("mcp-revisions");
    let path = root.write_file_with_content("a.md", b"\xff\xfea\0");
    let s = server(&root.path, &["--create", "--update", "--organize"]);
    let old = read(&s, "a.md");
    let update = |revision: &Value| {
        s.call(
            "update",
            &json!({"path":"a.md","content":"b","revision":revision}),
        )
    };
    assert_eq!(
        s.call("update", &json!({"path":"a.md","content":"x"})),
        Err(Error::InvalidArguments)
    );
    update(&old["revision"]).unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"\xff\xfeb\0");
    let base = read(&s, "a.md");
    fs::rename(&path, root.path("old.md")).unwrap();
    fs::copy(root.path("old.md"), &path).unwrap();
    assert_eq!(update(&base["revision"]), Err(Error::Conflict));
    let plain = read(&s, "a.md");
    fs::write(drawing::sibling(&path), b"reserved").unwrap();
    let paired = read(&s, "a.md");
    assert_ne!(plain["revision"], paired["revision"]);
    assert!(update(&plain["revision"]).is_err());
    assert!(update(&paired["revision"]).is_err());
    assert!(
        s.call(
            "copy",
            &json!({"path":"a.md","destination":"b.md","revision":paired["revision"]})
        )
        .is_err()
    );
    assert!(!root.path("b.md").exists());
    assert_eq!(fs::read(drawing::sibling(&path)).unwrap(), b"reserved");
    assert_eq!(fs::read(&path).unwrap(), b"\xff\xfeb\0");
}

#[test]
fn changed_roots_and_unsupported_volumes_do_not_inherit_grants() {
    let root = TestDirectory::new("mcp-replaced");
    let folder = root.create_directory("notes");
    let mut s = server(&folder, &["--create"]);
    fs::rename(&folder, root.path("before")).unwrap();
    root.write_file("notes/a.md");
    assert_eq!(s.call("read", &json!({"path":"a.md"})), Err(Error::Denied));
    s.root.writable = false;
    assert_eq!(
        s.call("create", &json!({"path":"b.md","content":"new"})),
        Err(Error::Denied)
    );
}

#[test]
fn desktop_directory_rename_serializes_with_an_assistant_update() {
    let root = TestDirectory::new("mcp-rename");
    root.write_file("notes/a.md");
    let s = server(&root.path, &["--update"]);
    let rev = read(&s, "notes/a.md")["revision"].clone();
    let (send, recv) = mpsc::channel();
    let guard = mutation::acquire().unwrap();
    let update = thread::spawn(move || {
        send.send(()).unwrap();
        s.call(
            "update",
            &json!({"path":"notes/a.md","content":"new","revision":rev}),
        )
    });
    recv.recv().unwrap();
    folder::rename_entry_with_history(
        &History::new(Some(root.path("history"))),
        root.path.to_str().unwrap(),
        root.path("notes").to_str().unwrap(),
        "moved",
        true,
        &Default::default(),
        &Default::default(),
    )
    .unwrap();
    drop(guard);
    assert!(update.join().unwrap().is_err());
    assert_eq!(fs::read(root.path("moved/a.md")).unwrap(), b"# Test\n");
}

#[test]
fn desktop_overwrite_requires_the_latest_assistant_version_and_can_race_search() {
    let root = TestDirectory::new("mcp-confirm");
    let path = root.write_file_with_content("a.md", "base note");
    let opened = document::read_markdown_file(&path, None).unwrap();
    let server = server(&root.path, &["--update"]);
    let history = History::new(Some(root.path("history")));
    let save = |expected: String, overwrite| {
        tauri::async_runtime::block_on(document::save_with_history(
            history.clone(),
            path.to_str().unwrap().into(),
            "draft note".into(),
            DocumentEncoding::UTF8,
            Some(opened.metadata),
            Some(overwrite),
            Some(CaptureOptions {
                expected_fingerprint: Some(expected),
                ..Default::default()
            }),
        ))
    };
    let mut expected = opened.fingerprint;
    for (content, overwrite) in [("first note", false), ("later note", true)] {
        let revision = &read(&server, "a.md")["revision"];
        server
            .call(
                "update",
                &json!({"path":"a.md","revision":revision,"content":content}),
            )
            .unwrap();
        let error = save(expected, overwrite).unwrap_err();
        let document::SaveMarkdownFileError::ExternalModification {
            current_fingerprint: Some(observed),
            ..
        } = error
        else {
            panic!("expected a new conflict, got {error:?}");
        };
        assert_eq!(fs::read_to_string(&path).unwrap(), content);
        expected = observed;
    }
    let barrier = Barrier::new(2);
    thread::scope(|threads| {
        let search = threads.spawn(|| {
            barrier.wait();
            server
                .call("search", &json!({"path":"","query":"note"}))
                .unwrap()
        });
        barrier.wait();
        save(expected, true).unwrap();
        assert_eq!(
            search.join().unwrap()["entries"],
            json!([{"path":"a.md","kind":"document"}])
        );
    });
    assert_eq!(read(&server, "a.md")["content"], "draft note");
}

#[test]
fn an_independent_writer_blocks_the_update_and_saved_bytes_stay_intact() {
    let root = TestDirectory::new("mcp-open");
    let path = root.write_file("a.md");
    let s = server(&root.path, &["--update"]);
    let rev = read(&s, "a.md")["revision"].clone();
    let writer = fs::OpenOptions::new().write(true).open(&path).unwrap();
    let args = json!({"path":"a.md","content":"other","revision":rev});
    assert!(s.call("update", &args).is_err());
    drop(writer);
    assert_eq!(fs::read(&path).unwrap(), b"# Test\n");
    s.call("update", &args).unwrap();
    assert_eq!(
        document::read_markdown_file(&path, None).unwrap().content,
        "other"
    );
}
