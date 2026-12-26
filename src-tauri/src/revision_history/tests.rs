use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{Arc, Barrier},
};

use super::{CaptureOptions, History, SavedBytes, now_ns};
use crate::{
    document::{fingerprint_bytes, read_markdown_file_metadata, save_with_history},
    file_utils::{stage_file, staging_path, write_file_atomically},
    test_utils::TestDirectory,
    text_encoding::{DocumentEncoding, TextEncoding},
};

const UTF8: DocumentEncoding = DocumentEncoding::UTF8;

fn save(history: &History, path: &Path, content: &str) -> bool {
    history
        .save(
            path,
            SavedBytes {
                content: content.as_bytes(),
                sha256: &fingerprint_bytes(content.as_bytes()),
                encoding: UTF8,
            },
            CaptureOptions::default(),
            |_| Ok(()),
            |error| error,
        )
        .unwrap()
        .warning
}

fn archived(history: &History, path: &Path) -> Vec<Vec<u8>> {
    history.with_store(|store| {
        let store = store.unwrap();
        store
            .list(path)
            .unwrap()
            .into_iter()
            .map(|revision| store.read(path, revision.id).unwrap())
            .collect()
    })
}

fn revision_files(history: &History) -> Vec<PathBuf> {
    history.with_store(|store| {
        fs::read_dir(&store.unwrap().root)
            .unwrap()
            .flatten()
            .flat_map(|dir| {
                fs::read_dir(dir.path())
                    .unwrap()
                    .flatten()
                    .map(|file| file.path())
            })
            .filter(|path| {
                path.extension()
                    .is_some_and(|extension| extension == "revision")
            })
            .collect()
    })
}

#[test]
fn first_overwrite_and_changed_saves_capture_exact_bytes_and_unchanged_saves_do_not_duplicate() {
    let root = TestDirectory::new("history-byte-capture");
    let path = root.write_file_with_content("article.md", b"# Caf\xe9\r\n");
    let history = History::new(Some(root.path("history")));
    let original_encoding = DocumentEncoding {
        name: TextEncoding::Windows1252,
        bom: false,
    };
    let metadata = read_markdown_file_metadata(&path).unwrap();
    let save = |content: &str, expected| {
        tauri::async_runtime::block_on(save_with_history(
            history.clone(),
            path.to_str().unwrap().to_owned(),
            content.to_owned(),
            UTF8,
            Some(expected),
            None,
            Some(CaptureOptions {
                original_encoding: Some(original_encoding),
                ..CaptureOptions::default()
            }),
        ))
        .unwrap()
    };

    let first = save("# Café!\n", metadata);
    assert!(!first.history_warning);
    let second = save("# Café!\n", first.metadata);
    assert!(!second.history_warning);
    assert_eq!(
        archived(&history, &path),
        vec!["# Café!\n".as_bytes().to_vec(), b"# Caf\xe9\r\n".to_vec()]
    );

    history.with_store(|store| {
        let revisions = store.unwrap().list(&path).unwrap();
        assert_eq!(revisions[0].encoding, Some(UTF8));
        assert_eq!(revisions[1].encoding, Some(original_encoding));
        assert_eq!(revisions[1].sha256, fingerprint_bytes(b"# Caf\xe9\r\n"));
    });
}

#[test]
fn save_as_starts_a_new_lineage_even_when_replacing_a_destination_with_history() {
    let root = TestDirectory::new("history-save-as");
    let history = History::new(Some(root.path("history")));
    let source = root.path("source.md");
    let target = root.path("target.md");
    assert!(!save(&history, &source, "source"));
    assert!(!save(&history, &target, "obsolete"));
    assert!(!save(&history, &target, "previous target"));
    let result = tauri::async_runtime::block_on(save_with_history(
        history.clone(),
        target.to_str().unwrap().to_owned(),
        "source".to_owned(),
        UTF8,
        None,
        None,
        Some(CaptureOptions {
            new_lineage: true,
            expected_fingerprint: Some(fingerprint_bytes(b"previous target")),
            ..CaptureOptions::default()
        }),
    ))
    .unwrap();
    assert!(!result.history_warning);
    assert_eq!(archived(&history, &source), vec![b"source".to_vec()]);
    assert_eq!(
        archived(&history, &target),
        vec![b"source".to_vec(), b"previous target".to_vec()]
    );
    assert_eq!(revision_files(&history).len(), 5);
}

