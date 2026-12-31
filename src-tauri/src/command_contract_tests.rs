use std::{fs, path::Path};

use serde_json::Value;

use crate::{
    document, export, folder, image, link, remote_image,
    revision_history::History,
    test_utils::{TestDirectory, canonical_path_string, pathdiff},
    text_encoding::{DocumentEncoding, TextEncoding},
};

#[test]
fn tab_transfer_preserves_the_document_and_view_in_its_native_contract() {
    use crate::window_tab_transfer::{ReceivedTab, TabTransfer};

    let packet = serde_json::json!({
        "document": {
            "status": "untitled",
            "id": "untitled:1",
            "isDirty": true,
            "content": "Draft"
        },
        "viewState": { "anchor": 2, "head": 3, "focused": true }
    });
    let tab: TabTransfer = serde_json::from_value(packet.clone()).unwrap();
    assert_eq!(
        serialized(ReceivedTab::Transferred { tab }),
        serde_json::json!({ "kind": "transferred", "tab": packet })
    );
}

#[test]
#[cfg(windows)]
fn connected_transport_contract() {
    use crate::connected::{Connection, Failure, Request};
    let mut update = serde_json::json!({"kind":"documents","path":"one.md","method":"PUT","operation":uuid::Uuid::new_v4(),"assets":"W10="});
    assert!(serde_json::from_value::<Request>(update.clone()).is_ok());
    update["operation"] = serde_json::json!("invalid");
    assert!(serde_json::from_value::<Request>(update).is_err());
    let _: Connection =
        serde_json::from_value(serde_json::json!({"url":"https://example.test","token":"example"}))
            .unwrap();
    let _: Request = serde_json::from_value(
        serde_json::json!({"kind":"documents","path":"one.md","method":"GET"}),
    )
    .unwrap();
    assert_eq!(
        serialized(Failure::TooLarge),
        serde_json::json!({"kind":"tooLarge"})
    );
}

#[test]
fn save_as_cannot_recreate_a_target_removed_during_confirmation() {
    let root = TestDirectory::new("save-as-confirmation");
    let path = root.write_file("target.md");
    let history = History::new(Some(root.path("history")));
    let save = |expected_fingerprint| {
        tauri::async_runtime::block_on(document::save_with_history(
            history.clone(),
            path_string(&path),
            "draft".into(),
            DocumentEncoding::UTF8,
            None,
            None,
            Some(crate::revision_history::CaptureOptions {
                new_lineage: true,
                expected_fingerprint,
                ..Default::default()
            }),
        ))
    };
    let error = serialized(save(None).unwrap_err());
    let observed = json_string(&error, "currentFingerprint").to_owned();
    fs::rename(&path, root.path("moved.md")).unwrap();
    assert_eq!(
        serialized(save(Some(observed)).unwrap_err())["kind"],
        "missingFile"
    );
    assert!(!path.exists());
    save(None).unwrap();
    assert_eq!(fs::read_to_string(path).unwrap(), "draft");
}

#[test]
fn saves_check_bytes_even_with_matching_metadata_and_after_confirmation() {
    let root = TestDirectory::new("save-revision");
    let path = root.write_file_with_content("note.md", "base");
    let history = History::new(Some(root.path("history")));
    let save = |expected: &str, overwrite| {
        let capture = serde_json::from_value(serde_json::json!({
            "expectedFingerprint": document::fingerprint_bytes(expected.as_bytes())
        }))
        .unwrap();
        tauri::async_runtime::block_on(document::save_with_history(
            history.clone(),
            path_string(&path),
            "draft".into(),
            DocumentEncoding::UTF8,
            Some(document::read_markdown_file_metadata(&path).unwrap()),
            Some(overwrite),
            Some(capture),
        ))
    };
    for (old, new, overwrite) in [("base", "next", false), ("next", "last", true)] {
        fs::write(&path, new).unwrap();
        let error = serialized(save(old, overwrite).unwrap_err());
        assert_eq!(error["kind"], "externalModification");
        assert_eq!(
            error["currentFingerprint"],
            document::fingerprint_bytes(new.as_bytes())
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), new);
    }
    save("last", true).unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "draft");
}

#[cfg(windows)]
#[test]
fn local_assistant_setup_serializes_native_capabilities_and_safe_errors() {
    use crate::mcp::{SetupError, local_setup};

    let folder = TestDirectory::new("assistant setup");
    let setup = serialized(local_setup(folder.path.to_str().unwrap().to_owned()).unwrap());
    assert!(std::path::Path::new(setup["executable"].as_str().unwrap()).is_absolute());
    assert!(setup["writable"].is_boolean());
    assert_eq!(setup.as_object().unwrap().len(), 2);
    assert_eq!(
        serialized(SetupError::InvalidFolder),
        serde_json::json!({"kind":"invalidFolder"})
    );
    assert_eq!(
        serialized(SetupError::Unavailable),
        serde_json::json!({"kind":"unavailable"})
    );
}

#[cfg(windows)]
#[test]
fn hosting_grants_require_explicit_permissions_and_return_safe_error_tags() {
    use crate::hosting_security::{AdminError, GrantRequest, PairingAction};

    let mut request = serde_json::json!({
        "host": uuid::Uuid::new_v4(),
        "root": uuid::Uuid::new_v4(),
        "name": "Personal browser",
        "client": "browser",
        "permissions": {"read":true, "write":false, "moveEntries":true, "delete":false},
    });
    assert_eq!(
        serialized(serde_json::from_value::<GrantRequest>(request.clone()).unwrap()),
        request
    );
    let mut approval = serde_json::json!({
        "kind":"approve", "request":uuid::Uuid::new_v4(), "permissions":request["permissions"]
    });
    assert_eq!(
        serialized(serde_json::from_value::<PairingAction>(approval.clone()).unwrap()),
        approval
    );
    approval["kind"] = "remember".into();
    assert!(serde_json::from_value::<PairingAction>(approval.clone()).is_err());
    approval["name"] = "Reading tablet".into();
    assert_eq!(
        serialized(serde_json::from_value::<PairingAction>(approval.clone()).unwrap()),
        approval
    );
    approval["root"] = request["root"].clone();
    assert!(serde_json::from_value::<PairingAction>(approval).is_err());
    assert_eq!(
        serialized(AdminError::PairingChanged),
        serde_json::json!({"kind":"pairingChanged"})
    );
    request["permissions"]["organize"] = true.into();
    assert!(serde_json::from_value::<GrantRequest>(request).is_err());
    assert_eq!(
        serialized(AdminError::HostChanged),
        serde_json::json!({"kind":"hostChanged"})
    );
}

#[cfg(windows)]
#[test]
fn hosting_uses_desktop_only_settings_and_stable_errors() {
    use crate::hosting::{HostError, Settings};
    let mut settings = serde_json::json!({"folder":"C:/Notes", "write":false, "organize":false,
        "stopLabel":"Stop", "openLabel":"Open", "quitLabel":"Quit"});
    assert!(serde_json::from_value::<Settings>(settings.clone()).is_ok());
    settings["bindAddress"] = "0.0.0.0".into();
    assert!(serde_json::from_value::<Settings>(settings).is_err());
    assert_eq!(
        serialized(HostError::InvalidRoot),
        serde_json::json!({"kind":"invalidRoot"})
    );
}

