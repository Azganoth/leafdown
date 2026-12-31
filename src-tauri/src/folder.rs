use std::{
    io,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, Window};

use crate::{
    document::{OpenMarkdownFileError, OpenMarkdownFileResult, read_with_history},
    path_utils::{IoErrorClass, classify_io_error, path_to_string},
    revision_history::History,
};

mod assets;
#[cfg(windows)]
pub(crate) mod clipboard;
mod defaults;
pub(crate) mod duplicate;
mod entries;
mod index;
mod replace;
mod scan;
mod search;
mod watch;

#[cfg(windows)]
pub(crate) fn valid_entry_name(name: &str) -> bool {
    entries::validate_entry_name(name).is_ok()
}

#[cfg(windows)]
pub(crate) fn allowed_assistant_name(name: &str, directory: bool) -> bool {
    entries::validate_entry_name(name).is_ok()
        && !crate::file_utils::is_staging_path(Path::new(name))
        && if directory {
            !scan::is_ignored_directory(name, &defaults::ignored_directories())
                && !name.to_ascii_lowercase().ends_with(".drawing.json")
        } else {
            crate::document::is_supported_markdown_path(Path::new(name))
        }
}

pub(crate) use assets::verified_drawing_owner;
pub(crate) use entries::{FolderEntryError, FolderEntryResult};
pub(crate) use replace::{FolderReplacementFile, FolderReplacementOutcome};
pub(crate) use search::{FolderSearchFileOutcome, FolderSearchFileRequest};
pub(crate) use watch::{FolderWatcherState, WatchMarkdownFolderError, stop_window_folder_watcher};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MarkdownFolderScanResult {
    pub(crate) path: String,
    pub(crate) tree: MarkdownFolderTree,
    pub(crate) is_empty: bool,
    pub(crate) warnings: Vec<ScanMarkdownFolderWarning>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OpenMarkdownFolderResult {
    pub(crate) folder: MarkdownFolderScanResult,
    pub(crate) index_document: Option<OpenMarkdownFileResult>,
    pub(crate) index_error: Option<OpenMarkdownFileError>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MarkdownFolderTree {
    pub(crate) name: String,
    pub(crate) path: String,
    pub(crate) children: Vec<MarkdownFolderTreeNode>,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum MarkdownFolderTreeNode {
    Directory {
        name: String,
        path: String,
        children: Vec<MarkdownFolderTreeNode>,
    },
    File {
        name: String,
        path: String,
    },
    UnsupportedFile {
        #[serde(skip_serializing_if = "Option::is_none")]
        restriction: Option<assets::Restriction>,
        name: String,
        path: String,
    },
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum ScanMarkdownFolderError {
    InvalidPath { path: String },
    MissingFolder { path: String },
    PermissionDenied { path: String, message: String },
    MetadataFailed { path: String, message: String },
    NotDirectory { path: String },
    ReadDirectoryFailed { path: String, message: String },
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum ScanMarkdownFolderWarning {
    InvalidPath { path: String },
    MissingFolder { path: String },
    PermissionDenied { path: String, message: String },
    MetadataFailed { path: String, message: String },
    ReadDirectoryFailed { path: String, message: String },
    DirectoryEntryFailed { path: String, message: String },
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum OpenMarkdownFolderError {
    ScanFailed { error: ScanMarkdownFolderError },
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum ReadFolderSearchFilesError {
    ReadFailed { path: String, message: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ScanDepth {
    Recursive,
    RootRestricted,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum FileTreeSortOrder {
    Name,
    ModifiedDate,
    Type,
}

#[tauri::command]
pub(crate) async fn scan_markdown_folder(
    path: String,
    ignored_directories: Option<Vec<String>>,
    sort_order: Option<FileTreeSortOrder>,
    shallow: Option<bool>,
) -> Result<MarkdownFolderScanResult, ScanMarkdownFolderError> {
    let path = PathBuf::from(path);
    let error_path = path_to_string(path.as_path());
    let ignored_directories = ignored_directories.unwrap_or_else(defaults::ignored_directories);
    let sort_order = sort_order.unwrap_or(FileTreeSortOrder::Name);

    tauri::async_runtime::spawn_blocking(move || {
        if shallow.unwrap_or_default() {
            if !path.is_absolute() {
                return Err(ScanMarkdownFolderError::InvalidPath {
                    path: path_to_string(&path),
                });
            }
            return scan::scan_folder_with_depth(
                path.as_path(),
                &ignored_directories,
                ScanDepth::RootRestricted,
                sort_order,
            );
        }
        scan_folder(path.as_path(), ignored_directories, sort_order)
    })
    .await
    .unwrap_or_else(|error| {
        Err(ScanMarkdownFolderError::ReadDirectoryFailed {
            path: error_path,
            message: error.to_string(),
        })
    })
}

#[tauri::command]
pub(crate) async fn open_markdown_folder(
    history: State<'_, History>,
    path: String,
    index_file_names: Option<Vec<String>>,
    ignored_directories: Option<Vec<String>>,
    sort_order: Option<FileTreeSortOrder>,
) -> Result<OpenMarkdownFolderResult, OpenMarkdownFolderError> {
    let path = PathBuf::from(path);
    let error_path = path_to_string(path.as_path());
    let index_file_names = index_file_names.unwrap_or_else(defaults::index_file_names);
    let ignored_directories = ignored_directories.unwrap_or_else(defaults::ignored_directories);
    let sort_order = sort_order.unwrap_or(FileTreeSortOrder::Name);

    let history = history.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        open_folder(
            &history,
            path.as_path(),
            index_file_names,
            ignored_directories,
            sort_order,
        )
    })
    .await
    .unwrap_or_else(|error| {
        Err(OpenMarkdownFolderError::ScanFailed {
            error: ScanMarkdownFolderError::ReadDirectoryFailed {
                path: error_path,
                message: error.to_string(),
            },
        })
    })
}

/// Reads a folder's articles for a search, a bounded part at a time: the result covers the first
/// files requested, and the caller asks again for the rest.
#[tauri::command]
pub(crate) async fn read_folder_search_files(
    folder_path: String,
    files: Vec<FolderSearchFileRequest>,
) -> Result<Vec<FolderSearchFileOutcome>, ReadFolderSearchFilesError> {
    let error_path = folder_path.clone();

    tauri::async_runtime::spawn_blocking(move || {
        Ok(search::read_search_files(
            Path::new(folder_path.as_str()),
            files,
        ))
    })
    .await
    .unwrap_or_else(|error| {
        Err(ReadFolderSearchFilesError::ReadFailed {
            path: error_path,
            message: error.to_string(),
        })
    })
}

/// Checks files planned for a folder replacement against the versions they were planned from, and
/// that their text can be encoded, without writing. The result covers the first files requested.
#[tauri::command]
pub(crate) async fn preflight_folder_replacement(
    folder_path: String,
    files: Vec<FolderReplacementFile>,
) -> Result<Vec<FolderReplacementOutcome>, ReadFolderSearchFilesError> {
    run_folder_replacement(folder_path, files, replace::preflight_replacement_files).await
}

/// Writes files planned for a folder replacement, each checked again against the version it was
/// planned from just before it is written. The result covers the first files requested.
#[tauri::command]
pub(crate) async fn write_folder_replacement_files(
    history: State<'_, History>,
    folder_path: String,
    files: Vec<FolderReplacementFile>,
) -> Result<Vec<FolderReplacementOutcome>, ReadFolderSearchFilesError> {
    write_folder_replacement_with_history(history.inner().clone(), folder_path, files).await
}

pub(crate) async fn write_folder_replacement_with_history(
    history: History,
    folder_path: String,
    files: Vec<FolderReplacementFile>,
) -> Result<Vec<FolderReplacementOutcome>, ReadFolderSearchFilesError> {
    run_folder_replacement(folder_path, files, move |path, files| {
        replace::write_replacement_files(&history, path, files)
    })
    .await
}

async fn run_folder_replacement(
    folder_path: String,
    files: Vec<FolderReplacementFile>,
    run: impl FnOnce(&Path, Vec<FolderReplacementFile>) -> Vec<FolderReplacementOutcome>
    + Send
    + 'static,
) -> Result<Vec<FolderReplacementOutcome>, ReadFolderSearchFilesError> {
    let error_path = folder_path.clone();

    tauri::async_runtime::spawn_blocking(move || Ok(run(Path::new(folder_path.as_str()), files)))
        .await
        .unwrap_or_else(|error| {
            Err(ReadFolderSearchFilesError::ReadFailed {
                path: error_path,
                message: error.to_string(),
            })
        })
}

#[tauri::command]
pub(crate) fn watch_markdown_folder(
    app: AppHandle,
    window: Window,
    state: State<'_, FolderWatcherState>,
    path: String,
    ignored_directories: Option<Vec<String>>,
    scope_id: String,
    scope_generation: u64,
) -> Result<(), WatchMarkdownFolderError> {
    watch::watch_markdown_folder(
        app,
        window.label(),
        &state,
        path,
        ignored_directories,
        scope_id,
        scope_generation,
    )
}

#[tauri::command]
pub(crate) fn unwatch_markdown_folder(
    window: Window,
    state: State<'_, FolderWatcherState>,
    scope_id: String,
    scope_generation: u64,
) -> Result<(), WatchMarkdownFolderError> {
    watch::unwatch_markdown_folder(window.label(), &state, scope_id, scope_generation)
}

#[tauri::command]
pub(crate) async fn create_folder_file(
    folder_path: String,
    parent_path: String,
    name: String,
    default_extension: String,
    show_all_files: bool,
) -> Result<FolderEntryResult, FolderEntryError> {
    run_folder_entry_operation(parent_path.clone(), move || {
        entries::create_folder_file(
            Path::new(folder_path.as_str()),
            Path::new(parent_path.as_str()),
            name.as_str(),
            default_extension.as_str(),
            show_all_files,
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn open_folder_asset(
    folder_path: String,
    path: String,
) -> Result<(), FolderEntryError> {
    run_folder_entry_operation(path.clone(), move || {
        assets::open(Path::new(&folder_path), Path::new(&path))
    })
    .await
}

#[tauri::command]
pub(crate) async fn create_article_directory(
    folder_path: String,
    parent_path: String,
    name: String,
) -> Result<FolderEntryResult, FolderEntryError> {
    run_folder_entry_operation(parent_path.clone(), move || {
        entries::create_article_directory(
            Path::new(folder_path.as_str()),
            Path::new(parent_path.as_str()),
            name.as_str(),
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn rename_folder_entry(
    app: AppHandle,
    history: State<'_, History>,
    folder_path: String,
    path: String,
    name: String,
    directory: bool,
) -> Result<FolderEntryResult, FolderEntryError> {
    let handle = app.clone();
    let history = history.inner().clone();
    let result = run_folder_entry_operation(path.clone(), move || {
        rename_entry_with_history(
            &history,
            &folder_path,
            &path,
            &name,
            directory,
            &handle.state::<crate::kept_session::KeptSession>(),
            &handle.state::<crate::window_documents::WindowDocuments>(),
        )
    })
    .await?;
    crate::kept_session::named_folders::publish(&app);
    Ok(result)
}

pub(crate) fn rename_entry_with_history(
    history: &History,
    folder_path: &str,
    path: &str,
    name: &str,
    directory: bool,
    sessions: &crate::kept_session::KeptSession,
    documents: &crate::window_documents::WindowDocuments,
) -> Result<FolderEntryResult, FolderEntryError> {
    let path = Path::new(path);
    history.rename(
        path,
        |root| {
            #[cfg(windows)]
            let _guard =
                crate::mutation::acquire().map_err(|e| entries::entry_io_error(e, path))?;
            entries::rename_with_recovery(
                Path::new(folder_path),
                path,
                name,
                directory,
                root.as_deref(),
                sessions,
                documents,
            )
        },
        |result| (Path::new(&result.path), false),
    )
}

#[tauri::command]
pub(crate) async fn trash_folder_entry(
    history: State<'_, History>,
    folder_path: String,
    path: String,
    directory: bool,
) -> Result<(), FolderEntryError> {
    trash_entry_with_history(history.inner().clone(), folder_path, path, directory).await
}

pub(crate) async fn trash_entry_with_history(
    history: History,
    folder_path: String,
    path: String,
    directory: bool,
) -> Result<(), FolderEntryError> {
    run_folder_entry_operation(path.clone(), move || {
        let path = Path::new(&path);
        history.delete(path, || {
            #[cfg(windows)]
            let _guard =
                crate::mutation::acquire().map_err(|e| entries::entry_io_error(e, path))?;
            entries::trash_folder_entry(Path::new(&folder_path), path, directory)
        })
    })
    .await
}

async fn run_folder_entry_operation<T: Send + 'static>(
    error_path: String,
    operation: impl FnOnce() -> Result<T, FolderEntryError> + Send + 'static,
) -> Result<T, FolderEntryError> {
    tauri::async_runtime::spawn_blocking(operation)
        .await
        .unwrap_or_else(|error| {
            Err(FolderEntryError::OperationFailed {
                path: error_path,
                message: error.to_string(),
            })
        })
}

fn open_folder(
    history: &History,
    path: &Path,
    index_file_names: Vec<String>,
    ignored_directories: Vec<String>,
    sort_order: FileTreeSortOrder,
) -> Result<OpenMarkdownFolderResult, OpenMarkdownFolderError> {
    let folder = scan_folder(path, ignored_directories, sort_order)
        .map_err(|error| OpenMarkdownFolderError::ScanFailed { error })?;
    let index_path = index::find_root_index_path(&folder.tree, index_file_names.as_slice());
    let (index_document, index_error) = match index_path {
        Some(index_path) => match read_with_history(history, Path::new(index_path), None) {
            Ok(index_document) => (Some(index_document), None),
            Err(error) => (None, Some(error)),
        },
        None => (None, None),
    };

    Ok(OpenMarkdownFolderResult {
        folder,
        index_document,
        index_error,
    })
}

fn scan_folder(
    path: &Path,
    ignored_directories: Vec<String>,
    sort_order: FileTreeSortOrder,
) -> Result<MarkdownFolderScanResult, ScanMarkdownFolderError> {
    scan::scan_folder(path, ignored_directories.as_slice(), sort_order)
}

fn scan_folder_metadata_error(error: io::Error, path: &Path) -> ScanMarkdownFolderError {
    let path = path_to_string(path);

    match classify_io_error(error) {
        IoErrorClass::InvalidPath => ScanMarkdownFolderError::InvalidPath { path },
        IoErrorClass::Missing => ScanMarkdownFolderError::MissingFolder { path },
        IoErrorClass::PermissionDenied(message) => {
            ScanMarkdownFolderError::PermissionDenied { path, message }
        }
        IoErrorClass::Failed(message) => ScanMarkdownFolderError::MetadataFailed { path, message },
    }
}

fn scan_folder_read_error(error: io::Error, path: &Path) -> ScanMarkdownFolderError {
    let path = path_to_string(path);

    match classify_io_error(error) {
        IoErrorClass::InvalidPath => ScanMarkdownFolderError::InvalidPath { path },
        IoErrorClass::Missing => ScanMarkdownFolderError::MissingFolder { path },
        IoErrorClass::PermissionDenied(message) => {
            ScanMarkdownFolderError::PermissionDenied { path, message }
        }
        IoErrorClass::Failed(message) => {
            ScanMarkdownFolderError::ReadDirectoryFailed { path, message }
        }
    }
}

pub(super) fn scan_folder_metadata_warning(
    error: io::Error,
    path: &Path,
) -> ScanMarkdownFolderWarning {
    let path = path_to_string(path);

    match classify_io_error(error) {
        IoErrorClass::InvalidPath => ScanMarkdownFolderWarning::InvalidPath { path },
        IoErrorClass::Missing => ScanMarkdownFolderWarning::MissingFolder { path },
        IoErrorClass::PermissionDenied(message) => {
            ScanMarkdownFolderWarning::PermissionDenied { path, message }
        }
        IoErrorClass::Failed(message) => {
            ScanMarkdownFolderWarning::MetadataFailed { path, message }
        }
    }
}

pub(super) fn scan_folder_read_warning(error: io::Error, path: &Path) -> ScanMarkdownFolderWarning {
    let path = path_to_string(path);

    match classify_io_error(error) {
        IoErrorClass::InvalidPath => ScanMarkdownFolderWarning::InvalidPath { path },
        IoErrorClass::Missing => ScanMarkdownFolderWarning::MissingFolder { path },
        IoErrorClass::PermissionDenied(message) => {
            ScanMarkdownFolderWarning::PermissionDenied { path, message }
        }
        IoErrorClass::Failed(message) => {
            ScanMarkdownFolderWarning::ReadDirectoryFailed { path, message }
        }
    }
}

#[cfg(test)]
fn scan_folder_with_depth(
    path: &Path,
    ignored_directories: &[String],
    depth: ScanDepth,
    sort_order: FileTreeSortOrder,
) -> Result<MarkdownFolderScanResult, ScanMarkdownFolderError> {
    scan::scan_folder_with_depth(path, ignored_directories, depth, sort_order)
}

#[cfg(test)]
mod tests {
    use std::assert_matches;
    use std::{
        fs,
        io::{self, ErrorKind},
        path::{Path, PathBuf},
        time::{Duration, UNIX_EPOCH},
    };

    use super::{
        FileTreeSortOrder, MarkdownFolderTree, MarkdownFolderTreeNode, ScanDepth,
        ScanMarkdownFolderError, defaults::ignored_directories, open_folder, scan_folder,
        scan_folder_metadata_error, scan_folder_read_error, scan_folder_with_depth,
    };
    use crate::{
        document::OpenMarkdownFileError,
        file_utils::staging_path,
        test_utils::{TestDirectory, create_directory_symlink, create_file_symlink},
    };

    #[test]
    fn scans_markdown_and_unsupported_files_and_keeps_non_ignored_directories() {
        let root = TestDirectory::new("scan-markdown-folder");
        root.write_file("readme.md");
        root.write_file("notes.MARKDOWN");
        root.write_file("guide.mdown");
        root.write_file("nested/plan.MKD");
        root.write_file("notes.txt");
        root.write_file("notes.text");
        root.write_file("nested/draft.md");
        root.write_file("nested/cover.png");
        root.create_directory("empty");

        let result = scan_folder(&root.path, ignored_directories(), FileTreeSortOrder::Name)
            .expect("Markdown folder should scan");

        assert!(!result.is_empty);
        assert!(tree_has_file(&result.tree, "readme.md"));
        assert!(tree_has_file(&result.tree, "notes.MARKDOWN"));
        assert!(tree_has_file(&result.tree, "guide.mdown"));
        assert!(tree_has_file(&result.tree, "plan.MKD"));
        assert!(tree_has_file(&result.tree, "draft.md"));
        assert!(!tree_has_file(&result.tree, "notes.txt"));
        assert!(!tree_has_file(&result.tree, "notes.text"));
        assert!(tree_has_unsupported_file(&result.tree, "notes.txt"));
        assert!(tree_has_unsupported_file(&result.tree, "notes.text"));
        assert!(tree_has_unsupported_file(&result.tree, "cover.png"));
        assert!(!tree_has_unsupported_file(&result.tree, "readme.md"));
        assert!(tree_has_directory(&result.tree, "empty"));
    }

    #[test]
    fn skips_default_ignored_directories_with_platform_case_behavior() {
        let root = TestDirectory::new("scan-ignored-folders");
        root.write_file(".cache/hidden.md");
        root.write_file(".cache/hidden.png");
        root.write_file("NODE_MODULES/dependency.md");

        let result = scan_folder(&root.path, ignored_directories(), FileTreeSortOrder::Name)
            .expect("folder with ignored directories should scan");

        assert!(!tree_has_file(&result.tree, "hidden.md"));
        assert!(!tree_has_unsupported_file(&result.tree, "hidden.png"));

        if cfg!(windows) {
            assert!(!tree_has_file(&result.tree, "dependency.md"));
        } else {
            assert!(tree_has_file(&result.tree, "dependency.md"));
        }
    }

    #[test]
    fn reports_empty_folder_contexts_while_preserving_empty_directories() {
        let root = TestDirectory::new("scan-empty-folder");
        root.create_directory("nested/empty");
        root.write_file("ignored.txt");

        let result = scan_folder(&root.path, ignored_directories(), FileTreeSortOrder::Name)
            .expect("empty Markdown folder should scan");

        assert!(result.is_empty);
        assert!(tree_has_directory(&result.tree, "nested"));
        assert!(tree_has_directory(&result.tree, "empty"));
        assert!(tree_has_unsupported_file(&result.tree, "ignored.txt"));
    }

    #[test]
    fn distinguishes_unsupported_only_directories_from_empty_directories() {
        let root = TestDirectory::new("scan-unsupported-only-folder");
        root.write_file("assets/cover.png");
        root.write_file("assets/manual.pdf");
        root.create_directory("empty");

        let result = scan_folder(&root.path, ignored_directories(), FileTreeSortOrder::Name)
            .expect("folder without Markdown files should scan");

        assert!(result.is_empty);
        assert_eq!(
            directory_child_names(&result.tree, "assets"),
            Some(vec!["cover.png", "manual.pdf"])
        );
        assert_eq!(directory_child_names(&result.tree, "empty"), Some(vec![]));
    }

    #[test]
    fn does_not_list_save_staging_files() {
        let root = TestDirectory::new("scan-staging-file");
        let document_path = root.write_file("notes.md");
        let staging_name = staging_path(document_path.as_path())
            .file_name()
            .expect("staging path should have a file name")
            .to_string_lossy()
            .into_owned();
        root.write_file(staging_name.as_str());

        let result = scan_folder(&root.path, ignored_directories(), FileTreeSortOrder::Name)
            .expect("folder with a staging file should scan");

        assert_eq!(direct_child_names(&result.tree), vec!["notes.md"]);
    }

    #[test]
    fn does_not_list_file_symlinks() {
        let root = TestDirectory::new("scan-file-symlink-root");
        let target = TestDirectory::new("scan-file-symlink-target");
        let target_path = target.write_file("cover.png");
        let symlink_path = root.path.join("linked.png");

        if create_file_symlink(&target_path, &symlink_path).is_err() {
            return;
        }

        let result = scan_folder(&root.path, ignored_directories(), FileTreeSortOrder::Name)
            .expect("folder with a file symlink should scan");

        assert!(!tree_has_unsupported_file(&result.tree, "linked.png"));
    }

    #[test]
    fn restricts_root_scans_to_direct_children() {
        let root = TestDirectory::new("scan-root-depth");
        root.write_file("root.md");
        root.write_file("nested/hidden.md");

        let result = scan_folder_with_depth(
            &root.path,
            ignored_directories().as_slice(),
            ScanDepth::RootRestricted,
            FileTreeSortOrder::Name,
        )
        .expect("restricted root scan should complete");

        assert!(tree_has_file(&result.tree, "root.md"));
        assert!(!tree_has_file(&result.tree, "hidden.md"));
        assert!(tree_has_directory(&result.tree, "nested"));
    }

    #[test]
    fn does_not_follow_directory_symlinks() {
        let root = TestDirectory::new("scan-symlink-root");
        let target = TestDirectory::new("scan-symlink-target");
        target.write_file("linked.md");
        let symlink_path = root.path.join("linked-folder");

        if create_directory_symlink(&target.path, &symlink_path).is_err() {
            return;
        }

        let result = scan_folder(&root.path, ignored_directories(), FileTreeSortOrder::Name)
            .expect("folder with a symlink should scan");

        assert!(!tree_has_directory(&result.tree, "linked-folder"));
        assert!(!tree_has_file(&result.tree, "linked.md"));
    }

    #[test]
    fn sorts_directories_before_files_by_name_when_configured() {
        let root = TestDirectory::new("scan-name-sort");
        root.write_file("alpha.md");
        root.create_directory("zeta");

        let result = scan_folder(&root.path, ignored_directories(), FileTreeSortOrder::Name)
            .expect("folder should scan with name sorting");

        assert_eq!(direct_child_names(&result.tree), vec!["zeta", "alpha.md"]);
    }

    #[test]
    fn sorts_unsupported_files_among_articles_by_name() {
        let root = TestDirectory::new("scan-unsupported-name-sort");
        root.write_file("gamma.md");
        root.write_file("Beta.png");
        root.write_file("alpha.md");
        root.create_directory("zeta");

        let result = scan_folder(&root.path, ignored_directories(), FileTreeSortOrder::Name)
            .expect("folder should scan with name sorting");

        assert_eq!(
            direct_child_names(&result.tree),
            vec!["zeta", "alpha.md", "Beta.png", "gamma.md"]
        );
    }

    #[test]
    fn sorts_tree_nodes_by_type_when_configured() {
        let root = TestDirectory::new("scan-type-sort");
        root.write_file("zeta.md");
        root.write_file("alpha.markdown");
        root.write_file("cover.png");
        root.write_file("appendix.md");
        root.create_directory("notes");

        let result = scan_folder(&root.path, ignored_directories(), FileTreeSortOrder::Type)
            .expect("folder should scan with type sorting");

        assert_eq!(
            direct_child_names(&result.tree),
            vec![
                "notes",
                "alpha.markdown",
                "appendix.md",
                "zeta.md",
                "cover.png"
            ]
        );
    }

    #[test]
    fn sorts_directories_before_files_by_modified_date_when_configured() {
        let root = TestDirectory::new("scan-modified-date-directory-sort");
        root.create_directory("zeta");
        write_file_with_modified_time(&root, "alpha.md", 2_200_000_000_000);

        let result = scan_folder(
            &root.path,
            ignored_directories(),
            FileTreeSortOrder::ModifiedDate,
        )
        .expect("folder should scan with modified-date sorting");

        assert_eq!(direct_child_names(&result.tree), vec!["zeta", "alpha.md"]);
    }

    #[test]
    fn sorts_tree_nodes_by_modified_date_when_configured() {
        let root = TestDirectory::new("scan-modified-date-sort");
        write_file_with_modified_time(&root, "older.md", 1_700_000_000_000);
        write_file_with_modified_time(&root, "newer.md", 1_700_000_001_000);

        let result = scan_folder(
            &root.path,
            ignored_directories(),
            FileTreeSortOrder::ModifiedDate,
        )
        .expect("folder should scan with modified-date sorting");

        assert_eq!(
            direct_child_names(&result.tree),
            vec!["newer.md", "older.md"]
        );
    }

    #[test]
    fn sorts_unsupported_files_among_articles_by_modified_date() {
        let root = TestDirectory::new("scan-unsupported-modified-date-sort");
        write_file_with_modified_time(&root, "older.md", 1_700_000_000_000);
        write_file_with_modified_time(&root, "middle.png", 1_700_000_001_000);
        write_file_with_modified_time(&root, "newer.md", 1_700_000_002_000);

        let result = scan_folder(
            &root.path,
            ignored_directories(),
            FileTreeSortOrder::ModifiedDate,
        )
        .expect("folder should scan with modified-date sorting");

        assert_eq!(
            direct_child_names(&result.tree),
            vec!["newer.md", "middle.png", "older.md"]
        );
    }

    #[test]
    fn sorts_directories_by_modified_date_after_their_contents_change() {
        let root = TestDirectory::new("scan-modified-date-changed-directory-sort");
        let alpha = root.create_directory("alpha");
        let beta = root.create_directory("beta");
        set_directory_modified_time(&alpha, 1_700_000_000_000);
        set_directory_modified_time(&beta, 1_700_000_001_000);
        root.write_file("alpha/new.md");

        let result = scan_folder(
            &root.path,
            ignored_directories(),
            FileTreeSortOrder::ModifiedDate,
        )
        .expect("folder should scan with modified-date sorting");

        assert_eq!(direct_child_names(&result.tree), vec!["alpha", "beta"]);
    }

    #[test]
    fn opens_root_indexes_in_configured_name_order() {
        let root = TestDirectory::new("open-index-order");
        root.write_file("readme.md");
        let expected_index = root.write_file("INDEX.markdown");
        root.write_file("nested/index.md");

        let result = open_folder(
            &crate::revision_history::History::new(None),
            &root.path,
            vec!["index".to_owned(), "readme".to_owned()],
            ignored_directories(),
            FileTreeSortOrder::Name,
        )
        .expect("folder with indexes should open");

        assert_eq!(
            result
                .index_document
                .expect("configured index should open")
                .path,
            expected_index.to_string_lossy()
        );
    }

    #[test]
    fn prefers_md_indexes_over_markdown_indexes() {
        let root = TestDirectory::new("open-index-extension");
        root.write_file("readme.markdown");
        let expected_index = root.write_file("README.MD");

        let result = open_folder(
            &crate::revision_history::History::new(None),
            &root.path,
            vec!["readme".to_owned()],
            ignored_directories(),
            FileTreeSortOrder::Name,
        )
        .expect("folder with same-name indexes should open");

        assert_eq!(
            result
                .index_document
                .expect("Markdown index should open")
                .path,
            expected_index.to_string_lossy()
        );
    }

    #[test]
    fn tries_added_index_extensions_after_md_and_markdown() {
        let root = TestDirectory::new("open-index-added-extension");
        let open_index_path = || {
            open_folder(
                &crate::revision_history::History::new(None),
                &root.path,
                vec!["readme".to_owned()],
                ignored_directories(),
                FileTreeSortOrder::Name,
            )
            .expect("folder with an index should open")
            .index_document
            .expect("Markdown index should open")
            .path
        };

        let mkd = root.write_file("readme.mkd");
        assert_eq!(open_index_path(), mkd.to_string_lossy());

        let mdown = root.write_file("README.MDOWN");
        assert_eq!(open_index_path(), mdown.to_string_lossy());

        let markdown = root.write_file("readme.markdown");
        assert_eq!(open_index_path(), markdown.to_string_lossy());
    }

    #[test]
    fn does_not_open_unsupported_files_named_as_indexes() {
        let root = TestDirectory::new("open-unsupported-index");
        root.write_file("readme.txt");
        root.write_file("index.html");

        let result = open_folder(
            &crate::revision_history::History::new(None),
            &root.path,
            vec!["readme".to_owned(), "index".to_owned()],
            ignored_directories(),
            FileTreeSortOrder::Name,
        )
        .expect("folder with unsupported index names should open");

        assert!(result.index_document.is_none());
        assert!(result.index_error.is_none());
        assert!(result.folder.is_empty);
    }

    #[test]
    fn opens_folder_contexts_without_root_indexes() {
        let root = TestDirectory::new("open-folder-only");
        root.write_file("nested/index.md");

        let result = open_folder(
            &crate::revision_history::History::new(None),
            &root.path,
            vec!["index".to_owned()],
            ignored_directories(),
            FileTreeSortOrder::Name,
        )
        .expect("folder without a root index should open");

        assert!(result.index_document.is_none());
        assert!(!result.folder.is_empty);
    }

    #[test]
    fn opens_folder_contexts_when_root_index_fails_to_open() {
        let root = TestDirectory::new("open-index-error");
        root.write_file_with_content("readme.md", [b'#', 0xc3]);
        root.write_file("article.md");

        let result = open_folder(
            &crate::revision_history::History::new(None),
            &root.path,
            vec!["readme".to_owned()],
            ignored_directories(),
            FileTreeSortOrder::Name,
        )
        .expect("folder should still open when the index file fails");

        assert!(!result.folder.is_empty);
        assert!(result.index_document.is_none());
        assert_matches!(
            result.index_error,
            Some(OpenMarkdownFileError::InvalidEncoding { .. })
        );
    }

    #[test]
    fn reports_missing_scan_folder_paths() {
        let root = TestDirectory::new("missing-scan-folder");
        let missing_path = root.path("missing");

        let error = scan_folder(
            missing_path.as_path(),
            ignored_directories(),
            FileTreeSortOrder::Name,
        )
        .expect_err("missing folder should fail");

        assert_matches!(
            error,
            ScanMarkdownFolderError::MissingFolder { path }
                if path == missing_path.to_string_lossy()
        );
    }

    #[test]
    fn reports_non_directory_scan_paths() {
        let root = TestDirectory::new("scan-file-path");
        let file_path = root.write_file("readme.md");

        let error = scan_folder(
            file_path.as_path(),
            ignored_directories(),
            FileTreeSortOrder::Name,
        )
        .expect_err("file path should fail as a folder context");

        assert_matches!(
            error,
            ScanMarkdownFolderError::NotDirectory { path } if path == file_path.to_string_lossy()
        );
    }

    #[test]
    fn classifies_scan_folder_metadata_errors() {
        let path = Path::new("bad:path");

        assert_matches!(
            scan_folder_metadata_error(io::Error::from(ErrorKind::InvalidInput), path),
            ScanMarkdownFolderError::InvalidPath { .. }
        );
        assert_matches!(
            scan_folder_metadata_error(io::Error::from(ErrorKind::NotFound), path),
            ScanMarkdownFolderError::MissingFolder { .. }
        );
        assert_matches!(
            scan_folder_metadata_error(io::Error::from(ErrorKind::PermissionDenied), path),
            ScanMarkdownFolderError::PermissionDenied { .. }
        );
        assert_matches!(
            scan_folder_metadata_error(io::Error::from(ErrorKind::Other), path),
            ScanMarkdownFolderError::MetadataFailed { .. }
        );
    }

    #[test]
    fn classifies_scan_folder_read_errors() {
        let path = Path::new("bad:path");

        assert_matches!(
            scan_folder_read_error(io::Error::from(ErrorKind::InvalidInput), path),
            ScanMarkdownFolderError::InvalidPath { .. }
        );
        assert_matches!(
            scan_folder_read_error(io::Error::from(ErrorKind::NotFound), path),
            ScanMarkdownFolderError::MissingFolder { .. }
        );
        assert_matches!(
            scan_folder_read_error(io::Error::from(ErrorKind::PermissionDenied), path),
            ScanMarkdownFolderError::PermissionDenied { .. }
        );
        assert_matches!(
            scan_folder_read_error(io::Error::from(ErrorKind::Other), path),
            ScanMarkdownFolderError::ReadDirectoryFailed { .. }
        );
    }

    fn tree_has_directory(tree: &MarkdownFolderTree, name: &str) -> bool {
        child_nodes_have_directory(&tree.children, name)
    }

    fn direct_child_names(tree: &MarkdownFolderTree) -> Vec<&str> {
        node_names(&tree.children)
    }

    fn directory_child_names<'a>(tree: &'a MarkdownFolderTree, name: &str) -> Option<Vec<&'a str>> {
        tree.children.iter().find_map(|child| match child {
            MarkdownFolderTreeNode::Directory {
                name: child_name,
                children,
                ..
            } if child_name == name => Some(node_names(children)),
            MarkdownFolderTreeNode::Directory { .. }
            | MarkdownFolderTreeNode::File { .. }
            | MarkdownFolderTreeNode::UnsupportedFile { .. } => None,
        })
    }

    fn node_names(nodes: &[MarkdownFolderTreeNode]) -> Vec<&str> {
        nodes
            .iter()
            .map(|node| match node {
                MarkdownFolderTreeNode::Directory { name, .. }
                | MarkdownFolderTreeNode::File { name, .. }
                | MarkdownFolderTreeNode::UnsupportedFile { name, .. } => name.as_str(),
            })
            .collect()
    }

    fn write_file_with_modified_time(
        root: &TestDirectory,
        relative_path: &str,
        modified_at_unix_ms: u64,
    ) -> PathBuf {
        let path = root.write_file(relative_path);
        let modified_at = UNIX_EPOCH + Duration::from_millis(modified_at_unix_ms);

        fs::File::options()
            .write(true)
            .open(&path)
            .and_then(|file| file.set_modified(modified_at))
            .expect("test file modified time should be set");

        path
    }

    fn set_directory_modified_time(path: &Path, modified_at_unix_ms: u64) {
        #[cfg(windows)]
        let directory = {
            use std::os::windows::fs::OpenOptionsExt;

            const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
            fs::File::options()
                .write(true)
                .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
                .open(path)
        };
        #[cfg(not(windows))]
        let directory = fs::File::open(path);

        directory
            .and_then(|directory| {
                directory.set_modified(UNIX_EPOCH + Duration::from_millis(modified_at_unix_ms))
            })
            .expect("test directory modified time should be set");
    }

    fn child_nodes_have_directory(children: &[MarkdownFolderTreeNode], name: &str) -> bool {
        children.iter().any(|child| match child {
            MarkdownFolderTreeNode::Directory {
                name: child_name,
                children,
                ..
            } => child_name == name || child_nodes_have_directory(children, name),
            MarkdownFolderTreeNode::File { .. }
            | MarkdownFolderTreeNode::UnsupportedFile { .. } => false,
        })
    }

    fn tree_has_file(tree: &MarkdownFolderTree, name: &str) -> bool {
        child_nodes_have_file(&tree.children, name)
    }

    fn child_nodes_have_file(children: &[MarkdownFolderTreeNode], name: &str) -> bool {
        children.iter().any(|child| match child {
            MarkdownFolderTreeNode::Directory { children, .. } => {
                child_nodes_have_file(children, name)
            }
            MarkdownFolderTreeNode::File {
                name: child_name, ..
            } => child_name == name,
            MarkdownFolderTreeNode::UnsupportedFile { .. } => false,
        })
    }

    fn tree_has_unsupported_file(tree: &MarkdownFolderTree, name: &str) -> bool {
        child_nodes_have_unsupported_file(&tree.children, name)
    }

    fn child_nodes_have_unsupported_file(children: &[MarkdownFolderTreeNode], name: &str) -> bool {
        children.iter().any(|child| match child {
            MarkdownFolderTreeNode::Directory { children, .. } => {
                child_nodes_have_unsupported_file(children, name)
            }
            MarkdownFolderTreeNode::UnsupportedFile {
                name: child_name, ..
            } => child_name == name,
            MarkdownFolderTreeNode::File { .. } => false,
        })
    }
}
