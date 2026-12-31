use std::{
    fs,
    sync::{Arc, Barrier},
    thread,
};

use serde_json::json;

use super::*;
use crate::test_utils::TestDirectory;

fn setup() -> (TestDirectory, KeptSession, WindowDocuments) {
    let directory = TestDirectory::new("named-folders");
    let session = KeptSession::default();
    session.load(directory.path.clone());
    (directory, session, WindowDocuments::default())
}

fn draft_window(root: &str) -> KeptWindow {
    KeptWindow {
        state: json!({ "version": 1, "folderPath": root, "activeTabIndex": 1, "tabs": [
            { "kind": "saved", "path": format!("{root}/note.md"), "isDirty": true, "snapshotId": "saved", "preview": false },
            { "kind": "untitled", "id": "untitled:1", "isDirty": true, "snapshotId": "draft" }
        ] }),
        snapshot_ids: vec!["saved".into(), "draft".into()],
    }
}

fn keep(session: &KeptSession, label: &str, id: &str, root: &str) {
    session
        .report(
            label,
            draft_window(root),
            vec![
                super::super::SnapshotText {
                    id: "saved".into(),
                    text: "Saved edits".into(),
                },
                super::super::SnapshotText {
                    id: "draft".into(),
                    text: "Untitled edits".into(),
                },
            ],
        )
        .unwrap();
    session
        .create_named(Some(label), id.into(), id.into(), root.into(), false)
        .unwrap();
}

#[test]
fn switching_and_restart_share_one_state_and_restore_tab_order_and_drafts() {
    let (directory, session, documents) = setup();
    keep(&session, "main", "personal", r"C:\Notes");
    let original = session.inner().entries[0].window.clone();
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    assert!(restarted.take("main", || "unexpected".into()).0.is_none());
    let snapshot = serde_json::to_value(restarted.inner().named_snapshot()).unwrap();
    assert_eq!(snapshot["folders"][0]["tabCount"], 2);
    assert_eq!(snapshot["sessions"][0]["tabCount"], 2);
    let (restored, focused) = restarted
        .select_named("main", Some("personal"), &documents, false)
        .unwrap();
    let restored = restored.unwrap();
    assert!(focused.is_none());
    assert_eq!(restored.state, original.state);
    assert_eq!(restored.snapshots["draft"], "Untitled edits");
    assert_eq!(restored.snapshots["saved"], "Saved edits");
    let record: serde_json::Value =
        serde_json::from_slice(&fs::read(directory.path("session.json")).unwrap()).unwrap();
    assert_eq!(record["windows"], json!([]));
    assert_eq!(record["namedFolders"].as_array().unwrap().len(), 1);
}

#[test]
fn failed_parking_retains_current_ownership_and_persisted_drafts() {
    let (directory, session, documents) = setup();
    keep(&session, "main", "personal", r"C:\Notes");
    let previous = fs::read(directory.path("session.json")).unwrap();
    fs::remove_file(directory.path("session.json")).unwrap();
    fs::create_dir(directory.path("session.json")).unwrap();
    assert!(
        session
            .select_named("main", None, &documents, false)
            .is_err()
    );
    assert_eq!(session.inner().context_id("main"), Some("personal"));
    assert_eq!(session.inner().entries[0].window.state["activeTabIndex"], 1);
    assert_eq!(
        fs::read_to_string(directory.path("snapshots/draft.md")).unwrap(),
        "Untitled edits"
    );
    fs::remove_dir(directory.path("session.json")).unwrap();
    fs::write(directory.path("session.json"), previous).unwrap();
}

#[test]
fn detaching_a_folder_keeps_live_tabs_and_persists_their_snapshots_once() {
    let (directory, session, documents) = setup();
    keep(&session, "main", "personal", r"C:\Notes");
    session.detach_folder("main", "personal").unwrap();
    assert_eq!(session.inner().context_id("main"), None);
    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    let live = restarted.take("main", || "unexpected".into()).0.unwrap();
    assert!(live.state["folderPath"].is_null());
    assert_eq!(live.state["tabs"].as_array().unwrap().len(), 2);
    assert_eq!(live.snapshots["draft"], "Untitled edits");
    let (folder, _) = restarted
        .select_named("other", Some("personal"), &documents, false)
        .unwrap();
    let folder = folder.unwrap();
    assert_eq!(folder.state["tabs"], json!([]));
    assert!(folder.snapshots.is_empty());
}