#[cfg(windows)]
#[test]
fn easy_hosting_requires_explicit_consent_and_fixed_configuration_identifiers() {
    use crate::hosting::{
        HostError, Settings,
        easy::{Action, Error},
    };

    let id = uuid::Uuid::new_v4();
    let mut action = serde_json::json!({
        "kind":"prepare", "folder":"C:/Notes", "endpoint":{"adapter":id, "address":"192.168.0.2", "port":8443},
        "publishAddress":true
    });
    assert!(serde_json::from_value::<Action>(action.clone()).is_err());
    action["acceptTerms"] = true.into();
    assert!(serde_json::from_value::<Action>(action.clone()).is_ok());
    for key in [
        "apiUrl",
        "configDir",
        "hostname",
        "key",
        "executable",
        "caCert",
    ] {
        let mut injection = action.clone();
        injection[key] = "attacker".into();
        assert!(serde_json::from_value::<Action>(injection).is_err());
    }
    assert!(
        serde_json::from_value::<Action>(serde_json::json!({"kind":"retire","configuration":id}))
            .is_err()
    );
    let mut settings = serde_json::json!({"folder":"C:/Notes","write":false,"organize":false,
        "openLabel":"Open","stopLabel":"Stop","quitLabel":"Quit","easyConfiguration":id});
    assert!(serde_json::from_value::<Settings>(settings.clone()).is_ok());
    settings["easyConfiguration"] = "../other".into();
    assert!(serde_json::from_value::<Settings>(settings).is_err());
    assert_eq!(
        serialized(HostError::Easy {
            reason: Error::AddressChanged
        }),
        serde_json::json!({"kind":"easy","reason":{"kind":"addressChanged"}})
    );
}

#[cfg(windows)]
#[test]
fn clipboard_actions_and_file_intent_use_the_navigator_contract() {
    use folder::clipboard::{Action, Files};

    let write = serde_json::json!({"kind":"write","folderPath":"C:/Notes","paths":["C:/Notes/a.md"],"cut":true});
    assert!(matches!(
        serde_json::from_value::<Action>(write),
        Ok(Action::Write { cut: true, .. })
    ));
    let result = serialized(Files {
        sequence: 42,
        paths: vec!["C:/Notes/a.md".into()],
        cut: true,
        own: true,
    });
    assert_eq!(
        result,
        serde_json::json!({"paths":["C:/Notes/a.md"],"sequence":42,"cut":true,"own":true})
    );
    let finish = serde_json::json!({"kind":"finish","sequence":42,"completed":["C:/Notes/a.md"]});
    assert!(matches!(
        serde_json::from_value::<Action>(finish),
        Ok(Action::Finish { sequence: 42, .. })
    ));
}

#[test]
fn named_folder_boundary_uses_camel_case_payloads_and_stable_error_tags() {
    use crate::kept_session::{
        KeptSessionError,
        named_folders::{NamedFolderChanges, NamedFolderSelection},
    };

    let changes = serde_json::from_value::<NamedFolderChanges>(serde_json::json!({
        "name": "Studies", "path": "C:/Moved", "remove": false,
        "expectedRevision": 7
    }));
    assert!(changes.is_ok());
    assert_eq!(
        serde_json::to_value(KeptSessionError::FileUnavailable).unwrap(),
        serde_json::json!({"kind":"fileUnavailable"})
    );
    assert_eq!(
        serde_json::to_value(KeptSessionError::ContextBusy).unwrap(),
        serde_json::json!({ "kind": "contextBusy" })
    );
    assert_eq!(
        serde_json::to_value(NamedFolderSelection::Focused).unwrap(),
        serde_json::json!({ "kind": "focused" })
    );
    assert_eq!(
        serde_json::to_value(KeptSessionError::FolderWindowUnavailable).unwrap(),
        serde_json::json!({ "kind": "folderWindowUnavailable" })
    );
    assert_eq!(
        serde_json::to_value(KeptSessionError::DuplicateBookmark).unwrap(),
        serde_json::json!({ "kind": "duplicateBookmark" })
    );
    assert_eq!(
        serde_json::to_value(KeptSessionError::FolderUnavailable {
            path: "C:/Missing".into(),
            message: "Not found".into()
        })
        .unwrap(),
        serde_json::json!({ "kind": "folderUnavailable", "path": "C:/Missing", "message": "Not found" })
    );
}

#[test]
fn a_shallow_folder_scan_returns_children_without_reading_subfolders() {
    let root = TestDirectory::new("command-shallow-scan");
    root.write_file("current.md");
    root.write_file("nested/other.md");
    let result = tauri::async_runtime::block_on(folder::scan_markdown_folder(
        path_string(&root.path),
        None,
        None,
        Some(true),
    ))
    .expect("read immediate children");
    let result = serialized(result);
    let children = result["tree"]["children"].as_array().unwrap();
    assert_eq!(children.len(), 2);
    assert_eq!(children[0]["name"], "nested");
    assert!(children[0]["children"].as_array().unwrap().is_empty());
    assert_eq!(children[1]["name"], "current.md");
}

#[test]
fn saves_scans_and_opens_markdown_documents_through_command_functions() {
    let root = TestDirectory::new("command-contract-flow");
    root.create_directory("docs");
    let document_path = root.path("docs/article.md");
    let document_path_string = path_string(document_path.as_path());
    let document_parent_path_string = path_string(root.path("docs").as_path());
    let root_path_string = path_string(root.path.as_path());

    let save_result = tauri::async_runtime::block_on(document::save_with_history(
        History::new(Some(root.path("history"))),
        document_path_string.clone(),
        "# Saved\n".to_owned(),
        DocumentEncoding {
            name: TextEncoding::Utf16Le,
            bom: true,
        },
        None,
        None,
        None,
    ))
    .expect("command should save Markdown");
    let save_value = serialized(save_result);
    assert_eq!(save_value["historyWarning"], false);

    assert_eq!(json_string(&save_value, "path"), document_path_string);
    assert_eq!(
        json_string(&save_value, "parentFolderPath"),
        document_parent_path_string
    );
    assert_eq!(
        save_value["metadata"]["sizeBytes"].as_u64(),
        Some(18),
        "metadata.sizeBytes should serialize as a number"
    );

    let scan_result = tauri::async_runtime::block_on(folder::scan_markdown_folder(
        root_path_string.clone(),
        Some(Vec::new()),
        None,
        None,
    ))
    .expect("command should scan the folder");
    let scan_value = serialized(scan_result);

    assert_eq!(json_string(&scan_value, "path"), root_path_string);
    assert_eq!(scan_value["isEmpty"].as_bool(), Some(false));
    assert_eq!(
        scan_value["warnings"].as_array().map(Vec::len),
        Some(0),
        "warnings should serialize as an array"
    );
    assert_tree_contains_path(&scan_value["tree"], document_path_string.as_str());

    let open_result = tauri::async_runtime::block_on(document::open_with_history(
        History::new(Some(root.path("history"))),
        document_path_string.clone(),
        None,
    ))
    .expect("command should open saved Markdown");
    let open_value = serialized(open_result);

    assert_eq!(json_string(&open_value, "path"), document_path_string);
    assert_eq!(json_string(&open_value, "content"), "# Saved\n");
    assert_eq!(json_string(&open_value, "lineEnding"), "lf");
    assert_eq!(
        open_value["encoding"],
        serde_json::json!({ "name": "UTF-16LE", "bom": true })
    );
    assert_eq!(
        open_value["metadata"]["sizeBytes"].as_u64(),
        Some(18),
        "metadata.sizeBytes should serialize as a number"
    );
    assert_eq!(
        json_string(&open_value, "fingerprint"),
        json_string(&save_value, "fingerprint"),
        "the fingerprint should serialize as a string naming the saved bytes"
    );
}

