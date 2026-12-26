use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use serde::{Deserialize, Serialize};
use tauri::{Manager, Runtime, State, ipc::Response};
use uuid::Uuid;

use crate::{
    document::{fingerprint_bytes, is_supported_markdown_path},
    file_utils::{resolve_symlinked_target, stage_file},
    text_encoding::DocumentEncoding,
};

mod native;
use crate::document::drawing;
pub(crate) use native::is_link;
mod store;
#[cfg(test)]
mod tests;

use store::{Limits, Store, canonical_uuid, now_ns};

const DIRECTORY: &str = "revision-history";

#[derive(Clone)]
pub(crate) struct History {
    store: Option<Arc<Mutex<Store>>>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct CaptureOptions {
    pub(crate) expected_fingerprint: Option<String>,
    pub(crate) drawing: Option<drawing::Change>,
    pub(crate) new_lineage: bool,
    pub(crate) original_encoding: Option<DocumentEncoding>,
    pub(crate) original_fingerprint: Option<String>,
}

#[derive(Clone, Copy)]
pub(crate) struct SavedBytes<'a> {
    pub(crate) content: &'a [u8],
    pub(crate) sha256: &'a str,
    pub(crate) encoding: DocumentEncoding,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Revision {
    id: Uuid,
    captured_at_unix_ms: u64,
    size_bytes: u64,
    sha256: String,
    encoding: Option<DocumentEncoding>,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum HistoryError {
    InvalidPath,
    InvalidRevisionId,
    RevisionUnavailable,
    StorageUnavailable,
}

pub(crate) fn same_file(a: &Path, b: &Path) -> io::Result<bool> {
    Ok(native::identity(&fs::File::open(a)?)?.id == native::identity(&fs::File::open(b)?)?.id)
}

fn drawing_root(store: &Store) -> PathBuf {
    let mut root = store.root.as_os_str().to_owned();
    root.push(".drawings");
    PathBuf::from(root)
}

fn recover_publication(store: &Store, path: &Path) -> io::Result<Option<PathBuf>> {
    #[cfg(windows)]
    let _guard = crate::mutation::acquire()?;
    drawing::recover_with_history(&drawing_root(store), path, |target, staged, digest| {
        // A replay has a new staging identity, even when the journaled bytes match.
        report_maintenance_failure(store.prepare(target, staged, None).and_then(|capture| {
            if let Some(capture) = capture {
                capture.write_intent(staged, digest)?;
            }
            Ok(())
        }));
    })
}

pub(crate) struct Publication<T> {
    pub(crate) staged: T,
    pub(crate) warning: bool,
    pub(crate) recovery_path: Option<PathBuf>,
}

impl History {
    pub(crate) fn initialize<R: Runtime>(app: &impl Manager<R>) {
        let root = app.path().app_local_data_dir().ok().map(|directory| {
            directory.join(if tauri::is_dev() {
                "revision-history.dev"
            } else {
                DIRECTORY
            })
        });
        let history = Self::new(root);
        app.manage(history.clone());
        tauri::async_runtime::spawn_blocking(move || {
            history.with_store(|store| {
                if let Some(store) = store {
                    report_maintenance_failure(store.prune(now_ns()));
                }
            });
        });
    }

    pub(crate) fn new(root: Option<PathBuf>) -> Self {
        Self {
            store: root.map(|root| {
                Arc::new(Mutex::new(Store {
                    root,
                    limits: Limits::default(),
                    #[cfg(test)]
                    publish_error: std::cell::Cell::default(),
                    #[cfg(test)]
                    after_replace: std::cell::Cell::default(),
                }))
            }),
        }
    }

    fn with_store<T>(&self, operation: impl FnOnce(Option<&Store>) -> T) -> T {
        let guard = self.store.as_ref().and_then(|store| store.lock().ok());
        operation(guard.as_deref())
    }

    pub(crate) fn with_document_copy<T>(&self, copy: impl FnOnce(Option<PathBuf>) -> T) -> T {
        self.with_store(|store| copy(store.map(drawing_root)))
    }

    pub(crate) fn recover_pair(&self, path: &Path) -> io::Result<Option<PathBuf>> {
        if !is_supported_markdown_path(path) {
            return Ok(None);
        }
        self.with_store(|store| {
            if let Some(store) = store
                && path.parent().is_some_and(Path::exists)
            {
                return recover_publication(store, path);
            }
            Ok(None)
        })
    }

    pub(crate) fn observe_read<T>(
        &self,
        path: &Path,
        read: impl FnOnce() -> T,
        is_missing: impl FnOnce(&T) -> bool,
    ) -> T {
        self.with_store(|store| {
            let result = read();
            if let Some(store) = store
                && is_supported_markdown_path(path)
            {
                report_maintenance_failure(store.observe(path, is_missing(&result)));
            }
            result
        })
    }

    pub(crate) fn save<E>(
        &self,
        path: &Path,
        saved: SavedBytes<'_>,
        options: CaptureOptions,
        verify: impl Fn(Option<&Path>) -> Result<(), E>,
        write_error: impl Fn(io::Error) -> E,
    ) -> Result<Publication<io::Result<fs::Metadata>>, E> {
        self.replace_markdown(path, saved, Some(options), verify, write_error, |staged| {
            fs::metadata(staged)
        })
    }

    pub(crate) fn replace_without_revision<E>(
        &self,
        path: &Path,
        bytes: &[u8],
        encoding: DocumentEncoding,
        verify: impl Fn() -> Result<(), E>,
        write_error: impl Fn(io::Error) -> E,
    ) -> Result<(), E> {
        let saved = SavedBytes {
            content: bytes,
            sha256: &fingerprint_bytes(bytes),
            encoding,
        };
        let Publication { warning, .. } =
            self.replace_markdown(path, saved, None, |_| verify(), write_error, |_| ())?;
        if warning {
            log::warn!(
                "Local revision history association update failed during folder replacement"
            );
        }
        Ok(())
    }

    fn replace_markdown<T, E>(
        &self,
        path: &Path,
        saved: SavedBytes<'_>,
        options: Option<CaptureOptions>,
        verify: impl Fn(Option<&Path>) -> Result<(), E>,
        write_error: impl Fn(io::Error) -> E,
        inspect_staged: impl FnOnce(&Path) -> T,
    ) -> Result<Publication<T>, E> {
        self.with_store(|store| {
            #[cfg(windows)]
            let _guard = crate::mutation::acquire().map_err(&write_error)?;
            let target = resolve_symlinked_target(path);
            let recovery_path = if let Some(store) = store
                && options.is_some()
                && is_supported_markdown_path(&target)
            {
                recover_publication(store, &target).map_err(&write_error)?
            } else {
                None
            };
            verify(recovery_path.as_deref())?;
            let mut staged =
                stage_file(&target, |file| file.write_all(saved.content)).map_err(&write_error)?;
            let staged_result = inspect_staged(staged.path());

            let mut options = options;
            let change = options.as_mut().and_then(|o| o.drawing.take());
            if options.as_ref().is_some_and(|o| o.new_lineage)
                && change.is_none()
                && !matches!(drawing::verified(path), Ok(None))
            {
                return Err(write_error(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    "Drawing already exists",
                )));
            }
            let unchanged_text = change.as_ref().is_some_and(|c| {
                c.markdown == saved.sha256
                    || (c.markdown.is_empty() && drawing::same_text(&target, saved.content))
            });
            let capture_path = if unchanged_text {
                &target
            } else {
                staged.path()
            };
            let is_save = options.is_some();
            let capture = match store {
                Some(store) => store
                    .prepare(path, capture_path, options)
                    .map(|capture| capture.map(|capture| (store, capture))),
                None => Err(io::ErrorKind::NotFound.into()),
            };
            let (prepared, mut warning) = match capture {
                Ok(prepared) => (prepared, false),
                Err(_) => (None, true),
            };
            if let Some((_, capture)) = &prepared {
                warning = capture.write_intent(capture_path, saved.sha256).is_err();
            }

            let cancel_intent = || {
                if let Some((_, capture)) = &prepared {
                    report_maintenance_failure(capture.cancel_intent());
                }
            };
            if let Err(error) = verify(recovery_path.as_deref()) {
                cancel_intent();
                return Err(error);
            }
            if let Some(change) = change {
                let Some(store) = store else {
                    return Err(write_error(io::ErrorKind::NotFound.into()));
                };
                if let Err(error) = drawing::publish(
                    &drawing_root(store),
                    &target,
                    change,
                    saved.content,
                    &mut staged,
                ) {
                    cancel_intent();
                    return Err(write_error(error));
                }
            } else if let Err(error) = staged.persist(&target) {
                cancel_intent();
                if error.kind() != io::ErrorKind::StorageFull || prepared.is_none() {
                    return Err(write_error(error));
                }
                verify(recovery_path.as_deref())?;
                staged.persist(&target).map_err(write_error)?;
                warning = true;
            }

            #[cfg(test)]
            if let Some(hook) = store.and_then(|store| store.after_replace.take()) {
                hook(path);
            }
            if let Some((store, capture)) = prepared {
                let revision = (is_save && !warning).then_some(saved);
                warning |= store.finish(capture, revision, is_save).is_err();
            } else if is_save && let Some(store) = store {
                report_maintenance_failure(store.prune(now_ns()));
            }
            Ok(Publication {
                staged: staged_result,
                warning,
                recovery_path,
            })
        })
    }

    pub(crate) fn rename<T, E>(
        &self,
        path: &Path,
        operation: impl FnOnce(Option<PathBuf>) -> Result<T, E>,
        destination: impl FnOnce(&T) -> (&Path, bool),
    ) -> Result<T, E> {
        self.with_store(|store| {
            let lineages = store.map(|store| store.under_path(path));
            let result = operation(store.map(drawing_root))?;
            if let (Some(store), Some(lineages)) = (store, lineages) {
                let (target, verified_copy) = destination(&result);
                report_maintenance_failure(
                    lineages
                        .and_then(|lineages| store.moved(path, target, lineages, verified_copy)),
                );
            }
            Ok(result)
        })
    }

    pub(crate) fn delete<E>(
        &self,
        path: &Path,
        operation: impl FnOnce() -> Result<(), E>,
    ) -> Result<(), E> {
        self.with_store(|store| {
            let lineages = store.map(|store| store.under_path(path));
            operation()?;
            if let (Some(store), Some(lineages)) = (store, lineages) {
                report_maintenance_failure(lineages.and_then(|lineages| store.deleted(lineages)));
            }
            Ok(())
        })
    }

    fn run<T>(
        &self,
        operation: impl FnOnce(&Store) -> Result<T, HistoryError>,
    ) -> Result<T, HistoryError> {
        self.with_store(|store| operation(store.ok_or(HistoryError::StorageUnavailable)?))
    }
}

fn report_maintenance_failure(result: io::Result<()>) {
    if let Err(error) = result {
        log::warn!(
            "Local revision history maintenance failed: {:?}",
            error.kind()
        );
    }
}

fn validate_path(path: &str) -> Result<&Path, HistoryError> {
    let candidate = Path::new(path);
    if !candidate.is_absolute()
        || path.contains('\0')
        || !is_supported_markdown_path(candidate)
        || fs::metadata(candidate).is_ok_and(|metadata| !metadata.is_file())
    {
        return Err(HistoryError::InvalidPath);
    }
    Ok(candidate)
}

async fn run_history_command<T: Send + 'static>(
    history: History,
    operation: impl FnOnce(&Store) -> Result<T, HistoryError> + Send + 'static,
) -> Result<T, HistoryError> {
    tauri::async_runtime::spawn_blocking(move || history.run(operation))
        .await
        .map_err(|_| HistoryError::StorageUnavailable)?
}