#[test]
fn a_folder_replacement_keeps_existing_history_without_creating_a_revision() {
    let root = TestDirectory::new("history-folder-replacement");
    let history = History::new(Some(root.path("history")));
    let path = root.path("article.md");
    assert!(!save(&history, &path, "first"));

    let outcome =
        tauri::async_runtime::block_on(crate::folder::write_folder_replacement_with_history(
            history.clone(),
            root.path.to_str().unwrap().to_owned(),
            vec![crate::folder::FolderReplacementFile {
                path: path.to_str().unwrap().to_owned(),
                content: "replaced in folder".to_owned(),
                encoding: UTF8,
                expected_metadata: read_markdown_file_metadata(&path).unwrap(),
                expected_fingerprint: fingerprint_bytes(b"first"),
            }],
        ))
        .unwrap();
    assert!(matches!(
        outcome.as_slice(),
        [crate::folder::FolderReplacementOutcome::Written { .. }]
    ));
    assert_eq!(fs::read(&path).unwrap(), b"replaced in folder");
    assert_eq!(archived(&history, &path), vec![b"first".to_vec()]);
}

#[test]
fn leafdown_renames_files_and_folders_with_their_history_and_delete_clears_it() {
    let root = TestDirectory::new("history-folder-entry");
    let history = History::new(Some(root.path("history")));
    let folder = root.create_directory("notes");
    let path = folder.join("article.md");
    assert!(!save(&history, &path, "first"));
    let rename = |path: &Path, name: &str| {
        let result = crate::folder::rename_entry_with_history(
            &history,
            root.path.to_str().unwrap(),
            path.to_str().unwrap(),
            name,
            path.is_dir(),
            &Default::default(),
            &Default::default(),
        )
        .unwrap();
        PathBuf::from(result.path)
    };
    let moved_file = rename(&path, "renamed");
    let moved_folder = rename(&folder, "moved");
    let moved_file = moved_folder.join(moved_file.file_name().unwrap());
    assert!(!save(&history, &moved_file, "second"));
    assert_eq!(
        archived(&history, &moved_file),
        vec![b"second".to_vec(), b"first".to_vec()]
    );

    let failure = history.delete(&moved_folder, || Err(io::ErrorKind::PermissionDenied));
    assert!(failure.is_err());
    assert_eq!(revision_files(&history).len(), 2);

    history
        .delete(&moved_folder, || {
            fs::remove_file(&moved_file)?;
            fs::remove_dir(&moved_folder)
        })
        .unwrap();
    assert!(revision_files(&history).is_empty());
}

#[test]
fn external_move_replacement_and_path_reuse_detach_the_previous_history() {
    let root = TestDirectory::new("history-external-mutations");
    let history_dir = root.path("history");
    let history = History::new(Some(history_dir.clone()));
    let path = root.path("article.md");
    let moved = root.path("moved.md");
    assert!(!save(&history, &path, "first"));
    fs::rename(&path, &moved).unwrap();
    tauri::async_runtime::block_on(crate::document::open_with_history(
        history.clone(),
        moved.to_str().unwrap().to_owned(),
        None,
    ))
    .unwrap();
    fs::rename(&moved, &path).unwrap();
    assert!(
        archived(&history, &path).is_empty(),
        "an observed move must detach permanently"
    );

    assert!(!save(&history, &path, "second"));
    write_file_atomically(&path, b"second").unwrap();
    assert!(
        archived(&history, &path).is_empty(),
        "matching bytes do not prove identity"
    );

    assert!(!save(&history, &path, "third"));
    fs::remove_file(&path).unwrap();
    assert!(archived(&history, &path).is_empty());
    assert!(!save(&history, &path, "third"));
    assert_eq!(
        archived(&History::new(Some(history_dir)), &path),
        vec![b"third".to_vec()]
    );
    assert_eq!(revision_files(&history).len(), 6);
}