#[test]
fn moving_one_parked_document_keeps_other_tabs_and_transfers_its_snapshot() {
    let (directory, session, documents) = setup();
    let root = r"C:\Notes";
    let path = format!("{root}/note.md");
    keep(&session, "main", "personal", root);
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    session
        .report("main", KeptWindow {
            state: json!({ "version": 1, "folderPath": null, "activeTabIndex": null, "tabs": [] }),
            snapshot_ids: vec![],
        }, vec![])
        .unwrap();
    let parked = session.parked_document("personal", &path).unwrap();
    assert_eq!(parked.snapshots["saved"], "Saved edits");

    let mut stale = parked.tab.clone();
    stale["snapshotId"] = "older".into();
    assert!(
        session
            .move_parked_document("main", "personal", &stale, &documents)
            .is_err()
    );
    session
        .move_parked_document("main", "personal", &parked.tab, &documents)
        .unwrap();

    let reopened = KeptSession::default();
    reopened.load(directory.path.clone());
    let standalone = reopened.take("main", || "unexpected".into()).0.unwrap();
    assert_eq!(standalone.context_id, None);
    assert_eq!(standalone.state["tabs"], json!([parked.tab]));
    assert_eq!(standalone.snapshots["saved"], "Saved edits");
    let (folder, _) = reopened
        .select_named("other", Some("personal"), &documents, false)
        .unwrap();
    let folder = folder.unwrap();
    assert_eq!(folder.state["activeTabIndex"], 0);
    assert_eq!(folder.state["tabs"][0]["kind"], "untitled");
    assert_eq!(folder.snapshots["draft"], "Untitled edits");
    assert!(!folder.snapshots.contains_key("saved"));
}

#[test]
fn a_failed_snapshot_report_never_replaces_the_current_record() {
    let (directory, session, _) = setup();
    keep(&session, "main", "personal", r"C:\Notes");
    let before = session.inner().entries[0].window.clone();
    fs::remove_file(directory.path("session.json")).unwrap();
    fs::create_dir(directory.path("session.json")).unwrap();
    let mut after = before.clone();
    after.state["tabs"][0]["snapshotId"] = "new-saved".into();
    after.snapshot_ids[0] = "new-saved".into();
    assert!(
        session
            .report_context(
                "main",
                Some("personal"),
                true,
                after,
                vec![super::super::SnapshotText {
                    id: "new-saved".into(),
                    text: "Latest text".into()
                }]
            )
            .is_err()
    );
    assert_eq!(session.inner().entries[0].window, before);
    assert_eq!(
        fs::read_to_string(directory.path("snapshots/saved.md")).unwrap(),
        "Saved edits"
    );
}

#[test]
fn only_one_concurrent_selection_claims_a_parked_folder() {
    let (_directory, session, documents) = setup();
    keep(&session, "main", "personal", r"C:\Notes");
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    let session = Arc::new(session);
    let documents = Arc::new(documents);
    let barrier = Arc::new(Barrier::new(2));
    let workers: Vec<_> = ["window-2", "window-3"]
        .into_iter()
        .map(|label| {
            let session = session.clone();
            let documents = documents.clone();
            let barrier = barrier.clone();
            thread::spawn(move || {
                barrier.wait();
                session
                    .select_named(label, Some("personal"), &documents, false)
                    .unwrap()
                    .1
            })
        })
        .collect();
    let focused: Vec<_> = workers
        .into_iter()
        .map(|worker| worker.join().unwrap())
        .collect();
    assert_eq!(focused.iter().filter(|label| label.is_none()).count(), 1);
    assert_eq!(
        session
            .inner()
            .entries
            .iter()
            .filter(|entry| matches!(entry.owner, Owner::Window(_)))
            .count(),
        1
    );
}

#[test]
fn selecting_a_nested_path_creates_one_session_without_a_bookmark() {
    let (directory, session, documents) = setup();
    let nested = directory.create_directory("nested");
    let path = nested.to_str().unwrap();
    keep(&session, "main", "parent", directory.path.to_str().unwrap());
    let source = session.inner().entries[0].window.clone();
    let session = Arc::new(session);
    let documents = Arc::new(documents);
    let barrier = Arc::new(Barrier::new(2));
    let selections: Vec<_> = thread::scope(|scope| {
        ["window-2", "window-3"]
            .map(|label| {
                let session = &session;
                let documents = &documents;
                let barrier = &barrier;
                scope.spawn(move || {
                    barrier.wait();
                    (
                        label,
                        session.select_folder_path(label, path, documents).unwrap(),
                    )
                })
            })
            .into_iter()
            .map(|worker| worker.join().unwrap())
            .collect()
    });
    let (owner, restored) = selections
        .iter()
        .find_map(|(label, (restored, _))| restored.as_ref().map(|window| (*label, window)))
        .unwrap();
    assert_eq!(restored.state["folderPath"], path);
    assert_eq!(restored.state["tabs"], json!([]));
    assert!(
        selections
            .iter()
            .any(|(_, (_, focused))| focused.as_deref() == Some(owner))
    );
    let inner = session.inner();
    assert_eq!(inner.named_snapshot().folders.len(), 1);
    assert_eq!(inner.named_snapshot().sessions.len(), 2);
    assert_eq!(inner.entries[0].window, source);
}

