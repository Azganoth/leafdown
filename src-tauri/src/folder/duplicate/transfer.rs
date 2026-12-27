use std::{
    fs::{self, File},
    io::{self, Read},
    path::{Component, Path, PathBuf},
};

use serde::Deserialize;
use sha2::{Digest, Sha256};

use super::{
    Child, CopyJob, Error, Mode, Outcome, Request, assets, entry_io_error, is_ignored_directory,
    is_link, is_staging_directory, is_staging_path, path_identity_key, path_to_string,
};
use crate::revision_history::same_file;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Destination {
    pub(super) parent: PathBuf,
    pub(super) protected_paths: Vec<PathBuf>,
    pub(super) resolution: Option<Resolution>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Resolution {
    KeepBoth,
    Merge,
    FinishMerge,
    Replace { fingerprint: String, path: PathBuf },
}

fn canonical(path: &Path) -> Result<PathBuf, Error> {
    dunce::canonicalize(path).map_err(|e| entry_io_error(e, path))
}

pub(super) fn same_parent(path: &Path, parent: &Path) -> Result<bool, Error> {
    Ok(canonical(path)?.parent().is_some_and(|p| {
        path_identity_key(&path_to_string(p)) == path_identity_key(&path_to_string(parent))
    }))
}

pub(super) fn validate_parent(
    folder: &Path,
    parent: &Path,
    protected_paths: &[PathBuf],
    importing: bool,
) -> Result<PathBuf, Error> {
    let invalid = || Error::InvalidPath {
        path: path_to_string(parent),
    };
    if !folder.is_absolute()
        || !parent.is_absolute()
        || parent.components().any(|c| c == Component::ParentDir)
        || (importing && !parent.starts_with(folder))
    {
        return Err(invalid());
    }
    for ancestor in parent.ancestors() {
        if ancestor == folder {
            break;
        }
        let metadata = fs::symlink_metadata(ancestor).map_err(|e| entry_io_error(e, ancestor))?;
        if is_link(&metadata) || !metadata.is_dir() || is_staging_directory(ancestor) {
            return Err(invalid());
        }
    }
    let parent = canonical(parent)?;
    let key = PathBuf::from(path_identity_key(&path_to_string(&parent)));
    if importing && !key.starts_with(path_identity_key(&path_to_string(&canonical(folder)?))) {
        return Err(invalid());
    }
    for selected in protected_paths {
        if !selected.is_absolute()
            || (!importing && !selected.starts_with(folder))
            || selected.components().any(|c| c == Component::ParentDir)
        {
            return Err(invalid());
        }
        let selected = match dunce::canonicalize(selected) {
            Ok(selected) => selected,
            Err(error) if importing && error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(entry_io_error(error, selected)),
        };
        if key.starts_with(path_identity_key(&path_to_string(&selected))) {
            return Err(invalid());
        }
    }
    Ok(parent)
}

// Navigator selections use the spelling of the project root, including aliases.
pub(super) fn navigator_path(folder: &Path, path: &Path) -> Result<PathBuf, Error> {
    Ok(match path.strip_prefix(canonical(folder)?) {
        Ok(relative) => folder.join(relative),
        Err(_) => path.to_path_buf(),
    })
}

impl<F: FnMut(&Path, u64, u64) -> bool> CopyJob<F> {
    pub(super) fn replacement_version(
        &mut self,
        source: &Path,
        target: &Path,
    ) -> Result<Option<String>, Error> {
        let failure = |error| entry_io_error(error, target);
        let metadata = fs::symlink_metadata(target).map_err(failure)?;
        if !metadata.is_file()
            || is_link(&metadata)
            || metadata.permissions().readonly()
            || same_file(source, target).map_err(failure)?
            || assets::check_entry(target, &metadata, false).is_err()
        {
            return Ok(None);
        }
        self.fingerprint(target)
    }

    pub(super) fn fingerprint(&mut self, target: &Path) -> Result<Option<String>, Error> {
        let failure = |e| entry_io_error(e, target);
        let mut file = File::open(target).map_err(failure)?;
        let mut hash = Sha256::new();
        loop {
            if !self.proceed(target) {
                return Ok(None);
            }
            let count = file.read(&mut self.buffer).map_err(failure)?;
            if count == 0 {
                break;
            }
            hash.update(&self.buffer[..count]);
        }
        Ok(Some(crate::sha256::hex(hash.finalize())))
    }

    pub(super) fn merge_children(
        &mut self,
        request: &Request,
        target: &Path,
    ) -> Result<Outcome, Error> {
        let failure = |e| entry_io_error(e, &request.path);
        let mut children = Vec::new();
        for entry in fs::read_dir(&request.path).map_err(failure)? {
            let path = entry.map_err(failure)?.path();
            if !self.proceed(&path) {
                return Ok(Outcome::Cancelled);
            }
            let meta = fs::symlink_metadata(&path).map_err(|e| entry_io_error(e, &path))?;
            if is_link(&meta) || is_staging_directory(&path) {
                if request.mode == Mode::Move {
                    return Err(Error::ProtectedEntry {
                        path: path_to_string(&path),
                    });
                }
                continue;
            }
            let kind = if meta.is_dir() {
                if request.mode == Mode::Exclude
                    && is_ignored_directory(
                        &path.file_name().unwrap_or_default().to_string_lossy(),
                        &request.ignored_directories,
                    )
                {
                    continue;
                }
                "directory"
            } else {
                if request.mode == Mode::Move && (!meta.is_file() || is_staging_path(&path)) {
                    return Err(Error::ProtectedEntry {
                        path: path_to_string(&path),
                    });
                }
                if !meta.is_file()
                    || is_staging_path(&path)
                    || (assets::possible_owner(&path).is_some()
                        && assets::restriction(&path) == Some(assets::Restriction::OwnedDrawing))
                {
                    continue;
                }
                "file"
            };
            let path = path
                .to_str()
                .ok_or_else(|| failure(io::ErrorKind::InvalidData.into()))?;
            children.push(Child {
                path: path.to_owned(),
                kind,
            });
        }
        children.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(Outcome::Merge {
            path: path_to_string(target),
            children,
        })
    }
}