fn interrupted_save(history: &History, path: &Path, replace: bool, replacement: &[u8]) {
    let mut staged = stage_file(path, |file| file.write_all(replacement)).unwrap();
    history.with_store(|store| {
        let capture = store
            .unwrap()
            .prepare(path, staged.path(), Some(CaptureOptions::default()))
            .unwrap()
            .unwrap();
        capture
            .write_intent(staged.path(), &fingerprint_bytes(replacement))
            .unwrap();
        if replace {
            staged.persist(path).unwrap();
        }
    });
}

#[test]
fn save_as_captures_the_destination_bytes_after_reconciling_an_interrupted_save() {
    let root = TestDirectory::new("history-interrupted-save-as");
    let history_path = root.path("history");
    let path = root.path("destination.md");
    let history = History::new(Some(history_path.clone()));
    assert!(!save(&history, &path, "previous"));
    interrupted_save(&history, &path, true, b"interrupted save");

    let restarted = History::new(Some(history_path));
    let result = tauri::async_runtime::block_on(save_with_history(
        restarted.clone(),
        path.to_str().unwrap().to_owned(),
        "new lineage".to_owned(),
        UTF8,
        None,
        None,
        Some(CaptureOptions {
            new_lineage: true,
            expected_fingerprint: Some(fingerprint_bytes(b"interrupted save")),
            ..CaptureOptions::default()
        }),
    ))
    .unwrap();
    assert!(!result.history_warning);
    assert_eq!(
        archived(&restarted, &path),
        vec![b"new lineage".to_vec(), b"interrupted save".to_vec()]
    );
}

#[test]
fn restart_reconciles_an_interrupted_save_from_the_staged_identity_and_checksum() {
    let root = TestDirectory::new("history-pending-save");
    let history_dir = root.path("history");
    let path = root.path("article.md");
    let history = History::new(Some(history_dir.clone()));
    assert!(!save(&history, &path, "first"));

    interrupted_save(&history, &path, false, b"interrupted before replacement");
    let restarted = History::new(Some(history_dir.clone()));
    assert_eq!(archived(&restarted, &path), vec![b"first".to_vec()]);
    interrupted_save(&restarted, &path, true, b"interrupted after replacement");
    let restarted = History::new(Some(history_dir.clone()));
    assert_eq!(archived(&restarted, &path), vec![b"first".to_vec()]);
    assert!(!save(&restarted, &path, "next save"));
    assert_eq!(
        archived(&restarted, &path),
        vec![b"next save".to_vec(), b"first".to_vec()]
    );

    interrupted_save(&restarted, &path, true, b"interrupted again");
    fs::write(&path, b"unexpected contents on the staged identity").unwrap();
    let restarted = History::new(Some(history_dir));
    assert!(archived(&restarted, &path).is_empty());
    assert_eq!(revision_files(&restarted).len(), 2);
}

#[test]
fn abandoned_staging_and_damaged_records_leave_healthy_revisions_readable() {
    let root = TestDirectory::new("history-corrupt-storage");
    let history_path = root.path("history");
    let history = History::new(Some(history_path.clone()));
    let path = root.path("healthy.md");
    let other = root.path("other.md");
    assert!(!save(&history, &path, "first"));
    let older = revision_files(&history).pop().unwrap();
    assert!(!save(&history, &path, "second"));
    let newest = revision_files(&history)
        .into_iter()
        .find(|file| file != &older)
        .unwrap();
    let abandoned = staging_path(&newest);
    fs::write(&abandoned, b"partial write").unwrap();
    let mut corrupt = fs::read(&newest).unwrap();
    *corrupt.last_mut().unwrap() ^= 1;
    fs::write(&newest, corrupt).unwrap();
    assert!(!save(&history, &other, "other"));
    let other_entry = revision_files(&history)
        .into_iter()
        .find(|file| file.parent() != older.parent())
        .unwrap();
    fs::write(other_entry.with_file_name("association.json"), b"{").unwrap();

    let restarted = History::new(Some(history_path));
    assert!(!abandoned.exists());
    assert_eq!(archived(&restarted, &path), vec![b"first".to_vec()]);
    assert_eq!(archived(&restarted, &other), vec![b"other".to_vec()]);
    assert!(!save(&restarted, &other, "another save"));
    assert_eq!(
        archived(&restarted, &other),
        vec![b"another save".to_vec(), b"other".to_vec()]
    );
    fs::remove_file(other_entry.with_file_name("association.json")).unwrap();
    write_file_atomically(&other, b"other").unwrap();
    assert!(archived(&restarted, &other).is_empty());
}