#[test]
fn preexisting_ordinary_folder_window_takes_precedence_over_creating_a_session() {
    let (directory, session, documents) = setup();
    let path = directory.path.to_str().unwrap();
    documents.set_folder_path("main", Some(format!("{path}/")));
    let (restored, focus) = session
        .select_folder_path("window-2", path, &documents)
        .unwrap();
    assert!(restored.is_none());
    assert_eq!(focus.as_deref(), Some("main"));
    assert!(session.inner().entries.is_empty());

    session
        .create_named(None, "notes".into(), "Notes".into(), path.into(), false)
        .unwrap();
    let (restored, focus) = session
        .select_named("window-2", Some("notes"), &documents, true)
        .unwrap();
    assert!(restored.is_none());
    assert_eq!(focus.as_deref(), Some("main"));
    let (restored, focus) = session
        .select_folder_path("window-2", path, &documents)
        .unwrap();
    assert!(restored.is_none());
    assert_eq!(focus.as_deref(), Some("main"));

    documents.set_folder_path("main", None);
    assert!(
        session
            .select_folder_path("window-3", path, &documents)
            .unwrap()
            .0
            .is_some()
    );
}

#[test]
fn ordinary_roots_are_available_for_folder_focus_before_their_windows_report() {
    let (directory, session, _) = setup();
    let root = directory.path.to_str().unwrap();
    let nested = directory.create_directory("nested");
    let nested_path = nested.to_str().unwrap();
    for (label, path) in [("main", root), ("window-2", nested_path)] {
        session.report(label, draft_window(path), vec![]).unwrap();
    }

    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    let documents = WindowDocuments::default();
    let (_, windows) =
        restarted.take_with_documents("main", || "window-2".into(), Some(&documents));
    assert_eq!(windows, ["window-2"]);
    let (restored, focus) = restarted
        .select_folder_path("window-3", nested_path, &documents)
        .unwrap();
    assert!(restored.is_none());
    assert_eq!(focus.as_deref(), Some("window-2"));
    assert!(restarted.inner().named_snapshot().sessions.is_empty());
}

#[test]
fn selecting_a_missing_path_leaves_the_source_and_retained_drafts_in_place() {
    let (directory, session, documents) = setup();
    let missing = directory.path("missing");
    let path = missing.to_str().unwrap();
    keep(&session, "main", "source", directory.path.to_str().unwrap());
    let revision = session.inner().revision;
    assert!(matches!(
        session.select_folder_path("window-2", path, &documents),
        Err(KeptSessionError::FolderUnavailable { path: missing, .. }) if missing == path
    ));
    let inner = session.inner();
    assert_eq!(inner.revision, revision);
    assert_eq!(inner.context_id("main"), Some("source"));
    assert_eq!(inner.named_snapshot().sessions.len(), 1);
}

#[test]
fn opening_an_unbookmarked_path_restores_its_parked_drafts_and_checks_document_ownership() {
    let (directory, session, documents) = setup();
    let path = directory.path.to_str().unwrap();
    keep(&session, "main", "notes", path);
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    session
        .edit_named(
            "notes",
            NamedFolderChanges {
                remove: true,
                ..Default::default()
            },
            &documents,
        )
        .unwrap();
    documents.assign_context("other", vec![(format!("{path}/note.md"), false)]);
    assert!(matches!(
        session.select_folder_path("window-2", path, &documents),
        Err(KeptSessionError::ContextBusy)
    ));
    assert!(session.inner().context_id("window-2").is_none());
    documents.assign_context("other", Vec::new());
    let (restored, focus) = session
        .select_folder_path("window-3", path, &documents)
        .unwrap();
    let restored = restored.unwrap();
    assert!(focus.is_none());
    assert_eq!(restored.context_id.as_deref(), Some("notes"));
    assert_eq!(restored.snapshots["draft"], "Untitled edits");
    assert!(session.inner().bookmarks.is_empty());
}

#[test]
fn parked_document_rejects_a_copy_even_when_its_file_is_missing() {
    let (directory, session, windows) = setup();
    let root = directory.path.to_str().unwrap();
    keep(&session, "main", "personal", root);
    session.select_named("main", None, &windows, false).unwrap();
    let path = directory.path("note.md");
    let request = serde_json::from_value(json!({
        "path": path, "content": "copy", "encoding": {"name":"UTF-8","bom":false}
    }))
    .unwrap();
    let result = crate::document::copy::write_copy(
        &crate::revision_history::History::new(None),
        &windows,
        &session,
        request,
    );
    assert!(matches!(
        result,
        Err(crate::document::SaveMarkdownFileError::CopyTargetInUse { .. })
    ));
    assert!(!path.exists());
}

#[test]
fn duplicate_sees_the_same_dirty_draft_before_and_after_opening_its_session() {
    let (_directory, session, windows) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    session.select_named("main", None, &windows, false).unwrap();
    let drafts = || serde_json::to_value(session.unsaved_elsewhere(&windows, "main")).unwrap();
    assert_eq!(
        drafts(),
        json!([{"path":"C:/Notes/note.md","contextId":"personal"}])
    );
    session
        .select_named("window-2", Some("personal"), &windows, false)
        .unwrap();
    assert_eq!(
        drafts(),
        json!([{"path":"C:/Notes/note.md","contextId":null}])
    );
    assert!(session.unsaved_elsewhere(&windows, "window-2").is_empty());
    windows.assign_context("window-2", vec![("C:/Notes/note.md".into(), false)]);
    assert_eq!(drafts(), json!([]));
}