#[test]
fn revision_commands_validate_scope_and_clear_only_archived_files() {
    use crate::revision_history::{
        clear_all_revisions, clear_revisions, list_revisions, read_revision,
    };

    let root = TestDirectory::new("command-contract-revisions");
    let store = root.create_directory("history");
    let history = History::new(Some(store.clone()));
    let path = root.path("article.md");
    let other = root.path("other.md");
    let path_string = |path: &Path| path.to_str().unwrap().to_owned();
    let save = |path: &Path, content: &str| {
        let saved = tauri::async_runtime::block_on(document::save_with_history(
            history.clone(),
            path_string(path),
            content.to_owned(),
            DocumentEncoding::UTF8,
            None,
            None,
            None,
        ))
        .unwrap();
        assert!(!saved.history_warning);
    };

    save(&path, "First\r\n");
    save(&path, "Second\r\n");
    save(&other, "Other file\n");
    let list = |path: &Path| {
        tauri::async_runtime::block_on(list_revisions(history.clone(), path_string(path))).unwrap()
    };
    let revisions = serialized(list(&path));
    let oldest = &revisions[1];
    let id = json_string(oldest, "id").to_owned();
    assert_eq!(oldest["sizeBytes"], 7);
    assert_eq!(
        oldest["encoding"],
        serde_json::json!({"name": "UTF-8", "bom": false})
    );
    assert!(oldest["capturedAtUnixMs"].is_u64());
    assert_eq!(oldest["sha256"], document::fingerprint_bytes(b"First\r\n"));

    let read = |path: &Path, id: String| {
        tauri::async_runtime::block_on(read_revision(history.clone(), path_string(path), id))
    };
    assert_eq!(read(&path, id.clone()).unwrap(), b"First\r\n");
    assert_eq!(
        serialized(read(&other, id).unwrap_err())["kind"],
        "revisionUnavailable"
    );
    assert_eq!(
        serialized(read(&path, "../article.md".into()).unwrap_err())["kind"],
        "invalidRevisionId"
    );
    let invalid_path =
        tauri::async_runtime::block_on(list_revisions(history.clone(), "relative.md".into()))
            .unwrap_err();
    assert_eq!(serialized(invalid_path)["kind"], "invalidPath");

    tauri::async_runtime::block_on(clear_revisions(history.clone(), path_string(&path))).unwrap();
    assert!(list(&path).is_empty());
    assert_eq!(list(&other).len(), 1);
    let unrelated = fs::read_dir(&store)
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path()
        .join("user.md");
    fs::write(&unrelated, b"Untouched").unwrap();
    tauri::async_runtime::block_on(clear_all_revisions(history.clone())).unwrap();
    assert!(list(&other).is_empty());
    assert_eq!(fs::read(path).unwrap(), b"Second\r\n");
    assert_eq!(fs::read(other).unwrap(), b"Other file\n");
    assert_eq!(fs::read(unrelated).unwrap(), b"Untouched");
}

#[test]
fn inspects_a_saved_document_through_command_functions() {
    let root = TestDirectory::new("command-contract-inspect");
    let document_path = root.write_file_with_content("article.md", "# Saved\n");
    let document_path_string = path_string(document_path.as_path());
    let opened = document::read_markdown_file(document_path.as_path(), None)
        .expect("test Markdown file should open");
    let inspect = |metadata, fingerprint: &str| {
        serialized(
            tauri::async_runtime::block_on(document::inspect_with_history(
                History::new(Some(root.path("history"))),
                document_path_string.clone(),
                metadata,
                fingerprint.to_owned(),
            ))
            .expect("command should inspect the document"),
        )
    };

    assert_eq!(
        inspect(opened.metadata, opened.fingerprint.as_str()),
        serde_json::json!({ "kind": "unchanged" })
    );

    let stale_metadata = document::FileMetadataSnapshot {
        modified_at_unix_ms: 0,
        ..opened.metadata
    };
    let touched = inspect(stale_metadata, opened.fingerprint.as_str());

    assert_eq!(json_string(&touched, "kind"), "metadataChanged");
    assert_eq!(
        touched["metadata"]["modifiedAtUnixMs"].as_u64(),
        Some(opened.metadata.modified_at_unix_ms)
    );

    let changed = inspect(stale_metadata, "another version");

    assert_eq!(json_string(&changed, "kind"), "contentChanged");
    assert_eq!(json_string(&changed, "fingerprint"), opened.fingerprint);
    assert!(changed["metadata"]["sizeBytes"].as_u64().is_some());

    fs::remove_file(document_path.as_path()).expect("test Markdown file should be removed");

    assert_eq!(
        inspect(opened.metadata, opened.fingerprint.as_str()),
        serde_json::json!({ "kind": "missing" })
    );

    let unsupported_error = tauri::async_runtime::block_on(document::inspect_with_history(
        History::new(Some(root.path("history"))),
        path_string(root.path("notes.txt").as_path()),
        opened.metadata,
        opened.fingerprint.clone(),
    ))
    .expect_err("unsupported files should be rejected");

    assert_eq!(
        json_string(&serialized(unsupported_error), "kind"),
        "unsupportedFileType"
    );
}

#[test]
fn opens_and_saves_a_chosen_encoding_through_command_functions() {
    let root = TestDirectory::new("command-contract-encoding");
    let document_path = root.write_file_with_content("latin.md", b"# Caf\xe9\n");
    let irreversible_path = root.write_file_with_content("irreversible.md", b"\x87\x90\n");
    let document_path_string = path_string(document_path.as_path());
    let windows_1252: TextEncoding =
        serde_json::from_value(serde_json::json!("windows-1252")).unwrap();

    let invalid_error = tauri::async_runtime::block_on(document::open_with_history(
        History::new(Some(root.path("history"))),
        document_path_string.clone(),
        None,
    ))
    .expect_err("Windows-1252 bytes should not open as UTF-8");

    assert_eq!(
        json_string(&serialized(invalid_error), "kind"),
        "invalidEncoding"
    );

    let open_value = serialized(
        tauri::async_runtime::block_on(document::open_with_history(
            History::new(Some(root.path("history"))),
            document_path_string.clone(),
            Some(windows_1252),
        ))
        .expect("command should open the chosen encoding"),
    );

    assert_eq!(json_string(&open_value, "content"), "# Café\n");
    assert_eq!(
        open_value["encoding"],
        serde_json::json!({ "name": "windows-1252", "bom": false })
    );

    let encoding: DocumentEncoding = serde_json::from_value(open_value["encoding"].clone())
        .expect("encoding should deserialize as a save argument");
    let unrepresentable_error = tauri::async_runtime::block_on(document::save_with_history(
        History::new(Some(root.path("history"))),
        document_path_string.clone(),
        "# Café ✓\n".to_owned(),
        encoding,
        None,
        None,
        None,
    ))
    .expect_err("unrepresentable characters should be rejected");
    let unrepresentable_error = serialized(unrepresentable_error);

    assert_eq!(
        json_string(&unrepresentable_error, "kind"),
        "unrepresentableCharacters"
    );
    assert_eq!(
        json_string(&unrepresentable_error, "encoding"),
        "windows-1252"
    );
    assert_eq!(
        unrepresentable_error["characters"],
        serde_json::json!(["✓"])
    );
    assert_eq!(fs::read(document_path.as_path()).unwrap(), b"# Caf\xe9\n");

    let shift_jis: TextEncoding = serde_json::from_value(serde_json::json!("Shift_JIS")).unwrap();
    let irreversible_error = tauri::async_runtime::block_on(document::open_with_history(
        History::new(Some(root.path("history"))),
        path_string(irreversible_path.as_path()),
        Some(shift_jis),
    ))
    .expect_err("a choice that rewrites bytes should be rejected");
    let irreversible_error = serialized(irreversible_error);

    assert_eq!(
        json_string(&irreversible_error, "kind"),
        "irreversibleEncoding"
    );
    assert_eq!(json_string(&irreversible_error, "encoding"), "Shift_JIS");
}

