use std::{
    fs,
    path::{Path, PathBuf},
};

use serde::Serialize;

use crate::{
    document::{
        MARKDOWN_FILE_EXTENSIONS, is_supported_markdown_extension, is_supported_markdown_path,
    },
    path_utils::{
        ExistingPathResolution, MarkdownReferencePathResolution, has_uri_scheme,
        is_network_or_device_target, parse_file_url_path, path_to_string, resolve_existing_path,
        resolve_markdown_reference_path,
    },
};

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum ResolveMarkdownLinkTargetResult {
    ExternalWeb { url: String },
    LocalMarkdown { path: String },
    LocalFile { path: String },
    Missing { path: String },
    UntitledRelative,
    OutsideFolder { path: String },
    UnsupportedTarget,
    InvalidPath { path: String },
    PermissionDenied { path: String, message: String },
    MetadataFailed { path: String, message: String },
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum OpenMarkdownLinkTargetError {
    UnsupportedTarget,
    OpenFailed { path: String, message: String },
}

enum ParsedLinkTarget {
    ExternalWeb(String),
    Local(PathBuf),
    Unsupported,
}

#[tauri::command]
pub(crate) async fn resolve_markdown_link_target(
    document_path: Option<String>,
    folder_context_path: Option<String>,
    target: String,
    allow_outside_folder: Option<bool>,
) -> ResolveMarkdownLinkTargetResult {
    let error_path = target.clone();

    tauri::async_runtime::spawn_blocking(move || {
        resolve_link_target(
            document_path.as_deref().map(Path::new),
            folder_context_path.as_deref().map(Path::new),
            target.as_str(),
            allow_outside_folder.unwrap_or(false),
        )
    })
    .await
    .unwrap_or_else(|error| ResolveMarkdownLinkTargetResult::MetadataFailed {
        path: error_path,
        message: error.to_string(),
    })
}

#[tauri::command]
pub(crate) async fn resolve_wiki_link_target(
    document_path: Option<String>,
    folder_context_path: Option<String>,
    target: String,
    allow_outside_folder: Option<bool>,
) -> ResolveMarkdownLinkTargetResult {
    let error_path = target.clone();
    tauri::async_runtime::spawn_blocking(move || {
        resolve_wiki_target(
            document_path.as_deref().map(Path::new),
            folder_context_path.as_deref().map(Path::new),
            target.as_str(),
            allow_outside_folder.unwrap_or(false),
        )
    })
    .await
    .unwrap_or_else(|error| ResolveMarkdownLinkTargetResult::MetadataFailed {
        path: error_path,
        message: error.to_string(),
    })
}

pub(crate) fn resolve_wiki_target(
    document_path: Option<&Path>,
    folder_context_path: Option<&Path>,
    target: &str,
    allow_outside_folder: bool,
) -> ResolveMarkdownLinkTargetResult {
    if target.is_empty()
        || target.starts_with('/')
        || target
            .chars()
            .any(|character| ['\\', '#', '?', ':', '|', '\0'].contains(&character))
        || target.split('/').any(|part| part.is_empty())
    {
        return ResolveMarkdownLinkTargetResult::UnsupportedTarget;
    }

    let path = Path::new(target);
    if path.is_absolute() || is_network_or_device_target(path) {
        return ResolveMarkdownLinkTargetResult::UnsupportedTarget;
    }

    let extension = path.extension().and_then(|value| value.to_str());
    let candidates = match extension {
        Some(value) if is_supported_markdown_extension(value) => vec![PathBuf::from(target)],
        Some(_) => return ResolveMarkdownLinkTargetResult::UnsupportedTarget,
        None => MARKDOWN_FILE_EXTENSIONS
            .iter()
            .map(|extension| PathBuf::from(format!("{target}.{extension}")))
            .collect(),
    };

    let mut first_missing = None;
    for candidate in candidates {
        let resolution = resolve_local_link_target(
            document_path,
            folder_context_path,
            candidate.as_path(),
            allow_outside_folder,
        );
        match resolution {
            ResolveMarkdownLinkTargetResult::Missing { .. } => {
                if first_missing.is_none() {
                    first_missing = Some(resolution);
                }
            }
            ResolveMarkdownLinkTargetResult::LocalFile { .. } => continue,
            other => return other,
        }
    }
    first_missing.unwrap_or(ResolveMarkdownLinkTargetResult::UnsupportedTarget)
}

#[tauri::command]
pub(crate) async fn open_markdown_link_target(
    document_path: Option<String>,
    folder_context_path: Option<String>,
    target: String,
    allow_outside_folder: Option<bool>,
) -> Result<(), OpenMarkdownLinkTargetError> {
    let error_path = target.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let path = resolve_openable_local_file(
            document_path.as_deref().map(Path::new),
            folder_context_path.as_deref().map(Path::new),
            target.as_str(),
            allow_outside_folder.unwrap_or(false),
        )?;

        // The opener plugin's path scope is bypassed deliberately. It is a static ACL
        // glob and cannot express a folder context the user chooses at runtime.
        tauri_plugin_opener::open_path(path.as_str(), None::<&str>).map_err(|error| {
            OpenMarkdownLinkTargetError::OpenFailed {
                path,
                message: error.to_string(),
            }
        })
    })
    .await
    .unwrap_or_else(|error| {
        Err(OpenMarkdownLinkTargetError::OpenFailed {
            path: error_path,
            message: error.to_string(),
        })
    })
}

