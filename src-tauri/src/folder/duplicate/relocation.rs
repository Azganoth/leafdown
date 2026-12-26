use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
};

use super::{
    CopyJob, Error, KeptSession, Outcome, Request, Resolution, STAGING_PREFIX, Uuid,
    WindowDocuments, assets, drawing, entry_io_error, exists, is_link, is_supported_markdown_path,
    path_to_string, rename_without_replacing, transfer,
};
use crate::document::{fingerprint_bytes, fingerprint_reader};

#[derive(Default)]
struct Moved {
    target: PathBuf,
    copied: bool,
    versions: Option<[String; 2]>,
    remaining: Option<PathBuf>,
}

fn partial(source: &Path, target: &Path) -> Error {
    Error::PartialMove {
        path: path_to_string(target),
        remaining_path: path_to_string(source),
    }
}

fn protected(path: &Path) -> Error {
    Error::ProtectedEntry {
        path: path_to_string(path),
    }
}

fn create_private_directory(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        fs::DirBuilder::new().mode(0o700).create(path)
    }
    #[cfg(not(unix))]
    fs::create_dir(path)
}

fn temporary(parent: &Path) -> PathBuf {
    parent.join(format!("{STAGING_PREFIX}{}.leafdown-tmp", Uuid::new_v4()))
}

struct MovePlan<'a> {
    request: &'a Request,
    target: &'a Path,
    replacing: Option<&'a str>,
    merging: bool,
}

fn move_pair(
    source: &Path,
    target: &Path,
    root: &Path,
    replacing: Option<&str>,
    moved: &mut Moved,
) -> Result<(), Error> {
    let before = drawing::verified(source)
        .map_err(|_| protected(source))?
        .ok_or_else(|| protected(source))?;
    let pair = drawing::transfer_pair(source, target, false)
        .map_err(|_| protected(source))?
        .ok_or_else(|| protected(source))?;
    let unchanged = |path: &Path, bytes: &[u8]| {
        drawing::same_text(path, &pair.text)
            && drawing::verified(path).ok().flatten().as_deref() == Some(bytes)
    };
    if !unchanged(source, &before) {
        return Err(protected(source));
    }
    drawing::publish_copy(root, target, &pair, replacing).map_err(|e| {
        if drawing::sibling(target).exists() {
            partial(source, target)
        } else {
            entry_io_error(e, target)
        }
    })?;
    if !unchanged(target, &pair.drawing) || !unchanged(source, &before) {
        return Err(partial(source, target));
    }
    fs::remove_file(source).map_err(|_| partial(source, target))?;
    let sibling = drawing::sibling(source);
    if fs::remove_file(&sibling).is_err() {
        moved.remaining = Some(sibling);
    }
    moved.versions = Some([fingerprint_bytes(&before), fingerprint_bytes(&pair.drawing)]);
    moved.copied = true;
    Ok(())
}

type Manifest = BTreeMap<PathBuf, Option<String>>;

impl<F: FnMut(&Path, u64, u64) -> bool> CopyJob<F> {
    pub(super) fn relocate(
        &mut self,
        request: &Request,
        target: &Path,
        replacing: Option<&str>,
        sessions: &KeptSession,
        windows: &WindowDocuments,
    ) -> Result<Outcome, Error> {
        let source = &request.path;
        let display = transfer::navigator_path(&request.folder_path, target)?;
        let merging = matches!(
            request
                .destination
                .as_ref()
                .and_then(|d| d.resolution.as_ref()),
            Some(Resolution::FinishMerge)
        );
        let history = self.history.clone();
        let plan = MovePlan {
            request,
            target,
            replacing,
            merging,
        };
        let commit = |job: &mut Self, stage: Option<(&Path, &Manifest)>| {
            history.rename(
                source,
                |root| {
                    #[cfg(windows)]
                    let _guard =
                        crate::mutation::acquire().map_err(|e| entry_io_error(e, source))?;
                    sessions.relocate_documents(
                        &path_to_string(source),
                        &path_to_string(&display),
                        windows,
                        merging,
                        || {
                            job.commit_move(&plan, root.as_deref(), stage).map(|moved| {
                                let versions = moved.versions.clone();
                                (moved, versions)
                            })
                        },
                    )
                },
                |(result, _)| (&result.target, result.copied),
            )
        };
        let mut result = commit(self, None);
        if self.cross_volume {
            let area = temporary(target.parent().ok_or_else(|| protected(target))?);
            create_private_directory(&area).map_err(|e| entry_io_error(e, target))?;
            let stage = area.join("entry");
            result = self
                .manifest(source, Some(&stage))
                .and_then(|expected| commit(self, Some((&stage, &expected))));
            if fs::remove_dir_all(&area).is_err() {
                match &mut result {
                    Ok((moved, _)) => {
                        moved.remaining.get_or_insert(area);
                    }
                    Err(Error::PartialMove { .. }) => {}
                    Err(_) => return Err(partial(source, &area)),
                }
            }
        }
        if self.cancelled && result.is_err() && !matches!(result, Err(Error::PartialMove { .. })) {
            return Ok(Outcome::Cancelled);
        }
        let (moved, session_saved) = result?;
        Ok(Outcome::Moved {
            path: path_to_string(&display),
            drawing_versions: moved.versions,
            remaining_path: moved.remaining.as_deref().map(path_to_string),
            session_saved,
        })
    }

