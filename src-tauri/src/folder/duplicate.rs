use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Component, Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tauri::{Emitter, Listener, Manager, Window};
use uuid::Uuid;

use super::{
    assets,
    entries::{FolderEntryError as Error, entry_io_error, split_folder_entry_path},
    run_folder_entry_operation,
    scan::is_ignored_directory,
};
use crate::{
    document::{drawing, is_supported_markdown_path},
    file_utils::{is_staging_path, rename_without_replacing},
    kept_session::KeptSession,
    path_utils::{path_identity_key, path_to_string},
    revision_history::{History, is_link},
    window_documents::{CopyReservation, WindowDocuments},
};

mod relocation;
mod transfer;
use transfer::{Destination, Resolution};

const BUFFER_SIZE: usize = 256 * 1024;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);
const STAGING_PREFIX: &str = ".leafdown-copy-";

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Mode {
    Move,
    Inspect,
    Include,
    Exclude,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Request {
    folder_path: PathBuf,
    path: PathBuf,
    directory: bool,
    ignored_directories: Vec<String>,
    mode: Mode,
    destination: Option<Destination>,
    #[serde(default)]
    external_source: bool,
    #[cfg(windows)]
    clipboard_sequence: Option<u32>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    path: String,
    bytes: u64,
    files: u64,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Outcome {
    Moved {
        path: String,
        drawing_versions: Option<[String; 2]>,
        remaining_path: Option<String>,
        session_saved: bool,
    },
    Unchanged,
    Ready,
    Ignored {
        path: String,
    },
    Skipped,
    Copied {
        path: String,
    },
    Conflict {
        path: String,
        merge: bool,
        fingerprint: Option<String>,
    },
    Merge {
        path: String,
        children: Vec<Child>,
    },
    Cancelled,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Child {
    path: String,
    kind: &'static str,
}

#[tauri::command]
pub(crate) async fn copy_destination_directory(
    folder_path: PathBuf,
    parent_path: PathBuf,
    protected_paths: Vec<PathBuf>,
    name: Option<String>,
) -> Result<String, Error> {
    run_folder_entry_operation(path_to_string(&parent_path), move || {
        let parent =
            transfer::validate_parent(&folder_path, &parent_path, &protected_paths, false)?;
        let directory = match name {
            Some(name) => PathBuf::from(
                super::entries::create_article_directory(&parent, &parent, &name)?.path,
            ),
            None => parent,
        };
        Ok(path_to_string(&transfer::navigator_path(
            &folder_path,
            &directory,
        )?))
    })
    .await
}

#[tauri::command]
pub(crate) async fn duplicate_folder_entry(
    window: Window,
    request: Request,
    operation_id: Uuid,
) -> Result<Outcome, Error> {
    let cancelled = Arc::new(AtomicBool::new(false));
    let flag = cancelled.clone();
    let listener = window.listen(
        format!("leafdown://cancel-copy-{operation_id}"),
        move |_| {
            flag.store(true, Ordering::Relaxed);
        },
    );
    let sender = window.clone();
    let event = format!("leafdown://copy-{operation_id}");
    let result = run_folder_entry_operation(path_to_string(&request.path), move || {
        let mut last = None;
        let mut copy = CopyJob::new(
            sender.state::<History>().inner().clone(),
            |path, bytes, files| {
                if last.is_none_or(|time: Instant| time.elapsed() >= PROGRESS_INTERVAL) {
                    let progress = Progress {
                        path: path_to_string(path),
                        bytes,
                        files,
                    };
                    if sender.emit_to(sender.label(), &event, progress).is_err() {
                        return false;
                    }
                    last = Some(Instant::now());
                }
                !cancelled.load(Ordering::Relaxed)
            },
        );
        copy.run(
            &request,
            &sender.state::<KeptSession>(),
            &sender.state::<WindowDocuments>(),
        )
    })
    .await;
    window.unlisten(listener);
    if matches!(result, Ok(Outcome::Moved { .. })) {
        crate::kept_session::named_folders::publish(window.app_handle());
    }
    result
}

pub(super) fn is_staging_directory(path: &Path) -> bool {
    is_staging_path(path)
        && path
            .file_stem()
            .and_then(|s| s.to_str())
            .and_then(|s| s.strip_prefix(STAGING_PREFIX))
            .is_some_and(|id| Uuid::parse_str(id).is_ok())
}

fn exists(path: &Path) -> Result<bool, Error> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(entry_io_error(e, path)),
    }
}

fn recover_pair(history: &History, path: &Path) -> Result<(), Error> {
    if let Some(recovery) = history
        .recover_pair(path)
        .map_err(|error| entry_io_error(error, path))?
    {
        return Err(Error::CopyRecoveryRequired {
            path: path_to_string(path),
            recovery_path: path_to_string(&recovery),
        });
    }
    Ok(())
}

fn reserve<'a>(
    sessions: &KeptSession,
    windows: &'a WindowDocuments,
    target: &Path,
) -> Option<CopyReservation<'a>> {
    let reservation = sessions.reserve_copy(windows, &path_to_string(target))?;
    let key = path_identity_key(&path_to_string(target));
    if reservation.held_paths.iter().any(|held| {
        Path::new(&path_identity_key(held)).starts_with(&key)
            || crate::document::copy::same_target(target, held)
    }) {
        return None;
    }
    Some(reservation)
}

fn destination<'a>(
    history: &History,
    path: &Path,
    name: &str,
    directory: bool,
    ignored: &[String],
    sessions: &KeptSession,
    windows: &'a WindowDocuments,
) -> Result<(PathBuf, CopyReservation<'a>), Error> {
    let stem = if directory {
        name
    } else {
        path.file_stem().and_then(|s| s.to_str()).unwrap_or(name)
    };
    let extension = &name[stem.len()..];
    let mut number = 1;
    loop {
        let suffix = if number == 1 {
            String::new()
        } else {
            format!(" ({number})")
        };
        let candidate = format!("{stem} - Copy{suffix}{extension}");
        if directory && is_ignored_directory(&candidate, ignored) {
            number += 1;
            continue;
        }
        let next = path.with_file_name(candidate);
        if !directory && is_supported_markdown_path(&next) && !exists(&next)? {
            recover_pair(history, &next)?;
        }
        if !exists(&next)?
            && (directory
                || !is_supported_markdown_path(&next)
                || !exists(&drawing::sibling(&next))?)
        {
            if !directory {
                assets::check_destination(&next)?;
            }
            if let Some(reservation) = reserve(sessions, windows, &next) {
                return Ok((next, reservation));
            }
        }
        number += 1;
    }
}

struct CopyJob<F> {
    history: History,
    report: F,
    cancelled: bool,
    cross_volume: bool,
    #[cfg(test)]
    force_cross_volume: bool,
    bytes: u64,
    files: u64,
    buffer: Vec<u8>,
}

impl<F: FnMut(&Path, u64, u64) -> bool> CopyJob<F> {
    fn new(history: History, report: F) -> Self {
        Self {
            history,
            report,
            cancelled: false,
            cross_volume: false,
            #[cfg(test)]
            force_cross_volume: false,
            bytes: 0,
            files: 0,
            buffer: vec![0; BUFFER_SIZE],
        }
    }

    fn proceed(&mut self, path: &Path) -> bool {
        self.cancelled |= !(self.report)(path, self.bytes, self.files);
        !self.cancelled
    }