#[test]
fn inspection_of_a_missing_document_detaches_its_history_before_it_returns() {
    let root = TestDirectory::new("history-inspect-missing");
    let history = History::new(Some(root.path("history")));
    let path = root.path("article.md");
    let moved = root.path("moved.md");
    assert!(!save(&history, &path, "original"));
    let metadata = read_markdown_file_metadata(&path).unwrap();
    fs::rename(&path, &moved).unwrap();
    let state = tauri::async_runtime::block_on(crate::document::inspect_with_history(
        history.clone(),
        path.to_str().unwrap().to_owned(),
        metadata,
        fingerprint_bytes(b"original"),
    ))
    .unwrap();
    assert_eq!(state, crate::document::MarkdownFileState::Missing);
    fs::rename(&moved, &path).unwrap();
    assert!(archived(&history, &path).is_empty());
    assert_eq!(revision_files(&history).len(), 1);
}

#[test]
fn save_returns_its_own_metadata_when_an_external_edit_lands_during_capture() {
    let root = TestDirectory::new("history-save-metadata");
    let history = History::new(Some(root.path("history")));
    let path = root.path("article.md");
    history.with_store(|store| {
        store.unwrap().after_replace.set(Some(|path| {
            write_file_atomically(path, b"external replacement").unwrap();
        }));
    });
    let saved = tauri::async_runtime::block_on(save_with_history(
        history,
        path.to_str().unwrap().to_owned(),
        "mine".to_owned(),
        UTF8,
        None,
        None,
        None,
    ))
    .unwrap();
    assert_eq!(saved.metadata.size_bytes, 4);
    assert!(matches!(
        crate::document::inspect_markdown_file_state(&path, saved.metadata, &saved.fingerprint),
        Ok(crate::document::MarkdownFileState::ContentChanged { .. })
    ));
}

#[test]
fn external_overwrite_trusts_the_tabs_legacy_encoding_only_for_matching_baseline_bytes() {
    let root = TestDirectory::new("history-external-encoding");
    let history = History::new(Some(root.path("history")));
    let legacy = DocumentEncoding {
        name: TextEncoding::Windows1252,
        bom: false,
    };
    for (name, original, expected_encoding) in [
        ("replaced.md", b"previous".as_slice(), None),
        ("touched.md", b"caf\xe9".as_slice(), Some(legacy)),
    ] {
        let path = root.write_file_with_content(name, original);
        let metadata = read_markdown_file_metadata(&path).unwrap();
        write_file_atomically(&path, b"caf\xe9").unwrap();
        let saved = tauri::async_runtime::block_on(save_with_history(
            history.clone(),
            path.to_str().unwrap().to_owned(),
            "replacement".to_owned(),
            UTF8,
            Some(metadata),
            Some(true),
            Some(CaptureOptions {
                original_encoding: Some(legacy),
                original_fingerprint: Some(fingerprint_bytes(original)),
                ..CaptureOptions::default()
            }),
        ))
        .unwrap();
        assert!(!saved.history_warning);
        history.with_store(|store| {
            let store = store.unwrap();
            let revisions = store.list(&path).unwrap();
            assert_eq!(revisions[1].encoding, expected_encoding);
            assert_eq!(store.read(&path, revisions[1].id).unwrap(), b"caf\xe9");
        });
    }
}

#[test]
fn expired_entries_are_removed_even_if_publication_fails_on_a_full_store() {
    let root = TestDirectory::new("history-prune-before-allocation");
    let history = History::new(Some(root.path("history")));
    let path = root.path("article.md");
    assert!(!save(&history, &path, "expired"));
    let previous = revision_files(&history).pop().unwrap();
    {
        let mut store = history.store.as_ref().unwrap().lock().unwrap();
        store.limits.age_ns = 1;
        store.publish_error.set(Some(io::ErrorKind::StorageFull));
    }
    assert!(save(&history, &path, "saved"));
    assert_eq!(fs::read(path).unwrap(), b"saved");
    assert!(!previous.exists());
}

