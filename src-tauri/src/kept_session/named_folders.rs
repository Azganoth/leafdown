use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime, Window};

use super::{
    Entry, Inner, KeptSession, KeptSessionError, KeptWindow, Owner, RestoredWindow, read_snapshots,
    validate_snapshot_id,
};
use crate::{
    path_utils::path_identity_key,
    window::{self, WindowNumbering},
    window_documents::{CopyReservation, WindowDocuments},
};

const NAMED_FOLDERS_CHANGED_EVENT: &str = "leafdown://named-folders-changed";

#[cfg(test)]
mod tests;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct NamedFolder {
    #[serde(default)]
    pub(super) is_file: bool,
    pub(super) id: String,
    pub(super) name: String,
    pub(super) path: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct StoredNamedFolder {
    pub(super) folder: NamedFolder,
    pub(super) session: KeptWindow,
    pub(super) reopen: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NamedFolderEntry {
    #[serde(flatten)]
    folder: NamedFolder,
    context_id: Option<String>,
    window_label: Option<String>,
    has_unsaved_drafts: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    tab_count: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NamedFoldersSnapshot {
    revision: u64,
    folders: Vec<NamedFolderEntry>,
    sessions: Vec<NamedFolderEntry>,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum NamedFolderSelection {
    Selected { session: Option<RestoredWindow> },
    Focused,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NamedFolderChanges {
    name: Option<String>,
    path: Option<String>,
    #[serde(default)]
    remove: bool,
    expected_revision: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OtherDraft {
    path: String,
    context_id: Option<String>,
}

#[tauri::command]
pub(crate) fn list_other_drafts(window: Window) -> Vec<OtherDraft> {
    window
        .state::<KeptSession>()
        .unsaved_elsewhere(&window.state::<WindowDocuments>(), window.label())
}

enum FolderSessionTarget<'a> {
    Empty,
    Retained { index: usize, focus_browsing: bool },
    New(&'a str),
}

type FolderSessionSelection = (Option<RestoredWindow>, Option<String>);

impl Inner {
    fn parked_documents(&self) -> impl Iterator<Item = (&str, &str, bool)> {
        self.entries
            .iter()
            .filter_map(|entry| {
                if matches!(entry.owner, Owner::Window(_)) {
                    return None;
                }
                Some((
                    entry.named.as_ref()?.id.as_str(),
                    entry.window.state["tabs"].as_array()?,
                ))
            })
            .flat_map(|(id, tabs)| {
                tabs.iter()
                    .filter(|tab| tab["kind"] == "saved")
                    .filter_map(move |tab| {
                        Some((id, tab["path"].as_str()?, tab["isDirty"] == true))
                    })
            })
    }

    fn named_snapshot(&self) -> NamedFoldersSnapshot {
        let sessions: Vec<_> = self
            .entries
            .iter()
            .filter_map(|entry| {
                entry.named.as_ref().map(|folder| NamedFolderEntry {
                    folder: folder.clone(),
                    context_id: Some(folder.id.clone()),
                    window_label: match &entry.owner {
                        Owner::Window(label) => Some(label.clone()),
                        _ => None,
                    },
                    tab_count: entry.window.state["tabs"].as_array().map(Vec::len),
                    has_unsaved_drafts: entry.window.state["tabs"]
                        .as_array()
                        .is_some_and(|tabs| tabs.iter().any(|tab| tab["isDirty"] == true)),
                })
            })
            .collect();
        let folders = self
            .bookmarks
            .iter()
            .filter_map(|bookmark| {
                if bookmark.is_file {
                    return Some(NamedFolderEntry {
                        folder: bookmark.clone(),
                        context_id: None,
                        window_label: None,
                        has_unsaved_drafts: false,
                        tab_count: None,
                    });
                }
                sessions
                    .iter()
                    .find(|session| {
                        session.context_id.as_ref() == Some(&bookmark.id)
                            && path_identity_key(&session.folder.path)
                                == path_identity_key(&bookmark.path)
                    })
                    .or_else(|| {
                        sessions.iter().find(|session| {
                            path_identity_key(&session.folder.path)
                                == path_identity_key(&bookmark.path)
                        })
                    })
                    .map(|session| NamedFolderEntry {
                        folder: bookmark.clone(),
                        context_id: session.context_id.clone(),
                        window_label: session.window_label.clone(),
                        has_unsaved_drafts: session.has_unsaved_drafts,
                        tab_count: session.tab_count,
                    })
            })
            .collect();
        NamedFoldersSnapshot {
            revision: self.revision,
            folders,
            sessions,
        }
    }

    fn folder_session_index(&self, path: &str) -> Option<usize> {
        let key = path_identity_key(path);
        self.entries.iter().position(|entry| {
            entry
                .named
                .as_ref()
                .is_some_and(|folder| path_identity_key(&folder.path) == key)
        })
    }

    fn ensure_folder_session(&mut self, label: Option<&str>, id: &str, path: &str) -> usize {
        if let Some(index) = self.folder_session_index(path) {
            return index;
        }
        let key = path_identity_key(path);
        let mut context_id = id.to_owned();
        let mut suffix = self.entries.len();
        while self.entries.iter().any(|entry| {
            entry
                .named
                .as_ref()
                .is_some_and(|folder| folder.id == context_id)
        }) {
            context_id = format!("folder-session-{suffix}");
            suffix += 1;
        }
        let folder = NamedFolder {
            is_file: false,
            id: context_id,
            name: Path::new(path)
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| path.to_owned()),
            path: path.to_owned(),
        };
        if let Some(index) = label.and_then(|label| {
            self.entries.iter().position(|entry| {
                matches!(&entry.owner, Owner::Window(holder) if holder == label)
                    && entry.named.is_none()
                    && entry.window.state["folderPath"]
                        .as_str()
                        .is_some_and(|root| path_identity_key(root) == key)
            })
        }) {
            self.entries[index].named = Some(folder);
            index
        } else {
            self.entries.push(Entry { owner: Owner::Parked, named: Some(folder), window: KeptWindow {
                state: serde_json::json!({ "version": 1, "folderPath": path, "activeTabIndex": null, "tabs": [] }), snapshot_ids: vec![],
            }});
            self.entries.len() - 1
        }
    }

    pub(super) fn context_id(&self, label: &str) -> Option<&str> {
        self.entries
            .iter()
            .find(|entry| entry.owner == Owner::Window(label.to_owned()))
            .and_then(|entry| entry.named.as_ref())
            .map(|named| named.id.as_str())
    }

    pub(super) fn commit(&mut self, previous: Self) -> Result<(), KeptSessionError> {
        self.revision += 1;
        if let Err(error) = self.persist() {
            *self = previous;
            return Err(error);
        }
        Ok(())
    }

    fn claim_folder_session(
        &mut self,
        label: &str,
        target: FolderSessionTarget<'_>,
        documents: &WindowDocuments,
    ) -> Result<FolderSessionSelection, KeptSessionError> {
        let paths = match target {
            FolderSessionTarget::Retained {
                index,
                focus_browsing,
            } => {
                let entry = &self.entries[index];
                if let Owner::Window(holder) = &entry.owner {
                    return Ok((None, Some(holder.clone())));
                }
                if focus_browsing
                    && let Some(holder) = entry
                        .named
                        .as_ref()
                        .and_then(|folder| documents.window_browsing_folder(&folder.path))
                {
                    return Ok((None, Some(holder)));
                }
                saved_paths(&entry.window)
            }
            FolderSessionTarget::New(path) => {
                if let Some(holder) = documents.window_browsing_folder(path) {
                    return Ok((None, Some(holder)));
                }
                Vec::new()
            }
            FolderSessionTarget::Empty => Vec::new(),
        };
        if !documents.can_assign(label, &paths) {
            return Err(KeptSessionError::ContextBusy);
        }
        let previous = self.clone();
        let target = match target {
            FolderSessionTarget::Retained { index, .. } => Some(index),
            FolderSessionTarget::New(path) => Some(self.ensure_folder_session(None, label, path)),
            FolderSessionTarget::Empty => None,
        };
        for entry in &mut self.entries {
            if matches!(&entry.owner, Owner::Window(holder) if holder == label) {
                entry.owner = Owner::Parked;
            }
        }
        if let Some(index) = target {
            self.entries[index].owner = Owner::Window(label.to_owned());
        }
        self.entries
            .retain(|entry| entry.owner != Owner::Parked || entry.named.is_some());
        self.superseded_paths.remove(label);
        self.commit(previous)?;
        documents.assign_context(label, paths);
        let restored = self
            .entries
            .iter()
            .find(|entry| matches!(&entry.owner, Owner::Window(holder) if holder == label))
            .map(|entry| RestoredWindow {
                state: entry.window.state.clone(),
                context_id: entry.named.as_ref().map(|folder| folder.id.clone()),
                snapshots: self
                    .directory
                    .as_deref()
                    .map(|directory| read_snapshots(directory, &entry.window.snapshot_ids))
                    .unwrap_or_default(),
            });
        Ok((restored, None))
    }
}

fn move_drawing_snapshot(
    directory: &Path,
    id: &str,
    before: &str,
    after: &str,
) -> std::io::Result<Option<String>> {
    let snapshots = read_snapshots(directory, &[id.to_owned()]);
    let text = snapshots.get(id).ok_or(std::io::ErrorKind::NotFound)?;
    let mut value: serde_json::Value = serde_json::from_str(text)?;
    if value["drawing"]["fingerprint"] != before {
        return Ok(None);
    }
    value["drawing"]["fingerprint"] = after.into();
    let new_id = format!("drawing-v1-{}", uuid::Uuid::new_v4());
    let path = super::snapshot_path(&directory.join(super::SNAPSHOTS_DIRECTORY), &new_id);
    super::write_file_atomically(&path, &serde_json::to_vec(&value)?)?;
    Ok(Some(new_id))
}

impl KeptSession {
    fn detach_folder(&self, label: &str, context_id: &str) -> Result<(), KeptSessionError> {
        let mut inner = self.inner();
        let index = inner
            .entries
            .iter()
            .position(|entry| {
                matches!(&entry.owner, Owner::Window(holder) if holder == label)
                    && entry
                        .named
                        .as_ref()
                        .is_some_and(|folder| folder.id == context_id)
            })
            .ok_or(KeptSessionError::InvalidContext)?;
        let previous = inner.clone();
        let folder = inner.entries[index]
            .named
            .take()
            .ok_or(KeptSessionError::InvalidContext)?;
        inner.entries[index].window.state["folderPath"] = serde_json::Value::Null;
        inner.entries.push(Entry {
            owner: Owner::Parked,
            window: KeptWindow {
                state: serde_json::json!({ "version": 1, "folderPath": folder.path, "activeTabIndex": null, "tabs": [] }),
                snapshot_ids: vec![],
            },
            named: Some(folder),
        });
        inner.commit(previous)
    }

    fn parked_document(
        &self,
        context_id: &str,
        path: &str,
    ) -> Result<ParkedDocument, KeptSessionError> {
        let inner = self.inner();
        let (entry, index) = parked_document_indices(&inner, context_id, path)?;
        let tab = inner.entries[entry].window.state["tabs"][index].clone();
        let snapshots = match tab["snapshotId"].as_str() {
            Some(id) => {
                validate_snapshot_id(id)?;
                read_snapshots(&inner.directory()?, &[id.to_owned()])
            }
            None => Default::default(),
        };
        Ok(ParkedDocument { tab, snapshots })
    }

    fn move_parked_document(
        &self,
        label: &str,
        context_id: &str,
        expected_tab: &serde_json::Value,
        documents: &WindowDocuments,
    ) -> Result<Option<crate::window_documents::WindowDocumentsSnapshot>, KeptSessionError> {
        let path = expected_tab["path"]
            .as_str()
            .ok_or(KeptSessionError::InvalidContext)?;
        let mut inner = self.inner();
        let (source, index) = parked_document_indices(&inner, context_id, path)?;
        if inner.entries[source].window.state["tabs"][index] != *expected_tab {
            return Err(KeptSessionError::InvalidContext);
        }
        if !documents.can_assign(label, &[(path.to_owned(), expected_tab["isDirty"] == true)]) {
            return Err(KeptSessionError::ContextBusy);
        }
        let destination = inner
            .entries
            .iter()
            .position(|entry| matches!(&entry.owner, Owner::Window(holder) if holder == label))
            .ok_or(KeptSessionError::InvalidContext)?;
        if !inner.entries[destination].window.state["tabs"].is_array() {
            return Err(KeptSessionError::InvalidContext);
        }
        let previous = inner.clone();
        let mut tab = remove_kept_tab(&mut inner.entries[source].window, index)?;
        tab["preview"] = false.into();
        let window = &mut inner.entries[destination].window;
        if let Some(id) = tab["snapshotId"].as_str() {
            window.snapshot_ids.push(id.to_owned());
        }
        if let Some(tabs) = window.state["tabs"].as_array_mut() {
            let index = tabs.len();
            tabs.push(tab);
            window.state["activeTabIndex"] = index.into();
        }
        inner.commit(previous)?;
        let (_, snapshot) = documents.claim(label, path);
        Ok(snapshot)
    }

    pub(crate) fn with_current_context<T>(
        &self,
        label: &str,
        id: Option<&str>,
        operation: impl FnOnce() -> T,
    ) -> Option<T> {
        let inner = self.inner();
        (inner.context_id(label) == id && !inner.closed_windows.contains(label)).then(operation)
    }

    pub(crate) fn with_document_owner<T>(
        &self,
        _label: &str,
        path: &str,
        operation: impl FnOnce(Option<String>) -> T,
    ) -> T {
        let inner = self.inner();
        let key = path_identity_key(path);
        let owner = inner
            .parked_documents()
            .find(|(_, path, _)| path_identity_key(path) == key)
            .map(|(id, _, _)| id.to_owned());
        operation(owner)
    }

    pub(crate) fn rename_documents<T>(
        &self,
        from: &str,
        to: &str,
        documents: &WindowDocuments,
        rename: impl FnOnce() -> Result<T, crate::folder::FolderEntryError>,
    ) -> Result<T, crate::folder::FolderEntryError> {
        self.relocate_documents(from, to, documents, false, || {
            rename().map(|value| (value, None))
        })
        .map(|(result, _)| result)
    }

    pub(crate) fn relocate_documents<T>(
        &self,
        from: &str,
        to: &str,
        documents: &WindowDocuments,
        merging: bool,
        rename: impl FnOnce() -> Result<(T, Option<[String; 2]>), crate::folder::FolderEntryError>,
    ) -> Result<(T, bool), crate::folder::FolderEntryError> {
        let key = path_identity_key(from);
        let moved = |path: &str| {
            let path = Path::new(path);
            let base = path
                .ancestors()
                .find(|base| path_identity_key(&base.to_string_lossy()) == key)?;
            let rest = path.strip_prefix(base).ok()?;
            Some(if rest.as_os_str().is_empty() {
                to.to_owned()
            } else {
                Path::new(to).join(rest).to_string_lossy().into_owned()
            })
        };
        let mut inner = self.inner();
        let destination = path_identity_key(to);
        let conflict = |path: &str| {
            if merging {
                return moved(path).is_some();
            }
            crate::document::copy::same_target(Path::new(to), path)
                || path_identity_key(path)
                    .strip_prefix(&destination)
                    .is_some_and(|suffix| suffix.is_empty() || suffix.starts_with('/'))
        };
        let mut roots = std::collections::HashSet::new();
        if key != destination
            && (inner
                .entries
                .iter()
                .filter_map(|entry| entry.named.as_ref())
                .any(|folder| {
                    let next = moved(&folder.path);
                    !roots.insert(path_identity_key(next.as_deref().unwrap_or(&folder.path)))
                })
                || documents.holds_matching(conflict, !merging)
                || inner
                    .entries
                    .iter()
                    .filter(|entry| !matches!(entry.owner, Owner::Window(_)))
                    .any(|entry| {
                        saved_paths(&entry.window)
                            .iter()
                            .any(|(path, _)| conflict(path))
                    }))
        {
            return Err(crate::folder::FolderEntryError::AlreadyExists {
                path: to.to_owned(),
            });
        }
        let (result, versions) = rename()?;
        documents.reserve_moves(moved);
        let mut changed = false;
        let mut snapshots_saved = true;
        let directory = inner.directory.clone();
        for bookmark in &mut inner.bookmarks {
            if let Some(next) = moved(&bookmark.path) {
                bookmark.path = next;
                changed = true;
            }
        }
        let inner = &mut *inner;
        for entry in &mut inner.entries {
            if let Owner::Window(label) = &entry.owner
                && key != destination
            {
                let old_paths = saved_paths(&entry.window)
                    .into_iter()
                    .map(|(path, _)| path)
                    .chain(entry.window.state["folderPath"].as_str().map(str::to_owned));
                for old in old_paths {
                    if let Some(new) = moved(&old) {
                        let paths = inner.superseded_paths.entry(label.clone()).or_default();
                        let old = path_identity_key(&old);
                        let new = path_identity_key(&new);
                        for target in paths.values_mut() {
                            if *target == old {
                                target.clone_from(&new);
                            }
                        }
                        paths.remove(&new);
                        paths.insert(old, new);
                    }
                }
            }
            if let Some(named) = &mut entry.named
                && let Some(next) = moved(&named.path)
            {
                named.path = next;
                changed = true;
            }
            if let Some(next) = entry.window.state["folderPath"].as_str().and_then(moved) {
                entry.window.state["folderPath"] = next.into();
                changed = true;
            }
            for tab in entry.window.state["tabs"]
                .as_array_mut()
                .into_iter()
                .flatten()
            {
                if tab["kind"] == "saved"
                    && let Some(next) = tab["path"].as_str().and_then(moved)
                {
                    if let Some([before, after]) = &versions
                        && before != after
                        && let Some(directory) = directory.as_deref()
                        && let Some(id) = tab["snapshotId"].as_str()
                        && id.starts_with("drawing-v1-")
                        && let Some(stored) = entry
                            .window
                            .snapshot_ids
                            .iter_mut()
                            .find(|stored| stored.as_str() == id)
                    {
                        match move_drawing_snapshot(directory, stored, before, after) {
                            Ok(Some(new_id)) => {
                                tab["snapshotId"] = new_id.clone().into();
                                *stored = new_id;
                            }
                            Ok(None) => {}
                            Err(error) => {
                                log::error!("failed to update drawing snapshot: {error:?}");
                                snapshots_saved = false;
                            }
                        }
                    }
                    tab["path"] = next.into();
                    changed = true;
                }
            }
        }
        if changed {
            let mut seen = std::collections::HashSet::new();
            inner
                .bookmarks
                .retain(|bookmark| seen.insert(path_identity_key(&bookmark.path)));
            // The filesystem already changed. Keep live ownership at the new paths even if the record cannot be written.
            inner.revision += 1;
            if let Err(error) = inner.persist() {
                log::error!("failed to update session after move: {error:?}");
                return Ok((result, false));
            }
        }
        Ok((result, snapshots_saved))
    }

    pub(crate) fn unsaved_elsewhere(
        &self,
        windows: &WindowDocuments,
        label: &str,
    ) -> Vec<OtherDraft> {
        let inner = self.inner();
        let mut drafts = windows
            .unsaved_elsewhere(label)
            .into_iter()
            .map(|path| OtherDraft {
                path,
                context_id: None,
            })
            .collect::<Vec<_>>();
        drafts.extend(inner.parked_documents().filter(|(_, _, dirty)| *dirty).map(
            |(id, path, _)| OtherDraft {
                path: path.into(),
                context_id: Some(id.into()),
            },
        ));
        drafts
    }

    pub(crate) fn reserve_copy<'a>(
        &self,
        windows: &'a WindowDocuments,
        path: &str,
    ) -> Option<CopyReservation<'a>> {
        // Keep a context switch from moving a path between these two snapshots.
        let inner = self.inner();
        let mut reservation = windows.reserve_copy(path)?;
        reservation
            .held_paths
            .extend(inner.parked_documents().map(|(_, path, _)| path.to_owned()));
        Some(reservation)
    }

    fn create_named(
        &self,
        label: Option<&str>,
        id: String,
        name: String,
        path: String,
        is_file: bool,
    ) -> Result<(), KeptSessionError> {
        validate_snapshot_id(&id)?;
        validate_name(&name)?;
        let path = if is_file {
            normalize_file_path(path)?
        } else {
            path
        };
        validate_root(&path)?;
        let mut inner = self.inner();
        if inner.bookmarks.iter().any(|bookmark| {
            bookmark.id == id || path_identity_key(&bookmark.path) == path_identity_key(&path)
        }) {
            return Err(KeptSessionError::DuplicateBookmark);
        }
        let previous = inner.clone();
        if !is_file {
            inner.ensure_folder_session(label, &id, &path);
        }
        inner.bookmarks.push(NamedFolder {
            is_file,
            id,
            name: name.trim().to_owned(),
            path,
        });
        inner.commit(previous)
    }

    fn edit_named(
        &self,
        id: &str,
        changes: NamedFolderChanges,
        _documents: &WindowDocuments,
    ) -> Result<(), KeptSessionError> {
        let NamedFolderChanges {
            name,
            path,
            remove,
            expected_revision,
        } = changes;
        if let Some(name) = &name {
            validate_name(name)?;
        }
        if let Some(path) = &path {
            validate_root(path)?;
        }
        let mut inner = self.inner();
        if expected_revision.is_some_and(|revision| revision != inner.revision) {
            return Err(KeptSessionError::InvalidContext);
        }
        let index = inner
            .bookmarks
            .iter()
            .position(|bookmark| bookmark.id == id)
            .ok_or(KeptSessionError::InvalidContext)?;
        let path = if inner.bookmarks[index].is_file {
            path.map(normalize_file_path).transpose()?
        } else {
            path
        };
        if let Some(path) = &path
            && inner.bookmarks.iter().enumerate().any(|(other, bookmark)| {
                other != index && path_identity_key(&bookmark.path) == path_identity_key(path)
            })
        {
            return Err(KeptSessionError::DuplicateBookmark);
        }
        let previous = inner.clone();
        if remove {
            inner.bookmarks.remove(index);
        } else {
            if let Some(path) = path {
                if !inner.bookmarks[index].is_file {
                    inner.ensure_folder_session(None, id, &path);
                }
                inner.bookmarks[index].path = path;
            }
            if let Some(name) = name {
                inner.bookmarks[index].name = name.trim().to_owned();
            }
        }
        inner.commit(previous)
    }

    fn select_named(
        &self,
        label: &str,
        id: Option<&str>,
        documents: &WindowDocuments,
        focus_browsing: bool,
    ) -> Result<FolderSessionSelection, KeptSessionError> {
        let mut inner = self.inner();
        let target = if let Some(id) = id {
            let index = inner
                .entries
                .iter()
                .position(|entry| entry.named.as_ref().is_some_and(|folder| folder.id == id))
                .ok_or(KeptSessionError::InvalidContext)?;
            FolderSessionTarget::Retained {
                index,
                focus_browsing,
            }
        } else {
            FolderSessionTarget::Empty
        };
        inner.claim_folder_session(label, target, documents)
    }

    fn select_folder_path(
        &self,
        label: &str,
        path: &str,
        documents: &WindowDocuments,
    ) -> Result<FolderSessionSelection, KeptSessionError> {
        validate_bookmark_directory(path)?;
        let mut inner = self.inner();
        let target =
            inner
                .folder_session_index(path)
                .map_or(FolderSessionTarget::New(path), |index| {
                    FolderSessionTarget::Retained {
                        index,
                        focus_browsing: true,
                    }
                });
        inner.claim_folder_session(label, target, documents)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ParkedDocument {
    tab: serde_json::Value,
    snapshots: std::collections::HashMap<String, String>,
}

fn parked_document_indices(
    inner: &Inner,
    context_id: &str,
    path: &str,
) -> Result<(usize, usize), KeptSessionError> {
    let key = path_identity_key(path);
    inner
        .entries
        .iter()
        .enumerate()
        .find_map(|(entry, candidate)| {
            if matches!(candidate.owner, Owner::Window(_))
                || !candidate
                    .named
                    .as_ref()
                    .is_some_and(|folder| folder.id == context_id)
            {
                return None;
            }
            let index = candidate.window.state["tabs"]
                .as_array()?
                .iter()
                .position(|tab| {
                    tab["kind"] == "saved"
                        && tab["path"]
                            .as_str()
                            .is_some_and(|path| path_identity_key(path) == key)
                })?;
            Some((entry, index))
        })
        .ok_or(KeptSessionError::InvalidContext)
}

fn remove_kept_tab(
    window: &mut KeptWindow,
    index: usize,
) -> Result<serde_json::Value, KeptSessionError> {
    let tabs = window.state["tabs"]
        .as_array_mut()
        .ok_or(KeptSessionError::InvalidContext)?;
    let tab = tabs.remove(index);
    let remaining = tabs.len();
    if let Some(id) = tab["snapshotId"].as_str() {
        window.snapshot_ids.retain(|snapshot| snapshot != id);
    }
    if let Some(active) = window.state["activeTabIndex"].as_u64() {
        let next = if remaining == 0 {
            serde_json::Value::Null
        } else {
            let active = active as usize;
            (active
                .saturating_sub(usize::from(active > index))
                .min(remaining - 1))
            .into()
        };
        window.state["activeTabIndex"] = next;
    }
    Ok(tab)
}

#[tauri::command]
pub(crate) async fn read_parked_document(
    app: AppHandle,
    context_id: String,
    path: String,
) -> Result<ParkedDocument, KeptSessionError> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<KeptSession>()
            .parked_document(&context_id, &path)
    })
    .await
    .map_err(super::join_failed)?
}

#[tauri::command]
pub(crate) async fn detach_retained_folder(
    app: AppHandle,
    window: Window,
    context_id: String,
) -> Result<(), KeptSessionError> {
    let blocking = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        blocking
            .state::<KeptSession>()
            .detach_folder(window.label(), &context_id)
    })
    .await
    .map_err(super::join_failed)??;
    publish(&app);
    Ok(())
}