    fn run(
        &mut self,
        request: &Request,
        sessions: &KeptSession,
        windows: &WindowDocuments,
    ) -> Result<Outcome, Error> {
        let Request {
            folder_path,
            path,
            directory,
            mode,
            external_source,
            ..
        } = request;
        let invalid = || Error::InvalidPath {
            path: path_to_string(path),
        };
        if *external_source && *mode == Mode::Move {
            #[cfg(windows)]
            if !request
                .clipboard_sequence
                .is_some_and(|id| super::clipboard::permits_move(id, path))
            {
                return Err(invalid());
            }
            #[cfg(not(windows))]
            return Err(invalid());
        }
        if !folder_path.is_absolute()
            || !path.is_absolute()
            || path.components().any(|c| c == Component::ParentDir)
            || is_staging_directory(path)
        {
            return Err(invalid());
        }
        let (parent, name) = if *external_source {
            let parent = path.parent().ok_or_else(invalid)?;
            split_folder_entry_path(parent, path)?
        } else {
            let source = split_folder_entry_path(folder_path, path)?;
            if !path.starts_with(folder_path) {
                return Err(invalid());
            }
            source
        };
        let metadata = fs::symlink_metadata(path).map_err(|e| entry_io_error(e, path))?;
        assets::check_entry(path, &metadata, *directory)?;
        if !self.proceed(path) {
            return Ok(Outcome::Cancelled);
        }
        if *external_source
            && *directory
            && is_ignored_directory(&name, &request.ignored_directories)
        {
            match mode {
                Mode::Inspect => {
                    return Ok(Outcome::Ignored {
                        path: path_to_string(path),
                    });
                }
                Mode::Exclude => return Ok(Outcome::Skipped),
                Mode::Include | Mode::Move => {}
            }
        }
        if *mode == Mode::Inspect {
            return if *directory {
                self.walk(request, None)
            } else {
                Ok(Outcome::Ready)
            };
        }

        let moving = *mode == Mode::Move;
        if moving && request.destination.is_none() {
            return Err(Error::InvalidPath {
                path: path_to_string(path),
            });
        }
        let chosen = request.destination.as_ref();
        let resolution = chosen.and_then(|d| d.resolution.as_ref());
        let parent = match chosen {
            Some(d) => {
                let mut protected = d.protected_paths.clone();
                if *directory {
                    protected.push(path.clone());
                }
                transfer::validate_parent(folder_path, &d.parent, &protected, *external_source)?
            }
            None if *external_source => return Err(invalid()),
            None => parent,
        };
        let requested = parent.join(&name);
        let sibling = chosen.is_none() || transfer::same_parent(path, &parent)?;
        if moving && sibling {
            return Ok(Outcome::Unchanged);
        }
        if (!external_source || moving) && !directory && is_supported_markdown_path(path) {
            recover_pair(&self.history, path)?;
        }
        if sibling || matches!(resolution, Some(Resolution::KeepBoth)) {
            let (target, _reservation) = destination(
                &self.history,
                &requested,
                &name,
                *directory,
                &request.ignored_directories,
                sessions,
                windows,
            )?;
            if moving {
                drop(_reservation);
                return self.relocate(request, &target, None, sessions, windows);
            }
            return self.publish(request, &parent, &target, None);
        }
        let occupied = exists(&requested)?;
        let target = if occupied {
            let meta =
                fs::symlink_metadata(&requested).map_err(|e| entry_io_error(e, &requested))?;
            if is_link(&meta) {
                return Ok(Outcome::Conflict {
                    path: path_to_string(&requested),
                    merge: false,
                    fingerprint: None,
                });
            }
            let actual =
                dunce::canonicalize(&requested).map_err(|e| entry_io_error(e, &requested))?;
            if actual.parent() != Some(&parent)
                || is_supported_markdown_path(&requested) != is_supported_markdown_path(&actual)
            {
                return Err(Error::ProtectedEntry {
                    path: path_to_string(&requested),
                });
            }
            actual
        } else {
            requested
        };
        let display_target = transfer::navigator_path(folder_path, &target)?;
        if *external_source
            && occupied
            && let Some(d) = chosen
        {
            let key = PathBuf::from(path_identity_key(&path_to_string(&target)));
            if d.protected_paths.iter().any(|source| {
                dunce::canonicalize(source).is_ok_and(|source| {
                    key.starts_with(path_identity_key(&path_to_string(&source)))
                }) || (!directory
                    && crate::document::copy::same_target(&target, &path_to_string(source)))
            }) {
                return Ok(Outcome::Conflict {
                    path: path_to_string(&display_target),
                    merge: false,
                    fingerprint: None,
                });
            }
        }
        if matches!(
            resolution,
            Some(Resolution::Merge | Resolution::FinishMerge | Resolution::Replace { .. })
        ) && let Some(d) = chosen
        {
            let key = path_identity_key(&path_to_string(&display_target));
            if d.protected_paths.iter().any(|p| {
                path_identity_key(&path_to_string(p)) == key
                    || (!directory
                        && occupied
                        && crate::document::copy::same_target(&target, &path_to_string(p)))
            }) {
                return Err(Error::ProtectedEntry {
                    path: path_to_string(&target),
                });
            }
        }
        let conflict = || Error::AlreadyExists {
            path: path_to_string(&target),
        };
        let protected = || Outcome::Conflict {
            path: path_to_string(&display_target),
            merge: false,
            fingerprint: None,
        };
        let replacing = match resolution {
            Some(Resolution::Replace {
                fingerprint,
                path: confirmed,
            }) if *confirmed == display_target => Some(fingerprint.as_str()),
            Some(Resolution::Replace { .. }) => return Err(conflict()),
            _ => None,
        };
        if occupied && *directory {
            let meta = fs::symlink_metadata(&target).map_err(|e| entry_io_error(e, &target))?;
            let merge = meta.is_dir() && !is_link(&meta);
            return match resolution {
                None => Ok(Outcome::Conflict {
                    path: path_to_string(&display_target),
                    merge,
                    fingerprint: None,
                }),
                Some(Resolution::Merge) if merge => self.merge_children(request, &display_target),
                Some(Resolution::FinishMerge) if merge && moving => {
                    self.relocate(request, &target, None, sessions, windows)
                }
                _ => Err(conflict()),
            };
        }
        if matches!(
            resolution,
            Some(Resolution::Merge | Resolution::FinishMerge)
        ) || (replacing.is_some() && !occupied)
        {
            return Err(conflict());
        }
        let held = || {
            if resolution.is_none() {
                Ok(protected())
            } else {
                Err(conflict())
            }
        };
        let Some(_reservation) = reserve(sessions, windows, &target) else {
            return held();
        };
        if !directory && is_supported_markdown_path(&target) {
            if occupied {
                let meta = fs::symlink_metadata(&target).map_err(|e| entry_io_error(e, &target))?;
                if !meta.is_file() || is_link(&meta) {
                    return held();
                }
            }
            recover_pair(&self.history, &target)?;
        }
        if !directory {
            if let Err(error) = assets::check_destination(&target) {
                return if matches!(error, Error::ProtectedEntry { .. }) {
                    held()
                } else {
                    Err(error)
                };
            }
            if occupied {
                let Some(fingerprint) = self.replacement_version(path, &target)? else {
                    return if self.proceed(&target) {
                        held()
                    } else {
                        Ok(Outcome::Cancelled)
                    };
                };
                if !self.proceed(&target) {
                    return Ok(Outcome::Cancelled);
                }
                match replacing {
                    None => {
                        return Ok(Outcome::Conflict {
                            path: path_to_string(&display_target),
                            merge: false,
                            fingerprint: Some(fingerprint),
                        });
                    }
                    Some(expected) if expected != fingerprint => return Err(conflict()),
                    _ => {}
                }
            }
        }
        if moving {
            drop(_reservation);
            return self.relocate(request, &target, replacing, sessions, windows);
        }
        self.publish(request, &parent, &target, replacing)
    }