#[test]
fn unavailable_storage_and_injected_disk_full_leave_markdown_saved() {
    let root = TestDirectory::new("history-storage-failure");
    let history = History::new(Some(root.write_file("blocked")));
    let path = root.path("article.md");
    assert!(save(&history, &path, "first"));
    assert_eq!(fs::read(&path).unwrap(), b"first");

    let history = History::new(Some(root.path("history")));
    assert!(!save(&history, &path, "second"));
    history.with_store(|store| {
        store
            .unwrap()
            .publish_error
            .set(Some(io::ErrorKind::StorageFull))
    });
    assert!(save(&history, &path, "third"));
    assert_eq!(fs::read(&path).unwrap(), b"third");
    assert_eq!(
        archived(&history, &path),
        vec![b"second".to_vec(), b"first".to_vec()]
    );
    assert!(!save(&history, &path, "fourth"));
}

#[test]
fn pruning_failure_reports_a_warning_without_losing_previous_history() {
    let root = TestDirectory::new("history-pruning-failure");
    let path = root.path("article.md");
    let history = History::new(Some(root.path("history")));
    assert!(!save(&history, &path, "first"));
    let entry = revision_files(&history).pop().unwrap();
    let blocked = entry.with_file_name(format!("{}.revision", uuid::Uuid::new_v4()));
    fs::create_dir(&blocked).unwrap();
    assert!(save(&history, &path, "second"));
    assert_eq!(fs::read(&path).unwrap(), b"second");
    assert_eq!(archived(&history, &path), vec![b"first".to_vec()]);
}

#[test]
fn a_failed_write_after_history_preparation_keeps_the_saved_lineage() {
    let root = TestDirectory::new("history-blocked-write");
    let path = root.path("article.md");
    let history = History::new(Some(root.path("history")));
    assert!(!save(&history, &path, "first"));

    #[cfg(windows)]
    let locked = {
        use std::os::windows::fs::OpenOptionsExt;
        OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&path)
            .unwrap()
    };
    #[cfg(not(windows))]
    let locked = OpenOptions::new().read(true).open(&path).unwrap();
    let verify_count = std::cell::Cell::new(0);
    let result = history.save(
        &path,
        SavedBytes {
            content: b"failed",
            sha256: &fingerprint_bytes(b"failed"),
            encoding: UTF8,
        },
        CaptureOptions::default(),
        |_| {
            verify_count.set(verify_count.get() + 1);
            if cfg!(not(windows)) && verify_count.get() == 2 {
                return Err(io::Error::from(io::ErrorKind::PermissionDenied));
            }
            Ok(())
        },
        |error| error,
    );
    drop(locked);
    assert!(result.is_err());
    assert_eq!(verify_count.get(), 2);
    assert_eq!(fs::read(&path).unwrap(), b"first");
    assert_eq!(archived(&history, &path), vec![b"first".to_vec()]);
}

#[test]
fn concurrent_saves_from_the_same_version_cannot_both_commit() {
    let root = TestDirectory::new("history-concurrent-save");
    let path = root.path("article.md");
    let history = History::new(Some(root.path("history")));
    assert!(!save(&history, &path, "first"));
    let metadata = read_markdown_file_metadata(&path).unwrap();
    let start = Arc::new(Barrier::new(2));
    let results = std::thread::scope(|scope| {
        ["one change", "a second change"]
            .map(|content| {
                let start = start.clone();
                let history = history.clone();
                let path = path.to_str().unwrap().to_owned();
                scope.spawn(move || {
                    start.wait();
                    tauri::async_runtime::block_on(save_with_history(
                        history,
                        path,
                        content.to_owned(),
                        UTF8,
                        Some(metadata),
                        None,
                        None,
                    ))
                })
            })
            .map(|thread| thread.join().unwrap())
    });
    assert_eq!(results.iter().filter(|result| result.is_ok()).count(), 1);
    assert_eq!(
        results
            .iter()
            .filter(|result| matches!(
                result,
                Err(crate::document::SaveMarkdownFileError::ExternalModification { .. })
            ))
            .count(),
        1
    );
    assert_eq!(
        archived(&history, &path),
        vec![fs::read(&path).unwrap(), b"first".to_vec()]
    );
}