#[test]
fn command_errors_serialize_with_frontend_error_kinds() {
    let root = TestDirectory::new("command-contract-errors");
    let unsupported_file = root.write_file("notes.txt");
    let externally_modified_file = root.write_file("modified.md");
    let missing_parent_file = root.path("missing/readme.md");
    let oversized_file = root.write_file_with_content(
        "large.md",
        vec![b'A'; (document::MAX_MARKDOWN_FILE_SIZE_BYTES + 1) as usize],
    );
    let missing_folder = root.path("missing");

    let open_error = tauri::async_runtime::block_on(document::open_with_history(
        History::new(Some(root.path("history"))),
        path_string(unsupported_file.as_path()),
        None,
    ))
    .expect_err("unsupported files should be rejected");
    let open_error = serialized(open_error);

    assert_eq!(json_string(&open_error, "kind"), "unsupportedFileType");
    assert_eq!(
        json_string(&open_error, "path"),
        path_string(unsupported_file.as_path())
    );

    let oversized_error = tauri::async_runtime::block_on(document::open_with_history(
        History::new(Some(root.path("history"))),
        path_string(oversized_file.as_path()),
        None,
    ))
    .expect_err("oversized files should be rejected");
    let oversized_error = serialized(oversized_error);

    assert_eq!(json_string(&oversized_error, "kind"), "oversizedFile");
    assert_eq!(
        json_string(&oversized_error, "path"),
        path_string(oversized_file.as_path())
    );
    assert_eq!(
        oversized_error["sizeBytes"].as_u64(),
        Some(document::MAX_MARKDOWN_FILE_SIZE_BYTES + 1)
    );
    assert_eq!(
        oversized_error["maxSizeBytes"].as_u64(),
        Some(document::MAX_MARKDOWN_FILE_SIZE_BYTES)
    );

    let missing_parent_error = tauri::async_runtime::block_on(document::save_with_history(
        History::new(Some(root.path("history"))),
        path_string(missing_parent_file.as_path()),
        "# Saved\n".to_owned(),
        DocumentEncoding::UTF8,
        None,
        None,
        None,
    ))
    .expect_err("missing parent folders should be rejected");
    let missing_parent_error = serialized(missing_parent_error);

    assert_eq!(
        json_string(&missing_parent_error, "kind"),
        "missingParentFolder"
    );
    assert_eq!(
        json_string(&missing_parent_error, "parentFolderPath"),
        path_string(root.path("missing").as_path())
    );

    let opened_document = document::read_markdown_file(externally_modified_file.as_path(), None)
        .expect("test Markdown file should open");
    fs::write(externally_modified_file.as_path(), "# Changed externally\n")
        .expect("test Markdown file should change");
    let external_modification_error = tauri::async_runtime::block_on(document::save_with_history(
        History::new(Some(root.path("history"))),
        path_string(externally_modified_file.as_path()),
        "# Saved\n".to_owned(),
        DocumentEncoding::UTF8,
        Some(opened_document.metadata),
        None,
        None,
    ))
    .expect_err("externally modified files should be rejected");
    let external_modification_error = serialized(external_modification_error);

    assert_eq!(
        json_string(&external_modification_error, "kind"),
        "externalModification"
    );
    assert!(
        external_modification_error["currentMetadata"]["sizeBytes"]
            .as_u64()
            .is_some(),
        "currentMetadata.sizeBytes should serialize as a number"
    );
    assert!(
        external_modification_error["currentMetadata"]["modifiedAtUnixMs"]
            .as_u64()
            .is_some(),
        "currentMetadata.modifiedAtUnixMs should serialize as a number"
    );

    let scan_error = tauri::async_runtime::block_on(folder::scan_markdown_folder(
        path_string(missing_folder.as_path()),
        None,
        None,
        None,
    ))
    .expect_err("missing folders should be rejected");
    let scan_error = serialized(scan_error);

    assert_eq!(json_string(&scan_error, "kind"), "missingFolder");
    assert_eq!(
        json_string(&scan_error, "path"),
        path_string(missing_folder.as_path())
    );
}

#[test]
fn html_export_commands_serialize_with_frontend_error_kinds() {
    let root = TestDirectory::new("command-contract-export");
    let document_path = root.markdown_document_path();
    let document_path_string = path_string(document_path.as_path());
    let folder_path_string = path_string(root.path.as_path());
    root.write_file_with_content("outside.png", b"\x89PNG\r\n\x1a\n");
    root.write_file_with_content("docs/fake.png", b"text");

    let read_error = |target: &str, folder: Option<String>| {
        serialized(
            tauri::async_runtime::block_on(export::read_markdown_image(
                Some(document_path_string.clone()),
                folder,
                target.to_owned(),
                None,
            ))
            .err()
            .expect("the image should not be read"),
        )
    };

    let outside_error = read_error(
        "../outside.png",
        Some(path_string(root.path("docs").as_path())),
    );
    assert_eq!(json_string(&outside_error, "kind"), "unresolved");
    assert_eq!(
        json_string(&outside_error["resolution"], "kind"),
        "outsideFolder"
    );

    let content_error = read_error("fake.png", Some(folder_path_string.clone()));
    assert_eq!(json_string(&content_error, "kind"), "unsupportedContent");

    let source_error = tauri::async_runtime::block_on(export::write_html_export(
        path_string(root.path("docs/readme.md").as_path()),
        String::new(),
        Some(document_path_string.clone()),
    ))
    .expect_err("a Markdown path should be refused");
    assert_eq!(
        json_string(&serialized(source_error), "kind"),
        "unsupportedFileType"
    );

    let missing_parent_error = serialized(
        tauri::async_runtime::block_on(export::write_html_export(
            path_string(root.path("missing/out.html").as_path()),
            String::new(),
            None,
        ))
        .expect_err("a missing parent folder should be reported"),
    );
    assert_eq!(
        json_string(&missing_parent_error, "kind"),
        "missingParentFolder"
    );
    assert_eq!(
        json_string(&missing_parent_error, "parentFolderPath"),
        path_string(root.path("missing").as_path())
    );

    tauri::async_runtime::block_on(export::write_html_export(
        path_string(root.path("docs/readme.html").as_path()),
        "<!doctype html>".to_owned(),
        Some(document_path_string),
    ))
    .expect("an HTML path beside the source should be written");
    assert_eq!(
        fs::read_to_string(root.path("docs/readme.html")).expect("export should exist"),
        "<!doctype html>"
    );
}

#[test]
fn image_and_link_commands_default_to_restricted_outside_folder_access() {
    let root = TestDirectory::new("command-contract-reference-root");
    let outside = TestDirectory::new("command-contract-reference-outside");
    let document_path = root.markdown_document_path();
    let image_path = outside.write_file("outside.png");
    let link_path = outside.write_file("outside.md");
    let relative_image_target = pathdiff(image_path.as_path(), document_path.parent().unwrap());
    let relative_link_target = pathdiff(link_path.as_path(), document_path.parent().unwrap());
    let document_path_string = path_string(document_path.as_path());
    let root_path_string = path_string(root.path.as_path());

    let blocked_image = image::resolve_image_target(
        Some(document_path.as_path()),
        Some(root.path.as_path()),
        relative_image_target.as_str(),
        false,
    );
    let blocked_image = serialized(blocked_image);
    assert_eq!(json_string(&blocked_image, "kind"), "outsideFolder");
    assert_eq!(
        json_string(&blocked_image, "path"),
        path_string(image_path.as_path())
    );

    let allowed_image = image::resolve_image_target(
        Some(document_path.as_path()),
        Some(root.path.as_path()),
        relative_image_target.as_str(),
        true,
    );
    assert_eq!(
        json_string(&serialized(allowed_image), "kind"),
        "renderable"
    );

    let blocked_link = tauri::async_runtime::block_on(link::resolve_markdown_link_target(
        Some(document_path_string.clone()),
        Some(root_path_string.clone()),
        relative_link_target.clone(),
        None,
    ));
    let blocked_link = serialized(blocked_link);
    assert_eq!(json_string(&blocked_link, "kind"), "outsideFolder");
    assert_eq!(
        json_string(&blocked_link, "path"),
        path_string(link_path.as_path())
    );

    let allowed_link = tauri::async_runtime::block_on(link::resolve_markdown_link_target(
        Some(document_path_string),
        Some(root_path_string),
        relative_link_target,
        Some(true),
    ));
    assert_eq!(
        json_string(&serialized(allowed_link), "kind"),
        "localMarkdown"
    );
}