#[test]
fn parked_and_active_files_route_to_their_context_under_platform_path_identity() {
    let (_directory, session, documents) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    assert_eq!(
        session.with_document_owner("main", r"c:\NOTES\NOTE.md", |owner| owner),
        Some("personal".into())
    );
    session
        .select_named("window-2", Some("personal"), &documents, false)
        .unwrap();
    assert_eq!(
        session.with_document_owner("main", "C:/Notes/note.md", |owner| owner),
        None
    );
    assert_eq!(
        documents.window_holding(r"c:\notes\NOTE.md").as_deref(),
        Some("window-2")
    );
    assert_eq!(
        session.with_document_owner("window-2", "C:/Notes/note.md", |owner| owner),
        None
    );
    assert!(
        session
            .with_current_context("window-2", None, || ())
            .is_none()
    );
}

#[test]
fn selection_respects_files_claimed_by_an_unnamed_window() {
    let (_directory, session, documents) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    documents.assign_context("other", vec![(r"c:\notes\NOTE.md".into(), true)]);
    assert!(matches!(
        session.select_named("main", Some("personal"), &documents, false),
        Err(KeptSessionError::ContextBusy)
    ));
    assert!(session.inner().context_id("main").is_none());
}

#[test]
fn disabling_restart_keeps_named_drafts_but_opens_no_context_next_launch() {
    let (directory, session, documents) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    session.clear().unwrap();
    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    assert!(restarted.take("main", || "extra".into()).0.is_none());
    assert_eq!(restarted.inner().named_snapshot().folders.len(), 1);
    let restored = restarted
        .select_named("main", Some("personal"), &documents, false)
        .unwrap()
        .0
        .unwrap();
    assert_eq!(restored.snapshots["draft"], "Untitled edits");
}

#[test]
fn closing_a_secondary_named_window_parks_it_while_quitting_reopens_it() {
    let (directory, session, documents) = setup();
    keep(&session, "window-2", "personal", "C:/Notes");
    session.window_closed("window-2", false).unwrap();
    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    assert!(restarted.take("main", || "extra".into()).0.is_none());
    restarted
        .select_named("main", Some("personal"), &documents, false)
        .unwrap();
    restarted.window_closed("main", true).unwrap();
    let quit_restored = KeptSession::default();
    quit_restored.load(directory.path.clone());
    assert_eq!(
        quit_restored
            .take("main", || "extra".into())
            .0
            .unwrap()
            .context_id
            .as_deref(),
        Some("personal")
    );
}

#[test]
fn crash_reopens_active_contexts_and_leaves_parked_contexts_available() {
    let (directory, session, documents) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    keep(&session, "window-2", "studies", "C:/Studies");
    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    let (restored, windows) = restarted.take("main", || "unexpected".into());
    assert_eq!(restored.unwrap().context_id.as_deref(), Some("studies"));
    assert!(windows.is_empty());
    assert_eq!(restarted.inner().named_snapshot().folders.len(), 2);
}

#[test]
fn unbookmarking_active_work_preserves_ownership_tabs_snapshots_and_document_files() {
    let (directory, session, documents) = setup();
    directory.write_file_with_content("note.md", "On disk");
    let root = directory.path.to_string_lossy().into_owned();
    keep(&session, "main", "personal", &root);
    let original = session.inner().entries[0].window.clone();
    session
        .edit_named(
            "personal",
            NamedFolderChanges {
                remove: true,
                ..Default::default()
            },
            &documents,
        )
        .unwrap();
    assert!(session.inner().named_snapshot().folders.is_empty());
    assert_eq!(session.inner().context_id("main"), Some("personal"));
    assert_eq!(session.inner().entries[0].window, original);
    assert_eq!(
        fs::read_to_string(directory.path("note.md")).unwrap(),
        "On disk"
    );
    assert_eq!(
        fs::read_to_string(directory.path("snapshots/draft.md")).unwrap(),
        "Untitled edits"
    );
    session
        .report_context("main", Some("personal"), false, original, vec![])
        .unwrap();
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    let snapshot = restarted.inner().named_snapshot();
    assert!(snapshot.folders.is_empty());
    assert!(snapshot.sessions[0].has_unsaved_drafts);
    assert!(snapshot.sessions[0].window_label.is_none());
    let restored = restarted
        .select_named("main", Some("personal"), &documents, false)
        .unwrap()
        .0
        .unwrap();
    assert_eq!(restored.snapshots["draft"], "Untitled edits");
}