#[tauri::command]
pub(crate) async fn move_parked_document(
    app: AppHandle,
    window: Window,
    context_id: String,
    expected_tab: serde_json::Value,
) -> Result<(), KeptSessionError> {
    let blocking = app.clone();
    let snapshot = tauri::async_runtime::spawn_blocking(move || {
        blocking.state::<KeptSession>().move_parked_document(
            window.label(),
            &context_id,
            &expected_tab,
            &blocking.state::<WindowDocuments>(),
        )
    })
    .await
    .map_err(super::join_failed)??;
    crate::window_documents::publish(&app, snapshot);
    publish(&app);
    Ok(())
}

pub(super) fn saved_paths(window: &KeptWindow) -> Vec<(String, bool)> {
    window.state["tabs"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|tab| {
            (tab["kind"] == "saved")
                .then(|| {
                    tab["path"]
                        .as_str()
                        .map(|path| (path.to_owned(), tab["isDirty"] == true))
                })
                .flatten()
        })
        .collect()
}

fn validate_name(name: &str) -> Result<(), KeptSessionError> {
    if name.trim().is_empty() || name.chars().count() > 200 {
        Err(KeptSessionError::InvalidContext)
    } else {
        Ok(())
    }
}

fn validate_root(path: &str) -> Result<(), KeptSessionError> {
    if Path::new(path).is_absolute() {
        Ok(())
    } else {
        Err(KeptSessionError::InvalidContext)
    }
}

