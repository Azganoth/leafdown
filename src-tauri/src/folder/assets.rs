use std::{
    fs, io,
    path::{Path, PathBuf},
};

use serde::Serialize;

use super::entries::{FolderEntryError, entry_io_error, split_folder_entry_path};
use crate::{
    document::{drawing, is_supported_markdown_path},
    file_utils::is_staging_path,
    path_utils::{is_network_or_device_target, path_to_string},
    revision_history::is_link,
};

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Restriction {
    OwnedDrawing,
    PossibleDrawing,
    Unsafe,
}

pub(super) fn possible_owner(path: &Path) -> Option<PathBuf> {
    let name = path.file_name()?.to_str()?;
    let suffix = ".drawing.json";
    let (owner, ending) = name.split_at_checked(name.len().checked_sub(suffix.len())?)?;
    (ending.eq_ignore_ascii_case(suffix) && is_supported_markdown_path(Path::new(owner)))
        .then(|| path.with_file_name(owner))
}

pub(super) fn restriction(path: &Path) -> Option<Restriction> {
    if let Some(owner) = possible_owner(path) {
        // Recovery also verifies drawings whose owner has gone missing.
        let owned = fs::symlink_metadata(&owner).is_ok_and(|m| m.is_file() && !is_link(&m))
            && drawing::verified(&owner).is_ok_and(|scene| scene.is_some())
            && fs::canonicalize(drawing::sibling(&owner))
                .is_ok_and(|sibling| fs::canonicalize(path).is_ok_and(|actual| actual == sibling));
        return Some(if owned {
            Restriction::OwnedDrawing
        } else {
            Restriction::PossibleDrawing
        });
    }
    if !has_openable_type(path) || is_network_or_device_target(path) {
        return Some(Restriction::Unsafe);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if !fs::symlink_metadata(path).is_ok_and(|m| m.permissions().mode() & 0o111 == 0) {
            return Some(Restriction::Unsafe);
        }
    }
    None
}

fn has_openable_type(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|ext| ext.to_str()) else {
        return false;
    };
    const OPENABLE_EXTENSIONS: &[&str] = &[
        "png", "jpg", "jpeg", "gif", "bmp", "webp", "avif", "heic", "tif", "tiff", "svg", "ico",
        "pdf", "txt", "text", "rtf", "doc", "docx", "odt", "epub", "ppt", "pptx", "odp", "csv",
        "tsv", "xls", "xlsx", "ods", "json", "yaml", "yml", "toml", "xml", "log", "bib", "mp3",
        "ogg", "flac", "wav", "m4a", "mp4", "mov", "webm", "mkv", "avi", "zip", "7z", "rar", "tar",
        "gz",
    ];
    OPENABLE_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str())
}

fn protected(path: &Path) -> FolderEntryError {
    FolderEntryError::ProtectedEntry {
        path: path_to_string(path),
    }
}

pub(super) fn check_entry(
    path: &Path,
    metadata: &fs::Metadata,
    directory: bool,
) -> Result<(), FolderEntryError> {
    if directory != metadata.is_dir() {
        return Err(FolderEntryError::InvalidPath {
            path: path_to_string(path),
        });
    }
    if is_link(metadata) || (!metadata.is_dir() && !metadata.is_file()) {
        return Err(protected(path));
    }
    if metadata.is_file() {
        let actual = dunce::canonicalize(path).map_err(|e| entry_io_error(e, path))?;
        if possible_owner(&actual).is_some()
            || is_staging_path(&actual)
            || is_supported_markdown_path(path) != is_supported_markdown_path(&actual)
        {
            return Err(protected(path));
        }
    }
    Ok(())
}