#[test]
fn retention_prunes_by_age_then_document_bounds_then_global_bytes() {
    let root = TestDirectory::new("history-retention");
    let first = root.path("first.md");
    let second = root.path("second.md");
    let third = root.path("third.md");
    let history = History::new(Some(root.path("history")));
    let large_old = "Old content ".repeat(64);
    let large_new = "New content ".repeat(64);

    assert!(!save(&history, &first, "expired"));
    let cutoff = now_ns();
    assert!(!save(&history, &third, "globally oldest"));
    assert!(!save(&history, &first, "over the revision count"));
    assert!(!save(&history, &second, &large_old));
    assert!(!save(&history, &first, "retained older revision"));
    assert!(!save(&history, &second, &large_new));
    assert!(!save(&history, &first, "retained newest revision"));

    let entries = revision_files(&history);
    let stored_size = |content: &str| {
        entries
            .iter()
            .map(fs::read)
            .map(Result::unwrap)
            .find(|bytes| bytes.ends_with(content.as_bytes()))
            .unwrap()
            .len() as u64
    };
    let first_retained_bytes =
        stored_size("retained older revision") + stored_size("retained newest revision");
    let second_retained_bytes = stored_size(&large_new);
    let mut store = history.store.as_ref().unwrap().lock().unwrap();
    let clock = now_ns();
    store.limits.age_ns = clock - cutoff;
    store.limits.count = 2;
    store.limits.document_bytes = first_retained_bytes + second_retained_bytes;
    assert!(stored_size(&large_old) + second_retained_bytes > store.limits.document_bytes);
    store.limits.total_bytes = first_retained_bytes + second_retained_bytes;
    store.prune(clock).unwrap();
    store.limits.age_ns = super::Limits::default().age_ns;
    drop(store);

    assert_eq!(
        archived(&history, &first),
        vec![
            b"retained newest revision".to_vec(),
            b"retained older revision".to_vec()
        ],
    );
    assert_eq!(archived(&history, &second), vec![large_new.into_bytes()]);
    assert!(archived(&history, &third).is_empty());
    assert_eq!(revision_files(&history).len(), 3);
}

#[test]
fn drawing_only_revisions_retain_both_generations_and_text_readers_stay_compatible() {
    let root = TestDirectory::new("history-drawing");
    let path = root.write_file_with_content("a.md", b"prose");
    let history = History::new(Some(root.path("history")));
    for title in ["alpha", "beta"] {
        let prior = crate::document::drawing::verified(&path).unwrap();
        let capture=serde_json::from_value(serde_json::json!({"drawing":{
            "scene":{"id":"s","version":1,"format":"leafdown-drawing","owner":"a.md","assets":[],"objects":[],"frames":[{"id":"f","title":title,"scale":1,"order":0,"bounds":[0,0,100,100]}]},
            "expected":prior.as_deref().map(fingerprint_bytes),"changed":true,"inkOnly":true,"markdown":fingerprint_bytes(b"prose")
        }})).unwrap();
        let outcome = history
            .save(
                &path,
                SavedBytes {
                    content: b"prose",
                    sha256: &fingerprint_bytes(b"prose"),
                    encoding: UTF8,
                },
                capture,
                |_| Ok(()),
                |e| e,
            )
            .unwrap();
        assert!(!outcome.warning);
    }
    assert_eq!(archived(&history, &path), vec![b"prose".to_vec(); 3]);
    for title in [b"alpha".as_slice(), b"beta"] {
        assert!(revision_files(&history).iter().any(|file| {
            fs::read(file)
                .unwrap()
                .windows(title.len())
                .any(|window| window == title)
        }));
    }
}

#[test]
fn replayed_pair_preserves_prior_revisions() {
    let root = TestDirectory::new("history-replay");
    let path = root.write_file_with_content("a.md", b"initial");
    let history = History::new(Some(root.path("history")));
    assert!(!save(&history, &path, "before"));
    let prior = archived(&history, &path);
    assert_eq!(prior.len(), 2);
    crate::document::drawing::interrupt_after_companion(&root.path("history.drawings"), &path);
    let restarted = History::new(Some(root.path("history")));
    crate::document::read_with_history(&restarted, &path, None).unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"new");
    assert_eq!(archived(&restarted, &path), prior);
}