pub(crate) fn resolve_openable_local_file(
    document_path: Option<&Path>,
    folder_context_path: Option<&Path>,
    target: &str,
    allow_outside_folder: bool,
) -> Result<String, OpenMarkdownLinkTargetError> {
    match resolve_link_target(
        document_path,
        folder_context_path,
        target,
        allow_outside_folder,
    ) {
        ResolveMarkdownLinkTargetResult::LocalFile { path } => Ok(path),
        _ => Err(OpenMarkdownLinkTargetError::UnsupportedTarget),
    }
}

pub(crate) fn resolve_link_target(
    document_path: Option<&Path>,
    folder_context_path: Option<&Path>,
    target: &str,
    allow_outside_folder: bool,
) -> ResolveMarkdownLinkTargetResult {
    match parse_link_target(target) {
        ParsedLinkTarget::ExternalWeb(url) => ResolveMarkdownLinkTargetResult::ExternalWeb { url },
        ParsedLinkTarget::Local(target_path) => resolve_local_link_target(
            document_path,
            folder_context_path,
            target_path.as_path(),
            allow_outside_folder,
        ),
        ParsedLinkTarget::Unsupported => ResolveMarkdownLinkTargetResult::UnsupportedTarget,
    }
}

fn resolve_local_link_target(
    document_path: Option<&Path>,
    folder_context_path: Option<&Path>,
    target_path: &Path,
    allow_outside_folder: bool,
) -> ResolveMarkdownLinkTargetResult {
    if is_network_or_device_target(target_path) {
        return ResolveMarkdownLinkTargetResult::UnsupportedTarget;
    }

    let resolved_path = match resolve_markdown_reference_path(
        document_path,
        folder_context_path,
        target_path,
        allow_outside_folder,
    ) {
        MarkdownReferencePathResolution::Resolved(path) => path,
        MarkdownReferencePathResolution::UntitledRelative => {
            return ResolveMarkdownLinkTargetResult::UntitledRelative;
        }
        MarkdownReferencePathResolution::OutsideFolder(path) => {
            return ResolveMarkdownLinkTargetResult::OutsideFolder {
                path: path.to_string_lossy().into_owned(),
            };
        }
    };

    let folder_path = folder_context_path.or_else(|| document_path.and_then(Path::parent));

    resolve_existing_link_target(resolved_path.as_path(), folder_path)
}

