use std::{
    fs, io,
    path::{Component, Path, PathBuf, Prefix},
    ptr,
    sync::atomic::{AtomicU32, Ordering},
};

use serde::{Deserialize, Serialize};
use tauri::Window;
use windows_sys::Win32::Foundation::HWND;

use super::{
    FolderEntryError as Error, assets,
    entries::{entry_io_error, split_folder_entry_path},
    run_folder_entry_operation,
};
use crate::{
    document::{drawing, is_supported_markdown_path},
    path_utils::{path_identity_key, path_to_string},
    revision_history::is_link,
};

mod windows;
use windows::{Clipboard, sequence};

static OWN_CUT: AtomicU32 = AtomicU32::new(0);

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Action {
    Read,
    Status {
        menu_open: bool,
    },
    Write {
        folder_path: PathBuf,
        paths: Vec<PathBuf>,
        cut: bool,
    },
    Cancel {
        sequence: u32,
    },
    Finish {
        sequence: u32,
        completed: Vec<PathBuf>,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Files {
    pub(crate) sequence: u32,
    pub(crate) paths: Vec<PathBuf>,
    pub(crate) cut: bool,
    pub(crate) own: bool,
}

fn valid_path(path: &Path) -> bool {
    matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(),Prefix::Disk(_)))
        && path.is_absolute()
        && path.file_name().is_some()
        && !path.components().any(|c| match c {
            Component::ParentDir => true,
            Component::Normal(name) => name.to_string_lossy().contains(':'),
            _ => false,
        })
}

fn export(folder: &Path, paths: Vec<PathBuf>) -> Result<Vec<PathBuf>, Error> {
    let mut files = Vec::new();
    for path in paths {
        let invalid = || Error::InvalidPath {
            path: path_to_string(&path),
        };
        if !valid_path(&path)
            || !path.starts_with(folder)
            || super::duplicate::is_staging_directory(&path)
        {
            return Err(invalid());
        }
        split_folder_entry_path(folder, &path)?;
        let metadata = fs::symlink_metadata(&path).map_err(|e| entry_io_error(e, &path))?;
        assets::check_entry(&path, &metadata, metadata.is_dir())?;
        let paired = metadata.is_file()
            && is_supported_markdown_path(&path)
            && drawing::verified(&path)
                .map_err(|_| Error::ProtectedEntry {
                    path: path_to_string(&path),
                })?
                .is_some();
        if paired {
            let drawing = drawing::sibling(&path);
            files.push(path);
            files.push(drawing);
        } else {
            files.push(path);
        }
    }
    if files.is_empty() {
        return Err(Error::InvalidPath {
            path: path_to_string(folder),
        });
    }
    Ok(files)
}

fn current(clipboard: &Clipboard) -> Option<Files> {
    let (paths, cut) = clipboard.read()?;
    let sequence = sequence();
    Some(Files {
        paths,
        sequence,
        cut,
        own: cut && sequence != 0 && OWN_CUT.load(Ordering::Relaxed) == sequence,
    })
}

fn covers(files: &Files, expected: u32, path: &Path) -> bool {
    files.cut
        && expected != 0
        && files.sequence == expected
        && valid_path(path)
        && files.paths.iter().any(|root| {
            path.starts_with(root)
                && path
                    .ancestors()
                    .take_while(|p| *p != root)
                    .skip(1)
                    .all(|p| fs::symlink_metadata(p).is_ok_and(|m| m.is_dir() && !is_link(&m)))
                && fs::symlink_metadata(root).is_ok_and(|m| !is_link(&m))
        })
}

pub(super) fn permits_move(expected: u32, path: &Path) -> bool {
    let files = Clipboard::open(ptr::null_mut())
        .ok()
        .and_then(|clipboard| current(&clipboard));
    files.is_some_and(|files| covers(&files, expected, path))
}

fn remaining(paths: Vec<PathBuf>, completed: &[PathBuf]) -> Vec<PathBuf> {
    let completed: Vec<_> = completed
        .iter()
        .map(|p| PathBuf::from(path_identity_key(&path_to_string(p))))
        .collect();
    paths
        .into_iter()
        .filter(|p| {
            let path = PathBuf::from(path_identity_key(&path_to_string(p)));
            !completed.iter().any(|done| {
                path.starts_with(done)
                    || (is_supported_markdown_path(done) && drawing::sibling(done) == path)
            })
        })
        .collect()
}