#[test]
fn image_and_link_command_results_keep_frontend_shape_contracts() {
    let root = TestDirectory::new("command-contract-result-shapes");
    let document_path = root.markdown_document_path();
    let image_path = root.write_file("docs/assets/icon.png");
    let link_path = root.write_file("docs/linked.md");
    let document_path_string = path_string(document_path.as_path());
    let root_path_string = path_string(root.path.as_path());

    let image_result = image::resolve_image_target(
        Some(document_path.as_path()),
        Some(root.path.as_path()),
        "assets/icon.png",
        false,
    );
    let image_result = serialized(image_result);

    assert_eq!(json_string(&image_result, "kind"), "renderable");
    assert_eq!(
        json_string(&image_result, "path"),
        canonical_path_string(image_path.as_path())
    );

    let loadable_remote = serialized(image::resolve_image_target(
        None,
        None,
        "https://images.example.com/icon.png",
        false,
    ));

    assert_eq!(json_string(&loadable_remote, "kind"), "remoteBlocked");
    assert_eq!(json_string(&loadable_remote, "host"), "images.example.com");

    let blocked_remote = serialized(image::resolve_image_target(
        None,
        None,
        "http://images.example.com/icon.png",
        false,
    ));

    assert_eq!(json_string(&blocked_remote, "kind"), "remoteBlocked");
    assert!(blocked_remote["host"].is_null());

    let Err(fetch_error) = tauri::async_runtime::block_on(remote_image::fetch_remote_image(
        "http://images.example.com/icon.png".to_owned(),
    )) else {
        panic!("an http target should not be fetched");
    };

    assert_eq!(
        serialized(fetch_error),
        serde_json::json!({ "kind": "insecureScheme" })
    );

    let link_result = tauri::async_runtime::block_on(link::resolve_markdown_link_target(
        Some(document_path_string),
        Some(root_path_string),
        "linked.md".to_owned(),
        None,
    ));
    let link_result = serialized(link_result);

    assert_eq!(json_string(&link_result, "kind"), "localMarkdown");
    assert_eq!(Path::new(json_string(&link_result, "path")), link_path);
}

#[test]
fn resolved_link_paths_match_folder_scan_paths() {
    let root = TestDirectory::new("command-contract-path-identity");
    let document_path = root.markdown_document_path();
    root.write_file("docs/linked.md");
    // A folder path reaches the frontend in whatever form it was opened by, which need not be the
    // canonical one, so start from `TEMP` as the host spells it.
    let root_path_string = path_string(root.path.as_path());

    let scan_result = tauri::async_runtime::block_on(folder::scan_markdown_folder(
        root_path_string.clone(),
        Some(Vec::new()),
        None,
        None,
    ))
    .expect("command should scan the folder");
    let scan_value = serialized(scan_result);

    let link_result = tauri::async_runtime::block_on(link::resolve_markdown_link_target(
        Some(path_string(document_path.as_path())),
        Some(root_path_string),
        "linked.md".to_owned(),
        None,
    ));
    let link_value = serialized(link_result);

    assert_eq!(json_string(&link_value, "kind"), "localMarkdown");
    // The frontend matches a resolved link against the article navigator by path. Any form the
    // two commands disagree on reads as a document outside the folder context.
    assert_tree_contains_path(&scan_value["tree"], json_string(&link_value, "path"));
}

#[test]
fn folder_entry_commands_return_paths_the_folder_scan_reports() {
    let root = TestDirectory::new("command-contract-folder-entries");
    let root_path_string = canonical_path_string(root.path.as_path());

    let directory = serialized(
        tauri::async_runtime::block_on(folder::create_article_directory(
            root_path_string.clone(),
            root_path_string.clone(),
            "guides".to_owned(),
        ))
        .expect("command should create a directory"),
    );
    let directory_path = json_string(&directory, "path").to_owned();
    let nested = tauri::async_runtime::block_on(folder::duplicate::copy_destination_directory(
        root.path.clone(),
        Path::new(&directory_path).to_owned(),
        vec![],
        Some("copies".into()),
    ))
    .unwrap();
    assert!(Path::new(&nested).is_dir());
    let article = serialized(
        tauri::async_runtime::block_on(folder::create_folder_file(
            root_path_string.clone(),
            directory_path.clone(),
            "setup".to_owned(),
            ".md".to_owned(),
            false,
        ))
        .expect("command should create an article"),
    );
    let renamed = serialized(
        folder::rename_entry_with_history(
            &History::new(Some(root.path("history"))),
            &root_path_string,
            json_string(&article, "path"),
            "install",
            false,
            &Default::default(),
            &Default::default(),
        )
        .expect("command should rename the article"),
    );
    let scan_value = serialized(
        tauri::async_runtime::block_on(folder::scan_markdown_folder(
            root_path_string.clone(),
            Some(Vec::new()),
            None,
            None,
        ))
        .expect("command should scan the folder"),
    );

    assert_tree_contains_path(&scan_value["tree"], directory_path.as_str());
    assert_tree_contains_path(&scan_value["tree"], json_string(&renamed, "path"));
    assert!(json_string(&renamed, "path").ends_with("install.md"));
}

#[test]
fn folder_entry_errors_serialize_with_frontend_error_kinds() {
    let root = TestDirectory::new("command-contract-folder-entry-errors");
    let root_path_string = path_string(root.path.as_path());
    root.write_file("taken.md");

    let invalid_name = serialized(
        tauri::async_runtime::block_on(folder::create_article_directory(
            root_path_string.clone(),
            root_path_string.clone(),
            "a/b".to_owned(),
        ))
        .expect_err("invalid name should fail"),
    );
    let collision = serialized(
        tauri::async_runtime::block_on(folder::create_folder_file(
            root_path_string.clone(),
            root_path_string.clone(),
            "taken".to_owned(),
            ".md".to_owned(),
            false,
        ))
        .expect_err("collision should fail"),
    );
    let unsupported = serialized(
        tauri::async_runtime::block_on(folder::create_folder_file(
            root_path_string.clone(),
            root_path_string.clone(),
            "notes.txt".to_owned(),
            ".md".to_owned(),
            false,
        ))
        .expect_err("unsupported extension should fail"),
    );
    let root_entry = serialized(
        tauri::async_runtime::block_on(folder::trash_entry_with_history(
            History::new(Some(root.path("history"))),
            root_path_string.clone(),
            root_path_string.clone(),
            true,
        ))
        .expect_err("folder context root should be refused"),
    );
    let missing = serialized(
        folder::rename_entry_with_history(
            &History::new(Some(root.path("history"))),
            &root_path_string,
            &path_string(root.path("missing.md").as_path()),
            "other",
            false,
            &Default::default(),
            &Default::default(),
        )
        .expect_err("missing entry should fail"),
    );

    assert_eq!(json_string(&invalid_name, "kind"), "invalidName");
    assert_eq!(json_string(&invalid_name, "reason"), "invalidCharacter");
    assert_eq!(json_string(&collision, "kind"), "alreadyExists");
    assert_eq!(json_string(&unsupported, "kind"), "unsupportedExtension");
    assert_eq!(json_string(&unsupported, "name"), "notes.txt");
    assert_eq!(json_string(&root_entry, "kind"), "outsideFolder");
    assert_eq!(json_string(&missing, "kind"), "missingEntry");
}

