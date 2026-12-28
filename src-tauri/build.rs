use std::{env, fs, path::PathBuf};

#[cfg(windows)]
#[path = "src/sha256.rs"]
mod sha256;

const MARKDOWN_FILE_EXTENSIONS_PATH: &str = "markdown-file-extensions.json";
const NSIS_MARKDOWN_FILE_EXTENSIONS_PATH: &str = "gen/windows/markdown-file-extensions.nsh";
const WIX_MARKDOWN_FILE_EXTENSIONS_PATH: &str = "gen/windows/markdown-file-extensions.wxi";

fn main() {
    // Direct Cargo builds skip Tauri's Vite hooks, but still copy the installer resources.
    if ["../licenses/npm.txt", "../licenses/cargo.txt"]
        .iter()
        .any(|path| !std::path::Path::new(path).is_file())
    {
        let status = std::process::Command::new("node")
            .current_dir("..")
            .args(["--import", "tsx", "scripts/licenses/generate.ts"])
            .status()
            .expect("Install Node and run pnpm install before building Leafdown");
        assert!(status.success(), "Dependency notice generation failed");
    }
    let extensions = read_markdown_file_extensions();

    generate_markdown_file_extensions(&extensions);
    generate_installer_markdown_file_extensions(&extensions);
    #[cfg(windows)]
    embed_browser_build();
    #[cfg(windows)]
    bundle_lancert();
    tauri_build::build()
}

#[cfg(windows)]
fn bundle_lancert() {
    use std::process::Command;

    use sha2::{Digest, Sha256};

    const ZIP: &str = "lancert_0.7.0_windows_amd64.zip";
    const ARCHIVE_HASH: &str = "cc446481a779fdd325f73b5eaa80fd3741006c7d69f83a595462e659d95f56c8";
    const EXE_HASH: &str = "7694da36a11ac3eccc3c20102f8951885ce1c1eff07d44242728a77a1df2b4a7";
    println!("cargo:rustc-env=LANCERT_SHA256={EXE_HASH}");
    println!("cargo:rerun-if-env-changed=LEAFDOWN_LANCERT_ARCHIVE");
    let hash = |bytes: &[u8]| sha256::hex(Sha256::digest(bytes));
    let directory = PathBuf::from("windows/lancert");
    let exe = directory.join("lancert.exe");
    let archive = if let Some(path) = env::var_os("LEAFDOWN_LANCERT_ARCHIVE") {
        let path = PathBuf::from(path);
        println!("cargo:rerun-if-changed={}", path.display());
        path
    } else {
        if env::var("PROFILE").as_deref() != Ok("release")
            || fs::read(&exe).is_ok_and(|bytes| hash(&bytes) == EXE_HASH)
        {
            return;
        }
        let path = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo build output")).join(ZIP);
        let url = format!("https://github.com/lucor/lancert-cli/releases/download/v0.7.0/{ZIP}");
        assert!(
            Command::new("curl.exe")
                .args([
                    "--fail",
                    "--location",
                    "--silent",
                    "--show-error",
                    "--proto",
                    "=https",
                    "--output"
                ])
                .arg(&path)
                .arg(url)
                .status()
                .is_ok_and(|s| s.success()),
            "Cannot download Lancert. Set LEAFDOWN_LANCERT_ARCHIVE for offline packaging."
        );
        path
    };
    assert_eq!(
        hash(&fs::read(&archive).expect("Lancert archive")),
        ARCHIVE_HASH
    );
    if !fs::read(&exe).is_ok_and(|bytes| hash(&bytes) == EXE_HASH) {
        assert!(
            Command::new("tar.exe")
                .arg("-xf")
                .arg(archive)
                .arg("-C")
                .arg(directory)
                .arg("lancert.exe")
                .status()
                .is_ok_and(|s| s.success()),
            "Cannot extract Lancert"
        );
    }
    assert_eq!(hash(&fs::read(&exe).expect("Lancert helper")), EXE_HASH);
}

