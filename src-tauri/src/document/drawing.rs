use std::{
    collections::HashSet,
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

use base64::{Engine, engine::general_purpose::STANDARD};
use image::{ImageFormat, ImageReader};
use serde::{Deserialize, Serialize};

use super::{MAX_MARKDOWN_FILE_SIZE_BYTES, fingerprint_bytes, is_supported_markdown_path};
use crate::{
    file_utils::{stage_file, write_file_atomically},
    revision_history::is_link,
};

const MIB: u64 = 1024 * 1024;
pub(crate) const LIMIT: u64 = 8 * MIB;
const MAX_DIMENSION: f64 = 1_000_000.0;

fn check(ok: bool) -> io::Result<()> {
    if ok {
        Ok(())
    } else {
        Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid or conflicting drawing",
        ))
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Scene {
    format: String,
    version: u32,
    owner: String,
    id: String,
    frames: Vec<Frame>,
    objects: Vec<Object>,
    assets: Vec<Asset>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Frame {
    id: String,
    title: String,
    bounds: [f64; 4],
    scale: f64,
    order: u32,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Object {
    id: String,
    bounds: [f64; 4],
    kind: String,
    color: String,
    fill: String,
    width: f64,
    style: String,
    text: String,
    variant: String,
    start: String,
    end: String,
    points: Vec<[f64; 2]>,
    target: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Asset {
    digest: String,
    mime: String,
    length: usize,
    data: String,
}

fn valid_id(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn bounds([x, y, w, h]: [f64; 4]) -> bool {
    [x, y, w, h].iter().all(|v| v.abs() <= MAX_DIMENSION) && w > 0. && h > 0.
}

fn color(s: &str) -> bool {
    s == "transparent"
        || (s.len() == 7 && s.starts_with('#') && s.bytes().skip(1).all(|v| v.is_ascii_hexdigit()))
}

fn asset_pixels(asset: &Asset) -> io::Result<u64> {
    let data = STANDARD.decode(&asset.data).map_err(io::Error::other)?;
    check(data.len() == asset.length && fingerprint_bytes(&data) == asset.digest)?;
    let format = image::guess_format(&data).map_err(io::Error::other)?;
    check(matches!(
        (format, asset.mime.as_str()),
        (ImageFormat::Png, "image/png")
            | (ImageFormat::Jpeg, "image/jpeg")
            | (ImageFormat::WebP, "image/webp")
    ))?;
    check(match format {
        ImageFormat::Png => !data.windows(4).any(|v| v == b"acTL"),
        ImageFormat::WebP => !data.windows(4).any(|v| v == b"ANIM"),
        _ => true,
    })?;
    let reader = || ImageReader::with_format(io::Cursor::new(&data), format);
    let (w, h) = reader().into_dimensions().map_err(io::Error::other)?;
    let pixels = u64::from(w) * u64::from(h);
    check((1..=4_000_000).contains(&pixels) && w <= 16384 && h <= 16384)?;
    let mut bounded = reader();
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(64 * MIB);
    bounded.limits(limits);
    bounded.decode().map_err(io::Error::other)?;
    Ok(pixels)
}

fn parse(data: &[u8], owner: &str) -> io::Result<Scene> {
    check(data.len() as u64 <= LIMIT)?;
    let scene: Scene = serde_json::from_slice(data)?;
    check(
        scene.format == "leafdown-drawing"
            && scene.version == 1
            && scene.owner == owner
            && valid_id(&scene.id)
            && scene.frames.len() <= 128
            && scene.objects.len() <= 2000,
    )?;
    let mut ids = HashSet::new();
    let mut assets = HashSet::new();
    let (mut bytes, mut pixels) = (0, 0);
    for asset in &scene.assets {
        check(asset.length <= 2 * 1024 * 1024 && assets.insert(&asset.digest))?;
        bytes += asset.length;
        check(bytes <= 4 * 1024 * 1024)?;
        pixels += asset_pixels(asset)?;
        check(pixels <= 16_000_000)?;
    }
    for f in &scene.frames {
        check(
            valid_id(&f.id)
                && ids.insert(&f.id)
                && bounds(f.bounds)
                && f.scale > 0.
                && f.scale <= 100.
                && f.title.len() <= 1024,
        )?;
    }
    let (mut points, mut count) = (0, scene.objects.len());
    for o in &scene.objects {
        points += o.points.len();
        if o.kind == "note" {
            count += o.text.lines().count();
        }
        check(
            valid_id(&o.id)
                && ids.insert(&o.id)
                && bounds(o.bounds)
                && count <= 2000
                && points <= 100000
                && o.points.iter().flatten().all(|n| n.abs() <= MAX_DIMENSION)
                && o.text.len() <= 65536
                && color(&o.color)
                && color(&o.fill)
                && o.width > 0.
                && o.width <= 64.
                && matches!(o.style.as_str(), "solid" | "dashed" | "none")
                && [&o.start, &o.end].iter().all(|v| {
                    matches!(
                        v.as_str(),
                        "none" | "arrow" | "triangle" | "circle" | "diamond"
                    )
                }),
        )?;
        check(match o.kind.as_str() {
            "image" => assets.contains(&o.target),
            "card" => {
                !o.target.is_empty()
                    && !o.target.starts_with('/')
                    && !o.target.contains([':', '\\', '\0'])
                    && is_supported_markdown_path(Path::new(&o.target))
            }
            _ => o.target.is_empty(),
        })?;
        check(match o.kind.as_str() {
            "pen" | "highlighter" => !o.points.is_empty() && o.variant.is_empty(),
            "connector" => {
                o.points.len() == 2 && matches!(o.variant.as_str(), "curve" | "elbow" | "straight")
            }
            "shape" => {
                o.points.is_empty()
                    && matches!(
                        o.variant.as_str(),
                        "rectangle" | "ellipse" | "diamond" | "triangle" | "rounded"
                    )
            }
            "note" | "card" | "image" => o.points.is_empty() && o.variant.is_empty(),
            _ => false,
        })?;
    }
    Ok(scene)
}

fn target(path: &Path) -> io::Result<PathBuf> {
    let path = match dunce::canonicalize(path) {
        Ok(p) => p,
        Err(e) if e.kind() == io::ErrorKind::NotFound && fs::symlink_metadata(path).is_err() => {
            dunce::canonicalize(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?
                .join(path.file_name().ok_or(io::ErrorKind::InvalidInput)?)
        }
        Err(e) => return Err(e),
    };
    check(is_supported_markdown_path(&path))?;
    Ok(path)
}

pub(crate) fn sibling(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".drawing.json");
    PathBuf::from(name)
}

fn owner(path: &Path) -> io::Result<&str> {
    path.file_name()
        .and_then(|v| v.to_str())
        .ok_or(io::ErrorKind::InvalidInput.into())
}

fn read(path: &Path, limit: u64) -> io::Result<Option<Vec<u8>>> {
    let meta = match fs::symlink_metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        result => result?,
    };
    check(meta.is_file() && !is_link(&meta) && meta.len() <= limit)?;
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    check(bytes.len() as u64 <= limit)?;
    Ok(Some(bytes))
}

pub(crate) fn verified(path: &Path) -> io::Result<Option<Vec<u8>>> {
    let path = target(path)?;
    let data = read(&sibling(&path), LIMIT)?;
    if let Some(bytes) = &data {
        parse(bytes, owner(&path)?)?;
    }
    Ok(data)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Drawing {
    scene: Option<serde_json::Value>,
    fingerprint: Option<String>,
    unavailable: bool,
}

pub(super) fn load(path: &Path) -> Option<Drawing> {
    match verified(path) {
        Ok(None) => None,
        Ok(Some(data)) => Some(Drawing {
            scene: serde_json::from_slice(&data).ok(),
            fingerprint: Some(fingerprint_bytes(&data)),
            unavailable: false,
        }),
        Err(_) => Some(Drawing {
            scene: None,
            fingerprint: None,
            unavailable: true,
        }),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Change {
    scene: Scene,
    expected: Option<String>,
    pub(crate) markdown: String,
    pub(crate) ink_only: bool,
    pub(crate) changed: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    path: PathBuf,
    before_text: Option<String>,
    before_drawing: Option<String>,
    text: String,
    drawing: String,
    checksum: String,
}

fn digest(data: &Option<Vec<u8>>) -> Option<String> {
    data.as_deref().map(fingerprint_bytes)
}

fn journal_path(root: &Path, path: &Path) -> PathBuf {
    root.join(format!(
        "{}.json",
        fingerprint_bytes(path.to_string_lossy().as_bytes())
    ))
}

impl Journal {
    fn hash(&self) -> io::Result<String> {
        Ok(fingerprint_bytes(&serde_json::to_vec(&(
            &self.path,
            &self.before_text,
            &self.before_drawing,
            &self.text,
            &self.drawing,
        ))?))
    }

    fn finish(
        &self,
        file: &Path,
        staged: Option<&mut crate::file_utils::StagingFile>,
    ) -> io::Result<()> {
        let path = &self.path;
        check(target(path)? == *path && self.hash()? == self.checksum)?;
        let companion = sibling(path);
        let drawing = STANDARD.decode(&self.drawing).map_err(io::Error::other)?;
        let text = STANDARD.decode(&self.text).map_err(io::Error::other)?;
        check(text.len() as u64 <= MAX_MARKDOWN_FILE_SIZE_BYTES)?;
        parse(&drawing, owner(path)?)?;
        let current = read(path, MAX_MARKDOWN_FILE_SIZE_BYTES)?;
        let existing = read(&companion, LIMIT)?;
        let ready = existing.as_deref() == Some(&drawing);
        let done = current.as_deref() == Some(&text);
        if !(ready && done) {
            check(digest(&current) == self.before_text)?;
            if !ready {
                check(digest(&existing) == self.before_drawing)?;
                if let Some(bytes) = &existing {
                    check(parse(bytes, owner(path)?)?.id == parse(&drawing, owner(path)?)?.id)?;
                }
                let mut next = stage_file(&companion, |f| f.write_all(&drawing))?;
                check(
                    read(&companion, LIMIT)? == existing
                        && read(path, MAX_MARKDOWN_FILE_SIZE_BYTES)? == current,
                )?;
                next.persist(&companion)?;
            }
            if !done {
                check(
                    read(path, MAX_MARKDOWN_FILE_SIZE_BYTES)? == current
                        && read(&companion, LIMIT)?.as_deref() == Some(&drawing),
                )?;
                if let Some(staged) = staged {
                    staged.persist(path)?;
                } else {
                    write_file_atomically(path, &text)?;
                }
            }
        }
        check(
            read(path, MAX_MARKDOWN_FILE_SIZE_BYTES)?.as_deref() == Some(&text)
                && read(&companion, LIMIT)?.as_deref() == Some(&drawing),
        )?;
        fs::remove_file(file)
    }
}

pub(crate) fn recover(root: &Path, path: &Path) -> io::Result<()> {
    let path = target(path)?;
    let file = journal_path(root, &path);
    if let Some(bytes) = read(&file, 24 * MIB)? {
        let journal: Journal = serde_json::from_slice(&bytes)?;
        check(journal.path == path)?;
        journal.finish(&file, None)?;
    }
    Ok(())
}

pub(crate) fn publish(
    root: &Path,
    path: &Path,
    change: Change,
    text: &[u8],
    staged: &mut crate::file_utils::StagingFile,
) -> io::Result<()> {
    let path = target(path)?;
    let current = read(&path, MAX_MARKDOWN_FILE_SIZE_BYTES)?;
    check(change.markdown.is_empty() || digest(&current).as_ref() == Some(&change.markdown))?;
    let existing = verified(&path)?;
    check(digest(&existing) == change.expected)?;
    if !change.changed {
        check(existing.is_some())?;
        return staged.persist(&path);
    }
    let mut scene = change.scene;
    scene.owner = owner(&path)?.to_owned();
    let bytes = serde_json::to_vec(&scene)?;
    parse(&bytes, &scene.owner)?;
    if let Some(existing) = &existing {
        check(parse(existing, &scene.owner)?.id == scene.id)?;
    }
    check(!change.ink_only || current.as_deref() == Some(text))?;
    fs::create_dir_all(root)?;
    let file = journal_path(root, &path);
    check(read(&file, 24 * MIB)?.is_none())?;
    let mut journal = Journal {
        path,
        before_text: digest(&current),
        before_drawing: digest(&existing),
        text: STANDARD.encode(text),
        drawing: STANDARD.encode(bytes),
        checksum: String::new(),
    };
    journal.checksum = journal.hash()?;
    write_file_atomically(&file, &serde_json::to_vec(&journal)?)?;
    journal.finish(&file, Some(staged))
}

#[tauri::command]
pub(crate) async fn validate_drawing_image(data: String) -> Result<Asset, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let invalid = || "invalidDrawingImage".to_owned();
        if data.len() > 3 * 1024 * 1024 {
            return Err(invalid());
        }
        let bytes = STANDARD.decode(&data).map_err(|_| invalid())?;
        if bytes.len() > 2 * 1024 * 1024 {
            return Err(invalid());
        }
        let format = image::guess_format(&bytes).map_err(|_| invalid())?;
        let asset = Asset {
            length: bytes.len(),
            digest: fingerprint_bytes(&bytes),
            mime: format.to_mime_type().to_owned(),
            data,
        };
        asset_pixels(&asset).map_err(|_| invalid())?;
        Ok(asset)
    })
    .await
    .map_err(|_| "invalidDrawingImage".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_utils::TestDirectory;

    const DATA:&[u8]=br#"{"format":"leafdown-drawing","version":1,"id":"s","owner":"a.md","frames":[],"objects":[],"assets":[]}"#;
    #[test]
    fn recovery_recognizes_each_boundary_and_refuses_an_external_version() {
        for step in 0..4 {
            let dir = TestDirectory::new("drawing-recovery");
            let path = target(&dir.write_file_with_content("a.md", b"old")).unwrap();
            let mut journal = Journal {
                path: path.clone(),
                before_text: Some(fingerprint_bytes(b"old")),
                before_drawing: None,
                text: STANDARD.encode(b"new"),
                drawing: STANDARD.encode(DATA),
                checksum: String::new(),
            };
            journal.checksum = journal.hash().unwrap();
            let file = journal_path(&dir.path, &path);
            fs::write(&file, serde_json::to_vec(&journal).unwrap()).unwrap();
            if step > 0 {
                fs::write(sibling(&path), DATA).unwrap();
            }
            if step == 2 {
                fs::write(&path, b"new").unwrap();
            }
            if step == 3 {
                fs::write(&path, b"other").unwrap();
                assert!(recover(&dir.path, &path).is_err());
                assert_eq!(fs::read(&path).unwrap(), b"other");
                assert!(file.exists());
                continue;
            }
            recover(&dir.path, &path).unwrap();
            assert_eq!(verified(&path).unwrap().unwrap(), DATA);
            assert_eq!(fs::read(&path).unwrap(), b"new");
            assert!(!file.exists());
        }
    }
    #[test]
    fn rejects_mismatched_unsupported_invalid_or_oversized_data() {
        assert!(parse(DATA, "b.md").is_err());
        for field in ["version", "objects", "assets", "frames", "unknown"] {
            let mut value: serde_json::Value = serde_json::from_slice(DATA).unwrap();
            value[field] = serde_json::json!(2);
            assert!(parse(&serde_json::to_vec(&value).unwrap(), "a.md").is_err());
        }
        assert!(parse(&vec![0; LIMIT as usize + 1], "a.md").is_err());
    }
}
