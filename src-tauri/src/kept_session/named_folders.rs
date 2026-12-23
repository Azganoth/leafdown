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

impl Inner {
    fn parked_documents(&self) -> impl Iterator<Item = (&str, &str)> {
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
                    .filter_map(move |tab| Some((id, tab["path"].as_str()?)))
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
                    })
            })
            .collect();
        NamedFoldersSnapshot {
            revision: self.revision,
            folders,
            sessions,
        }
    }

    fn ensure_folder_session(&mut self, label: &str, id: &str, path: &str) {
        let key = path_identity_key(path);
        if self.entries.iter().any(|entry| {
            entry
                .named
                .as_ref()
                .is_some_and(|folder| path_identity_key(&folder.path) == key)
        }) {
            return;
        }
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
        if let Some(entry) = self.entries.iter_mut().find(|entry| {
            entry.owner == Owner::Window(label.to_owned())
                && entry.named.is_none()
                && entry.window.state["folderPath"]
                    .as_str()
                    .is_some_and(|root| path_identity_key(root) == key)
        }) {
            entry.named = Some(folder);
        } else {
            self.entries.push(Entry { owner: Owner::Parked, named: Some(folder), window: KeptWindow {
                state: serde_json::json!({ "version": 1, "folderPath": path, "activeTabIndex": null, "tabs": [] }), snapshot_ids: vec![],
            }});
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
}

impl KeptSession {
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
            .find(|(_, path)| path_identity_key(path) == key)
            .map(|(id, _)| id.to_owned());
        operation(owner)
    }

    pub(crate) fn rename_documents<T>(
        &self,
        from: &str,
        to: &str,
        documents: &WindowDocuments,
        rename: impl FnOnce() -> Result<T, crate::folder::FolderEntryError>,
    ) -> Result<T, crate::folder::FolderEntryError> {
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
        let under_destination = |path: &str| {
            path_identity_key(path)
                .strip_prefix(&destination)
                .is_some_and(|suffix| suffix.is_empty() || suffix.starts_with('/'))
        };
        if key != destination
            && (documents.holds_matching(under_destination)
                || inner
                    .entries
                    .iter()
                    .filter(|entry| !matches!(entry.owner, Owner::Window(_)))
                    .any(|entry| {
                        saved_paths(&entry.window)
                            .iter()
                            .any(|(path, _)| under_destination(path))
                    }))
        {
            return Err(crate::folder::FolderEntryError::AlreadyExists {
                path: to.to_owned(),
            });
        }
        let result = rename()?;
        documents.reserve_moves(moved);
        let previous = inner.clone();
        let mut changed = false;
        for bookmark in &mut inner.bookmarks {
            if bookmark.is_file
                && let Some(next) = moved(&bookmark.path)
            {
                bookmark.path = next;
                changed = true;
            }
        }
        for entry in &mut inner.entries {
            if entry.named.is_none() || matches!(entry.owner, Owner::Window(_)) {
                continue;
            }
            for tab in entry.window.state["tabs"]
                .as_array_mut()
                .into_iter()
                .flatten()
            {
                if tab["kind"] == "saved"
                    && let Some(next) = tab["path"].as_str().and_then(moved)
                {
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
            if let Err(error) = inner.commit(previous) {
                log::error!("failed to update bookmarks after rename: {error:?}");
            }
        }
        Ok(result)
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
            .extend(inner.parked_documents().map(|(_, path)| path.to_owned()));
        Some(reservation)
    }

    fn create_named(
        &self,
        label: &str,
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
                    inner.ensure_folder_session("", id, &path);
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
    ) -> Result<(Option<RestoredWindow>, Option<String>), KeptSessionError> {
        let mut inner = self.inner();
        let target = if let Some(id) = id {
            let index = inner
                .entries
                .iter()
                .position(|entry| entry.named.as_ref().is_some_and(|folder| folder.id == id))
                .ok_or(KeptSessionError::InvalidContext)?;
            if let Owner::Window(holder) = &inner.entries[index].owner {
                return Ok((None, Some(holder.clone())));
            }
            Some(index)
        } else {
            None
        };
        let paths = target
            .map(|index| saved_paths(&inner.entries[index].window))
            .unwrap_or_default();
        if !documents.can_assign(label, &paths) {
            return Err(KeptSessionError::ContextBusy);
        }
        let previous = inner.clone();
        for entry in &mut inner.entries {
            if entry.owner == Owner::Window(label.to_owned()) {
                entry.owner = Owner::Parked;
            }
        }
        if let Some(index) = target {
            inner.entries[index].owner = Owner::Window(label.to_owned());
        }
        inner
            .entries
            .retain(|entry| entry.owner != Owner::Parked || entry.named.is_some());
        inner.commit(previous)?;
        documents.assign_context(label, paths);
        let restored = inner
            .entries
            .iter()
            .find(|entry| entry.owner == Owner::Window(label.to_owned()))
            .map(|entry| RestoredWindow {
                state: entry.window.state.clone(),
                context_id: entry.named.as_ref().map(|folder| folder.id.clone()),
                snapshots: inner
                    .directory
                    .as_deref()
                    .map(|directory| read_snapshots(directory, &entry.window.snapshot_ids))
                    .unwrap_or_default(),
            });
        Ok((restored, None))
    }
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
) -> Result<Option<String>, KeptSessionError> {
    let blocking = app.clone();
    let context_id = tauri::async_runtime::spawn_blocking(move || {
        let is_file = is_file.unwrap_or_default();
        validate_destination(&path, is_file)?;
        let state = blocking.state::<KeptSession>();
        state.create_named(window.label(), id, name, path, is_file)?;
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
    let (session, focus) = tauri::async_runtime::spawn_blocking(move || {
        blocking.state::<KeptSession>().select_named(
            &destination,
            id.as_deref(),
            &blocking.state::<WindowDocuments>(),
        )
    })
    .await
    .map_err(super::join_failed)??;
    if let Some(holder) = focus {
        if let Some(path) = document_path {
            let _ = app.emit_to(
                &holder,
                "leafdown://activate-document",
                serde_json::json!({ "path": path }),
            );
        }
        if let Some(window) = app.get_webview_window(&holder) {
            window::bring_forward(&window);
        }
        return Ok(NamedFolderSelection::Focused);
    }
    if new_window && let Err(error) = window::create_window(&app, label.clone(), Some(&window)) {
        let parked = app.state::<KeptSession>().window_closed(&label, false);
        crate::window_documents::abandon_context(&app, &label);
        publish(&app);
        parked?;
        return Err(KeptSessionError::WriteFailed {
            message: format!("{error:?}"),
        });
    }
    publish(&app);
    Ok(NamedFolderSelection::Selected { session })
}