#[test]
fn editing_a_bookmark_destination_never_relocates_or_closes_its_original_session() {
    let (_directory, session, documents) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    let original = session.inner().entries[0].window.clone();
    session
        .edit_named(
            "personal",
            NamedFolderChanges {
                name: Some("Writing".into()),
                path: Some("C:/Writing".into()),
                ..Default::default()
            },
            &documents,
        )
        .unwrap();
    assert_eq!(session.inner().context_id("main"), Some("personal"));
    assert_eq!(session.inner().entries[0].window, original);
    let snapshot = session.inner().named_snapshot();
    assert_eq!(snapshot.folders[0].folder.path, "C:/Writing");
    assert_eq!(snapshot.folders[0].folder.name, "Writing");
    assert_ne!(snapshot.folders[0].context_id.as_deref(), Some("personal"));
    assert_eq!(snapshot.sessions.len(), 2);
}

#[test]
fn adding_another_bookmark_does_not_replace_current_work_and_deduplicates_paths() {
    let (_directory, session, _) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    session
        .create_named(
            Some("main"),
            "writing".into(),
            "Writing".into(),
            "C:/Writing".into(),
            false,
        )
        .unwrap();
    assert_eq!(session.inner().context_id("main"), Some("personal"));
    assert_eq!(session.inner().named_snapshot().folders.len(), 2);
    assert!(matches!(
        session.create_named(
            Some("other"),
            "duplicate".into(),
            "Other".into(),
            r"c:\WRITING".into(),
            false
        ),
        Err(KeptSessionError::DuplicateBookmark)
    ));
}

#[test]
fn migrates_version_two_bookmarks_without_duplicating_or_losing_sessions() {
    let (directory, session, documents) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    let mut record: serde_json::Value =
        serde_json::from_slice(&fs::read(directory.path("session.json")).unwrap()).unwrap();
    record["version"] = 2.into();
    record.as_object_mut().unwrap().remove("bookmarks");
    fs::write(
        directory.path("session.json"),
        serde_json::to_vec(&record).unwrap(),
    )
    .unwrap();
    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    assert_eq!(
        restarted.inner().named_snapshot().folders[0].folder.id,
        "personal"
    );
    assert_eq!(restarted.inner().entries.len(), 1);
    restarted.take("main", || "extra".into());
    restarted
        .edit_named(
            "personal",
            NamedFolderChanges {
                remove: true,
                ..Default::default()
            },
            &documents,
        )
        .unwrap();
    let again = KeptSession::default();
    again.load(directory.path.clone());
    assert!(again.inner().named_snapshot().folders.is_empty());
    assert_eq!(
        again.take("main", || "extra".into()).0.unwrap().snapshots["draft"],
        "Untitled edits"
    );
}

#[test]
fn failed_bookmark_persistence_rolls_back_metadata_without_touching_the_session() {
    let (directory, session, documents) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    fs::remove_file(directory.path("session.json")).unwrap();
    fs::create_dir(directory.path("session.json")).unwrap();
    assert!(
        session
            .edit_named(
                "personal",
                NamedFolderChanges {
                    remove: true,
                    ..Default::default()
                },
                &documents
            )
            .is_err()
    );
    assert_eq!(session.inner().named_snapshot().folders.len(), 1);
    assert_eq!(session.inner().context_id("main"), Some("personal"));
}

#[test]
fn bookmark_directory_validation_rejects_missing_paths_and_regular_files() {
    let directory = TestDirectory::new("bookmark-validation");
    directory.write_file_with_content("note.md", "text");
    assert!(validate_bookmark_directory(&directory.path.to_string_lossy()).is_ok());
    for path in [directory.path("missing"), directory.path("note.md")] {
        assert!(matches!(
            validate_bookmark_directory(&path.to_string_lossy()),
            Err(KeptSessionError::FolderUnavailable { .. })
        ));
    }
}

#[test]
fn migrates_version_one_windows_and_snapshots_without_losing_unsaved_text() {
    let (directory, session, _) = setup();
    fs::create_dir(directory.path("snapshots")).unwrap();
    fs::write(directory.path("snapshots/draft.md"), "Legacy draft").unwrap();
    fs::write(
        directory.path("session.json"),
        serde_json::to_vec(&json!({ "version": 1, "windows": [draft_window("C:/Notes")] }))
            .unwrap(),
    )
    .unwrap();
    session.load(directory.path.clone());
    let restored = session.take("main", || "extra".into()).0.unwrap();
    assert_eq!(restored.snapshots["draft"], "Legacy draft");
    assert!(restored.context_id.is_none());
}

#[test]
fn a_late_report_cannot_reenable_restart_after_it_was_disabled() {
    let (directory, session, _) = setup();
    session
        .report("main", draft_window("C:/Notes"), vec![])
        .unwrap();
    session.clear().unwrap();
    session
        .report("main", draft_window("C:/Notes"), vec![])
        .unwrap();
    assert!(!directory.path("session.json").exists());
    assert!(session.inner().entries.is_empty());
}