    fn publish(
        &mut self,
        request: &Request,
        parent: &Path,
        target: &Path,
        replacing: Option<&str>,
    ) -> Result<Outcome, Error> {
        let history = self.history.clone();
        history.with_document_copy(|root| {
            #[cfg(windows)]
            let _guard = crate::mutation::acquire().map_err(|e| entry_io_error(e, target))?;
            self.publish_copy(request, parent, target, replacing, root)
        })
    }

    fn publish_copy(
        &mut self,
        request: &Request,
        parent: &Path,
        target: &Path,
        replacing: Option<&str>,
        root: Option<PathBuf>,
    ) -> Result<Outcome, Error> {
        let Request {
            path, directory, ..
        } = request;
        let display_target = if request.external_source {
            transfer::navigator_path(&request.folder_path, target)?
        } else {
            target.to_path_buf()
        };
        let copied = || Outcome::Copied {
            path: path_to_string(&display_target),
        };
        if !directory
            && is_supported_markdown_path(path)
            && let Some(pair) = drawing::independent_pair(path, target)
                .map_err(|e| entry_io_error(e, &drawing::sibling(path)))?
        {
            self.bytes += (pair.text.len() + pair.drawing.len()) as u64;
            if !self.proceed(path) {
                return Ok(Outcome::Cancelled);
            }
            let root =
                root.ok_or_else(|| entry_io_error(io::ErrorKind::NotFound.into(), target))?;
            if let Err(error) = drawing::publish_copy(&root, target, &pair, replacing) {
                let companion = drawing::sibling(target);
                if exists(&companion)? {
                    return Err(Error::PartialCopy {
                        path: path_to_string(target),
                        remaining_path: path_to_string(&companion),
                        completed: false,
                    });
                }
                return Err(entry_io_error(error, target));
            }
            return Ok(copied());
        }
        let stage = parent.join(format!("{STAGING_PREFIX}{}.leafdown-tmp", Uuid::new_v4()));
        fs::create_dir(&stage).map_err(|e| entry_io_error(e, target))?;
        let result = if *directory {
            self.walk(request, Some(&stage)).and_then(|outcome| {
                if !matches!(outcome, Outcome::Ready) {
                    return Ok(outcome);
                }
                if !self.proceed(path) {
                    return Ok(Outcome::Cancelled);
                }
                rename_without_replacing(&stage, target).map_err(|e| entry_io_error(e, target))?;
                Ok(copied())
            })
        } else {
            self.single(path, target, &stage, replacing)
                .map(|finished| {
                    if finished {
                        copied()
                    } else {
                        Outcome::Cancelled
                    }
                })
        };
        if !(*directory && matches!(result, Ok(Outcome::Copied { .. }))) {
            fs::remove_dir_all(&stage).map_err(|_| Error::PartialCopy {
                path: path_to_string(target),
                remaining_path: path_to_string(&stage),
                completed: matches!(result, Ok(Outcome::Copied { .. })),
            })?;
        }
        result
    }

    fn single(
        &mut self,
        source: &Path,
        target: &Path,
        stage: &Path,
        replacing: Option<&str>,
    ) -> Result<bool, Error> {
        let staged = stage.join("file");
        if !self.file(source, &staged)? {
            return Ok(false);
        }
        if !self.proceed(source) {
            return Ok(false);
        }
        assets::check_destination(target)?;
        if let Some(expected) = replacing {
            let current = self.replacement_version(source, target)?;
            if current.is_none() && !self.proceed(source) {
                return Ok(false);
            }
            if current.as_deref() != Some(expected) {
                return Err(Error::AlreadyExists {
                    path: path_to_string(target),
                });
            }
            assets::check_destination(target)?;
            fs::rename(&staged, target).map_err(|e| entry_io_error(e, target))?;
        } else {
            rename_without_replacing(&staged, target).map_err(|e| entry_io_error(e, target))?;
        }
        Ok(true)
    }

    fn walk(&mut self, request: &Request, stage: Option<&Path>) -> Result<Outcome, Error> {
        let mut pending = vec![request.path.clone()];
        while let Some(directory) = pending.pop() {
            let meta =
                fs::symlink_metadata(&directory).map_err(|e| entry_io_error(e, &directory))?;
            assets::check_entry(&directory, &meta, true)?;
            for entry in fs::read_dir(&directory).map_err(|e| entry_io_error(e, &directory))? {
                let entry = entry.map_err(|e| entry_io_error(e, &directory))?;
                let path = entry.path();
                if !self.proceed(&path) {
                    return Ok(Outcome::Cancelled);
                }
                let meta = fs::symlink_metadata(&path).map_err(|e| entry_io_error(e, &path))?;
                if is_link(&meta) || is_staging_directory(&path) {
                    continue;
                }
                if meta.is_dir() {
                    if is_ignored_directory(
                        &entry.file_name().to_string_lossy(),
                        &request.ignored_directories,
                    ) {
                        match request.mode {
                            Mode::Inspect => {
                                return Ok(Outcome::Ignored {
                                    path: path_to_string(&path),
                                });
                            }
                            Mode::Exclude => continue,
                            Mode::Include | Mode::Move => {}
                        }
                    }
                    pending.push(path.clone());
                } else if !meta.is_file() || is_staging_path(&path) {
                    continue;
                }
                let Some(stage) = stage else { continue };
                let relative =
                    path.strip_prefix(&request.path)
                        .map_err(|_| Error::InvalidPath {
                            path: path_to_string(&path),
                        })?;
                let to = stage.join(relative);
                if meta.is_dir() {
                    fs::create_dir(&to).map_err(|e| entry_io_error(e, &path))?;
                } else if assets::possible_owner(&path).is_some()
                    && assets::restriction(&path) == Some(assets::Restriction::OwnedDrawing)
                {
                    continue;
                } else if is_supported_markdown_path(&path) {
                    let sibling = drawing::sibling(&path);
                    let pair = if assets::restriction(&sibling)
                        == Some(assets::Restriction::OwnedDrawing)
                    {
                        drawing::independent_pair(&path, &to)
                            .map_err(|e| entry_io_error(e, &sibling))?
                    } else {
                        None
                    };
                    if let Some(pair) = pair {
                        write_new(&to, &pair.text).map_err(|e| entry_io_error(e, &path))?;
                        write_new(&drawing::sibling(&to), &pair.drawing)
                            .map_err(|e| entry_io_error(e, &drawing::sibling(&path)))?;
                        self.files += 2;
                        self.bytes += (pair.text.len() + pair.drawing.len()) as u64;
                    } else if !self.file(&path, &to)? {
                        return Ok(Outcome::Cancelled);
                    }
                } else if !self.file(&path, &to)? {
                    return Ok(Outcome::Cancelled);
                }
            }
        }
        Ok(Outcome::Ready)
    }

    fn file(&mut self, source: &Path, target: &Path) -> Result<bool, Error> {
        let failure = |e| entry_io_error(e, source);
        let mut input = File::open(source).map_err(failure)?;
        let mut output = File::create_new(target).map_err(failure)?;
        loop {
            if !self.proceed(source) {
                return Ok(false);
            }
            let count = input.read(&mut self.buffer).map_err(failure)?;
            if count == 0 {
                break;
            }
            output.write_all(&self.buffer[..count]).map_err(failure)?;
            self.bytes += count as u64;
        }
        output.sync_all().map_err(failure)?;
        self.files += 1;
        Ok(true)
    }
}

fn write_new(path: &Path, data: &[u8]) -> io::Result<()> {
    let mut file = File::create_new(path)?;
    file.write_all(data)?;
    file.sync_all()
}