#[test]
fn folder_search_reads_serialize_with_frontend_outcome_kinds() {
    let root = TestDirectory::new("command-contract-folder-search");
    let root_path_string = path_string(root.path.as_path());
    let note_path_string = path_string(root.write_file_with_content("note.md", "leaf\n").as_path());
    let invalid_path_string =
        path_string(root.write_file_with_content("invalid.md", [0xff]).as_path());
    let outside_path_string = path_string(root.path("../outside.md").as_path());
    let request = |known_metadata: Value| {
        serde_json::from_value::<Vec<folder::FolderSearchFileRequest>>(serde_json::json!([
            { "path": note_path_string, "knownMetadata": known_metadata },
            { "path": invalid_path_string },
            { "path": outside_path_string, "knownMetadata": null },
        ]))
        .expect("frontend request should deserialize")
    };

    let read = serialized(
        tauri::async_runtime::block_on(folder::read_folder_search_files(
            root_path_string.clone(),
            request(Value::Null),
        ))
        .expect("command should read the folder's files"),
    );

    assert_eq!(json_string(&read[0], "kind"), "read");
    assert_eq!(json_string(&read[0], "path"), note_path_string);
    assert_eq!(json_string(&read[0], "content"), "leaf\n");
    assert_eq!(read[0]["metadata"]["sizeBytes"].as_u64(), Some(5));
    assert!(read[0]["metadata"]["modifiedAtUnixMs"].is_u64());
    assert!(read[0]["fingerprint"].is_string());
    assert_eq!(json_string(&read[1], "kind"), "skipped");
    assert_eq!(json_string(&read[1]["error"], "kind"), "invalidEncoding");
    assert_eq!(json_string(&read[1]["error"], "path"), invalid_path_string);
    assert_eq!(json_string(&read[2], "kind"), "notArticle");

    let unchanged = serialized(
        tauri::async_runtime::block_on(folder::read_folder_search_files(
            root_path_string,
            request(read[0]["metadata"].clone()),
        ))
        .expect("command should check the folder's files"),
    );

    assert_eq!(json_string(&unchanged[0], "kind"), "unchanged");
    assert_eq!(json_string(&unchanged[0], "path"), note_path_string);
    assert_eq!(read[0]["lineEnding"], "lf");
    assert_eq!(json_string(&read[0]["encoding"], "name"), "UTF-8");
    assert_eq!(read[0]["encoding"]["bom"], false);
}

#[test]
fn folder_replacement_serializes_with_frontend_outcome_kinds() {
    let root = TestDirectory::new("command-contract-folder-replace");
    let root_path_string = path_string(root.path.as_path());
    let note_path = root.write_file_with_content("note.md", "leaf\n");
    let note_path_string = path_string(note_path.as_path());
    let stale_path_string =
        path_string(root.write_file_with_content("stale.md", "leaf\n").as_path());
    let outside_path_string = path_string(root.path("../outside.md").as_path());
    let read = serialized(
        tauri::async_runtime::block_on(folder::read_folder_search_files(
            root_path_string.clone(),
            serde_json::from_value(serde_json::json!([{ "path": note_path_string }]))
                .expect("frontend request should deserialize"),
        ))
        .expect("command should read the folder's files"),
    );
    let plan = |path: &str, content: &str, encoding: Value| {
        serde_json::json!({
            "path": path,
            "content": content,
            "encoding": encoding,
            "expectedMetadata": read[0]["metadata"],
            "expectedFingerprint": read[0]["fingerprint"],
        })
    };
    let files = || {
        serde_json::from_value::<Vec<folder::FolderReplacementFile>>(serde_json::json!([
            plan(&note_path_string, "tree\n", read[0]["encoding"].clone()),
            plan(&stale_path_string, "tree\n", read[0]["encoding"].clone()),
            plan(&outside_path_string, "tree\n", read[0]["encoding"].clone()),
            plan(
                &note_path_string,
                "\u{1F343}",
                serde_json::json!({ "name": "windows-1252", "bom": false }),
            ),
        ]))
        .expect("frontend request should deserialize")
    };

    fs::write(root.path("stale.md"), "changed\n").expect("stale file should be rewritten");

    let preflight = serialized(
        tauri::async_runtime::block_on(folder::preflight_folder_replacement(
            root_path_string.clone(),
            files(),
        ))
        .expect("command should check the planned files"),
    );

    assert_eq!(json_string(&preflight[0], "kind"), "ready");
    assert_eq!(json_string(&preflight[0], "path"), note_path_string);
    assert_eq!(json_string(&preflight[1], "kind"), "stale");
    assert_eq!(preflight[1]["missing"], false);
    assert_eq!(json_string(&preflight[2], "kind"), "failed");
    assert_eq!(json_string(&preflight[2]["error"], "kind"), "notArticle");
    assert_eq!(
        json_string(&preflight[3]["error"], "kind"),
        "unrepresentableCharacters"
    );
    assert_eq!(
        json_string(&preflight[3]["error"], "encoding"),
        "windows-1252"
    );
    assert_eq!(preflight[3]["error"]["characters"][0], "\u{1F343}");
    assert_eq!(fs::read_to_string(&note_path).unwrap(), "leaf\n");

    let written = serialized(
        tauri::async_runtime::block_on(folder::write_folder_replacement_with_history(
            History::new(Some(root.path("history"))),
            root_path_string,
            files().into_iter().take(1).collect(),
        ))
        .expect("command should write the planned files"),
    );

    assert_eq!(json_string(&written[0], "kind"), "written");
    assert_eq!(fs::read_to_string(&note_path).unwrap(), "tree\n");
}

fn serialized(value: impl serde::Serialize) -> Value {
    serde_json::to_value(value).expect("command payload should serialize")
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn json_string<'a>(value: &'a Value, key: &str) -> &'a str {
    value
        .get(key)
        .and_then(Value::as_str)
        .expect("JSON field should be a string")
}

#[test]
fn scans_hide_only_verified_pairs_and_protect_unresolved_drawing_files() {
    let root = TestDirectory::new("command-contract-asset-ownership");
    let folder = path_string(&root.path);
    let history = History::new(Some(root.path("history")));
    root.write_file("note.md");
    root.write_file("other.md");
    root.write_file("bad.md");
    root.write_file("bad.md.drawing.json");
    for owner in ["note.md", "gone.md", "other.md"] {
        let scene = serde_json::json!({"format":"leafdown-drawing","version":1,"id":"s","owner":if owner == "other.md" {"note.md"} else {owner},"frames":[],"objects":[],"assets":[]});
        root.write_file_with_content(&format!("{owner}.drawing.json"), scene.to_string());
    }
    let created = tauri::async_runtime::block_on(folder::create_folder_file(
        folder.clone(),
        folder.clone(),
        ".gitignore".into(),
        ".md".into(),
        true,
    ))
    .unwrap();
    let scan = serialized(
        tauri::async_runtime::block_on(folder::scan_markdown_folder(
            folder.clone(),
            None,
            None,
            None,
        ))
        .unwrap(),
    );
    let tree = &scan["tree"];
    assert_tree_contains_path(tree, &created.path);
    assert!(!tree_contains_path(
        tree,
        &path_string(&root.path("note.md.drawing.json"))
    ));
    let children = tree["children"].as_array().unwrap();
    for name in [
        "other.md.drawing.json",
        "bad.md.drawing.json",
        "gone.md.drawing.json",
    ] {
        let child = children.iter().find(|node| node["name"] == name).unwrap();
        assert_eq!(child["restriction"], "possibleDrawing");
    }
    for name in [
        "note.md.drawing.json",
        "other.md.drawing.json",
        "bad.md.drawing.json",
        "gone.md.drawing.json",
    ] {
        let path = path_string(&root.path(name));
        let refused = folder::rename_entry_with_history(
            &history,
            &folder,
            &path,
            "moved.json",
            false,
            &Default::default(),
            &Default::default(),
        )
        .unwrap_err();
        assert_eq!(serialized(refused)["kind"], "protectedEntry");
        let refused = tauri::async_runtime::block_on(folder::trash_entry_with_history(
            history.clone(),
            folder.clone(),
            path.clone(),
            false,
        ))
        .unwrap_err();
        assert_eq!(serialized(refused)["kind"], "protectedEntry");
        let refused =
            tauri::async_runtime::block_on(folder::open_folder_asset(folder.clone(), path))
                .unwrap_err();
        assert_eq!(serialized(refused)["kind"], "unsafeTarget");
    }
}

