use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

const STAGING_FILE_EXTENSION: &str = "leafdown-tmp";

static NEXT_STAGING_FILE_ID: AtomicU64 = AtomicU64::new(0);

#[derive(Debug)]
pub(crate) enum ReadFileError {
    ReadFailed(io::Error),
    Oversized {
        size_bytes: u64,
        max_size_bytes: u64,
    },
}

pub(crate) fn read_file_with_size_limit(
    path: &Path,
    max_size_bytes: u64,
) -> Result<Vec<u8>, ReadFileError> {
    let content_bytes = fs::read(path).map_err(ReadFileError::ReadFailed)?;
    let size_bytes = content_bytes.len().try_into().unwrap_or(u64::MAX);

    if size_bytes > max_size_bytes {
        return Err(ReadFileError::Oversized {
            size_bytes,
            max_size_bytes,
        });
    }

    Ok(content_bytes)
}

#[cfg(windows)]
pub(crate) fn rename_without_replacing(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;

    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;

    let wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain([0])
            .collect::<Vec<_>>()
    };
    let source = wide(from);
    let target = wide(to);
    // With no flags Windows can neither replace a racing destination nor copy across volumes.
    if unsafe { MoveFileExW(source.as_ptr(), target.as_ptr(), 0) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(any(target_os = "linux", target_vendor = "apple", target_os = "android"))]
pub(crate) fn rename_without_replacing(from: &Path, to: &Path) -> io::Result<()> {
    use rustix::fs::{CWD, RenameFlags, renameat_with};

    renameat_with(CWD, from, CWD, to, RenameFlags::NOREPLACE)?;
    Ok(())
}

#[cfg(not(any(
    windows,
    target_os = "linux",
    target_vendor = "apple",
    target_os = "android"
)))]
pub(crate) fn rename_without_replacing(_: &Path, _: &Path) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}

pub(crate) fn write_file_atomically(path: &Path, content: &[u8]) -> io::Result<()> {
    let target_path = resolve_symlinked_target(path);
    stage_file(&target_path, |file| file.write_all(content))?.persist(&target_path)
}

pub(crate) fn stage_file(
    target_path: &Path,
    write: impl FnOnce(&mut fs::File) -> io::Result<()>,
) -> io::Result<StagingFile> {
    let path = staging_path(target_path);
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)?;
    let staging_file = StagingFile {
        path,
        persisted: false,
    };
    write(&mut file)?;
    file.sync_all()?;
    Ok(staging_file)
}

/// A rename replaces a symlink instead of writing through it, which would silently turn a
/// linked document into a regular file.
pub(crate) fn resolve_symlinked_target(path: &Path) -> PathBuf {
    if !fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
        return path.to_path_buf();
    }

    fs::canonicalize(path)
        .map(|canonical| dunce::simplified(canonical.as_path()).to_path_buf())
        .unwrap_or_else(|_| path.to_path_buf())
}

pub(crate) struct StagingFile {
    path: PathBuf,
    persisted: bool,
}

impl StagingFile {
    pub(crate) fn path(&self) -> &Path {
        &self.path
    }

    pub(crate) fn publish(&mut self, target: &Path, replace: bool) -> io::Result<()> {
        if replace {
            return self.persist(target);
        }
        rename_without_replacing(&self.path, target)?;
        self.persisted = true;
        Ok(())
    }

    pub(crate) fn persist(&mut self, target_path: &Path) -> io::Result<()> {
        fs::rename(self.path.as_path(), target_path)?;
        self.persisted = true;

        Ok(())
    }
}

impl Drop for StagingFile {
    fn drop(&mut self) {
        if !self.persisted {
            let _ = fs::remove_file(self.path.as_path());
        }
    }
}

/// The suffix must end in the staging extension: `folder::watch` recognizes a staging file by it
/// once the file is renamed onto its target, and would otherwise report the vanished staging path
/// to the article navigator on every save.
pub(crate) fn staging_path(target_path: &Path) -> PathBuf {
    let staging_file_id = NEXT_STAGING_FILE_ID.fetch_add(1, Ordering::Relaxed);
    let mut file_name = target_path.file_name().unwrap_or_default().to_os_string();

    file_name.push(format!(
        ".{:x}-{staging_file_id:x}.{STAGING_FILE_EXTENSION}",
        std::process::id()
    ));

    target_path.with_file_name(file_name)
}

pub(crate) fn is_staging_path(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension == STAGING_FILE_EXTENSION)
}