#[cfg(windows)]
fn embed_browser_build() {
    let directory = PathBuf::from("../dist-browser");
    let output =
        PathBuf::from(env::var_os("OUT_DIR").expect("Cargo build output")).join("browser.rs");
    println!("cargo:rerun-if-changed=../dist-browser");
    let mut files = Vec::new();
    if directory.join("index.html").is_file() {
        let mut pending = vec![directory.clone()];
        while let Some(folder) = pending.pop() {
            for entry in fs::read_dir(folder).expect("browser output must be readable") {
                let entry = entry.expect("browser asset");
                let kind = entry.file_type().expect("browser asset type");
                let path = entry.path();
                if kind.is_dir() {
                    pending.push(path);
                } else if kind.is_file() {
                    let name = path
                        .strip_prefix(&directory)
                        .expect("browser path")
                        .to_string_lossy()
                        .replace('\\', "/");
                    if !matches!(name.as_str(), "index.html" | "sw.js")
                        && !name.starts_with("assets/")
                    {
                        continue;
                    }
                    let absolute = path.canonicalize().expect("browser asset path");
                    let route = format!("/{name}");
                    files.push(format!("{route:?} => Some(include_bytes!({absolute:?})),"));
                }
            }
        }
    }
    files.sort();
    let source = if files.is_empty() {
        "fn bundled(_: &str) -> Option<&'static [u8]> { None }".to_string()
    } else {
        let body = files.join("\n");
        format!(
            "fn bundled(path: &str) -> Option<&'static [u8]> {{ match path {{ {body} _ => None }} }}"
        )
    };
    fs::write(output, source).expect("browser asset table");
}

fn read_markdown_file_extensions() -> Vec<String> {
    println!("cargo:rerun-if-changed={MARKDOWN_FILE_EXTENSIONS_PATH}");

    let source = fs::read_to_string(MARKDOWN_FILE_EXTENSIONS_PATH)
        .expect("the Markdown file extension registry should be readable");
    let extensions: Vec<String> = serde_json::from_str(source.as_str())
        .expect("the Markdown file extension registry should be a JSON array of strings");

    assert!(
        !extensions.is_empty(),
        "the Markdown file extension registry should not be empty"
    );
    for (index, extension) in extensions.iter().enumerate() {
        assert!(
            !extension.is_empty()
                && extension
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit()),
            "Markdown file extension {extension:?} should be lowercase ASCII without a leading dot"
        );
        assert!(
            !extensions[..index].contains(extension),
            "Markdown file extension {extension:?} should be listed once"
        );
    }

    extensions
}

fn generate_markdown_file_extensions(extensions: &[String]) {
    let output_path = PathBuf::from(env::var("OUT_DIR").expect("Cargo should set OUT_DIR"))
        .join("markdown_file_extensions.rs");
    fs::write(
        output_path,
        format!(
            "pub(crate) const MARKDOWN_FILE_EXTENSIONS: [&str; {}] = {extensions:?};\n",
            extensions.len()
        ),
    )
    .expect("the generated Markdown file extension registry should be written");
}

/// The Windows installer hook and WiX fragment include these lists, so file associations come from
/// the same registry. The bundler reads them from fixed paths after Cargo builds the binary.
fn generate_installer_markdown_file_extensions(extensions: &[String]) {
    let nsis_registrations: String = extensions
        .iter()
        .map(|extension| format!("  !insertmacro ${{MACRO}} \"{extension}\"\n"))
        .collect();

    write_generated_file(
        NSIS_MARKDOWN_FILE_EXTENSIONS_PATH,
        format!(
            "!macro LEAFDOWN_FOR_EACH_MARKDOWN_FILE_EXTENSION MACRO\n{nsis_registrations}!macroend\n"
        ),
    );
    write_generated_file(
        WIX_MARKDOWN_FILE_EXTENSIONS_PATH,
        format!(
            "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<Include>\n    <?define MarkdownFileExtensions = \"{}\" ?>\n</Include>\n",
            extensions.join(";")
        ),
    );
}

fn write_generated_file(path: &str, contents: String) {
    println!("cargo:rerun-if-changed={path}");

    if fs::read_to_string(path).is_ok_and(|existing| existing == contents) {
        return;
    }

    if let Some(parent) = PathBuf::from(path).parent() {
        fs::create_dir_all(parent).expect("the generated installer directory should be created");
    }
    fs::write(path, contents).expect("the generated installer extension list should be written");
}