fn normalize_file_path(path: String) -> Result<String, KeptSessionError> {
    let file = Path::new(&path);
    if file
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err(KeptSessionError::FileUnavailable);
    }
    Ok(file
        .components()
        .collect::<std::path::PathBuf>()
        .to_string_lossy()
        .into_owned())
}

fn validate_destination(path: &str, is_file: bool) -> Result<(), KeptSessionError> {
    if !is_file {
        return validate_bookmark_directory(path);
    }
    let file = Path::new(path);
    if file.is_absolute() && crate::document::is_supported_markdown_path(file) && file.is_file() {
        Ok(())
    } else {
        Err(KeptSessionError::FileUnavailable)
    }
}

fn validate_bookmark_directory(path: &str) -> Result<(), KeptSessionError> {
    if !Path::new(path).is_absolute() {
        return Err(KeptSessionError::FolderUnavailable {
            path: path.to_owned(),
            message: "Choose an absolute folder path.".into(),
        });
    }
    std::fs::read_dir(path)
        .map(|_| ())
        .map_err(|error| KeptSessionError::FolderUnavailable {
            path: path.to_owned(),
            message: error.to_string(),
        })
}

pub(crate) fn publish<R: Runtime>(app: &AppHandle<R>) {
    let snapshot = KeptSession::inner(&app.state::<KeptSession>()).named_snapshot();
    if let Err(error) = app.emit(NAMED_FOLDERS_CHANGED_EVENT, snapshot) {
        log::error!("failed to publish named folders: {error}");
    }
}