fn resolve_existing_link_target(
    resolved_path: &Path,
    folder_path: Option<&Path>,
) -> ResolveMarkdownLinkTargetResult {
    match resolve_existing_path(resolved_path) {
        ExistingPathResolution::Found { is_file, path } => {
            let path = spell_from_folder(path, folder_path);

            if is_file && is_supported_markdown_path(resolved_path) {
                ResolveMarkdownLinkTargetResult::LocalMarkdown { path }
            } else {
                ResolveMarkdownLinkTargetResult::LocalFile { path }
            }
        }
        ExistingPathResolution::InvalidPath { path } => {
            ResolveMarkdownLinkTargetResult::InvalidPath { path }
        }
        ExistingPathResolution::Missing { path } => {
            ResolveMarkdownLinkTargetResult::Missing { path }
        }
        ExistingPathResolution::PermissionDenied { path, message } => {
            ResolveMarkdownLinkTargetResult::PermissionDenied { path, message }
        }
        ExistingPathResolution::MetadataFailed { path, message } => {
            ResolveMarkdownLinkTargetResult::MetadataFailed { path, message }
        }
    }
}

/// Spells a target inside the folder from the folder's own path, as folder scans spell their
/// entries, so a link reaches the path the article navigator and open documents hold even when the
/// folder path is a short name or passes through a junction or symbolic link. Below the folder the
/// path keeps its canonical, on-disk spelling.
fn spell_from_folder(canonical_path: String, folder_path: Option<&Path>) -> String {
    let Some(folder_path) = folder_path else {
        return canonical_path;
    };
    let Ok(canonical_folder) = fs::canonicalize(folder_path) else {
        return canonical_path;
    };

    match Path::new(&canonical_path).strip_prefix(dunce::simplified(&canonical_folder)) {
        Ok(relative) if relative.as_os_str().is_empty() => path_to_string(folder_path),
        Ok(relative) => path_to_string(&folder_path.join(relative)),
        Err(_) => canonical_path,
    }
}

fn parse_link_target(target: &str) -> ParsedLinkTarget {
    let trimmed_target = target.trim();

    if trimmed_target.is_empty() {
        return ParsedLinkTarget::Unsupported;
    }

    // Reject before reference-part stripping, which would otherwise truncate a verbatim
    // prefix at its `?` and turn a network target into an unrelated local path.
    if trimmed_target.starts_with("//") || trimmed_target.starts_with(r"\\") {
        return ParsedLinkTarget::Unsupported;
    }

    let lower_target = trimmed_target.to_ascii_lowercase();

    if lower_target.starts_with("http://") || lower_target.starts_with("https://") {
        return ParsedLinkTarget::ExternalWeb(trimmed_target.to_owned());
    }

    if lower_target.starts_with("file://") {
        return parse_file_url_path(strip_file_url_reference_parts(trimmed_target))
            .map(ParsedLinkTarget::Local)
            .unwrap_or(ParsedLinkTarget::Unsupported);
    }

    let local_target = strip_local_reference_parts(trimmed_target);

    if local_target.is_empty() {
        return ParsedLinkTarget::Unsupported;
    }

    let local_path = PathBuf::from(local_target);

    if local_path.is_absolute() {
        return ParsedLinkTarget::Local(local_path);
    }

    if has_uri_scheme(trimmed_target) {
        return ParsedLinkTarget::Unsupported;
    }

    ParsedLinkTarget::Local(local_path)
}

fn strip_local_reference_parts(target: &str) -> &str {
    let fragment_index = target.find('#').unwrap_or(target.len());
    let query_index = target.find('?').unwrap_or(target.len());
    let end_index = fragment_index.min(query_index);

    target[..end_index].trim_end()
}