    fn commit_move(
        &mut self,
        plan: &MovePlan<'_>,
        root: Option<&Path>,
        stage: Option<(&Path, &Manifest)>,
    ) -> Result<Moved, Error> {
        let source = &plan.request.path;
        let target = plan.target;
        let meta = fs::symlink_metadata(source).map_err(|e| entry_io_error(e, source))?;
        assets::check_entry(source, &meta, plan.request.directory)?;
        if !self.proceed(source) {
            return Err(protected(source));
        }
        let mut moved = Moved {
            target: target.to_owned(),
            ..Default::default()
        };
        if plan.merging {
            if !fs::symlink_metadata(target).is_ok_and(|m| m.is_dir() && !is_link(&m)) {
                return Err(protected(target));
            }
            fs::remove_dir(source).map_err(|e| entry_io_error(e, source))?;
            return Ok(moved);
        }
        if !plan.request.directory {
            assets::check_destination(target)?;
        }
        let article = !plan.request.directory && is_supported_markdown_path(source);
        let paired = article && exists(&drawing::sibling(source))?;
        if let Some((_, expected)) = stage
            && (paired || self.manifest(source, None)? != *expected)
        {
            return Err(protected(source));
        }
        if let Some(expected) = plan.replacing
            && self.replacement_version(source, target)?.as_deref() != Some(expected)
        {
            return Err(Error::AlreadyExists {
                path: path_to_string(target),
            });
        }
        if let Some((staged, expected)) = stage {
            if !self.proceed(source) {
                return Err(protected(source));
            }
            publish(staged, target, plan.replacing).map_err(|e| entry_io_error(e, target))?;
            if !matches!(self.manifest(target,None),Ok(actual) if actual==*expected)
                || !matches!(self.manifest(source,None),Ok(actual) if actual==*expected)
            {
                return Err(partial(source, target));
            }
            if !self.proceed(source) {
                return Err(partial(source, target));
            }
            moved.copied = true;
            moved.remaining = clean_source(source, target, expected)?;
        } else if paired {
            move_pair(
                source,
                target,
                root.ok_or_else(|| protected(source))?,
                plan.replacing,
                &mut moved,
            )?;
        } else {
            #[cfg(test)]
            if self.force_cross_volume {
                self.cross_volume = true;
                return Err(protected(source));
            }
            publish(source, target, plan.replacing).map_err(|e| {
                self.cross_volume = e.kind() == io::ErrorKind::CrossesDevices;
                entry_io_error(e, target)
            })?;
        }
        Ok(moved)
    }

    fn manifest(&mut self, root: &Path, stage: Option<&Path>) -> Result<Manifest, Error> {
        let mut result = Manifest::new();
        let mut permissions = Vec::new();
        let mut pending = vec![PathBuf::new()];
        while let Some(relative) = pending.pop() {
            let path = child(root, &relative);
            let failure = |e| entry_io_error(e, &path);
            if !self.proceed(&path) {
                return Err(protected(&path));
            }
            let meta = fs::symlink_metadata(&path).map_err(failure)?;
            if is_link(&meta) || (!meta.is_dir() && !meta.is_file()) {
                return Err(protected(&path));
            }
            let to = stage.map(|stage| child(stage, &relative));
            let digest = if meta.is_dir() {
                if let Some(to) = to {
                    create_private_directory(&to).map_err(failure)?;
                    permissions.push((to, meta.permissions()));
                }
                for entry in fs::read_dir(&path).map_err(failure)? {
                    pending.push(relative.join(entry.map_err(failure)?.file_name()));
                }
                None
            } else {
                if let Some(to) = &to {
                    if !self.file(&path, to)? {
                        return Err(protected(&path));
                    }
                    fs::set_permissions(to, meta.permissions()).map_err(failure)?;
                }
                Some(
                    self.fingerprint(to.as_ref().unwrap_or(&path))?
                        .ok_or_else(|| protected(&path))?,
                )
            };
            result.insert(relative, digest);
        }
        for (directory, mode) in permissions.into_iter().rev() {
            fs::set_permissions(&directory, mode).map_err(|e| entry_io_error(e, &directory))?;
        }
        Ok(result)
    }
}

fn child(root: &Path, relative: &Path) -> PathBuf {
    if relative.as_os_str().is_empty() {
        root.to_owned()
    } else {
        root.join(relative)
    }
}

fn publish(source: &Path, target: &Path, replacing: Option<&str>) -> io::Result<()> {
    if replacing.is_some() {
        fs::rename(source, target)
    } else {
        rename_without_replacing(source, target)
    }
}

fn clean_source(
    source: &Path,
    target: &Path,
    manifest: &Manifest,
) -> Result<Option<PathBuf>, Error> {
    if manifest.get(Path::new("")).is_some_and(Option::is_some) {
        fs::remove_file(source).map_err(|_| partial(source, target))?;
        return Ok(None);
    }
    // Detach the tree as one unit. Never recursively delete files that arrived during verification.
    let recovery = temporary(source.parent().ok_or_else(|| protected(source))?);
    rename_without_replacing(source, &recovery).map_err(|_| partial(source, target))?;
    for (relative, digest) in manifest.iter().rev() {
        let path = child(&recovery, relative);
        let removed = match digest {
            None => fs::remove_dir(&path),
            Some(expected) => {
                if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && !is_link(&m))
                    || !fs::File::open(&path)
                        .and_then(fingerprint_reader)
                        .is_ok_and(|actual| actual == *expected)
                {
                    return Ok(Some(recovery));
                }
                fs::remove_file(&path)
            }
        };
        if removed.is_err() {
            return Ok(Some(recovery));
        }
    }
    Ok(None)
}