#[tauri::command]
pub(crate) async fn list_document_revisions(
    history: State<'_, History>,
    path: String,
) -> Result<Vec<Revision>, HistoryError> {
    list_revisions(history.inner().clone(), path).await
}

pub(crate) async fn list_revisions(
    history: History,
    path: String,
) -> Result<Vec<Revision>, HistoryError> {
    run_history_command(history, move |store| {
        store
            .list(validate_path(&path)?)
            .map_err(|_| HistoryError::StorageUnavailable)
    })
    .await
}

#[tauri::command]
pub(crate) async fn read_document_revision(
    history: State<'_, History>,
    path: String,
    revision_id: String,
) -> Result<Response, HistoryError> {
    read_revision(history.inner().clone(), path, revision_id)
        .await
        .map(Response::new)
}

pub(crate) async fn read_revision(
    history: History,
    path: String,
    revision_id: String,
) -> Result<Vec<u8>, HistoryError> {
    run_history_command(history, move |store| {
        let revision = canonical_uuid(&revision_id).ok_or(HistoryError::InvalidRevisionId)?;
        store
            .read(validate_path(&path)?, revision)
            .map_err(|error| match error.kind() {
                io::ErrorKind::NotFound
                | io::ErrorKind::InvalidData
                | io::ErrorKind::UnexpectedEof => HistoryError::RevisionUnavailable,
                _ => HistoryError::StorageUnavailable,
            })
    })
    .await
}

#[tauri::command]
pub(crate) async fn clear_document_history(
    history: State<'_, History>,
    path: String,
) -> Result<(), HistoryError> {
    clear_revisions(history.inner().clone(), path).await
}

pub(crate) async fn clear_revisions(history: History, path: String) -> Result<(), HistoryError> {
    run_history_command(history, move |store| {
        store
            .clear_document(validate_path(&path)?)
            .map_err(|_| HistoryError::StorageUnavailable)
    })
    .await
}

#[tauri::command]
pub(crate) async fn clear_all_document_history(
    history: State<'_, History>,
) -> Result<(), HistoryError> {
    clear_all_revisions(history.inner().clone()).await
}

pub(crate) async fn clear_all_revisions(history: History) -> Result<(), HistoryError> {
    run_history_command(history, |store| {
        store
            .clear_all()
            .map_err(|_| HistoryError::StorageUnavailable)
    })
    .await
}