#[tauri::command]
pub(crate) fn list_named_folders(state: tauri::State<'_, KeptSession>) -> NamedFoldersSnapshot {
    KeptSession::inner(&state).named_snapshot()
}

#[tauri::command]
pub(crate) async fn create_named_folder(
    app: AppHandle,
    window: Window,
    id: String,
    name: String,
    path: String,
    is_file: Option<bool>,
    adopt_current: Option<bool>,
) -> Result<Option<String>, KeptSessionError> {
    let blocking = app.clone();
    let context_id = tauri::async_runtime::spawn_blocking(move || {
        let is_file = is_file.unwrap_or_default();
        validate_destination(&path, is_file)?;
        let state = blocking.state::<KeptSession>();
        let label = adopt_current.unwrap_or(true).then(|| window.label());
        state.create_named(label, id, name, path, is_file)?;
        Ok::<_, KeptSessionError>(
            KeptSession::inner(&state)
                .context_id(window.label())
                .map(str::to_owned),
        )
    })
    .await
    .map_err(super::join_failed)??;
    publish(&app);
    Ok(context_id)
}

#[tauri::command]
pub(crate) async fn edit_named_folder(
    app: AppHandle,
    id: String,
    changes: NamedFolderChanges,
) -> Result<(), KeptSessionError> {
    let blocking = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(path) = &changes.path {
            let is_file = KeptSession::inner(&blocking.state::<KeptSession>())
                .bookmarks
                .iter()
                .find(|bookmark| bookmark.id == id)
                .ok_or(KeptSessionError::InvalidContext)?
                .is_file;
            validate_destination(path, is_file)?;
        }
        blocking.state::<KeptSession>().edit_named(
            &id,
            changes,
            &blocking.state::<WindowDocuments>(),
        )
    })
    .await
    .map_err(super::join_failed)??;
    publish(&app);
    Ok(())
}