#[cfg(test)]
mod tests {
    use std::assert_matches;
    use std::{fs, io::ErrorKind, path::Path};

    use super::{ReadFileError, read_file_with_size_limit, write_file_atomically};
    use crate::test_utils::{TestDirectory, create_file_symlink};

    fn staging_file_names(directory: &Path) -> Vec<String> {
        fs::read_dir(directory)
            .expect("test directory should be listed")
            .map(|entry| {
                entry
                    .expect("test directory entry should be read")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .filter(|file_name| file_name.ends_with(".leafdown-tmp"))
            .collect()
    }

    #[test]
    fn reads_file_content_as_bytes() {
        let folder = TestDirectory::new("read-file");
        let path = folder.write_file_with_content("docs/readme.md", [0xff, 0xfe, b'#', 0]);

        assert_eq!(
            read_file_with_size_limit(path.as_path(), 1024).unwrap(),
            [0xff, 0xfe, b'#', 0],
        );
    }

    #[test]
    fn rejects_files_larger_than_the_size_limit() {
        let folder = TestDirectory::new("read-file-large");
        let path = folder.write_file_with_content("docs/readme.md", "large");

        assert_matches!(
            read_file_with_size_limit(path.as_path(), 4),
            Err(ReadFileError::Oversized {
                size_bytes: 5,
                max_size_bytes: 4,
            }),
        );
    }

    #[test]
    fn replaces_existing_file_contents() {
        let folder = TestDirectory::new("write-atomically-replace");
        let path = folder.write_file_with_content("readme.md", "old content");

        write_file_atomically(path.as_path(), b"# Leafdown\n").expect("file should be replaced");

        assert_eq!(fs::read_to_string(path.as_path()).unwrap(), "# Leafdown\n");
        assert!(staging_file_names(folder.path.as_path()).is_empty());
    }

    #[test]
    fn creates_missing_files() {
        let folder = TestDirectory::new("write-atomically-create");
        let path = folder.path("readme.md");

        write_file_atomically(path.as_path(), b"# Leafdown\n").expect("file should be created");

        assert_eq!(fs::read_to_string(path.as_path()).unwrap(), "# Leafdown\n");
        assert!(staging_file_names(folder.path.as_path()).is_empty());
    }

    #[test]
    fn reports_missing_parent_directories_as_not_found() {
        let folder = TestDirectory::new("write-atomically-missing-parent");
        let path = folder.path("missing/readme.md");

        let error =
            write_file_atomically(path.as_path(), b"# Leafdown\n").expect_err("write should fail");

        assert_eq!(error.kind(), ErrorKind::NotFound);
    }

    #[test]
    fn removes_the_staging_file_when_the_target_cannot_be_replaced() {
        let folder = TestDirectory::new("write-atomically-blocked-rename");
        let path = folder.create_directory("readme.md");

        write_file_atomically(path.as_path(), b"# Leafdown\n")
            .expect_err("renaming over a directory should fail");

        assert!(path.is_dir());
        assert!(staging_file_names(folder.path.as_path()).is_empty());
    }

    #[test]
    fn writes_through_symlinked_targets() {
        let folder = TestDirectory::new("write-atomically-symlink");
        let target_path = folder.write_file_with_content("target.md", "old content");
        let link_path = folder.path("link.md");

        if create_file_symlink(target_path.as_path(), link_path.as_path()).is_err() {
            return;
        }

        write_file_atomically(link_path.as_path(), b"# Leafdown\n")
            .expect("symlinked file should be replaced");

        assert!(
            fs::symlink_metadata(link_path.as_path())
                .expect("symlink should still exist")
                .file_type()
                .is_symlink()
        );
        assert_eq!(
            fs::read_to_string(target_path.as_path()).unwrap(),
            "# Leafdown\n"
        );
        assert!(staging_file_names(folder.path.as_path()).is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn keeps_the_original_contents_when_the_target_is_locked() {
        use std::os::windows::fs::OpenOptionsExt;

        let folder = TestDirectory::new("write-atomically-locked-target");
        let path = folder.write_file_with_content("readme.md", "old content");

        {
            let _lock = fs::OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(path.as_path())
                .expect("test file should be locked");

            write_file_atomically(path.as_path(), b"# Leafdown\n")
                .expect_err("replacing a locked file should fail");

            assert!(staging_file_names(folder.path.as_path()).is_empty());
        }

        assert_eq!(fs::read_to_string(path.as_path()).unwrap(), "old content");
    }
}