#[test]
fn folder_scans_mark_articles_and_unsupported_files_by_kind() {
    let root = TestDirectory::new("command-contract-node-kinds");
    root.write_file("docs/article.md");
    root.write_file("docs/cover.png");

    let scan_value = serialized(
        tauri::async_runtime::block_on(folder::scan_markdown_folder(
            path_string(root.path.as_path()),
            Some(Vec::new()),
            None,
            None,
        ))
        .expect("command should scan the folder"),
    );
    let docs = &scan_value["tree"]["children"][0];
    let child_kinds: Vec<(&str, &str)> = docs["children"]
        .as_array()
        .expect("directory children should serialize as an array")
        .iter()
        .map(|child| (json_string(child, "name"), json_string(child, "kind")))
        .collect();

    assert_eq!(json_string(docs, "kind"), "directory");
    assert_eq!(
        child_kinds,
        vec![("article.md", "file"), ("cover.png", "unsupportedFile")]
    );
}

fn assert_tree_contains_path(tree: &Value, expected_path: &str) {
    assert!(
        tree_contains_path(tree, expected_path),
        "tree should contain path {expected_path}: {tree}"
    );
}

fn tree_contains_path(tree: &Value, expected_path: &str) -> bool {
    if tree
        .get("path")
        .and_then(Value::as_str)
        .is_some_and(|path| Path::new(path) == Path::new(expected_path))
    {
        return true;
    }

    let Some(children) = tree.get("children").and_then(Value::as_array) else {
        return false;
    };

    children
        .iter()
        .any(|child| tree_contains_path(child, expected_path))
}

#[test]
fn duplicate_request_and_outcomes_use_navigator_paths() {
    use folder::duplicate::{Outcome, Request};
    let request = serde_json::json!({
        "folderPath": "C:/Notes", "path": "C:/Notes/drafts", "directory": true,
        "ignoredDirectories": [".git"], "mode": "inspect"
    });
    assert!(serde_json::from_value::<Request>(request.clone()).is_ok());
    let mut copy = request;
    copy["destination"] = serde_json::json!({"parent":"D:/Archive", "protectedPaths":[], "resolution":{"kind":"keepBoth"}});
    assert!(serde_json::from_value::<Request>(copy.clone()).is_ok());
    copy["mode"] = "move".into();
    assert!(serde_json::from_value::<Request>(copy).is_ok());
    let mut import = serde_json::json!({
        "folderPath": "C:/Notes", "path": "D:/Archive/cover.png", "directory": false,
        "ignoredDirectories": [], "mode": "exclude", "externalSource": true,
        "destination": {"parent":"C:/Notes", "protectedPaths":[]}
    });
    assert!(serde_json::from_value::<Request>(import.clone()).is_ok());
    import["externalSource"] = serde_json::json!("true");
    assert!(serde_json::from_value::<Request>(import).is_err());
    assert_eq!(
        serialized(Outcome::Moved {
            path: "file".into(),
            drawing_versions: None,
            remaining_path: Some("backup".into()),
            session_saved: true
        }),
        serde_json::json!({"kind":"moved","path":"file","drawingVersions":null,"remainingPath":"backup","sessionSaved":true})
    );
    assert_eq!(
        serialized(folder::FolderEntryError::PartialMove {
            path: "target".into(),
            remaining_path: "source".into()
        }),
        serde_json::json!({"kind":"partialMove","path":"target","remainingPath":"source"})
    );
    assert_eq!(
        serialized(Outcome::Conflict {
            path: "file".into(),
            merge: false,
            fingerprint: Some("hash".into())
        }),
        serde_json::json!({"kind":"conflict","path":"file","merge":false,"fingerprint":"hash"})
    );
    assert_eq!(
        serialized(folder::FolderEntryError::CopyRecoveryRequired {
            path: "a.md".into(),
            recovery_path: "kept".into()
        }),
        serde_json::json!({"kind":"copyRecoveryRequired","path":"a.md","recoveryPath":"kept"})
    );
    assert_eq!(
        serialized(Outcome::Ignored {
            path: "drafts/.git".into()
        }),
        serde_json::json!({"kind":"ignored","path":"drafts/.git"})
    );
    assert_eq!(
        serialized(Outcome::Copied {
            path: "drafts - Copy".into()
        }),
        serde_json::json!({"kind":"copied","path":"drafts - Copy"})
    );
    assert_eq!(
        serialized(Outcome::Cancelled),
        serde_json::json!({"kind":"cancelled"})
    );
    assert_eq!(
        serialized(Outcome::Skipped),
        serde_json::json!({"kind":"skipped"})
    );
    assert_eq!(
        serialized(crate::drop::DroppedPath::Unsupported {
            path: "D:/Archive/notes.md.drawing.json".into(),
            drawing_owner: Some("D:/Archive/notes.md".into()),
        }),
        serde_json::json!({
            "kind": "unsupported",
            "path": "D:/Archive/notes.md.drawing.json",
            "drawingOwner": "D:/Archive/notes.md"
        })
    );
}

#[test]
fn copy_reopens_with_independent_history_and_the_whole_drawing() {
    use crate::revision_history::list_revisions;
    use ::image::{GrayImage, ImageFormat};
    use base64::{Engine, engine::general_purpose::STANDARD};

    let root = TestDirectory::new("copy-pair");
    let source = root.path("source.md");
    let destination = root.path("copy.markdown");
    let history = History::new(Some(root.path("history")));
    tauri::async_runtime::block_on(document::save_with_history(
        history.clone(),
        path_string(&source),
        "original".into(),
        DocumentEncoding::UTF8,
        None,
        None,
        None,
    ))
    .unwrap();
    let revisions = |path: &Path| {
        serialized(
            tauri::async_runtime::block_on(list_revisions(history.clone(), path_string(path)))
                .unwrap(),
        )
    };
    let original = revisions(&source);
    let mut encoded = std::io::Cursor::new(Vec::new());
    GrayImage::new(2, 2)
        .write_to(&mut encoded, ImageFormat::Png)
        .unwrap();
    let asset = tauri::async_runtime::block_on(document::drawing::validate_drawing_image(
        STANDARD.encode(encoded.into_inner()),
    ))
    .unwrap();
    let text = "edited\r\n\r\n![Visible](leafdown-frame:a)\r\n";
    let request = serde_json::json!({
        "path": destination, "sourcePath": source, "content": text,
        "encoding": {"name":"UTF-16LE","bom":true},
        "drawing": {"format":"leafdown-drawing","owner":"source.md","id":"source","version":1,
          "objects":[], "assets":[asset], "frames":[
            {"id":"a","bounds":[0.0,0.0,40.0,50.0],"title":"Visible","scale":1.0,"order":0},
            {"id":"b","bounds":[0.0,0.0,40.0,50.0],"title":"Unused","scale":1.0,"order":1}
          ]}
    });
    let result = document::copy::write_copy(
        &history,
        &Default::default(),
        &Default::default(),
        serde_json::from_value(request.clone()).unwrap(),
    )
    .unwrap();
    assert!(!result.history_warning);
    let opened = serialized(
        tauri::async_runtime::block_on(document::open_with_history(
            history.clone(),
            path_string(&destination),
            None,
        ))
        .unwrap(),
    );
    assert_eq!(opened["content"], text);
    assert_eq!(opened["encoding"], request["encoding"]);
    let scene = &opened["drawing"]["scene"];
    assert_eq!(scene["owner"], "copy.markdown");
    assert_ne!(scene["id"], "source");
    assert_eq!(scene["frames"], request["drawing"]["frames"]);
    assert_eq!(scene["assets"], request["drawing"]["assets"]);
    assert_eq!(revisions(&destination).as_array().unwrap().len(), 1);
    assert_ne!(revisions(&destination)[0]["id"], original[0]["id"]);
    tauri::async_runtime::block_on(crate::revision_history::clear_revisions(
        history.clone(),
        path_string(&destination),
    ))
    .unwrap();
    assert_eq!(revisions(&source), original);
    assert_eq!(fs::read(source).unwrap(), b"original");
}