fn strip_file_url_reference_parts(target: &str) -> &str {
    let fragment_index = target.find('#').unwrap_or(target.len());
    &target[..fragment_index]
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};

    use super::{
        OpenMarkdownLinkTargetError, ResolveMarkdownLinkTargetResult, resolve_link_target,
        resolve_openable_local_file, resolve_wiki_target,
    };
    use crate::test_utils::{
        TestDirectory, canonical_path_string, create_directory_symlink, pathdiff,
    };

    #[cfg(windows)]
    const NETWORK_TARGETS: [&str; 6] = [
        r"\\host.example.com\share\notes.md",
        "//host.example.com/share/notes.md",
        "file:////host.example.com/share/notes.md",
        r"\\?\UNC\host.example.com\share\notes.md",
        r"\\.\pipe\notes.md",
        r"\\host.example.com\share\payload.exe",
    ];

    /// A target inside the test folder, spelled from the folder's path with native separators.
    fn folder_path_string(path: &Path) -> String {
        path.components()
            .collect::<PathBuf>()
            .to_string_lossy()
            .into_owned()
    }

    fn local_markdown_path(result: ResolveMarkdownLinkTargetResult) -> String {
        match result {
            ResolveMarkdownLinkTargetResult::LocalMarkdown { path } => path,
            _ => panic!("expected local Markdown link result"),
        }
    }

    fn local_file_path(result: ResolveMarkdownLinkTargetResult) -> String {
        match result {
            ResolveMarkdownLinkTargetResult::LocalFile { path } => path,
            _ => panic!("expected local file link result"),
        }
    }

    fn missing_path(result: ResolveMarkdownLinkTargetResult) -> String {
        match result {
            ResolveMarkdownLinkTargetResult::Missing { path } => path,
            _ => panic!("expected missing link result"),
        }
    }

    #[test]
    fn resolves_external_web_links_without_filesystem_access() {
        assert_eq!(
            resolve_link_target(None, None, "https://example.com/docs?x=1#heading", false),
            ResolveMarkdownLinkTargetResult::ExternalWeb {
                url: "https://example.com/docs?x=1#heading".to_owned(),
            }
        );
        assert_eq!(
            resolve_link_target(None, None, "http://example.com", false),
            ResolveMarkdownLinkTargetResult::ExternalWeb {
                url: "http://example.com".to_owned(),
            }
        );
    }

    #[test]
    fn resolves_relative_markdown_links_from_the_document_path() {
        let root = TestDirectory::new("relative-markdown");
        let document_path = root.markdown_document_path();
        let target_path = root.write_file("docs/guides/start.md");

        let result = resolve_link_target(
            Some(document_path.as_path()),
            Some(root.path.as_path()),
            "guides/start.md",
            false,
        );

        assert_eq!(
            local_markdown_path(result),
            folder_path_string(target_path.as_path())
        );
    }

    #[test]
    fn spells_targets_from_a_folder_reached_through_a_symbolic_link() {
        let target = TestDirectory::new("linked-folder-target");
        let root = TestDirectory::new("linked-folder");
        let folder_path = root.path("notes");

        if create_directory_symlink(&target.path, &folder_path).is_err() {
            return;
        }

        target.write_file("readme.md");
        target.write_file("guides/start.md");
        let document_path = folder_path.join("readme.md");

        let result = resolve_link_target(
            Some(document_path.as_path()),
            Some(folder_path.as_path()),
            "guides/start.md",
            false,
        );

        assert_eq!(
            local_markdown_path(result),
            folder_path_string(folder_path.join("guides/start.md").as_path())
        );
    }

    #[test]
    fn resolves_navigator_links_for_a_folder_article_and_asset() {
        let root = TestDirectory::new("navigator-links");
        let document = root.markdown_document_path();
        let article = root.write_file("docs/Plans #1/Notes [x] (%23).md");
        let asset = root.write_file("docs/50%.pdf");
        let folder_url = format!(
            "file:///{}/docs/Plans%20%231",
            folder_path_string(&root.path)
                .replace('\\', "/")
                .trim_start_matches('/')
                .replace(' ', "%20")
        );
        let article_url = format!("{folder_url}/Notes%20%5Bx%5D%20(%2523).md");
        for base in [Some(document.as_path()), None] {
            let resolve = |target| resolve_link_target(base, Some(&root.path), target, false);
            assert_eq!(
                local_markdown_path(resolve(&article_url)),
                folder_path_string(&article)
            );
            assert_eq!(
                local_file_path(resolve(&folder_url)),
                folder_path_string(article.parent().unwrap())
            );
        }
        assert_eq!(
            local_file_path(resolve_link_target(
                Some(&document),
                Some(&root.path),
                "50%.pdf",
                false
            )),
            folder_path_string(&asset)
        );
    }

    #[test]
    fn ignores_local_fragments_and_queries_when_resolving_files() {
        let root = TestDirectory::new("fragment");
        let document_path = root.markdown_document_path();
        let target_path = root.write_file("docs/guides/start.markdown");

        let result = resolve_link_target(
            Some(document_path.as_path()),
            Some(root.path.as_path()),
            "./guides/start.markdown?mode=edit#overview",
            false,
        );

        assert_eq!(
            local_markdown_path(result),
            folder_path_string(target_path.as_path())
        );
    }

    #[test]
    fn resolves_every_supported_extension_as_local_markdown() {
        let root = TestDirectory::new("supported-extensions");
        let document_path = root.markdown_document_path();

        for file_name in [
            "note.md",
            "note.markdown",
            "note.mdown",
            "note.mkd",
            "upper.MKD",
            "mixed.MDown",
        ] {
            let target_path = root.write_file(format!("docs/{file_name}").as_str());

            let result = resolve_link_target(
                Some(document_path.as_path()),
                Some(root.path.as_path()),
                file_name,
                false,
            );

            assert_eq!(
                result,
                ResolveMarkdownLinkTargetResult::LocalMarkdown {
                    path: folder_path_string(target_path.as_path())
                },
                "{file_name}"
            );
        }

        let text_path = root.write_file("docs/note.text");
        let text_result = resolve_link_target(
            Some(document_path.as_path()),
            Some(root.path.as_path()),
            "note.text",
            false,
        );

        assert_eq!(
            local_file_path(text_result),
            folder_path_string(text_path.as_path())
        );
    }

    #[test]
    fn resolves_local_non_markdown_files_and_directories() {
        let root = TestDirectory::new("non-markdown");
        let document_path = root.markdown_document_path();
        let pdf_path = root.write_file("docs/assets/manual.pdf");
        let directory_path = root.create_directory("docs/assets");

        let file_result = resolve_link_target(
            Some(document_path.as_path()),
            Some(root.path.as_path()),
            "assets/manual.pdf",
            false,
        );
        let directory_result = resolve_link_target(
            Some(document_path.as_path()),
            Some(root.path.as_path()),
            "assets",
            false,
        );

        assert_eq!(
            local_file_path(file_result),
            folder_path_string(pdf_path.as_path())
        );
        assert_eq!(
            local_file_path(directory_result),
            folder_path_string(directory_path.as_path())
        );
    }

    #[test]
    fn keeps_relative_links_unresolved_for_untitled_documents() {
        let root = TestDirectory::new("untitled");

        let result = resolve_link_target(None, Some(root.path.as_path()), "docs/readme.md", false);

        assert_eq!(result, ResolveMarkdownLinkTargetResult::UntitledRelative);
    }

    #[test]
    fn reports_missing_local_links_without_rewriting_the_target() {
        let root = TestDirectory::new("missing");
        let document_path = root.markdown_document_path();
        let expected_path = root.path.join("docs").join("missing.md");

        let result = resolve_link_target(
            Some(document_path.as_path()),
            Some(root.path.as_path()),
            "missing.md",
            false,
        );

        assert_eq!(missing_path(result), expected_path.to_string_lossy());
    }

    #[test]
    fn requires_outside_folder_permission_for_links_outside_the_folder_context() {
        let root = TestDirectory::new("outside-root");
        let outside = TestDirectory::new("outside-target");
        let document_path = root.markdown_document_path();
        let target_path = outside.write_file("outside.md");
        let relative_target = pathdiff(target_path.as_path(), document_path.parent().unwrap());

        let blocked_result = resolve_link_target(
            Some(document_path.as_path()),
            Some(root.path.as_path()),
            relative_target.as_str(),
            false,
        );
        let allowed_result = resolve_link_target(
            Some(document_path.as_path()),
            Some(root.path.as_path()),
            relative_target.as_str(),
            true,
        );

        assert_eq!(
            blocked_result,
            ResolveMarkdownLinkTargetResult::OutsideFolder {
                path: target_path.to_string_lossy().into_owned()
            }
        );
        assert_eq!(
            local_markdown_path(allowed_result),
            canonical_path_string(target_path.as_path())
        );
    }

    #[test]
    fn requires_outside_folder_permission_for_absolute_links_without_a_folder_context() {
        let root = TestDirectory::new("absolute-without-context");
        let target_path = root.write_file("notes.pdf");

        let blocked_result = resolve_link_target(
            None,
            None,
            target_path.as_path().to_string_lossy().as_ref(),
            false,
        );
        let allowed_result = resolve_link_target(
            None,
            None,
            target_path.as_path().to_string_lossy().as_ref(),
            true,
        );

        assert_eq!(
            blocked_result,
            ResolveMarkdownLinkTargetResult::OutsideFolder {
                path: target_path.to_string_lossy().into_owned()
            }
        );
        assert_eq!(
            local_file_path(allowed_result),
            canonical_path_string(target_path.as_path())
        );
    }

    #[cfg(windows)]
    #[test]
    fn blocks_network_link_targets_however_they_are_spelled() {
        for target in NETWORK_TARGETS {
            for allow_outside_folder in [false, true] {
                assert_eq!(
                    resolve_link_target(
                        Some(Path::new(r"C:\notes\docs\readme.md")),
                        Some(Path::new(r"C:\notes")),
                        target,
                        allow_outside_folder,
                    ),
                    ResolveMarkdownLinkTargetResult::UnsupportedTarget,
                    "target {target} with allow_outside_folder={allow_outside_folder}"
                );
            }
        }
    }

    #[test]
    fn resolves_openable_local_files_from_the_link_target() {
        let root = TestDirectory::new("openable-local-file");
        let document_path = root.markdown_document_path();
        let pdf_path = root.write_file("docs/assets/manual.pdf");

        let result = resolve_openable_local_file(
            Some(document_path.as_path()),
            Some(root.path.as_path()),
            "assets/manual.pdf",
            false,
        );

        assert_eq!(result, Ok(folder_path_string(pdf_path.as_path())));
    }

    #[test]
    fn resolves_wiki_targets_with_deterministic_extensions() {
        let root = TestDirectory::new("wiki-targets");
        let document = root.markdown_document_path();
        let markdown = root.write_file("docs/guides/setup.markdown");
        assert_eq!(
            resolve_wiki_target(
                Some(document.as_path()),
                Some(root.path.as_path()),
                "guides/setup",
                false
            ),
            ResolveMarkdownLinkTargetResult::LocalMarkdown {
                path: folder_path_string(markdown.as_path())
            }
        );
        let md = root.write_file("docs/guides/setup.md");
        assert_eq!(
            resolve_wiki_target(
                Some(document.as_path()),
                Some(root.path.as_path()),
                "guides/setup",
                false
            ),
            ResolveMarkdownLinkTargetResult::LocalMarkdown {
                path: folder_path_string(md.as_path())
            }
        );
        assert_eq!(
            resolve_wiki_target(
                Some(document.as_path()),
                Some(root.path.as_path()),
                "guides/setup.markdown",
                false
            ),
            ResolveMarkdownLinkTargetResult::LocalMarkdown {
                path: folder_path_string(markdown.as_path())
            }
        );
        let uppercase = root.write_file("docs/guides/uppercase.MD");
        assert_eq!(
            resolve_wiki_target(
                Some(document.as_path()),
                Some(root.path.as_path()),
                "guides/uppercase.MD",
                false
            ),
            ResolveMarkdownLinkTargetResult::LocalMarkdown {
                path: folder_path_string(uppercase.as_path())
            }
        );
    }

    #[test]
    fn tries_added_wiki_extensions_after_md_and_markdown() {
        let root = TestDirectory::new("wiki-added-extensions");
        let document = root.markdown_document_path();
        let resolve = |target: &str| {
            resolve_wiki_target(
                Some(document.as_path()),
                Some(root.path.as_path()),
                target,
                false,
            )
        };
        let local_markdown = |path: &Path| ResolveMarkdownLinkTargetResult::LocalMarkdown {
            path: folder_path_string(path),
        };

        let mkd = root.write_file("docs/notes/plan.mkd");
        assert_eq!(resolve("notes/plan"), local_markdown(mkd.as_path()));

        let mdown = root.write_file("docs/notes/plan.mdown");
        assert_eq!(resolve("notes/plan"), local_markdown(mdown.as_path()));

        let markdown = root.write_file("docs/notes/plan.markdown");
        assert_eq!(resolve("notes/plan"), local_markdown(markdown.as_path()));

        let md = root.write_file("docs/notes/plan.md");
        assert_eq!(resolve("notes/plan"), local_markdown(md.as_path()));

        assert_eq!(resolve("notes/plan.mkd"), local_markdown(mkd.as_path()));
        assert_eq!(resolve("notes/plan.mdown"), local_markdown(mdown.as_path()));

        root.write_file("docs/notes/plan.text");
        assert_eq!(
            resolve("notes/plan.text"),
            ResolveMarkdownLinkTargetResult::UnsupportedTarget
        );
    }

    #[test]
    fn keeps_untitled_and_unsupported_wiki_targets_unresolved() {
        let root = TestDirectory::new("wiki-invalid");
        assert_eq!(
            resolve_wiki_target(None, Some(root.path.as_path()), "setup", false),
            ResolveMarkdownLinkTargetResult::UntitledRelative
        );
        for target in [
            "manual.pdf",
            "https://example.com",
            "/absolute",
            "folder\\note",
        ] {
            assert_eq!(
                resolve_wiki_target(None, Some(root.path.as_path()), target, false),
                ResolveMarkdownLinkTargetResult::UnsupportedTarget,
                "{target}"
            );
        }
    }

    #[test]
    fn refuses_to_open_targets_that_do_not_resolve_to_a_local_file() {
        let root = TestDirectory::new("openable-rejected");
        let outside = TestDirectory::new("openable-rejected-outside");
        let document_path = root.markdown_document_path();
        root.write_file("docs/linked.md");
        let outside_path = outside.write_file("outside.pdf");
        let outside_target = pathdiff(outside_path.as_path(), document_path.parent().unwrap());

        for target in [
            "linked.md",
            "missing.pdf",
            "https://example.com/manual.pdf",
            "javascript:alert(1)",
            outside_target.as_str(),
        ] {
            assert_eq!(
                resolve_openable_local_file(
                    Some(document_path.as_path()),
                    Some(root.path.as_path()),
                    target,
                    false,
                ),
                Err(OpenMarkdownLinkTargetError::UnsupportedTarget),
                "target {target}"
            );
        }
    }

    #[test]
    fn rejects_unsupported_or_unsafe_targets() {
        assert_eq!(
            resolve_link_target(None, None, "javascript:alert(1)", false),
            ResolveMarkdownLinkTargetResult::UnsupportedTarget
        );
        assert_eq!(
            resolve_link_target(None, None, "mailto:test@example.com", false),
            ResolveMarkdownLinkTargetResult::UnsupportedTarget
        );
        assert_eq!(
            resolve_link_target(None, None, "#same-document", false),
            ResolveMarkdownLinkTargetResult::UnsupportedTarget
        );
    }

    #[cfg(windows)]
    #[test]
    fn resolves_file_urls_to_local_paths() {
        let root = TestDirectory::new("file-url");
        let target_path = root.write_file("notes with spaces.md");
        let target = format!(
            "file:///{}#heading",
            target_path
                .to_string_lossy()
                .replace('\\', "/")
                .replace(' ', "%20")
        );

        let result = resolve_link_target(None, Some(root.path.as_path()), target.as_str(), false);

        assert_eq!(
            local_markdown_path(result),
            folder_path_string(target_path.as_path())
        );
    }
}