#[cfg(all(test, windows))]
pub(crate) fn transfer_for_test(
    request: Request,
    history: History,
    report: impl FnMut(&Path, u64, u64) -> bool,
) -> Result<Outcome, Error> {
    CopyJob::new(history, report).run(&request, &Default::default(), &Default::default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        document,
        revision_history::{History, list_revisions},
        test_utils::{TestDirectory, create_directory_symlink},
        text_encoding::DocumentEncoding,
    };

    fn request(root: &TestDirectory, name: &str, mode: Mode) -> Request {
        let path = root.path(name);
        Request {
            folder_path: root.path.clone(),
            directory: path.is_dir(),
            path,
            ignored_directories: vec![".git".into(), "node_modules".into()],
            mode,
            destination: None,
            external_source: false,
            #[cfg(windows)]
            clipboard_sequence: None,
        }
    }

    fn to(
        root: &TestDirectory,
        name: &str,
        parent: PathBuf,
        resolution: Option<Resolution>,
    ) -> Request {
        let mut request = request(root, name, Mode::Exclude);
        request.destination = Some(Destination {
            parent,
            resolution,
            protected_paths: vec![],
        });
        request
    }

    fn import(
        project: &TestDirectory,
        source: &TestDirectory,
        name: &str,
        parent: PathBuf,
    ) -> Request {
        let mut request = to(source, name, parent, None);
        request.folder_path = project.path.clone();
        request.external_source = true;
        request
    }

    fn replace(request: &mut Request) {
        let Outcome::Conflict {
            fingerprint: Some(fingerprint),
            path,
            ..
        } = run(request).unwrap()
        else {
            panic!()
        };
        request.destination.as_mut().unwrap().resolution = Some(Resolution::Replace {
            fingerprint,
            path: path.into(),
        });
    }

    #[test]
    fn copies_to_external_and_current_parents_and_refuses_descendants() {
        let root = TestDirectory::new("copy-to");
        let outside = TestDirectory::new("external");
        root.write_file_with_content("book/sub/page.txt", [1, 2, 3]);
        let mut copy = to(&root, "book", root.path("book/sub"), None);
        assert!(matches!(run(&copy), Err(Error::InvalidPath { .. })));
        copy.destination.as_mut().unwrap().parent = root.path.clone();
        assert!(matches!(run(&copy), Ok(Outcome::Copied { .. })));
        assert!(root.path("book - Copy/sub/page.txt").is_file());
        copy.destination.as_mut().unwrap().parent = outside.path.clone();
        assert!(matches!(run(&copy), Ok(Outcome::Copied { .. })));
        assert_eq!(
            fs::read(outside.path("book/sub/page.txt")).unwrap(),
            [1, 2, 3]
        );
        assert!(matches!(
            run(&copy),
            Ok(Outcome::Conflict { merge: true, .. })
        ));
        copy.destination.as_mut().unwrap().resolution = Some(Resolution::KeepBoth);
        run(&copy).unwrap();
        assert!(outside.path("book - Copy/sub/page.txt").is_file());
        if create_directory_symlink(&root.path("book"), &outside.path("alias")).is_ok() {
            assert!(run(&to(&root, "book", outside.path("alias/sub"), None)).is_err());
        }
    }

    #[test]
    fn imports_files_and_folders_without_changing_same_drive_sources() {
        let project = TestDirectory::new("import-project");
        let source = TestDirectory::new("import-source");
        let parent = project.create_directory("inbox");
        let image = source.write_file_with_content("cover.png", [1, 2, 3]);
        let text = source.write_file_with_content("bundle/readme.md", b"# Original");
        let ignored = source.write_file("bundle/.git/config");

        let mut file = import(&project, &source, "cover.png", parent.clone());
        project.write_file_with_content("inbox/cover.png", [9]);
        assert!(matches!(
            run(&file),
            Ok(Outcome::Conflict {
                fingerprint: Some(_),
                ..
            })
        ));
        file.destination.as_mut().unwrap().resolution = Some(Resolution::KeepBoth);
        run(&file).unwrap();
        assert_eq!(
            fs::read(project.path("inbox/cover - Copy.png")).unwrap(),
            [1, 2, 3]
        );
        assert_eq!(fs::read(project.path("inbox/cover.png")).unwrap(), [9]);

        let mut folder = import(&project, &source, "bundle", parent);
        folder.mode = Mode::Inspect;
        assert!(matches!(run(&folder), Ok(Outcome::Ignored { .. })));
        folder.mode = Mode::Exclude;
        assert!(matches!(run(&folder), Ok(Outcome::Copied { .. })));
        assert_eq!(
            fs::read(project.path("inbox/bundle/readme.md")).unwrap(),
            b"# Original"
        );
        assert!(!project.path("inbox/bundle/.git").exists());
        assert!(ignored.is_file());
        assert_eq!(fs::read(text).unwrap(), b"# Original");
        assert_eq!(fs::read(image).unwrap(), [1, 2, 3]);
    }

    #[test]
    fn rejects_missing_paths_and_unsafe_import_destinations() {
        let project = TestDirectory::new("import-boundary");
        let source = TestDirectory::new("import-boundary-source");
        source.write_file("readme.md");
        let mut external_move = import(&project, &source, "readme.md", project.path.clone());
        external_move.mode = Mode::Move;
        assert!(matches!(
            run(&external_move),
            Err(Error::InvalidPath { .. })
        ));
        assert!(matches!(
            run(&import(
                &project,
                &source,
                "missing.md",
                project.path.clone()
            )),
            Err(Error::MissingEntry { .. })
        ));
        assert!(matches!(
            run(&import(&project, &source, "readme.md", source.path.clone())),
            Err(Error::InvalidPath { .. })
        ));

        let alias = project.path("alias");
        if create_directory_symlink(&source.path, &alias).is_ok() {
            assert!(matches!(
                run(&import(&project, &source, "readme.md", alias)),
                Err(Error::InvalidPath { .. })
            ));
        }
        let nested = project.create_directory("bundle/subfolder");
        assert!(matches!(
            run(&import(&project, &project, "bundle", nested)),
            Err(Error::InvalidPath { .. })
        ));
    }

    #[test]
    fn importing_cannot_replace_a_second_selected_source() {
        let project = TestDirectory::new("import-protected");
        let source = TestDirectory::new("import-protected-source");
        source.write_file_with_content("readme.md", b"new");
        let original = project.write_file_with_content("readme.md", b"original");
        let mut request = import(&project, &source, "readme.md", project.path.clone());
        request.destination.as_mut().unwrap().protected_paths = vec![original.clone()];

        assert!(matches!(
            run(&request),
            Ok(Outcome::Conflict {
                merge: false,
                fingerprint: None,
                ..
            })
        ));
        assert_eq!(fs::read(original).unwrap(), b"original");
    }

    #[test]
    fn merges_an_import_using_the_spelling_of_an_aliased_project_root() {
        let project = TestDirectory::new("import-merge-root");
        let source = TestDirectory::new("import-merge-source");
        let parent = TestDirectory::new("import-merge-alias");
        let alias = parent.path("project");
        if create_directory_symlink(&project.path, &alias).is_err() {
            return;
        }
        project.write_file("bundle/existing.md");
        source.write_file_with_content("bundle/new.md", b"new");
        let mut request = import(&project, &source, "bundle", alias.clone());
        request.folder_path = alias.clone();
        request.destination.as_mut().unwrap().resolution = Some(Resolution::Merge);

        let Outcome::Merge { path, children } = run(&request).unwrap() else {
            panic!("expected a folder merge");
        };
        assert_eq!(PathBuf::from(&path), alias.join("bundle"));
        assert_eq!(children.len(), 1);
        let mut child = import(&project, &source, "bundle/new.md", path.into());
        child.folder_path = alias;
        assert!(matches!(run(&child), Ok(Outcome::Copied { .. })));
        assert_eq!(fs::read(project.path("bundle/new.md")).unwrap(), b"new");
        assert!(project.path("bundle/existing.md").is_file());
    }

    #[test]
    fn directly_dropped_ignored_folders_are_inspected_and_excluded_unless_included() {
        let project = TestDirectory::new("import-ignored-root");
        let source = TestDirectory::new("import-ignored-source");
        let original = source.write_file_with_content(".git/config", b"original");
        let mut request = import(&project, &source, ".git", project.path.clone());
        request.mode = Mode::Inspect;
        assert!(
            matches!(run(&request), Ok(Outcome::Ignored { path }) if Path::new(&path) == source.path(".git"))
        );
        request.mode = Mode::Exclude;
        assert!(matches!(run(&request), Ok(Outcome::Skipped)));
        assert!(!project.path(".git").exists());
        request.mode = Mode::Include;
        assert!(matches!(run(&request), Ok(Outcome::Copied { .. })));
        assert_eq!(fs::read(project.path(".git/config")).unwrap(), b"original");
        assert_eq!(fs::read(original).unwrap(), b"original");
    }

    #[test]
    fn imports_a_drawing_pair_with_an_independent_identity() {
        let project = TestDirectory::new("import-drawing-root");
        let source = TestDirectory::new("import-drawing-source");
        let owner = source.write_file_with_content("notes.md", b"# Saved");
        let original_scene = scene(&source, "notes.md.drawing.json");
        let sidecar = drawing::sibling(&owner);
        assert_eq!(
            assets::verified_drawing_owner(&sidecar),
            Some(owner.clone())
        );

        let request = import(&project, &source, "notes.md", project.path.clone());
        assert!(matches!(run(&request), Ok(Outcome::Copied { .. })));
        assert_ne!(
            read_scene(&project.path("notes.md"))["id"],
            original_scene["id"]
        );
        assert_eq!(read_scene(&owner), original_scene);
        assert_eq!(fs::read(owner).unwrap(), b"# Saved");
    }

    #[test]
    fn refuses_a_replacement_alias_of_another_selected_file() {
        let root = TestDirectory::new("copy-alias-selection");
        root.write_file_with_content("a/x.md", "source");
        let other = root.write_file_with_content("b/x.md", "other");
        let selected = root.path("also-selected.md");
        fs::hard_link(&other, &selected).unwrap();
        let mut copy = to(&root, "a/x.md", root.path("b"), None);
        replace(&mut copy);
        copy.destination.as_mut().unwrap().protected_paths = vec![selected];
        assert!(matches!(run(&copy), Err(Error::ProtectedEntry { .. })));
        assert_eq!(fs::read(other).unwrap(), b"other");
    }

    #[test]
    fn protects_the_whole_selection_through_an_aliased_project_root() {
        let root = TestDirectory::new("copy-alias");
        let folder = root.create_directory("project");
        let alias = root.path("alias");
        if create_directory_symlink(&folder, &alias).is_err() {
            return;
        }
        root.write_file_with_content("project/a/x.md", "source");
        let other = root.write_file_with_content("project/b/x.md", "selected");
        let mut copy = to(&root, "alias/a/x.md", folder.join("b"), None);
        copy.folder_path = alias.clone();
        let Outcome::Conflict { path, .. } = run(&copy).unwrap() else {
            panic!()
        };
        assert_eq!(Path::new(&path), alias.join("b/x.md"));
        replace(&mut copy);
        copy.destination.as_mut().unwrap().protected_paths = vec![alias.join("b/x.md")];
        assert!(matches!(run(&copy), Err(Error::ProtectedEntry { .. })));
        assert_eq!(fs::read(&other).unwrap(), b"selected");
        let selected = vec![alias.join("b")];
        copy.destination.as_mut().unwrap().protected_paths = selected.clone();
        assert!(matches!(run(&copy), Err(Error::InvalidPath { .. })));
        let result = tauri::async_runtime::block_on(copy_destination_directory(
            alias,
            folder.join("b"),
            selected,
            Some("new".into()),
        ));
        assert!(result.is_err());
        assert!(!folder.join("b/new").exists());
    }

    #[cfg(windows)]
    #[test]
    fn replacing_different_case_uses_the_existing_owner_and_reopens_the_pair() {
        let root = TestDirectory::new("copy-different-case");
        root.write_file_with_content("notes.md", "with drawing");
        scene(&root, "notes.md.drawing.json");
        let target = root.write_file_with_content("out/NOTES.md", "before");
        let mut copy = to(&root, "notes.md", root.path("out"), None);
        replace(&mut copy);
        assert!(matches!(run(&copy), Ok(Outcome::Copied { .. })));
        let history = History::new(Some(root.path("history")));
        assert!(history.recover_pair(&target).unwrap().is_none());
        assert_eq!(fs::read(&target).unwrap(), b"with drawing");
        assert_eq!(read_scene(&target)["owner"], "NOTES.md");
    }

    #[test]
    fn replacing_identical_text_with_a_pair_starts_independent_history() {
        let root = TestDirectory::new("copy-history");
        let history = History::new(Some(root.path("history")));
        root.write_file_with_content("notes.md", "same");
        scene(&root, "notes.md.drawing.json");
        let target = root.create_directory("out").join("notes.md");
        let revisions = || {
            tauri::async_runtime::block_on(list_revisions(history.clone(), path_to_string(&target)))
                .unwrap()
        };
        tauri::async_runtime::block_on(document::save_with_history(
            history.clone(),
            path_to_string(&target),
            "same".into(),
            DocumentEncoding::UTF8,
            None,
            None,
            None,
        ))
        .unwrap();
        assert_eq!(revisions().len(), 1);
        let mut copy = to(&root, "notes.md", root.path("out"), None);
        replace(&mut copy);
        assert!(matches!(run(&copy), Ok(Outcome::Copied { .. })));
        assert!(revisions().is_empty());
        assert_ne!(read_scene(&target)["id"], "source");
    }

    #[test]
    fn merges_actual_children_without_copying_an_owned_drawing_twice() {
        let root = TestDirectory::new("merge");
        root.write_file("book/.git/HEAD");
        root.write_file("book/notes.md");
        scene(&root, "book/notes.md.drawing.json");
        root.write_file("book/.hidden");
        root.write_file("book/nested/file.bin");
        root.write_file("out/book/existing.md");
        let copy = to(&root, "book", root.path("out"), Some(Resolution::Merge));
        let Outcome::Merge { children, .. } = run(&copy).unwrap() else {
            panic!()
        };
        assert_eq!(children.len(), 3);
        for child in children {
            let from = Path::new(&child.path).strip_prefix(&root.path).unwrap();
            run(&to(
                &root,
                from.to_str().unwrap(),
                root.path("out/book"),
                None,
            ))
            .unwrap();
        }
        assert!(root.path("out/book/.hidden").exists());
        assert!(root.path("out/book/nested/file.bin").exists());
        assert!(root.path("out/book/existing.md").exists());
        assert_ne!(read_scene(&root.path("out/book/notes.md"))["id"], "source");
        assert!(!root.path("out/book/.git").exists());
    }

    #[test]
    fn replacement_rechecks_bytes_and_reservations_and_refuses_companions() {
        let root = TestDirectory::new("copy-replace");
        let source = root.write_file_with_content("notes.md", "new");
        let target = root.write_file_with_content("out/notes.md", "old");
        let mut copy = to(&root, "notes.md", root.path("out"), None);
        replace(&mut copy);
        let windows = WindowDocuments::default();
        let attempt = || {
            CopyJob::new(History::new(None), |_, _, _| true).run(
                &copy,
                &Default::default(),
                &windows,
            )
        };
        let held = windows.reserve_copy(&path_to_string(&target)).unwrap();
        assert!(attempt().is_err());
        drop(held);
        windows.assign_context("another", vec![(path_to_string(&target), true)]);
        assert!(attempt().is_err());
        fs::write(&target, "changed").unwrap();
        assert!(run(&copy).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"changed");
        fs::write(&target, "old").unwrap();
        let sibling = root.write_file_with_content("out/notes.md.drawing.json", "unrelated");
        assert!(run(&copy).is_err());
        assert_eq!(fs::read(&sibling).unwrap(), b"unrelated");
        fs::remove_file(sibling).unwrap();
        let mut job = CopyJob::new(History::new(None), |_, _, files| {
            if files == 1 {
                fs::write(&target, "late").unwrap();
            }
            true
        });
        assert!(
            job.run(&copy, &Default::default(), &Default::default())
                .is_err()
        );
        assert_eq!(fs::read(&target).unwrap(), b"late");
        fs::write(&target, "old").unwrap();
        assert!(matches!(run(&copy), Ok(Outcome::Copied { .. })));
        assert_eq!(fs::read(&target).unwrap(), b"new");
        assert_eq!(fs::read(&source).unwrap(), b"new");
        scene(&root, "notes.md.drawing.json");
        assert!(matches!(run(&copy), Err(Error::AlreadyExists { .. })));
        copy.destination.as_mut().unwrap().resolution = None;
        replace(&mut copy);
        run(&copy).unwrap();
        assert_ne!(read_scene(&target)["id"], "source");
        copy.destination.as_mut().unwrap().resolution = None;
        assert!(matches!(
            run(&copy),
            Ok(Outcome::Conflict {
                fingerprint: None,
                merge: false,
                ..
            })
        ));
    }

    fn run(request: &Request) -> Result<Outcome, Error> {
        CopyJob::new(
            History::new(Some(request.folder_path.join("history"))),
            |_, _, _| true,
        )
        .run(request, &Default::default(), &Default::default())
    }

    fn moving(root: &TestDirectory, name: &str, parent: PathBuf) -> Request {
        let mut request = to(root, name, parent, None);
        request.mode = Mode::Move;
        request
    }

    #[test]
    fn move_preserves_hidden_ignored_and_nested_contents_and_noops_in_place() {
        let root = TestDirectory::new("move-tree");
        root.write_file("book/.git/config");
        root.write_file("book/.hidden");
        root.write_file("book/sub/page.md");
        let out = root.create_directory("other");
        assert!(matches!(
            run(&moving(&root, "book", root.path.clone())),
            Ok(Outcome::Unchanged)
        ));
        assert!(!root.path("book - Copy").exists());
        assert!(run(&moving(&root, "book", root.path("book/sub"))).is_err());
        assert!(matches!(
            run(&moving(&root, "book", out.clone())),
            Ok(Outcome::Moved { .. })
        ));
        for path in ["book/.git/config", "book/.hidden", "book/sub/page.md"] {
            assert!(out.join(path).is_file());
        }
        assert!(!root.path("book").exists());
    }

    #[test]
    fn move_keeps_pair_identity_and_revisions_and_protects_owned_destinations() {
        let root = TestDirectory::new("move-pair");
        let out = root.create_directory("archive");
        let source = root.path("notes.md");
        let history = History::new(Some(root.path("history")));
        tauri::async_runtime::block_on(document::save_with_history(
            history.clone(),
            path_to_string(&source),
            "text".into(),
            DocumentEncoding::UTF8,
            None,
            None,
            None,
        ))
        .unwrap();
        let original = scene(&root, "notes.md.drawing.json");
        let mut request = moving(&root, "notes.md", out.clone());
        let target = out.join("notes.md");
        let registry = WindowDocuments::default();
        registry.assign_context("remote", vec![(path_to_string(&target), true)]);
        assert!(matches!(
            CopyJob::new(history.clone(), |_, _, _| true).run(
                &request,
                &Default::default(),
                &registry
            ),
            Ok(Outcome::Conflict {
                fingerprint: None,
                ..
            })
        ));
        root.write_file("archive/notes.md.drawing.json");
        assert!(matches!(
            run(&request),
            Ok(Outcome::Conflict {
                fingerprint: None,
                ..
            })
        ));
        request.destination.as_mut().unwrap().resolution = Some(Resolution::KeepBoth);
        let Outcome::Moved {
            path,
            drawing_versions: Some([before, after]),
            ..
        } = run(&request).unwrap()
        else {
            panic!()
        };
        assert_ne!(before, after);
        assert_eq!(Path::new(&path), out.join("notes - Copy.md"));
        let moved = read_scene(Path::new(&path));
        assert_eq!(moved["id"], original["id"]);
        assert_eq!(moved["owner"], "notes - Copy.md");
        assert_eq!(
            tauri::async_runtime::block_on(list_revisions(history, path))
                .unwrap()
                .len(),
            1
        );
        assert!(!source.exists() && !drawing::sibling(&source).exists());
        assert!(drawing::sibling(&target).exists());
    }

    #[test]
    fn move_merge_removes_only_an_empty_source_and_rechecks_replacements() {
        let root = TestDirectory::new("move-merge");
        let source = root.write_file_with_content("book/file.txt", "new");
        let target = root.write_file_with_content("out/book/file.txt", "old");
        let mut dir = moving(&root, "book", root.path("out"));
        dir.destination.as_mut().unwrap().resolution = Some(Resolution::Merge);
        assert!(matches!(run(&dir),Ok(Outcome::Merge{children,..}) if children.len()==1));
        dir.destination.as_mut().unwrap().resolution = Some(Resolution::FinishMerge);
        assert!(run(&dir).is_err());
        let mut file = moving(&root, "book/file.txt", root.path("out/book"));
        replace(&mut file);
        fs::write(&target, "changed").unwrap();
        assert!(run(&file).is_err());
        assert!(source.exists());
        file.destination.as_mut().unwrap().resolution = None;
        replace(&mut file);
        assert!(matches!(run(&file), Ok(Outcome::Moved { .. })));
        assert_eq!(fs::read(&target).unwrap(), b"new");
        assert!(matches!(run(&dir), Ok(Outcome::Moved { .. })));
        assert!(!root.path("book").exists());
    }

    #[test]
    fn move_cross_volume_verifies_contents_and_rebinds_history() {
        let root = TestDirectory::new("move-volumes");
        let external = std::env::var_os("LEAFDOWN_TEST_MOVE_PARENT").map(|base| {
            let path = PathBuf::from(base).join(format!("leafdown-move-{}", Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            TestDirectory { path }
        });
        let parent = external
            .as_ref()
            .map_or_else(|| root.create_directory("out"), |dir| dir.path.clone());
        root.write_file("book/.git/index");
        let source = root.path("book/notes.md");
        let history = History::new(Some(root.path("history")));
        tauri::async_runtime::block_on(document::save_with_history(
            history.clone(),
            path_to_string(&source),
            "text".into(),
            DocumentEncoding::UTF8,
            None,
            None,
            None,
        ))
        .unwrap();
        scene(&root, "book/notes.md.drawing.json");
        let mut job = CopyJob::new(history.clone(), |_, _, _| true);
        job.force_cross_volume = external.is_none();
        let result = job
            .run(
                &moving(&root, "book", parent.clone()),
                &Default::default(),
                &Default::default(),
            )
            .unwrap();
        assert!(matches!(
            result,
            Outcome::Moved {
                remaining_path: None,
                ..
            }
        ));
        assert!(job.bytes > 0);
        let destination = parent.join("book/notes.md");
        assert_eq!(read_scene(&destination)["id"], "source");
        assert!(parent.join("book/.git/index").is_file());
        assert!(!root.path("book").exists());
        assert_eq!(
            tauri::async_runtime::block_on(list_revisions(history, path_to_string(&destination)))
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn move_cancel_and_corrupt_destination_leave_original_intact() {
        let root = TestDirectory::new("move-stop");
        let source = root.write_file_with_content("large.txt", vec![5; BUFFER_SIZE * 2]);
        let parent = root.create_directory("out");
        let request = moving(&root, "large.txt", parent.clone());
        let target = dunce::canonicalize(&parent).unwrap().join("large.txt");
        let mut job = CopyJob::new(History::new(None), |_, bytes, _| bytes == 0);
        job.force_cross_volume = true;
        assert!(matches!(
            job.run(&request, &Default::default(), &Default::default()),
            Ok(Outcome::Cancelled)
        ));
        assert_eq!(fs::read_dir(parent).unwrap().count(), 0);
        let mut job = CopyJob::new(History::new(None), |path, _, _| {
            if path == target {
                fs::write(&target, "corrupt").unwrap();
            }
            true
        });
        job.force_cross_volume = true;
        assert!(
            matches!(job.run(&request,&Default::default(),&Default::default()),Err(Error::PartialMove{path,remaining_path}) if Path::new(&path)==target && Path::new(&remaining_path)==source)
        );
        assert_eq!(fs::read(&source).unwrap(), vec![5; BUFFER_SIZE * 2]);
    }

    #[cfg(unix)]
    #[test]
    fn move_preserves_private_directories_across_volumes() {
        use std::os::unix::fs::PermissionsExt;
        let root = TestDirectory::new("move-permissions");
        root.write_file("book/notes/page.md");
        let out = root.create_directory("out");
        for (path, mode) in [("book", 0o700), ("book/notes", 0o710)] {
            fs::set_permissions(root.path(path), fs::Permissions::from_mode(mode)).unwrap();
        }
        let mut job = CopyJob::new(History::new(None), |_, _, _| true);
        job.force_cross_volume = true;
        job.run(
            &moving(&root, "book", out.clone()),
            &Default::default(),
            &Default::default(),
        )
        .unwrap();
        for (path, mode) in [("book", 0o700), ("book/notes", 0o710)] {
            assert_eq!(
                fs::metadata(out.join(path)).unwrap().permissions().mode() & 0o777,
                mode
            );
        }
    }

    #[test]
    fn move_cancel_during_verification_preserves_source_and_reports_any_published_copy() {
        let root = TestDirectory::new("move-verify-cancel");
        let source = root.write_file("held.md");
        let parent = root.create_directory("out");
        let target = parent.join("held.md");
        let request = moving(&root, "held.md", parent);
        for published in [false, true] {
            let mut checks = 0;
            let mut job = CopyJob::new(History::new(None), |path, _, files| {
                if path == source && files == 1 && target.exists() == published {
                    checks += 1;
                    if checks == if published { 4 } else { 5 } {
                        return false;
                    }
                }
                true
            });
            job.force_cross_volume = true;
            let result = job.run(&request, &Default::default(), &Default::default());
            if published {
                assert!(matches!(result, Err(Error::PartialMove { .. })));
            } else {
                assert!(matches!(result, Ok(Outcome::Cancelled)));
            }
            assert_eq!(target.exists(), published);
            assert!(source.exists());
        }
    }

    #[cfg(windows)]
    #[test]
    fn move_source_removal_failure_identifies_both_copies() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = TestDirectory::new("move-removal");
        let source = root.write_file("held.md");
        let parent = root.create_directory("out");
        let target = dunce::canonicalize(&parent).unwrap().join("held.md");
        let _held = fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&source)
            .unwrap();
        let mut job = CopyJob::new(History::new(None), |_, _, _| true);
        job.force_cross_volume = true;
        assert!(
            matches!(job.run(&moving(&root,"held.md",parent),&Default::default(),&Default::default()),Err(Error::PartialMove{path,remaining_path}) if Path::new(&path)==target && Path::new(&remaining_path)==source)
        );
        assert_eq!(fs::read(target).unwrap(), fs::read(source).unwrap());
    }

    fn copy(root: &TestDirectory, name: &str) -> PathBuf {
        let Outcome::Copied { path } = run(&request(root, name, Mode::Exclude)).unwrap() else {
            panic!()
        };
        PathBuf::from(path)
    }

    fn scene(root: &TestDirectory, name: &str) -> serde_json::Value {
        let scene = serde_json::json!({
            "format":"leafdown-drawing","owner":"notes.md","id":"source","version":1,
            "objects":[], "assets":[], "frames":[
                {"id":"a","bounds":[0.0,0.0,40.0,50.0],"title":"Visible","scale":1.0,"order":0},
                {"id":"b","bounds":[0.0,0.0,40.0,50.0],"title":"Unused","scale":1.0,"order":1}
            ]
        });
        root.write_file_with_content(name, serde_json::to_vec(&scene).unwrap());
        scene
    }

    fn read_scene(owner: &Path) -> serde_json::Value {
        serde_json::from_slice(&drawing::verified(owner).unwrap().unwrap()).unwrap()
    }

    #[test]
    fn duplicates_saved_bytes_and_independent_drawing_and_history() {
        let root = TestDirectory::new("duplicate-document");
        let source = root.path("notes.md");
        let history = History::new(Some(root.path("history")));
        let save = |path: &Path, text: &str| {
            tauri::async_runtime::block_on(document::save_with_history(
                history.clone(),
                path_to_string(path),
                text.into(),
                DocumentEncoding::UTF8,
                None,
                None,
                None,
            ))
            .unwrap();
        };
        let revisions = |path: &Path| {
            tauri::async_runtime::block_on(list_revisions(history.clone(), path_to_string(path)))
                .unwrap()
        };
        save(
            &source,
            "---\r\ntitle: Notes\r\n---\r\n![frame](leafdown-frame:a)\r\n",
        );
        let original = scene(&root, "notes.md.drawing.json");
        root.write_file_with_content("notes - Copy.md.drawing.json", "orphan");
        let target = copy(&root, "notes.md");
        assert_eq!(target, root.path("notes - Copy (2).md"));
        assert_eq!(fs::read(&target).unwrap(), fs::read(&source).unwrap());
        let duplicate = read_scene(&target);
        assert_eq!(duplicate["owner"], "notes - Copy (2).md");
        assert_ne!(duplicate["id"], original["id"]);
        assert_eq!(duplicate["frames"], original["frames"]);

        root.create_directory("archive");
        let transfer = to(&root, "notes.md", root.path("archive"), None);
        assert!(matches!(run(&transfer), Ok(Outcome::Copied { .. })));
        let archived = root.path("archive/notes.md");
        assert_eq!(fs::read(&archived).unwrap(), fs::read(&source).unwrap());
        let archived_scene = read_scene(&archived);
        assert_eq!(archived_scene["owner"], "notes.md");
        assert_ne!(archived_scene["id"], original["id"]);
        assert_ne!(archived_scene["id"], duplicate["id"]);
        assert_eq!(archived_scene["frames"], original["frames"]);
        assert!(revisions(&archived).is_empty());
        assert_eq!(read_scene(&target), duplicate);
        assert_eq!(read_scene(&source), original);
        assert_eq!(revisions(&source).len(), 1);
        assert!(revisions(&target).is_empty());
        assert_eq!(
            fs::read(root.path("notes - Copy.md.drawing.json")).unwrap(),
            b"orphan"
        );
        assert_eq!(copy(&root, "notes.md"), root.path("notes - Copy (3).md"));
    }

    #[test]
    fn preserves_extensions_dotfiles_and_binary_content() {
        let root = TestDirectory::new("duplicate-assets");
        for (name, expected) in [
            ("a.b.tar", "a.b - Copy.tar"),
            (".env", ".env - Copy"),
            ("LICENSE", "LICENSE - Copy"),
            ("story.MD", "story - Copy.MD"),
        ] {
            let data = [255, 254, 65, 0, 13, 0, 10, 0];
            root.write_file_with_content(name, data);
            let target = copy(&root, name);
            assert_eq!(target, root.path(expected));
            assert_eq!(fs::read(target).unwrap(), data);
        }
    }

    #[test]
    fn walks_real_tree_and_only_excludes_ignored_directories_on_request() {
        let root = TestDirectory::new("duplicate-tree");
        root.write_file("draft.v1/.git/config");
        root.write_file("draft.v1/sub/node_modules/package/index.js");
        root.write_file("draft.v1/.hidden/cover.jpg");
        root.write_file("draft.v1/sub/notes.md");
        let original = scene(&root, "draft.v1/sub/notes.md.drawing.json");
        root.write_file("draft.v1/transient.leafdown-tmp");
        root.create_directory("draft.v1/empty");
        assert!(matches!(
            run(&request(&root, "draft.v1", Mode::Inspect)).unwrap(),
            Outcome::Ignored { .. }
        ));
        let target = copy(&root, "draft.v1");
        assert_eq!(target, root.path("draft.v1 - Copy"));
        assert!(target.join("empty").is_dir());
        assert!(target.join(".hidden/cover.jpg").is_file());
        assert!(!target.join(".git").exists());
        assert!(!target.join("sub/node_modules").exists());
        assert!(!target.join("transient.leafdown-tmp").exists());
        let nested = read_scene(&target.join("sub/notes.md"));
        assert_ne!(nested["id"], original["id"]);
        assert_eq!(nested["frames"], original["frames"]);
        assert!(matches!(
            run(&request(&root, "draft.v1", Mode::Include)).unwrap(),
            Outcome::Copied { .. }
        ));
        assert!(root.path("draft.v1 - Copy (2)/.git/config").is_file());
        assert!(
            root.path("draft.v1 - Copy (2)/sub/node_modules/package/index.js")
                .is_file()
        );
    }

    #[test]
    fn skips_link_cycles_and_refuses_direct_links_and_outside_paths() {
        let root = TestDirectory::new("duplicate-link");
        let dir = root.create_directory("book");
        let outside = TestDirectory::new("duplicate-outside");
        let mut invalid = request(&root, "book", Mode::Exclude);
        invalid.path = outside.write_file("asset.txt");
        assert!(matches!(run(&invalid), Err(Error::OutsideFolder { .. })));
        if create_directory_symlink(&dir, &dir.join("cycle")).is_err() {
            return;
        }
        assert!(run(&request(&root, "book/cycle", Mode::Include)).is_err());
        assert!(!copy(&root, "book").join("cycle").exists());
    }

    #[test]
    fn retry_reconciles_interrupted_publication_before_choosing_a_name() {
        for companion in [false, true] {
            let root = TestDirectory::new("duplicate-retry");
            root.write_file_with_content("a.md", "current");
            let target = root.path("a - Copy.md");
            drawing::interrupt_copy(&root.path("history.drawings"), &target, companion);
            if companion {
                assert_eq!(copy(&root, "a.md"), root.path("a - Copy (2).md"));
                assert_eq!(fs::read_to_string(&target).unwrap(), "saved");
                assert!(drawing::verified(&target).unwrap().is_some());
            } else {
                let result = run(&request(&root, "a.md", Mode::Exclude));
                assert!(
                    matches!(result,Err(Error::CopyRecoveryRequired{recovery_path,..}) if Path::new(&recovery_path).is_file())
                );
                assert_eq!(copy(&root, "a.md"), target);
            }
        }
    }

    #[test]
    fn avoids_ignored_destination_names() {
        let root = TestDirectory::new("duplicate-ignored");
        root.create_directory("Book");
        let mut request = request(&root, "Book", Mode::Include);
        request.ignored_directories.push("Book - Copy".into());
        assert!(
            matches!(run(&request).unwrap(),Outcome::Copied{path} if Path::new(&path)==root.path("Book - Copy (2)"))
        );
    }

    #[cfg(windows)]
    #[test]
    fn nested_pair_uses_the_markdown_spelling() {
        let root = TestDirectory::new("duplicate-owner-case");
        root.write_file("book/notes.md");
        scene(&root, "book/NOTES.md.drawing.json");
        let target = copy(&root, "book");
        assert_eq!(read_scene(&target.join("notes.md"))["owner"], "notes.md");
    }

    #[test]
    fn publishes_the_captured_pair_if_the_source_changes_before_publication() {
        let root = TestDirectory::new("duplicate-pair-snapshot");
        root.write_file_with_content("notes.md", b"![a](leafdown-frame:a)");
        scene(&root, "notes.md.drawing.json");
        let mut job = CopyJob::new(History::new(Some(root.path("history"))), |_, bytes, _| {
            if bytes > 0 {
                root.write_file_with_content("notes.md", "replacement");
                fs::remove_file(root.path("notes.md.drawing.json")).unwrap();
            }
            true
        });
        job.run(
            &request(&root, "notes.md", Mode::Exclude),
            &Default::default(),
            &Default::default(),
        )
        .unwrap();
        let target = root.path("notes - Copy.md");
        assert_eq!(fs::read(&target).unwrap(), b"![a](leafdown-frame:a)");
        assert_eq!(read_scene(&target)["frames"][0]["id"], "a");
    }

    #[test]
    fn cancels_mid_file_without_publishing_or_leaving_staged_data() {
        let root = TestDirectory::new("duplicate-cancel");
        root.write_file_with_content("project/image", vec![1; BUFFER_SIZE * 2]);
        let mut seen = 0;
        let result = CopyJob::new(History::new(None), |_, bytes, _| {
            seen = bytes;
            bytes == 0
        })
        .run(
            &request(&root, "project", Mode::Include),
            &Default::default(),
            &Default::default(),
        )
        .unwrap();
        assert!(matches!(result, Outcome::Cancelled));
        assert_eq!(seen, BUFFER_SIZE as u64);
        assert_eq!(fs::read_dir(&root.path).unwrap().count(), 1);
        assert!(root.path("project/image").exists());
    }

    #[test]
    fn late_collision_never_replaces_an_existing_file() {
        let root = TestDirectory::new("duplicate-race");
        root.write_file("a.md");
        let target = root.path("a - Copy.md");
        let result = CopyJob::new(History::new(None), |_, _, files| {
            if files == 1 {
                fs::write(&target, b"other").unwrap();
            }
            true
        })
        .run(
            &request(&root, "a.md", Mode::Include),
            &Default::default(),
            &Default::default(),
        );
        assert!(matches!(result, Err(Error::AlreadyExists { .. })));
        assert_eq!(fs::read(&target).unwrap(), b"other");
    }

    #[cfg(windows)]
    #[test]
    fn reports_the_denied_child_and_discards_the_unfinished_tree() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = TestDirectory::new("duplicate-denied");
        let denied = root.write_file("book/locked.bin");
        let _held = File::options()
            .read(true)
            .share_mode(0)
            .open(&denied)
            .unwrap();
        let error = run(&request(&root, "book", Mode::Include)).unwrap_err();
        assert_eq!(
            Path::new(
                serde_json::to_value(error).unwrap()["path"]
                    .as_str()
                    .unwrap()
            ),
            denied
        );
        assert_eq!(fs::read_dir(&root.path).unwrap().count(), 1);
    }
}