#[tauri::command]
pub(crate) async fn select_named_folder(
    app: AppHandle,
    window: Window,
    id: Option<String>,
    new_window: bool,
    document_path: Option<String>,
    recover_drafts: Option<bool>,
) -> Result<NamedFolderSelection, KeptSessionError> {
    if new_window && id.is_none() {
        return Err(KeptSessionError::InvalidContext);
    }
    let label = if new_window {
        app.state::<WindowNumbering>().next_label()
    } else {
        window.label().to_owned()
    };
    let blocking = app.clone();
    let destination = label.clone();
    let focus_browsing = document_path.is_none() && !recover_drafts.unwrap_or_default();
    let (session, focus) = tauri::async_runtime::spawn_blocking(move || {
        blocking.state::<KeptSession>().select_named(
            &destination,
            id.as_deref(),
            &blocking.state::<WindowDocuments>(),
            focus_browsing,
        )
    })
    .await
    .map_err(super::join_failed)??;
    finish_folder_selection(
        &app,
        &window,
        label,
        new_window,
        session,
        focus,
        document_path,
    )
}

#[tauri::command]
pub(crate) fn focus_folder_session(app: AppHandle, path: String) -> Result<bool, KeptSessionError> {
    validate_root(&path)?;
    let state = app.state::<KeptSession>();
    let inner = KeptSession::inner(&state);
    let holder = inner
        .folder_session_index(&path)
        .and_then(|index| match &inner.entries[index].owner {
            Owner::Window(label) => Some(label.clone()),
            _ => None,
        })
        .or_else(|| app.state::<WindowDocuments>().window_browsing_folder(&path));
    drop(inner);
    if let Some(holder) = holder {
        focus_session_window(&app, &holder, None)?;
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
pub(crate) async fn open_folder_session_in_new_window(
    app: AppHandle,
    window: Window,
    path: String,
) -> Result<(), KeptSessionError> {
    let label = app.state::<WindowNumbering>().next_label();
    let blocking = app.clone();
    let destination = label.clone();
    let (session, focus) = tauri::async_runtime::spawn_blocking(move || {
        blocking.state::<KeptSession>().select_folder_path(
            &destination,
            &path,
            &blocking.state::<WindowDocuments>(),
        )
    })
    .await
    .map_err(super::join_failed)??;
    finish_folder_selection(&app, &window, label, true, session, focus, None)?;
    Ok(())
}

fn finish_folder_selection(
    app: &AppHandle,
    source: &Window,
    label: String,
    new_window: bool,
    session: Option<RestoredWindow>,
    focus: Option<String>,
    document_path: Option<String>,
) -> Result<NamedFolderSelection, KeptSessionError> {
    if let Some(holder) = focus {
        focus_session_window(app, &holder, document_path)?;
        return Ok(NamedFolderSelection::Focused);
    }
    if new_window && let Err(error) = window::create_window(app, label.clone(), Some(source)) {
        let parked = app.state::<KeptSession>().window_closed(&label, false);
        crate::window_documents::abandon_context(app, &label);
        publish(app);
        parked?;
        return Err(KeptSessionError::WriteFailed {
            message: format!("{error:?}"),
        });
    }
    publish(app);
    Ok(NamedFolderSelection::Selected { session })
}

fn focus_session_window(
    app: &AppHandle,
    holder: &str,
    document_path: Option<String>,
) -> Result<(), KeptSessionError> {
    let window = app
        .get_webview_window(holder)
        .ok_or(KeptSessionError::FolderWindowUnavailable)?;
    if let Some(path) = document_path {
        let _ = app.emit_to(
            holder,
            "leafdown://activate-document",
            serde_json::json!({ "path": path }),
        );
    }
    if window::bring_forward(&window) {
        Ok(())
    } else {
        Err(KeptSessionError::FolderWindowUnavailable)
    }
}