#[test]
fn startup_reserves_named_files_before_their_windows_have_restored_editors() {
    let (directory, session, documents) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    restarted.take_with_documents("main", || "window-2".into(), Some(&documents));
    assert_eq!(
        documents.window_holding(r"c:\NOTES\NOTE.md").as_deref(),
        Some("main")
    );
}

#[test]
fn invalid_context_payloads_and_stale_removal_are_rejected_without_mutation() {
    let (_directory, session, documents) = setup();
    assert!(matches!(
        session.report(
            "main",
            KeptWindow {
                state: serde_json::Value::Null,
                snapshot_ids: vec![]
            },
            vec![]
        ),
        Err(KeptSessionError::InvalidContext)
    ));
    keep(&session, "main", "personal", "C:/Notes");
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    assert!(matches!(
        session.edit_named(
            "personal",
            NamedFolderChanges {
                remove: true,
                expected_revision: Some(0),
                ..Default::default()
            },
            &documents
        ),
        Err(KeptSessionError::InvalidContext)
    ));
    assert_eq!(session.inner().entries.len(), 1);
}

#[test]
fn parked_file_ownership_matches_unc_paths_and_preserves_unix_case() {
    let (_directory, session, documents) = setup();
    keep(&session, "main", "personal", r"\\Server\Share");
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    assert_eq!(
        session.with_document_owner("main", "//server/share/NOTE.md", |owner| owner),
        Some("personal".into())
    );
    session
        .select_named("main", Some("personal"), &documents, false)
        .unwrap();
    let mut state = draft_window(r"\\Server\Share");
    state.state["tabs"][0]["path"] = "/Users/Ada/Note.md".into();
    session
        .report_context("main", Some("personal"), true, state, vec![])
        .unwrap();
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    assert_eq!(
        session.with_document_owner("main", "/Users/Ada/Note.md", |owner| owner),
        Some("personal".into())
    );
    assert_eq!(
        session.with_document_owner("main", "/users/ada/note.md", |owner| owner),
        None
    );
}

#[test]
fn file_only_bookmarks_survive_clear_and_restart_without_a_folder_session() {
    let (directory, session, documents) = setup();
    let path = directory.path("note.md");
    fs::write(&path, "text").unwrap();
    let path = path.to_string_lossy().into_owned();
    validate_destination(&path, true).unwrap();
    session
        .create_named(
            Some("main"),
            "note".into(),
            "Read".into(),
            path.clone(),
            true,
        )
        .unwrap();
    assert_eq!(
        session.create_named(
            Some("second"),
            "duplicate".into(),
            "Test".into(),
            path.replace('\\', "/").to_lowercase(),
            true
        ),
        Err(KeptSessionError::DuplicateBookmark)
    );
    session.clear().unwrap();
    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    let snapshot = serde_json::to_value(restarted.inner().named_snapshot()).unwrap();
    assert_eq!(snapshot["sessions"], json!([]));
    assert_eq!(snapshot["folders"][0]["isFile"], true);
    assert_eq!(snapshot["folders"][0]["contextId"], serde_json::Value::Null);
    assert_eq!(snapshot["folders"][0]["path"], path);
    fs::remove_file(&path).unwrap();
    assert_eq!(
        validate_destination(&path, true),
        Err(KeptSessionError::FileUnavailable)
    );
    restarted
        .edit_named(
            "note",
            NamedFolderChanges {
                name: Some("Missing".into()),
                ..Default::default()
            },
            &documents,
        )
        .unwrap();
    assert_eq!(
        restarted.inner().named_snapshot().folders[0].folder.name,
        "Missing"
    );
    restarted
        .edit_named(
            "note",
            NamedFolderChanges {
                remove: true,
                ..Default::default()
            },
            &documents,
        )
        .unwrap();
    assert!(restarted.inner().named_snapshot().folders.is_empty());
}

#[test]
fn file_and_parent_renames_preserve_labels_and_parked_draft_ownership() {
    let (directory, session, documents) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    session
        .create_named(
            Some("main"),
            "file".into(),
            "Custom".into(),
            "C:/Notes/note.md".into(),
            true,
        )
        .unwrap();
    session
        .rename_documents("C:/Note", "C:/Wrong", &documents, || Ok(()))
        .unwrap();
    session
        .rename_documents(
            r"c:\NOTES\note.md",
            "C:/Notes/New.md",
            &documents,
            || Ok(()),
        )
        .unwrap();
    session
        .rename_documents("C:/Notes", "C:/Moved", &documents, || Ok(()))
        .unwrap();
    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    let snapshot = restarted.inner().named_snapshot();
    assert!(
        snapshot
            .folders
            .iter()
            .any(|item| !item.folder.is_file && item.folder.path == "C:/Moved")
    );
    assert_eq!(snapshot.sessions[0].folder.path, "C:/Moved");
    let file = &snapshot
        .folders
        .iter()
        .find(|item| item.folder.is_file)
        .unwrap()
        .folder;
    assert_eq!(file.name, "Custom");
    assert_eq!(path_identity_key(&file.path), "c:/moved/new.md");
    assert_eq!(
        restarted
            .with_document_owner("other", &file.path, |id| id)
            .as_deref(),
        Some("personal")
    );
    let restored = restarted
        .select_named("main", Some("personal"), &documents, false)
        .unwrap()
        .0
        .unwrap();
    assert_eq!(restored.state["folderPath"], "C:/Moved");
    assert_eq!(restored.state["tabs"][0]["path"], file.path);
    assert_eq!(restored.snapshots["saved"], "Saved edits");
}

