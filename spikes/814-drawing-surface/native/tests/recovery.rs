use std::{
    fs,
    path::PathBuf,
    process::Command,
    sync::atomic::{AtomicU64, Ordering},
};

use drawing_pair_probe::{Pair, Store};

static SEQUENCE: AtomicU64 = AtomicU64::new(0);
struct Fixture {
    root: PathBuf,
    document: PathBuf,
    state: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "leafdown-pair-{}-{}",
            std::process::id(),
            SEQUENCE.fetch_add(1, Ordering::Relaxed)
        ));
        assert!(!root.exists());
        let document = root.join("documents");
        let state = root.join("app-data");
        fs::create_dir_all(&document).unwrap();
        fs::create_dir_all(&state).unwrap();
        Self {
            root,
            document,
            state,
        }
    }
    fn store(&self) -> Store {
        Store::new(&self.document, &self.state).unwrap()
    }
    fn stop(&self, pair: &Pair, stage: &str) {
        let input = self.root.join("input.json");
        fs::write(&input, serde_json::to_string(pair).unwrap()).unwrap();
        let status = Command::new(env!("CARGO_BIN_EXE_drawing-pair-probe"))
            .args(["save"])
            .arg(&self.document)
            .arg(&self.state)
            .arg(input)
            .arg(stage)
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(73));
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let parent = fs::canonicalize(std::env::temp_dir()).unwrap();
        let target = fs::canonicalize(&self.root).unwrap();
        assert_eq!(target.parent(), Some(parent.as_path()));
        assert!(
            target
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("leafdown-pair-")
        );
        fs::remove_dir_all(target).unwrap();
    }
}
fn pair(version: u8) -> Pair {
    Pair {
        markdown: Some(format!(
            "# Prose {version}\r\n\r\n![Overview](leafdown-frame:overview)\r\n"
        )),
        drawing: Some(format!("{{\"scene\":{version}}}")),
    }
}

#[test]
fn reopen_and_drawing_only_save_leave_markdown_bytes_and_timestamp_unchanged() {
    let fixture = Fixture::new();
    let store = fixture.store();
    let first = pair(1);
    store.save(&Pair::default(), &first, |_| {}).unwrap();
    let modified = fs::metadata(fixture.document.join("article.md"))
        .unwrap()
        .modified()
        .unwrap();
    let next = Pair {
        drawing: pair(2).drawing,
        ..first.clone()
    };
    store.save(&first, &next, |_| {}).unwrap();
    assert_eq!(fixture.store().read().unwrap(), next);
    assert_eq!(
        fs::metadata(fixture.document.join("article.md"))
            .unwrap()
            .modified()
            .unwrap(),
        modified
    );
    assert_eq!(
        fs::read_to_string(fixture.document.join("article.md")).unwrap(),
        first.markdown.unwrap()
    );
}

#[test]
fn fresh_process_recovers_every_publication_boundary_for_new_and_existing_pairs() {
    for existing in [false, true] {
        for stage in ["journal", "drawing", "markdown", "complete"] {
            let fixture = Fixture::new();
            if existing {
                fixture
                    .store()
                    .save(&Pair::default(), &pair(1), |_| {})
                    .unwrap();
            }
            fixture.stop(&pair(2), stage);
            let store = fixture.store();
            if stage != "complete" {
                assert!(store.read().is_err());
            }
            assert_eq!(store.recover().unwrap(), stage != "complete");
            assert_eq!(store.read().unwrap(), pair(2));
            assert!(!store.recover().unwrap());
        }
    }
}

#[test]
fn external_edit_after_interruption_is_never_overwritten() {
    let fixture = Fixture::new();
    fixture
        .store()
        .save(&Pair::default(), &pair(1), |_| {})
        .unwrap();
    fixture.stop(&pair(2), "drawing");
    fs::write(fixture.document.join("article.md"), "External work").unwrap();
    assert!(fixture.store().recover().is_err());
    assert_eq!(
        fs::read_to_string(fixture.document.join("article.md")).unwrap(),
        "External work"
    );
    assert!(fixture.state.join("pending.json").exists());
}