pub(super) fn check_destination(path: &Path) -> Result<(), FolderEntryError> {
    if possible_owner(path).is_some() || is_staging_path(path) {
        return Err(protected(path));
    }
    if is_supported_markdown_path(path) {
        let sibling = drawing::sibling(path);
        match fs::symlink_metadata(&sibling) {
            Ok(_) => return Err(protected(&sibling)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(entry_io_error(error, &sibling)),
        }
    }
    Ok(())
}

#[cfg(windows)]
pub(super) fn rename_without_replacing(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;

    use windows_sys::Win32::Storage::FileSystem::MoveFileW;

    let wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain([0])
            .collect::<Vec<_>>()
    };
    let source = wide(from);
    let target = wide(to);
    // MoveFileW refuses a destination created after the navigator's collision check.
    if unsafe { MoveFileW(source.as_ptr(), target.as_ptr()) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(any(target_os = "linux", target_vendor = "apple", target_os = "android"))]
pub(super) fn rename_without_replacing(from: &Path, to: &Path) -> io::Result<()> {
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
pub(super) fn rename_without_replacing(_: &Path, _: &Path) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}

pub(super) fn open(folder: &Path, path: &Path) -> Result<(), FolderEntryError> {
    open_with(folder, path, launch)
}

fn open_with(
    folder: &Path,
    path: &Path,
    launch: impl FnOnce(&Path) -> io::Result<()>,
) -> Result<(), FolderEntryError> {
    let unsafe_target = || FolderEntryError::UnsafeTarget {
        path: path_to_string(path),
    };
    #[cfg(windows)]
    if path.components().any(
        |c| matches!(c, std::path::Component::Normal(name) if name.to_string_lossy().contains(':')),
    ) {
        return Err(unsafe_target());
    }
    if !folder.is_absolute()
        || !path.is_absolute()
        || is_network_or_device_target(folder)
        || is_network_or_device_target(path)
        || !has_openable_type(path)
    {
        return Err(unsafe_target());
    }
    split_folder_entry_path(folder, path)?;
    let metadata = fs::symlink_metadata(path).map_err(|e| entry_io_error(e, path))?;
    if !metadata.is_file() || is_link(&metadata) {
        return Err(unsafe_target());
    }
    let actual = dunce::canonicalize(path).map_err(|e| entry_io_error(e, path))?;
    if restriction(&actual).is_some() {
        return Err(unsafe_target());
    }
    launch(&actual).map_err(|_| FolderEntryError::OpenFailed {
        path: path_to_string(path),
    })
}

#[cfg(feature = "desktop-e2e")]
fn launch(path: &Path) -> io::Result<()> {
    crate::desktop_e2e::open_path(path_to_string(path));
    Ok(())
}

#[cfg(all(windows, not(feature = "desktop-e2e")))]
fn launch(path: &Path) -> io::Result<()> {
    use std::{os::windows::ffi::OsStrExt, ptr};

    use windows_sys::{
        Win32::{
            System::Com::{
                COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize,
            },
            UI::{
                Shell::{
                    SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW, ShellExecuteExW,
                },
                WindowsAndMessaging::SW_SHOWNORMAL,
            },
        },
        core::w,
    };

    let file: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut request = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_FLAG_NO_UI | SEE_MASK_NOASYNC,
        lpVerb: w!("open"),
        lpFile: file.as_ptr(),
        nShow: SW_SHOWNORMAL,
        ..Default::default()
    };
    // The blocking worker has no message loop. Finish the shell handoff while the
    // file buffer and COM apartment are alive, without waiting for the viewer.
    unsafe {
        let hr = CoInitializeEx(
            ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        );
        if hr < 0 {
            return Err(io::Error::from_raw_os_error(hr));
        }
        let result = if ShellExecuteExW(&mut request) == 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        };
        CoUninitialize();
        result
    }
}

#[cfg(all(not(windows), not(feature = "desktop-e2e")))]
fn launch(path: &Path) -> io::Result<()> {
    use std::process::Command;
    #[cfg(target_os = "macos")]
    let mut command = Command::new("/usr/bin/open");
    #[cfg(not(target_os = "macos"))]
    let mut command = {
        let mut gio = Command::new("/usr/bin/gio");
        gio.arg("open");
        gio
    };
    if command.arg(path).status()?.success() {
        Ok(())
    } else {
        Err(io::Error::other("Open failed"))
    }
}

#[cfg(test)]
mod tests {
    use std::{assert_matches, io};

    use super::{FolderEntryError, open_with};
    use crate::test_utils::{TestDirectory, create_file_symlink};

    #[test]
    fn opens_only_an_in_folder_regular_asset_and_reports_association_errors() {
        let root = TestDirectory::new("asset-launch");
        let folder = root.create_directory("project");
        let file = root.write_file("project/A & B (1).PDF");
        open_with(&folder, &file, |actual| {
            assert_eq!(actual, dunce::canonicalize(&file).unwrap());
            Ok(())
        })
        .unwrap();
        assert_matches!(
            open_with(&folder, &file, |_| Err(io::ErrorKind::NotFound.into())),
            Err(FolderEntryError::OpenFailed { .. })
        );
        fn never(_: &std::path::Path) -> io::Result<()> {
            panic!("must not launch")
        }
        for name in [
            "run.exe",
            "run.BAT",
            "fake.pdf.lnk",
            "run.desktop",
            "visit.url",
            "do.sh",
            "note.md",
            "note.md.drawing.json",
            ".env",
        ] {
            let unsafe_path = root.write_file(&format!("project/{name}"));
            assert_matches!(
                open_with(&folder, &unsafe_path, never),
                Err(FolderEntryError::UnsafeTarget { .. })
            );
        }
        assert_matches!(
            open_with(&folder, &folder.join("missing.png"), never),
            Err(FolderEntryError::MissingEntry { .. })
        );
        assert_matches!(
            open_with(&folder, &root.write_file("outside.png"), never),
            Err(FolderEntryError::OutsideFolder { .. })
        );
        assert_matches!(
            open_with(&folder, &root.create_directory("project/dir.txt"), never),
            Err(FolderEntryError::UnsafeTarget { .. })
        );
        let link = folder.join("shortcut.pdf");
        if create_file_symlink(&file, &link).is_ok() {
            assert_matches!(
                open_with(&folder, &link, never),
                Err(FolderEntryError::UnsafeTarget { .. })
            );
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
            assert_matches!(
                open_with(&folder, &file, never),
                Err(FolderEntryError::UnsafeTarget { .. })
            );
        }
    }
}