#[test]
fn a_fresh_report_can_include_a_new_document_at_a_reused_path() {
    let (_directory, session, documents) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    for (from, to) in [
        ("C:/Notes/note.md", "C:/Notes/b.md"),
        ("C:/Notes/b.md", "C:/Notes/c.md"),
    ] {
        session
            .rename_documents(from, to, &documents, || Ok(()))
            .unwrap();
    }
    let mut window = session.inner().entries[0].window.clone();
    window.state["tabs"]
        .as_array_mut()
        .unwrap()
        .push(json!({"kind":"saved","path":"C:/Notes/note.md","isDirty":false,"snapshotId":null}));
    session
        .report_context("main", Some("personal"), true, window, vec![])
        .unwrap();
    assert!(session.inner().superseded_paths.is_empty());
}

#[test]
fn reusing_only_the_original_path_before_the_next_report_keeps_new_drafts() {
    let (directory, session, documents) = setup();
    let root = directory.create_directory("Notes");
    let root = root.to_str().unwrap();
    keep(&session, "main", "personal", root);
    let old = format!("{root}/note.md");
    let new = format!("{root}/moved.md");
    fs::write(&old, "old").unwrap();
    session
        .rename_documents(&old, &new, &documents, || {
            fs::rename(&old, &new).unwrap();
            Ok(())
        })
        .unwrap();
    fs::write(&old, "fresh").unwrap();
    let mut window = draft_window(root);
    window.snapshot_ids[0] = "fresh".into();
    window.state["tabs"][0]["snapshotId"] = "fresh".into();
    session
        .report_context(
            "main",
            Some("personal"),
            true,
            window,
            vec![super::super::SnapshotText {
                id: "fresh".into(),
                text: "fresh edits".into(),
            }],
        )
        .unwrap();
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    let restored = restarted
        .select_named("main", Some("personal"), &documents, false)
        .unwrap()
        .0
        .unwrap();
    assert_eq!(restored.state["tabs"][0]["path"], old);
    assert_eq!(restored.snapshots["fresh"], "fresh edits");
}

#[test]
fn partial_move_rebinds_only_completed_parked_drafts_after_restart() {
    let (directory, session, documents) = setup();
    let root = directory.create_directory("Notes");
    let root = root.to_str().unwrap();
    let from = format!("{root}/note.md");
    let to = format!("{root}/moved.md");
    let other = format!("{root}/other.md");
    fs::write(&from, "Saved").unwrap();
    keep(&session, "main", "personal", root);
    let mut window = draft_window(root);
    window.state["tabs"][1] = json!({
        "kind": "saved", "path": other, "isDirty": true, "snapshotId": "draft"
    });
    session
        .report_context("main", Some("personal"), true, window, vec![])
        .unwrap();
    session
        .select_named("main", None, &documents, false)
        .unwrap();

    session
        .relocate_documents(&from, &to, &documents, false, || {
            fs::rename(&from, &to).unwrap();
            Ok(((), None))
        })
        .unwrap();
    let failed = session.relocate_documents(
        &other,
        &format!("{root}/next.md"),
        &documents,
        false,
        || {
            Err::<((), _), _>(crate::folder::FolderEntryError::MissingEntry {
                path: other.clone(),
            })
        },
    );
    assert!(matches!(
        failed,
        Err(crate::folder::FolderEntryError::MissingEntry { .. })
    ));

    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    let restored = restarted
        .select_named("main", Some("personal"), &documents, false)
        .unwrap()
        .0
        .unwrap();
    for (tab, path, text) in [(0, to, "Saved edits"), (1, other, "Untitled edits")] {
        let entry = &restored.state["tabs"][tab];
        assert_eq!(entry["path"], path);
        assert_eq!(entry["isDirty"], true);
        assert_eq!(
            restored.snapshots[entry["snapshotId"].as_str().unwrap()],
            text
        );
    }
}