#[test]
fn corrupt_journal_and_missing_sibling_do_not_become_empty_drawings() {
    let fixture = Fixture::new();
    fixture
        .store()
        .save(&Pair::default(), &pair(1), |_| {})
        .unwrap();
    fixture.stop(&pair(2), "drawing");
    fs::write(fixture.state.join("pending.json"), "{broken").unwrap();
    assert!(fixture.store().recover().is_err());
    fs::remove_file(fixture.state.join("pending.json")).unwrap();
    fs::remove_file(fixture.document.join("article.drawing.json")).unwrap();
    assert!(fixture.store().read().is_err());
}

#[test]
fn draft_snapshot_restores_both_parts_without_saving_and_reports_external_change() {
    let fixture = Fixture::new();
    let store = fixture.store();
    store.save(&Pair::default(), &pair(1), |_| {}).unwrap();
    store.snapshot(&pair(2)).unwrap();
    assert_eq!(
        fixture.store().restore_snapshot().unwrap(),
        (pair(2), false)
    );
    assert_eq!(store.read().unwrap(), pair(1));
    fs::write(fixture.document.join("article.drawing.json"), "external").unwrap();
    assert_eq!(fixture.store().restore_snapshot().unwrap(), (pair(2), true));
}

#[test]
fn stale_save_and_failed_publication_preserve_recovery_evidence() {
    let fixture = Fixture::new();
    let store = fixture.store();
    store.save(&Pair::default(), &pair(1), |_| {}).unwrap();
    assert!(store.save(&Pair::default(), &pair(2), |_| {}).is_err());
    fixture.stop(&pair(2), "journal");
    fs::remove_file(fixture.document.join("article.drawing.json")).unwrap();
    fs::create_dir(fixture.document.join("article.drawing.json")).unwrap();
    assert!(store.recover().is_err());
    assert!(fixture.state.join("pending.json").exists());
    assert_eq!(
        fs::read_to_string(fixture.document.join("article.md")).unwrap(),
        pair(1).markdown.unwrap()
    );
}

#[test]
fn inline_control_exposes_old_or_new_complete_file_after_process_exit() {
    for stage in ["staged", "published"] {
        let fixture = Fixture::new();
        let input = fixture.root.join("inline-input.json");
        let command = |checkpoint: Option<&str>| {
            let mut command = Command::new(env!("CARGO_BIN_EXE_drawing-pair-probe"));
            command
                .arg("save-inline")
                .arg(&fixture.document)
                .arg(&fixture.state)
                .arg(&input);
            if let Some(value) = checkpoint {
                command.arg(value);
            }
            command.status().unwrap()
        };
        fs::write(&input, serde_json::to_string(&pair(1)).unwrap()).unwrap();
        assert!(command(None).success());
        let before = fs::read_to_string(fixture.document.join("inline.md")).unwrap();
        fs::write(&input, serde_json::to_string(&pair(2)).unwrap()).unwrap();
        assert_eq!(command(Some(stage)).code(), Some(73));
        let actual = fs::read_to_string(fixture.document.join("inline.md")).unwrap();
        if stage == "staged" {
            assert_eq!(actual, before);
        } else {
            assert!(actual.contains("Prose 2"));
            assert!(actual.contains("\"scene\":2"));
        }
        assert!(!fixture.state.join("pending.json").exists());
    }
}

#[test]
fn recovery_rejects_tampering_and_journal_from_another_document() {
    let fixture = Fixture::new();
    fixture
        .store()
        .save(&Pair::default(), &pair(1), |_| {})
        .unwrap();
    fixture.stop(&pair(2), "journal");
    let raw = fs::read_to_string(fixture.state.join("pending.json")).unwrap();
    fs::write(
        fixture.state.join("pending.json"),
        raw.replace("Prose 2", "Tampered prose"),
    )
    .unwrap();
    assert!(fixture.store().recover().is_err());
    let other = Fixture::new();
    fs::write(other.state.join("pending.json"), raw).unwrap();
    assert!(other.store().recover().is_err());
    assert!(!other.document.join("article.md").exists());
}
