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
pub(crate) struct Scene {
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
    #[serde(skip_serializing_if = "Option::is_none")]
    background: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    locked: Option<bool>,
    id: String,
    title: String,
    bounds: [f64; 4],
    scale: f64,
    order: u32,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Binding {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    position: Option<[f64; 2]>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Label {
    color: String,
    family: String,
    size: f64,
    weight: String,
    italic: bool,
    align: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    vertical: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    horizontal: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    distance: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bounds: Option<[f64; 4]>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Run {
    text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    bold: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    italic: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    underline: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    strike: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<bool>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct NoteBlock {
    kind: String,
    depth: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    checked: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    collapsed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    language: Option<String>,
    runs: Vec<Run>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct NoteAppearance {
    radius: f64,
    border: f64,
    style: String,
    shadow: String,
    scale: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    collapsed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    height: Option<f64>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Object {
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<NoteAppearance>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rotation: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    locked: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rough: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    from: Option<Binding>,
    #[serde(skip_serializing_if = "Option::is_none")]
    to: Option<Binding>,
    #[serde(skip_serializing_if = "Option::is_none")]
    label: Option<Label>,
    #[serde(skip_serializing_if = "Option::is_none")]
    blocks: Option<Vec<NoteBlock>>,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pressures: Option<Vec<f64>>,
    target: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Asset {
    #[serde(skip_serializing_if = "Option::is_none")]
    pixels: Option<u64>,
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
    check(asset.pixels.is_none_or(|declared| declared == pixels))?;
    Ok(pixels)
}

fn validate_details(o: &Object, targets: &HashSet<&str>) -> io::Result<()> {
    check(
        o.rotation
            .is_none_or(|r| r.is_finite() && r.abs() <= MAX_DIMENSION)
            && (o.rough.is_none() || matches!(o.kind.as_str(), "connector" | "shape")),
    )?;
    for binding in [&o.from, &o.to].into_iter().flatten() {
        check(
            o.kind == "connector"
                && targets.contains(binding.id.as_str())
                && binding
                    .position
                    .is_none_or(|p| p.iter().all(|n| n.abs() <= MAX_DIMENSION)),
        )?;
    }
    if let Some(l) = &o.label {
        let alignment = |s: &str| matches!(s, "center" | "left" | "right");
        check(
            matches!(o.kind.as_str(), "shape" | "connector")
                && color(&l.color)
                && matches!(
                    l.family.as_str(),
                    "Inter" | "BebasNeue" | "Kalam" | "Lora" | "OrelegaOne" | "Poppins" | "Satoshi"
                )
                && l.size > 0.
                && l.size <= 1000.
                && matches!(l.weight.as_str(), "300" | "400" | "500" | "600" | "700")
                && alignment(&l.align)
                && l.horizontal.as_deref().is_none_or(alignment)
                && l.vertical
                    .as_deref()
                    .is_none_or(|v| matches!(v, "top" | "center" | "bottom"))
                && l.distance.is_none_or(|v| v.abs() <= MAX_DIMENSION)
                && l.bounds.is_none_or(bounds),
        )?;
    }
    if let Some(note) = &o.note {
        check(
            o.kind == "note"
                && (0.0..=64.0).contains(&note.radius)
                && (0.0..=64.0).contains(&note.border)
                && matches!(note.style.as_str(), "solid" | "dashed" | "none")
                && matches!(
                    note.shadow.as_str(),
                    "" | "box" | "sticker" | "paper" | "float" | "film"
                )
                && note.scale > 0.0
                && note.scale <= 100.0
                && note
                    .height
                    .is_none_or(|n| (0.0..=MAX_DIMENSION).contains(&n)),
        )?;
    }
    if let Some(blocks) = &o.blocks {
        check(o.kind == "note" && blocks.len() <= 2000)?;
        let mut depth = 0;
        let mut bytes = 0;
        for block in blocks {
            check(
                block.depth <= depth
                    && block.depth <= 32
                    && matches!(
                        block.kind.as_str(),
                        "text"
                            | "quote"
                            | "h1"
                            | "h2"
                            | "h3"
                            | "h4"
                            | "h5"
                            | "h6"
                            | "bulleted"
                            | "numbered"
                            | "toggle"
                            | "todo"
                            | "code"
                    )
                    && block.language.as_ref().is_none_or(|s| {
                        s.len() <= 64
                            && s.bytes().all(|b| {
                                b.is_ascii_alphanumeric()
                                    || matches!(b, b'_' | b'-' | b'+' | b'#' | b'.')
                            })
                    }),
            )?;
            depth = block.depth + 1;
            for run in &block.runs {
                check(!run.text.is_empty())?;
                bytes += run.text.len();
            }
        }
        check(bytes <= 65536)?;
    }
    Ok(())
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
            f.background.as_deref().is_none_or(color)
                && valid_id(&f.id)
                && ids.insert(&f.id)
                && bounds(f.bounds)
                && f.scale > 0.
                && f.scale <= 100.
                && f.title.len() <= 1024,
        )?;
    }
    let targets: HashSet<_> = scene
        .objects
        .iter()
        .filter(|o| o.kind != "connector")
        .map(|o| o.id.as_str())
        .collect();
    let (mut points, mut count) = (0, scene.objects.len());
    for o in &scene.objects {
        validate_details(o, &targets)?;
        points += o.points.len();
        if o.kind == "note" {
            count += o
                .text
                .lines()
                .count()
                .max(o.blocks.as_ref().map_or(0, Vec::len));
        }
        check(
            valid_id(&o.id)
                && ids.insert(&o.id)
                && bounds(o.bounds)
                && count <= 2000
                && points <= 100000
                && o.pressures.as_ref().is_none_or(|samples| {
                    matches!(o.kind.as_str(), "pen" | "highlighter")
                        && samples.len() == o.points.len()
                        && samples.iter().all(|p| (0.0..=1.0).contains(p))
                })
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

pub(super) fn target(path: &Path) -> io::Result<PathBuf> {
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

pub(crate) struct IndependentPair {
    pub(crate) text: Vec<u8>,
    pub(crate) drawing: Vec<u8>,
}

pub(crate) fn independent_pair(
    path: &Path,
    destination: &Path,
) -> io::Result<Option<IndependentPair>> {
    transfer_pair(path, destination, true)
}

pub(crate) fn moved_bytes(path: &Path, destination: &Path, bytes: &[u8]) -> io::Result<Vec<u8>> {
    let mut scene = parse(bytes, owner(path)?)?;
    if owner(path)? == owner(destination)? {
        return Ok(bytes.to_vec());
    }
    scene.owner = owner(destination)?.to_owned();
    let data = serde_json::to_vec(&scene)?;
    parse(&data, &scene.owner)?;
    Ok(data)
}

pub(crate) fn transfer_pair(
    path: &Path,
    destination: &Path,
    independent: bool,
) -> io::Result<Option<IndependentPair>> {
    let path = target(path)?;
    let Some(bytes) = read(&sibling(&path), LIMIT)? else {
        return Ok(None);
    };
    let mut scene = parse(&bytes, owner(&path)?)?;
    let text = read(&path, MAX_MARKDOWN_FILE_SIZE_BYTES)?.ok_or(io::ErrorKind::NotFound)?;
    check(read(&sibling(&path), LIMIT)?.as_ref() == Some(&bytes))?;
    let next = target(destination)?;
    if independent {
        scene.id = uuid::Uuid::new_v4().to_string();
    } else if owner(&path)? == owner(&next)? {
        return Ok(Some(IndependentPair {
            text,
            drawing: bytes,
        }));
    }
    scene.owner = owner(&next)?.to_owned();
    let drawing = serde_json::to_vec(&scene)?;
    parse(&drawing, &scene.owner)?;
    Ok(Some(IndependentPair { text, drawing }))
}

pub(crate) fn publish_copy(
    root: &Path,
    destination: &Path,
    pair: &IndependentPair,
    confirmed: Option<&str>,
) -> io::Result<()> {
    let path = target(destination)?;
    check(
        digest(&read(&path, MAX_MARKDOWN_FILE_SIZE_BYTES)?).as_deref() == confirmed
            && read(&sibling(&path), LIMIT)?.is_none(),
    )?;
    parse(&pair.drawing, owner(&path)?)?;
    let mut staged = stage_file(&path, |file| file.write_all(&pair.text))?;
    Journal {
        new_lineage: confirmed.is_some(),
        path,
        before_text: confirmed.map(str::to_owned),
        before_drawing: None,
        text: STANDARD.encode(&pair.text),
        drawing: STANDARD.encode(&pair.drawing),
        checksum: String::new(),
    }
    .start(root, &mut staged)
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

pub(crate) fn snapshot_valid(text: &str) -> bool {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(text) else {
        return false;
    };
    let data = &value["drawing"];
    if !value["markdown"].is_string() || !data["unavailable"].is_boolean() {
        return false;
    }
    if data["unavailable"] == true {
        return data["scene"].is_null();
    }
    let scene = &data["scene"];
    let Some(name) = scene["owner"].as_str() else {
        return false;
    };
    serde_json::to_vec(scene).is_ok_and(|bytes| parse(&bytes, name).is_ok())
}

pub(crate) fn same_text(path: &Path, bytes: &[u8]) -> bool {
    matches!(read(path, MAX_MARKDOWN_FILE_SIZE_BYTES), Ok(Some(current)) if current == bytes)
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Rename {
    from: PathBuf,
    to: PathBuf,
    text: String,
    original: String,
    drawing: String,
    case_only: bool,
    checksum: String,
}

impl Rename {
    fn hash(&self) -> io::Result<String> {
        Ok(fingerprint_bytes(&serde_json::to_vec(&(
            &self.from,
            &self.to,
            &self.text,
            &self.original,
            &self.drawing,
            self.case_only,
        ))?))
    }

    fn finish(&self, file: &Path) -> io::Result<()> {
        check(
            self.hash()? == self.checksum
                && self.from != self.to
                && self.from.parent() == self.to.parent()
                && is_supported_markdown_path(&self.from)
                && is_supported_markdown_path(&self.to),
        )?;
        let before = sibling(&self.from);
        let after = sibling(&self.to);
        let bytes = STANDARD.decode(&self.drawing).map_err(io::Error::other)?;
        let scene = parse(&bytes, owner(&self.to)?)?;
        let original = read(&before, LIMIT)?;
        let copy = read(&after, LIMIT)?;
        let source = read(&self.from, MAX_MARKDOWN_FILE_SIZE_BYTES)?;
        let destination = read(&self.to, MAX_MARKDOWN_FILE_SIZE_BYTES)?;
        let matches_text = |data: &Option<Vec<u8>>| digest(data).as_ref() == Some(&self.text);
        let matches_drawing =
            |data: &Option<Vec<u8>>| digest(data).as_ref() == Some(&self.original);
        if self.case_only {
            check(
                matches_text(&source)
                    && source == destination
                    && original == copy
                    && dunce::canonicalize(&self.from)? == dunce::canonicalize(&self.to)?
                    && dunce::canonicalize(&before)? == dunce::canonicalize(&after)?,
            )?;
            if copy.as_ref() != Some(&bytes) {
                check(matches_drawing(&original))?;
                let mut staged = stage_file(&after, |file| file.write_all(&bytes))?;
                check(read(&before, LIMIT)? == original)?;
                staged.persist(&after)?;
            }
            if dunce::canonicalize(&self.from)? != self.to {
                fs::rename(&self.from, &self.to)?;
            }
            if dunce::canonicalize(&before)? != after {
                fs::rename(&before, &after)?;
            }
        } else {
            check(
                source.as_ref().is_none_or(|_| matches_text(&source))
                    && destination
                        .as_ref()
                        .is_none_or(|_| matches_text(&destination))
                    && original.as_ref().is_none_or(|_| matches_drawing(&original))
                    && copy.as_ref().is_none_or(|v| v == &bytes),
            )?;
            if destination.is_none() {
                check(matches_text(&source) && matches_drawing(&original))?;
                check(
                    parse(
                        original.as_deref().ok_or(io::ErrorKind::InvalidData)?,
                        owner(&self.from)?,
                    )?
                    .id == scene.id,
                )?;
                if copy.is_none() {
                    let staged = stage_file(&after, |f| f.write_all(&bytes))?;
                    fs::hard_link(staged.path(), &after)?;
                }
                check(
                    read(&after, LIMIT)?.as_ref() == Some(&bytes)
                        && read(&self.from, MAX_MARKDOWN_FILE_SIZE_BYTES)? == source,
                )?;
                fs::hard_link(&self.from, &self.to)?;
            }
            check(
                matches_text(&read(&self.to, MAX_MARKDOWN_FILE_SIZE_BYTES)?)
                    && read(&after, LIMIT)?.as_ref() == Some(&bytes),
            )?;
            if source.is_some() {
                check(
                    crate::revision_history::same_file(&self.from, &self.to)?
                        && matches_drawing(&original)
                        && read(&self.from, MAX_MARKDOWN_FILE_SIZE_BYTES)? == source,
                )?;
                fs::remove_file(&self.from)?;
            }
            if original.is_some() {
                check(read(&before, LIMIT)? == original)?;
                fs::remove_file(before)?;
            }
        }
        check(
            matches_text(&read(&self.to, MAX_MARKDOWN_FILE_SIZE_BYTES)?)
                && verified(&self.to)?.as_ref() == Some(&bytes),
        )?;
        fs::remove_file(file)
    }
}

fn rename_file(root: &Path, path: &Path) -> io::Result<PathBuf> {
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    Ok(journal_path(root, parent).with_extension("rename"))
}

fn recover_rename(root: &Path, path: &Path) -> io::Result<()> {
    let file = rename_file(root, path)?;
    if let Some(bytes) = read(&file, 12 * MIB)? {
        let pending: Rename = serde_json::from_slice(&bytes)?;
        if pending.from == path || pending.to == path {
            pending.finish(&file)?;
        }
    }
    Ok(())
}

pub(crate) fn rename_document(
    path: &Path,
    destination: &Path,
    root: Option<&Path>,
) -> io::Result<Option<[String; 2]>> {
    let from = target(path)?;
    let to = from.with_file_name(destination.file_name().ok_or(io::ErrorKind::InvalidInput)?);
    let case_only = to.try_exists()? && dunce::canonicalize(&to)? == from;
    check(case_only || read(&sibling(&to), LIMIT)?.is_none())?;
    let Some(before) = verified(&from)? else {
        if case_only {
            check(read(&sibling(&to), LIMIT)?.is_none())?;
        }
        return fs::rename(path, destination).map(|()| None);
    };
    let root = root.ok_or(io::ErrorKind::NotFound)?;
    let file = rename_file(root, &from)?;
    check(
        !file.try_exists()?
            && !journal_path(root, &from).try_exists()?
            && !journal_path(root, &to).try_exists()?,
    )?;
    let mut scene = parse(&before, owner(&from)?)?;
    scene.owner = owner(&to)?.to_owned();
    let data = serde_json::to_vec(&scene)?;
    parse(&data, &scene.owner)?;
    let mut journal = Rename {
        text: digest(&read(&from, MAX_MARKDOWN_FILE_SIZE_BYTES)?).ok_or(io::ErrorKind::NotFound)?,
        from,
        to,
        case_only,
        original: fingerprint_bytes(&before),
        drawing: STANDARD.encode(&data),
        checksum: String::new(),
    };
    journal.checksum = journal.hash()?;
    fs::create_dir_all(root)?;
    write_file_atomically(&file, &serde_json::to_vec(&journal)?)?;
    journal.finish(&file)?;
    Ok(Some([journal.original, fingerprint_bytes(&data)]))
}

pub(crate) fn version(path: &Path) -> String {
    match verified(path) {
        Ok(data) => digest(&data).unwrap_or_default(),
        Err(_) => "unavailable".to_owned(),
    }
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

impl Change {
    pub(super) fn independent(mut scene: Scene) -> Self {
        scene.id = uuid::Uuid::new_v4().to_string();
        Self {
            scene,
            expected: None,
            markdown: String::new(),
            ink_only: false,
            changed: true,
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    new_lineage: bool,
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
    fn start(mut self, root: &Path, staged: &mut crate::file_utils::StagingFile) -> io::Result<()> {
        fs::create_dir_all(root)?;
        let file = journal_path(root, &self.path);
        check(read(&file, 24 * MIB)?.is_none())?;
        self.checksum = self.hash()?;
        write_file_atomically(&file, &serde_json::to_vec(&self)?)?;
        self.finish(&file, Some(staged), |_, _, _| {}).map(|_| ())
    }

    fn hash(&self) -> io::Result<String> {
        let fields = (
            &self.path,
            &self.before_text,
            &self.before_drawing,
            &self.text,
            &self.drawing,
        );
        // Keep the original checksum for pre-existing save journals.
        let bytes = if self.new_lineage {
            serde_json::to_vec(&(fields, self.new_lineage))?
        } else {
            serde_json::to_vec(&fields)?
        };
        Ok(fingerprint_bytes(&bytes))
    }

    fn finish(
        &self,
        file: &Path,
        staged: Option<&mut crate::file_utils::StagingFile>,
        before_replay: impl FnOnce(&Path, &Path, &str),
    ) -> io::Result<Option<PathBuf>> {
        let quarantine = || {
            let rejected = file.with_extension(format!("{}.rejected", uuid::Uuid::new_v4()));
            fs::rename(file, &rejected)?;
            Ok(Some(rejected))
        };
        let path = &self.path;
        check(target(path)? == *path && self.hash()? == self.checksum)?;
        let companion = sibling(path);
        let drawing = STANDARD.decode(&self.drawing).map_err(io::Error::other)?;
        let text = STANDARD.decode(&self.text).map_err(io::Error::other)?;
        if text.len() as u64 > MAX_MARKDOWN_FILE_SIZE_BYTES {
            // Older writers could journal an oversized edit before validating it.
            check(
                staged.is_none()
                    && digest(&read(path, MAX_MARKDOWN_FILE_SIZE_BYTES)?) == self.before_text
                    && digest(&read(&companion, LIMIT)?) == self.before_drawing,
            )?;
            return quarantine();
        }
        parse(&drawing, owner(path)?)?;
        let current = read(path, MAX_MARKDOWN_FILE_SIZE_BYTES)?;
        let existing = read(&companion, LIMIT)?;
        let ready = existing.as_deref() == Some(&drawing);
        // Replacing identical prose must still give a copied drawing a new file identity.
        let done = current.as_deref() == Some(&text)
            && !(self.new_lineage && digest(&current) == self.before_text);
        if !(ready && done) {
            let original_text = digest(&current) == self.before_text;
            let original_pair =
                original_text && (ready || digest(&existing) == self.before_drawing);
            // No published file distinguishes an interrupted first save from a deleted pair.
            if staged.is_none() && (!original_pair || (current.is_none() && existing.is_none())) {
                return quarantine();
            }
            check(original_pair)?;
            if !ready {
                if let Some(bytes) = &existing {
                    check(parse(bytes, owner(path)?)?.id == parse(&drawing, owner(path)?)?.id)?;
                }
                let mut next = stage_file(&companion, |f| f.write_all(&drawing))?;
                check(
                    read(&companion, LIMIT)? == existing
                        && read(path, MAX_MARKDOWN_FILE_SIZE_BYTES)? == current,
                )?;
                next.publish(&companion, existing.is_some())?;
            }
            if !done {
                check(
                    read(path, MAX_MARKDOWN_FILE_SIZE_BYTES)? == current
                        && read(&companion, LIMIT)?.as_deref() == Some(&drawing),
                )?;
                if let Some(staged) = staged {
                    staged.publish(path, current.is_some())?;
                } else {
                    let mut next = stage_file(path, |f| f.write_all(&text))?;
                    if !self.new_lineage {
                        before_replay(path, next.path(), &fingerprint_bytes(&text));
                    }
                    check(
                        read(path, MAX_MARKDOWN_FILE_SIZE_BYTES)? == current
                            && read(&companion, LIMIT)?.as_deref() == Some(&drawing),
                    )?;
                    next.publish(path, current.is_some())?;
                }
            }
        }
        check(
            read(path, MAX_MARKDOWN_FILE_SIZE_BYTES)?.as_deref() == Some(&text)
                && read(&companion, LIMIT)?.as_deref() == Some(&drawing),
        )?;
        fs::remove_file(file)?;
        Ok(None)
    }
}

#[cfg(test)]
fn recover(root: &Path, path: &Path) -> io::Result<Option<PathBuf>> {
    recover_with_history(root, path, |_, _, _| {})
}

pub(crate) fn recover_with_history(
    root: &Path,
    path: &Path,
    before_replay: impl FnOnce(&Path, &Path, &str),
) -> io::Result<Option<PathBuf>> {
    if dunce::canonicalize(path).is_ok_and(|p| !is_supported_markdown_path(&p)) {
        return Ok(None);
    }
    let path = target(path)?;
    recover_rename(root, &path)?;
    let file = journal_path(root, &path);
    if let Some(bytes) = read(&file, 24 * MIB)? {
        let journal: Journal = serde_json::from_slice(&bytes)?;
        check(journal.path == path)?;
        return journal.finish(&file, None, before_replay);
    }
    Ok(None)
}

pub(crate) fn publish(
    root: &Path,
    path: &Path,
    change: Change,
    text: &[u8],
    staged: &mut crate::file_utils::StagingFile,
) -> io::Result<()> {
    check(text.len() as u64 <= MAX_MARKDOWN_FILE_SIZE_BYTES)?;
    let path = target(path)?;
    let current = read(&path, MAX_MARKDOWN_FILE_SIZE_BYTES)?;
    check(change.markdown.is_empty() || digest(&current).as_ref() == Some(&change.markdown))?;
    let existing = verified(&path)?;
    check(digest(&existing) == change.expected)?;
    if !change.changed {
        check(existing.is_some())?;
        if current.as_deref() == Some(text) {
            return Ok(());
        }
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
    Journal {
        new_lineage: false,
        path,
        before_text: digest(&current),
        before_drawing: digest(&existing),
        text: STANDARD.encode(text),
        drawing: STANDARD.encode(bytes),
        checksum: String::new(),
    }
    .start(root, staged)
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum DrawingError {
    InvalidImage,
    Changed,
    TrashFailed,
    Unavailable,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Recovery {
    path: PathBuf,
    owner: String,
    previous_owner: String,
    fingerprint: String,
    drawing: Option<Drawing>,
}

fn recover_companion(
    path: &Path,
    markdown: &str,
    ids: &[String],
    confirmed: Option<&str>,
) -> io::Result<Recovery> {
    let path = target(path)?;
    let file = sibling(&path);
    let bytes = read(&file, LIMIT)?.ok_or(io::ErrorKind::NotFound)?;
    let fingerprint = fingerprint_bytes(&bytes);
    let current = read(&path, MAX_MARKDOWN_FILE_SIZE_BYTES)?.ok_or(io::ErrorKind::NotFound)?;
    check(fingerprint_bytes(&current) == markdown)?;
    let mut scene: Scene = serde_json::from_slice(&bytes)?;
    let previous_owner = scene.owner.clone();
    let owner = owner(&path)?.to_owned();
    check(
        !previous_owner.is_empty()
            && !previous_owner.contains(['/', '\\', ':'])
            && is_supported_markdown_path(Path::new(&previous_owner)),
    )?;
    parse(&bytes, &previous_owner)?;
    check(
        ids.len() <= 128
            && ids
                .iter()
                .all(|id| scene.frames.iter().any(|frame| frame.id == *id)),
    )?;
    if let Some(expected) = confirmed {
        check(expected == fingerprint && owner != previous_owner)?;
        scene.owner = owner.clone();
        let next = serde_json::to_vec(&scene)?;
        parse(&next, &owner)?;
        let mut staged = stage_file(&file, |out| out.write_all(&next))?;
        check(read(&file, LIMIT)?.as_ref() == Some(&bytes) && same_text(&path, &current))?;
        staged.persist(&file)?;
        check(verified(&path)?.as_ref() == Some(&next))?;
    }
    let drawing = if confirmed.is_some() || owner == previous_owner {
        load(&path)
    } else {
        None
    };
    Ok(Recovery {
        path: file,
        owner,
        previous_owner,
        fingerprint,
        drawing,
    })
}

#[tauri::command]
pub(crate) async fn recover_document_drawing(
    history: tauri::State<'_, crate::revision_history::History>,
    path: String,
    markdown: String,
    ids: Vec<String>,
    confirmed: Option<String>,
) -> Result<Recovery, DrawingError> {
    let history = history.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&path);
        history
            .recover_pair(path)
            .map_err(|_| DrawingError::Changed)?;
        history.observe_read(
            path,
            || {
                #[cfg(windows)]
                let _guard = crate::mutation::acquire().map_err(|_| DrawingError::Unavailable)?;
                recover_companion(path, &markdown, &ids, confirmed.as_deref())
                    .map_err(|_| DrawingError::Unavailable)
            },
            |_| false,
        )
    })
    .await
    .map_err(|_| DrawingError::Unavailable)?
}

#[tauri::command]
pub(crate) async fn trash_document_drawing(
    history: tauri::State<'_, crate::revision_history::History>,
    path: String,
    markdown: String,
    expected: String,
) -> Result<(), DrawingError> {
    let history = history.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = target(Path::new(&path)).map_err(|_| DrawingError::Unavailable)?;
        history.observe_read(
            &path,
            || {
                #[cfg(windows)]
                let _guard = crate::mutation::acquire().map_err(|_| DrawingError::Unavailable)?;
                if fingerprint_bytes(
                    &read(&path, MAX_MARKDOWN_FILE_SIZE_BYTES)
                        .map_err(|_| DrawingError::Unavailable)?
                        .ok_or(DrawingError::Changed)?,
                ) != markdown
                {
                    return Err(DrawingError::Changed);
                }
                let bytes = verified(&path)
                    .map_err(|_| DrawingError::Unavailable)?
                    .ok_or(DrawingError::Changed)?;
                if fingerprint_bytes(&bytes) != expected {
                    return Err(DrawingError::Changed);
                }
                trash::delete(sibling(&path)).map_err(|_| DrawingError::TrashFailed)
            },
            |_| false,
        )
    })
    .await
    .map_err(|_| DrawingError::Unavailable)?
}

#[tauri::command]
pub(crate) async fn validate_drawing_scene(scene: serde_json::Value) -> Result<(), DrawingError> {
    tauri::async_runtime::spawn_blocking(move || {
        let owner = scene["owner"].as_str().ok_or(DrawingError::InvalidImage)?;
        let data = serde_json::to_vec(&scene).map_err(|_| DrawingError::InvalidImage)?;
        parse(&data, owner)
            .map(|_| ())
            .map_err(|_| DrawingError::InvalidImage)
    })
    .await
    .map_err(|_| DrawingError::InvalidImage)?
}

#[tauri::command]
pub(crate) async fn validate_drawing_image(data: String) -> Result<Asset, DrawingError> {
    tauri::async_runtime::spawn_blocking(move || {
        let invalid = || DrawingError::InvalidImage;
        if data.len() > 3 * 1024 * 1024 {
            return Err(invalid());
        }
        let bytes = STANDARD.decode(&data).map_err(|_| invalid())?;
        if bytes.len() > 2 * 1024 * 1024 {
            return Err(invalid());
        }
        let format = image::guess_format(&bytes).map_err(|_| invalid())?;
        let mut asset = Asset {
            pixels: None,
            length: bytes.len(),
            digest: fingerprint_bytes(&bytes),
            mime: format.to_mime_type().to_owned(),
            data,
        };
        asset.pixels = Some(asset_pixels(&asset).map_err(|_| invalid())?);
        Ok(asset)
    })
    .await
    .map_err(|_| DrawingError::InvalidImage)?
}

#[cfg(test)]
pub(crate) fn interrupt_copy(root: &Path, path: &Path, companion: bool) {
    let path = target(path).unwrap();
    let data=serde_json::to_vec(&serde_json::json!({"format":"leafdown-drawing","version":1,"id":"s","owner":owner(&path).unwrap(),"frames":[],"objects":[],"assets":[]})).unwrap();
    let mut journal = Journal {
        new_lineage: false,
        path: path.clone(),
        before_text: None,
        before_drawing: None,
        text: STANDARD.encode("saved"),
        drawing: STANDARD.encode(&data),
        checksum: String::new(),
    };
    journal.checksum = journal.hash().unwrap();
    fs::create_dir_all(root).unwrap();
    fs::write(
        journal_path(root, &path),
        serde_json::to_vec(&journal).unwrap(),
    )
    .unwrap();
    if companion {
        fs::write(sibling(&path), data).unwrap();
    }
}

#[cfg(test)]
pub(crate) fn interrupt_after_companion(root: &Path, path: &Path) {
    let path = target(path).unwrap();
    let drawing=br#"{"format":"leafdown-drawing","version":1,"id":"s","owner":"a.md","frames":[],"objects":[],"assets":[]}"#;
    let mut journal = Journal {
        new_lineage: false,
        path: path.clone(),
        before_text: Some(fingerprint_bytes(&fs::read(&path).unwrap())),
        before_drawing: None,
        text: STANDARD.encode("new"),
        drawing: STANDARD.encode(drawing),
        checksum: String::new(),
    };
    journal.checksum = journal.hash().unwrap();
    fs::create_dir_all(root).unwrap();
    fs::write(
        journal_path(root, &path),
        serde_json::to_vec(&journal).unwrap(),
    )
    .unwrap();
    fs::write(sibling(&path), drawing).unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_utils::TestDirectory;

    const DATA:&[u8]=br#"{"format":"leafdown-drawing","version":1,"id":"s","owner":"a.md","frames":[],"objects":[],"assets":[]}"#;
    #[test]
    fn replay_of_a_replacement_copy_does_not_carry_over_the_previous_lineage() {
        for original in ["before", "same"] {
            let folder = TestDirectory::new("replay-copy");
            let path = target(&folder.write_file_with_content("a.md", original)).unwrap();
            let prior = folder.path("original");
            fs::hard_link(&path, &prior).unwrap();
            let mut journal = Journal {
                new_lineage: true,
                path: path.clone(),
                before_text: Some(fingerprint_bytes(original.as_bytes())),
                before_drawing: None,
                text: STANDARD.encode("same"),
                drawing: STANDARD.encode(DATA),
                checksum: String::new(),
            };
            journal.checksum = journal.hash().unwrap();
            let file = journal_path(&folder.path, &path);
            fs::write(&file, serde_json::to_vec(&journal).unwrap()).unwrap();
            fs::write(sibling(&path), DATA).unwrap();
            let result = recover_with_history(&folder.path, &path, |_, _, _| {
                panic!("unexpected history reassociation")
            })
            .unwrap();
            assert!(result.is_none());
            assert!(!file.exists());
            assert_eq!(fs::read(&path).unwrap(), b"same");
            assert_eq!(verified(&path).unwrap().unwrap(), DATA);
            assert!(!crate::revision_history::same_file(&path, &prior).unwrap());
        }
    }

    #[test]
    fn recovers_a_duplicate_interrupted_after_the_companion_without_replacing_a_new_file() {
        for collision in [false, true] {
            let folder = TestDirectory::new("duplicate-interrupted");
            let path = target(&folder.path("a.md")).unwrap();
            let file = journal_path(&folder.path, &path);
            interrupt_copy(&folder.path, &path, true);
            if collision {
                fs::write(&path, "external").unwrap();
            }
            assert_eq!(recover(&folder.path, &path).unwrap().is_some(), collision);
            assert_eq!(
                fs::read_to_string(&path).unwrap(),
                if collision { "external" } else { "saved" }
            );
            assert!(!file.exists());
        }
    }

    #[test]
    fn rename_moves_a_verified_pair_without_overwriting_an_unrelated_neighbor() {
        let root = TestDirectory::new("drawing-rename");
        let a = root.write_file_with_content("a.md", b"hello");
        let b = root.path("b.md");
        fs::write(sibling(&a), DATA).unwrap();
        fs::write(sibling(&b), b"other").unwrap();
        assert!(rename_document(&a, &b, Some(&root.path)).is_err());
        assert_eq!(fs::read(sibling(&b)).unwrap(), b"other");
        assert!(a.exists());
        let c = root.path("c.md");
        rename_document(&a, &c, Some(&root.path)).unwrap();
        assert!(verified(&c).unwrap().is_some());
        assert!(!a.exists() && !sibling(&a).exists());
    }

    #[test]
    fn reassociating_a_drawing_requires_matching_references_and_a_confirmed_version() {
        let root = TestDirectory::new("drawing-reassociate");
        let path = root.write_file_with_content("b.md", b"text");
        fs::write(sibling(&path), DATA).unwrap();
        let digest = fingerprint_bytes(b"text");
        assert!(recover_companion(&path, &digest, &["missing".into()], None).is_err());
        let preview = recover_companion(&path, &digest, &[], None).unwrap();
        assert!(preview.drawing.is_none());
        assert_eq!(preview.previous_owner, "a.md");
        assert!(recover_companion(&path, &digest, &[], Some("stale")).is_err());
        assert_eq!(fs::read(sibling(&path)).unwrap(), DATA);
        let result = recover_companion(&path, &digest, &[], Some(&preview.fingerprint)).unwrap();
        assert!(result.drawing.unwrap().scene.is_some());
        assert!(verified(&path).unwrap().is_some());
    }

    #[test]
    fn drawing_rename_recovery_at_each_boundary() {
        for step in 0..=5 {
            let root = TestDirectory::new("drawing-rename-resume");
            let from = target(&root.write_file_with_content("a.md", b"hello")).unwrap();
            let to = from.with_file_name("b.md");
            fs::write(sibling(&from), DATA).unwrap();
            let mut scene = parse(DATA, "a.md").unwrap();
            scene.owner = "b.md".into();
            let after = serde_json::to_vec(&scene).unwrap();
            let file = rename_file(&root.path, &from).unwrap();
            let mut journal = Rename {
                from: from.clone(),
                to: to.clone(),
                text: fingerprint_bytes(b"hello"),
                original: fingerprint_bytes(DATA),
                drawing: STANDARD.encode(&after),
                case_only: false,
                checksum: String::new(),
            };
            journal.checksum = journal.hash().unwrap();
            fs::write(&file, serde_json::to_vec(&journal).unwrap()).unwrap();
            if step >= 1 {
                fs::write(sibling(&to), &after).unwrap();
            }
            if step >= 2 {
                fs::hard_link(&from, &to).unwrap();
            }
            if step == 5 {
                fs::write(sibling(&from), b"external").unwrap();
                assert!(recover(&root.path, &to).is_err());
                assert_eq!(fs::read(sibling(&from)).unwrap(), b"external");
                assert!(from.exists() && file.exists());
                continue;
            }
            if step >= 3 {
                fs::remove_file(&from).unwrap();
            }
            if step >= 4 {
                fs::remove_file(sibling(&from)).unwrap();
            }
            recover(&root.path, &to).unwrap();
            assert!(!file.exists() && !from.exists() && !sibling(&from).exists());
            assert_eq!(verified(&to).unwrap().unwrap(), after);
            assert_eq!(fs::read(&to).unwrap(), b"hello");
        }
    }
    #[test]
    fn drawing_rename_changes_case_and_owner_together() {
        let root = TestDirectory::new("drawing-rename-case");
        let path = root.write_file_with_content("a.md", b"hello");
        let next = root.path("A.md");
        fs::write(sibling(&path), DATA).unwrap();
        rename_document(&path, &next, Some(&root.path)).unwrap();
        let data = verified(&next).unwrap().unwrap();
        assert!(parse(&data, "A.md").is_ok());
    }

    #[test]
    fn recovery_recognizes_each_boundary_and_refuses_an_external_version() {
        for step in 0..5 {
            let dir = TestDirectory::new("drawing-recovery");
            let path = target(&dir.write_file_with_content("a.md", b"old")).unwrap();
            let mut journal = Journal {
                new_lineage: false,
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
            if step == 4 {
                journal.before_text = None;
                journal.checksum = journal.hash().unwrap();
                fs::write(&file, serde_json::to_vec(&journal).unwrap()).unwrap();
                fs::remove_file(&path).unwrap();
            } else if step > 0 {
                fs::write(sibling(&path), DATA).unwrap();
            }
            if step == 2 {
                fs::write(&path, b"new").unwrap();
            }
            if step == 3 {
                fs::write(&path, b"other").unwrap();
            }
            if step >= 3 {
                let rejected = recover(&dir.path, &path).unwrap().unwrap();
                assert!(!file.exists());
                assert_eq!(
                    fs::read(rejected).unwrap(),
                    serde_json::to_vec(&journal).unwrap()
                );
                if step == 3 {
                    assert_eq!(fs::read(&path).unwrap(), b"other");
                    assert_eq!(fs::read(sibling(&path)).unwrap(), DATA);
                } else {
                    assert!(!path.exists() && !sibling(&path).exists());
                    let mut staged = stage_file(&path, |f| f.write_all(b"retry")).unwrap();
                    let change = Change {
                        scene: parse(DATA, "a.md").unwrap(),
                        expected: None,
                        markdown: String::new(),
                        ink_only: false,
                        changed: true,
                    };
                    publish(&dir.path, &path, change, b"retry", &mut staged).unwrap();
                    assert_eq!(fs::read(&path).unwrap(), b"retry");
                    assert!(verified(&path).unwrap().is_some());
                }
                continue;
            }
            recover(&dir.path, &path).unwrap();
            assert_eq!(verified(&path).unwrap().unwrap(), DATA);
            assert_eq!(fs::read(&path).unwrap(), b"new");
            assert!(!file.exists());
        }
    }
    #[test]
    fn oversized_text_never_blocks_a_subsequent_open() {
        let dir = TestDirectory::new("oversized-pair");
        let path = target(&dir.write_file_with_content("a.md", b"old")).unwrap();
        let change = Change {
            scene: parse(DATA, "a.md").unwrap(),
            expected: None,
            markdown: fingerprint_bytes(b"old"),
            ink_only: false,
            changed: true,
        };
        let text = vec![0; MAX_MARKDOWN_FILE_SIZE_BYTES as usize + 1];
        let mut staged = stage_file(&path, |file| file.write_all(&text)).unwrap();
        assert!(publish(&dir.path, &path, change, &text, &mut staged).is_err());
        let file = journal_path(&dir.path, &path);
        assert!(!file.exists());
        let mut journal = Journal {
            new_lineage: false,
            path: path.clone(),
            before_text: Some(fingerprint_bytes(b"old")),
            before_drawing: None,
            text: STANDARD.encode(text),
            drawing: STANDARD.encode(DATA),
            checksum: String::new(),
        };
        journal.checksum = journal.hash().unwrap();
        fs::write(&file, serde_json::to_vec(&journal).unwrap()).unwrap();
        recover(&dir.path, &path).unwrap();
        assert!(!file.exists());
        assert_eq!(fs::read(path).unwrap(), b"old");
    }

    #[test]
    fn preserves_edgeless_details_and_rejects_unsafe_or_unresolvable_fields() {
        use serde_json::json;
        let mut scene: serde_json::Value = serde_json::from_slice(DATA).unwrap();
        scene["frames"] = json!([{"id":"f","title":"Frame","background":"#6f3232","bounds":[0.0,0.0,800.0,350.0],"order":0,"scale":1.0}]);
        let mut note = json!({"id":"n","kind":"note","bounds":[10.0,20.0,80.0,100.0],
            "color":"#ffffff","fill":"#000000","width":3.0,"style":"solid","text":"Title\n  child",
            "variant":"","points":[],"start":"none","end":"none","target":""});
        let mut connector = note.clone();
        note["note"] = json!({"radius":8.0,"border":4.0,"style":"none","shadow":"box","scale":1.0});
        note["blocks"] = json!([{"depth":0,"kind":"h2","runs":[{"text":"Title","bold":true}]},
            {"depth":1,"kind":"todo","checked":true,"runs":[{"text":"child","italic":true}]}]);
        let mut shape = connector.clone();
        shape["id"] = json!("shape");
        shape["kind"] = json!("shape");
        shape["variant"] = json!("ellipse");
        shape["rotation"] = json!(58.125);
        shape["locked"] = json!(true);
        shape["label"] = json!({"color":"#232323","family":"Inter","size":20.0,"weight":"400",
            "italic":false,"align":"center","horizontal":"center","vertical":"center"});
        connector["kind"] = json!("connector");
        connector["id"] = json!("edge");
        connector["variant"] = json!("curve");
        connector["points"] = json!([[10.0, 20.0], [90.0, 120.0]]);
        connector["from"] = json!({"id":"shape","position":[1.0,0.5]});
        connector["to"] = json!({"id":"n","position":[0.0,0.5]});
        let mut pen = json!({"id":"p","kind":"pen","bounds":[10.0,20.0,80.0,100.0],
            "color":"#ffffff","fill":"#000000","width":3.0,"style":"solid","text":"",
            "variant":"","points":[[10.0,20.0],[90.0,120.0]],"start":"none","end":"none","target":""});
        pen["pressures"] = json!([0.2, 0.9]);
        scene["objects"] = json!([connector, note, shape, pen]);
        let decode = |v: &serde_json::Value| parse(&serde_json::to_vec(v).unwrap(), "a.md");
        assert_eq!(
            serde_json::to_value(decode(&scene).unwrap()).unwrap(),
            scene
        );
        for (field, value) in [
            ("/objects/3/pressures", json!([0.1])),
            ("/objects/3/pressures/1", json!(1.1)),
            ("/objects/1/note/shadow", json!("unknown")),
            ("/objects/0/from/id", json!("missing")),
            ("/objects/0/to/id", json!("edge")),
            ("/objects/1/blocks/1/depth", json!(3)),
            (
                "/objects/1/blocks/0/runs/0",
                json!({"text":"abc","html":"unsupported"}),
            ),
            ("/objects/2/label/family", json!("unknown")),
            ("/frames/0/background", json!("not a color")),
        ] {
            let mut invalid = scene.clone();
            *invalid.pointer_mut(field).unwrap() = value;
            assert!(decode(&invalid).is_err(), "{field}");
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