#[test]
fn copy_refuses_aliases_conflicts_stale_confirmation_and_lossy_encoding() {
    use serde_json::json;

    let root = TestDirectory::new("copy-protections");
    let source = root.write_file_with_content("source.md", b"original");
    let alias = root.path("alias.md");
    fs::hard_link(&source, &alias).unwrap();
    let destination = root.write_file_with_content("./a.md", b"before");
    let history = History::new(Some(root.path("history")));
    let windows = crate::window_documents::WindowDocuments::default();
    let copy = |path: &Path, encoding: &str, confirmation: Option<&serde_json::Value>| {
        let request = serde_json::from_value(json!({
            "path": path,
            "sourcePath": source,
            "content": "edited 💡",
            "encoding": {"name": encoding, "bom": false},
            "confirmation": confirmation
        }))
        .unwrap();
        document::copy::write_copy(&history, &windows, &Default::default(), request)
    };
    for path in [&source, &alias, &root.path("./source.md")] {
        assert_eq!(
            serialized(copy(path, "UTF-8", None).unwrap_err())["kind"],
            "copyTargetInUse"
        );
    }
    let other = root.write_file_with_content("open.md", b"another");
    windows.assign_context("other", vec![(path_string(&other), false)]);
    let open_alias = root.path("other.md");
    fs::hard_link(&other, &open_alias).unwrap();
    assert_eq!(
        serialized(copy(&open_alias, "UTF-8", None).unwrap_err())["kind"],
        "copyTargetInUse"
    );
    assert_eq!(
        serialized(copy(&destination, "windows-1252", None).unwrap_err())["kind"],
        "unrepresentableCharacters"
    );
    let confirmation = || {
        let conflict = serialized(copy(&destination, "UTF-8", None).unwrap_err());
        assert_eq!(conflict["kind"], "externalModification");
        assert_eq!(
            conflict["path"],
            path_string(&dunce::canonicalize(&destination).unwrap())
        );
        json!({"path": conflict["path"], "fingerprint": conflict["currentFingerprint"]})
    };
    let confirmed = confirmation();
    let redirected = root.write_file_with_content("different.md", b"before");
    assert_eq!(
        serialized(copy(&redirected, "UTF-8", Some(&confirmed)).unwrap_err())["kind"],
        "copyTargetChanged"
    );
    assert_eq!(fs::read(redirected).unwrap(), b"before");
    fs::write(&destination, b"newest").unwrap();
    assert_eq!(
        serialized(copy(&destination, "UTF-8", Some(&confirmed)).unwrap_err())["kind"],
        "copyTargetChanged"
    );
    assert_eq!(fs::read(&destination).unwrap(), b"newest");
    let latest = confirmation();
    copy(&destination, "UTF-8", Some(&latest)).unwrap();
    assert_eq!(fs::read_to_string(&destination).unwrap(), "edited 💡");

    document::drawing::interrupt_after_companion(&root.path("history.drawings"), &destination);
    assert_eq!(
        serialized(copy(&destination, "UTF-8", None).unwrap_err())["kind"],
        "copyDrawingConflict"
    );
    assert_eq!(fs::read(&destination).unwrap(), b"new");
    let sibling = document::drawing::sibling(&destination);
    fs::write(&sibling, b"unrelated").unwrap();
    assert_eq!(
        serialized(copy(&destination, "UTF-8", None).unwrap_err())["kind"],
        "copyDrawingConflict"
    );
    assert_eq!(fs::read(sibling).unwrap(), b"unrelated");
    document::drawing::interrupt_after_companion(&root.path("history.drawings"), &destination);
    fs::write(&destination, b"third version").unwrap();
    let recovery = serialized(copy(&destination, "UTF-8", None).unwrap_err());
    assert_eq!(recovery["kind"], "copyRecoveryRequired");
    assert!(Path::new(recovery["recoveryPath"].as_str().unwrap()).is_file());
    assert_eq!(fs::read(&destination).unwrap(), b"third version");
    assert_eq!(fs::read(source).unwrap(), b"original");
}

#[test]
fn drawing_only_save_preserves_markdown_and_rejects_stale_companions() {
    let root = TestDirectory::new("drawing-command");
    let path = root.write_file_with_content("notes.md", b"prose");
    let history = History::new(Some(root.path("history")));
    let save = |expected: Option<String>, title: &str| {
        let capture=serde_json::from_value(serde_json::json!({"drawing":{
            "expected":expected,"markdown":document::fingerprint_bytes(b"prose"),"inkOnly":true,"changed":true,
            "scene":{"format":"leafdown-drawing","owner":"","id":"s","version":1,"objects":[],"assets":[],
            "frames":[{"id":"a","bounds":[0,0,40,50],"title":title,"scale":1,"order":0}]}
        }})).unwrap();
        tauri::async_runtime::block_on(document::save_with_history(
            history.clone(),
            path.to_string_lossy().into_owned(),
            "ignored".into(),
            DocumentEncoding::UTF8,
            None,
            None,
            Some(capture),
        ))
    };
    let time = fs::metadata(&path).unwrap().modified().unwrap();
    let first = serde_json::to_value(save(None, "one").unwrap()).unwrap();
    let digest = first["drawing"]["fingerprint"].as_str().unwrap();
    assert_eq!(first["drawing"]["scene"]["owner"], "notes.md");
    assert!(save(None, "collision").is_err());
    assert!(!save(Some(digest.into()), "two").unwrap().history_warning);
    assert!(save(Some(digest.into()), "stale").is_err());
    let opened = serde_json::to_value(document::read_markdown_file(&path, None).unwrap()).unwrap();
    assert_eq!(opened["drawing"]["scene"]["frames"][0]["title"], "two");
    assert_eq!(fs::read(&path).unwrap(), b"prose");
    assert_eq!(time, fs::metadata(&path).unwrap().modified().unwrap());
}

#[test]
fn raster_import_refuses_svg_and_malformed_content() {
    for input in ["PHN2Zy8+", "not-base64", "iVBORw0KGgo="] {
        assert!(
            tauri::async_runtime::block_on(document::drawing::validate_drawing_image(
                input.to_string()
            ))
            .is_err()
        );
    }
}

#[test]
fn drawing_import_rejects_over_budget_decoded_pixels_across_assets() {
    use ::image::{GrayImage, ImageFormat, Luma};
    use base64::{Engine, engine::general_purpose::STANDARD};
    let mut assets = Vec::new();
    for i in 0..5 {
        let mut encoded = std::io::Cursor::new(Vec::new());
        GrayImage::from_pixel(2000, 2000, Luma([i]))
            .write_to(&mut encoded, ImageFormat::Png)
            .unwrap();
        let data = STANDARD.encode(encoded.into_inner());
        let asset = tauri::async_runtime::block_on(document::drawing::validate_drawing_image(data))
            .unwrap();
        assets.push(asset);
        if i == 0 {
            let mut scene = serde_json::json!({"format":"leafdown-drawing","id":"s","owner":"a.md","version":1,"frames":[],"objects":[],"assets":assets});
            assert_eq!(scene["assets"][0]["pixels"], 4_000_000);
            scene["assets"][0]["pixels"] = serde_json::json!(1);
            assert!(
                tauri::async_runtime::block_on(document::drawing::validate_drawing_scene(scene))
                    .is_err()
            );
        }
        if i >= 3 {
            let scene = serde_json::json!({"format":"leafdown-drawing","id":"s","owner":"a.md","version":1,"frames":[],"objects":[],"assets":assets});
            assert_eq!(
                tauri::async_runtime::block_on(document::drawing::validate_drawing_scene(scene))
                    .is_ok(),
                i == 3
            );
        }
    }
}