#[tauri::command]
pub(crate) async fn folder_clipboard(
    window: Window,
    action: Action,
) -> Result<Option<Files>, Error> {
    run_folder_entry_operation(String::new(), move || {
        let owner = window.hwnd().map_err(|e| failed(io::Error::other(e)))?.0;
        execute(owner, action)
    })
    .await
}

fn failed(error: io::Error) -> Error {
    Error::OperationFailed {
        path: String::new(),
        message: error.to_string(),
    }
}

fn execute(owner: HWND, action: Action) -> Result<Option<Files>, Error> {
    let open = || Clipboard::open(owner).map_err(failed);
    match action {
        Action::Read => Ok(current(&open()?)),
        Action::Status { menu_open } => {
            let own = OWN_CUT.load(Ordering::Relaxed);
            if !menu_open && (own == 0 || own != sequence()) {
                return Ok(None);
            }
            Ok(current(&open()?).map(|mut files| {
                if !files.own {
                    files.paths.clear();
                }
                files
            }))
        }
        Action::Write {
            folder_path,
            paths,
            cut,
        } => {
            let paths = export(&folder_path, paths)?;
            let clipboard = open()?;
            clipboard.replace(&paths, cut).map_err(failed)?;
            OWN_CUT.store(if cut { sequence() } else { 0 }, Ordering::Relaxed);
            Ok(current(&clipboard))
        }
        Action::Cancel { sequence: expected }
        | Action::Finish {
            sequence: expected, ..
        } => {
            let clipboard = open()?;
            let Some(files) = current(&clipboard) else {
                return Ok(None);
            };
            if !files.cut || expected == 0 || files.sequence != expected {
                return Ok(Some(files));
            }
            let paths = match action {
                Action::Finish { completed, .. } => remaining(files.paths, &completed),
                _ if files.own => Vec::new(),
                _ => return Ok(Some(files)),
            };
            clipboard.replace(&paths, true).map_err(failed)?;
            if files.own {
                OWN_CUT.store(sequence(), Ordering::Relaxed);
            }
            Ok(current(&clipboard))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_utils::TestDirectory;

    #[test]
    fn exports_verified_pairs_and_removes_only_completed_cut_entries() {
        let root = TestDirectory::new("clipboard");
        let first = root.write_file_with_content("notes.md", b"# Notes");
        let asset = root.write_file_with_content("cover.png", [1, 2]);
        let drawing = root.write_file_with_content(
            "notes.md.drawing.json",
            br#"{"format":"leafdown-drawing","owner":"notes.md","id":"source","version":1,"objects":[],"assets":[],"frames":[]}"#,
        );
        let paths = export(&root.path, vec![first.clone(), asset.clone()]).unwrap();
        assert_eq!(paths, [first.clone(), drawing.clone(), asset.clone()]);
        assert!(export(&root.path, vec![drawing.clone()]).is_err());
        assert_eq!(remaining(paths, std::slice::from_ref(&first)), [asset]);
        assert!(first.is_file() && drawing.is_file());
        fs::write(&drawing, b"invalid").unwrap();
        assert!(export(&root.path, vec![first]).is_err());
    }

    #[test]
    fn only_current_move_intent_covers_a_live_source_or_merge_child() {
        let root = TestDirectory::new("clipboard-move");
        let folder = root.create_directory("bundle");
        let path = root.write_file_with_content("bundle/note.md", b"# Hello");
        let mut files = Files {
            sequence: 2,
            cut: false,
            own: false,
            paths: vec![folder.clone()],
        };
        assert!(!covers(&files, 2, &path));
        files.cut = true;
        assert!(!covers(&files, 1, &folder));
        assert!(!covers(&files, 2, &root.path("other")));
        assert!(covers(&files, 2, &folder));
        assert!(covers(&files, 2, &path));
        fs::remove_dir_all(&folder).unwrap();
        assert!(!covers(&files, 2, &folder));
    }
}