#[test]
fn move_rebases_a_live_drawing_snapshot_before_parking_and_restart() {
    let (directory, session, documents) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    let mut window = draft_window("C:/Notes");
    let id = "drawing-v1-original";
    window.snapshot_ids[0] = id.into();
    window.state["tabs"][0]["snapshotId"] = id.into();
    let scene = json!({"format":"leafdown-drawing","version":1,"id":"original","owner":"note.md","frames":[],"objects":[],"assets":[]});
    let snapshot = json!({"markdown":"# Draft","drawing":{"fingerprint":"before","unavailable":false,"dirty":true,"scene":scene}});
    session
        .report_context(
            "main",
            Some("personal"),
            true,
            window,
            vec![super::super::SnapshotText {
                id: id.into(),
                text: snapshot.to_string(),
            }],
        )
        .unwrap();
    let stale = session.inner().entries[0].window.clone();
    let target = "D:/Elsewhere/note - Copy.md";
    let (_, saved) = session
        .relocate_documents("C:/Notes/note.md", target, &documents, false, || {
            Ok(((), Some(["before".into(), "after".into()])))
        })
        .unwrap();
    assert!(saved);
    assert!(matches!(
        session.report_context("main", Some("personal"), true, stale, vec![]),
        Err(KeptSessionError::InvalidContext)
    ));
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    let restored = restarted
        .select_named("main", Some("personal"), &documents, false)
        .unwrap()
        .0
        .unwrap();
    let tab = &restored.state["tabs"][0];
    assert_eq!(restored.state["folderPath"], "C:/Notes");
    assert_eq!(tab["path"], target);
    let next = tab["snapshotId"].as_str().unwrap();
    assert_ne!(next, id);
    let draft: serde_json::Value = serde_json::from_str(&restored.snapshots[next]).unwrap();
    assert_eq!(draft["markdown"], "# Draft");
    assert_eq!(draft["drawing"]["scene"], scene);
    assert_eq!(draft["drawing"]["fingerprint"], "after");
}

#[test]
fn reads_version_three_bookmarks_without_a_file_flag() {
    let (directory, session, _) = setup();
    keep(&session, "main", "personal", "C:/Notes");
    let path = directory.path("session.json");
    let mut record: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    record["bookmarks"][0]
        .as_object_mut()
        .unwrap()
        .remove("isFile");
    fs::write(path, serde_json::to_vec(&record).unwrap()).unwrap();
    let restarted = KeptSession::default();
    restarted.load(directory.path.clone());
    let snapshot = restarted.inner().named_snapshot();
    assert!(!snapshot.folders[0].folder.is_file);
    assert_eq!(snapshot.folders[0].context_id.as_deref(), Some("personal"));
}

#[test]
fn refuses_a_move_onto_an_absent_file_with_a_parked_draft() {
    let (directory, session, documents) = setup();
    let root = directory.path.to_string_lossy().into_owned();
    keep(&session, "main", "personal", &root);
    let mut window = draft_window(&root);
    let from = format!("{root}/note.md");
    let to = format!("{root}/other.md");
    fs::write(&from, "original").unwrap();
    window.state["tabs"][1] =
        json!({"kind":"saved","path":to,"isDirty":true,"snapshotId":"draft","preview":false});
    session
        .report_context("main", Some("personal"), true, window, vec![])
        .unwrap();
    session
        .select_named("main", None, &documents, false)
        .unwrap();
    let result = session.rename_documents(&from, &to, &documents, || {
        fs::rename(&from, &to).unwrap();
        Ok(())
    });
    assert!(matches!(
        result,
        Err(crate::folder::FolderEntryError::AlreadyExists { .. })
    ));
    assert!(Path::new(&from).exists());
    assert!(!Path::new(&to).exists());
    let restored = session
        .select_named("main", Some("personal"), &documents, false)
        .unwrap()
        .0
        .unwrap();
    assert_eq!(restored.state["tabs"][0]["path"], from);
    assert_eq!(restored.state["tabs"][1]["path"], to);
    assert_eq!(restored.snapshots["saved"], "Saved edits");
    assert_eq!(restored.snapshots["draft"], "Untitled edits");
}

#[test]
fn normalizes_equivalent_file_spelling_before_creation_and_edits() {
    let (_directory, session, documents) = setup();
    session
        .create_named(
            Some("main"),
            "one".into(),
            "One".into(),
            "C:/Notes//./one.md".into(),
            true,
        )
        .unwrap();
    let snapshot = session.inner().named_snapshot();
    assert_eq!(
        path_identity_key(&snapshot.folders[0].folder.path),
        "c:/notes/one.md"
    );
    assert_eq!(
        session.create_named(
            Some("main"),
            "two".into(),
            "Two".into(),
            "C:/Notes/one.md".into(),
            true
        ),
        Err(KeptSessionError::DuplicateBookmark)
    );
    session
        .create_named(
            Some("main"),
            "two".into(),
            "Two".into(),
            "C:/Notes/two.md".into(),
            true,
        )
        .unwrap();
    let change = NamedFolderChanges {
        path: Some("C:/Notes/./one.md".into()),
        ..Default::default()
    };
    assert_eq!(
        session.edit_named("two", change, &documents),
        Err(KeptSessionError::DuplicateBookmark)
    );
    assert!(normalize_file_path("C:/Notes/../Notes/one.md".into()).is_err());
}
