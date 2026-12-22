use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const MAX_BYTES: usize = 8 * 1024 * 1024;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Pair {
    pub markdown: Option<String>,
    pub drawing: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Journal {
    version: u8,
    owner: String,
    before: Pair,
    after: Pair,
    checksum: String,
}

pub struct Store {
    document: PathBuf,
    state: PathBuf,
}

fn bytes(path: &Path) -> Result<Option<String>> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
        Ok(metadata) => {
            if !metadata.is_file()
                || metadata.file_type().is_symlink()
                || metadata.len() > MAX_BYTES as u64
            {
                return Err("unsafe or oversized probe file".into());
            }
            let content = fs::read_to_string(path)?;
            if content.len() > MAX_BYTES {
                return Err("probe size limit".into());
            }
            Ok(Some(content))
        }
    }
}

fn atomic(path: &Path, value: &str) -> Result<()> {
    atomic_checkpoint(path, value, &|_| {})
}

fn atomic_checkpoint(path: &Path, value: &str, checkpoint: &impl Fn(&str)) -> Result<()> {
    if value.len() > MAX_BYTES {
        return Err("probe size limit".into());
    }
    if fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
        return Err("symlinks are outside this probe".into());
    }
    let nonce = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
    let staging = path.with_extension(format!("{}.{}.staging", std::process::id(), nonce));
    let result = (|| -> Result<()> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&staging)?;
        file.write_all(value.as_bytes())?;
        file.sync_all()?;
        drop(file);
        checkpoint("staged");
        fs::rename(&staging, path)?;
        checkpoint("published");
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(staging);
    }
    result
}

pub fn save_inline(
    path: &Path,
    expected: &Option<String>,
    next: &str,
    checkpoint: impl Fn(&str),
) -> Result<()> {
    if &bytes(path)? != expected {
        return Err("external change before inline save".into());
    }
    atomic_checkpoint(path, next, &checkpoint)
}

fn checksum(owner: &str, before: &Pair, after: &Pair) -> Result<String> {
    Ok(format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(owner, before, after))?)
    ))
}

impl Store {
    pub fn new(document: &Path, state: &Path) -> Result<Self> {
        fs::create_dir_all(document)?;
        fs::create_dir_all(state)?;
        Ok(Self {
            document: fs::canonicalize(document)?,
            state: fs::canonicalize(state)?,
        })
    }
    fn owner(&self) -> String {
        self.document.to_string_lossy().into_owned()
    }
    fn journal_path(&self) -> PathBuf {
        self.state.join("pending.json")
    }
    pub fn read(&self) -> Result<Pair> {
        if self.journal_path().exists() {
            return Err("pending save requires recovery".into());
        }
        let pair = self.read_disk()?;
        if pair.markdown.is_some() != pair.drawing.is_some() {
            return Err("missing member of drawing pair".into());
        }
        Ok(pair)
    }
    fn read_disk(&self) -> Result<Pair> {
        Ok(Pair {
            markdown: bytes(&self.document.join("article.md"))?,
            drawing: bytes(&self.document.join("article.drawing.json"))?,
        })
    }
    pub fn save(&self, expected: &Pair, next: &Pair, checkpoint: impl Fn(&str)) -> Result<()> {
        if next.markdown.is_none() || next.drawing.is_none() {
            return Err("save requires both members".into());
        }
        if self.journal_path().exists() {
            return Err("recover pending save first".into());
        }
        if &self.read_disk()? != expected {
            return Err("external change before save".into());
        }
        if expected == next {
            return Ok(());
        }
        let journal = Journal {
            version: 1,
            owner: self.owner(),
            before: expected.clone(),
            after: next.clone(),
            checksum: checksum(&self.owner(), expected, next)?,
        };
        atomic(&self.journal_path(), &serde_json::to_string(&journal)?)?;
        checkpoint("journal");
        self.finish(&journal, &checkpoint)
    }
    fn finish(&self, journal: &Journal, checkpoint: &impl Fn(&str)) -> Result<()> {
        let disk = self.read_disk()?;
        if ![&journal.before.markdown, &journal.after.markdown].contains(&&disk.markdown)
            || ![&journal.before.drawing, &journal.after.drawing].contains(&&disk.drawing)
        {
            return Err("recovery conflict: external data left intact".into());
        }
        for (name, value, old, stage) in [
            (
                "article.drawing.json",
                &journal.after.drawing,
                &disk.drawing,
                "drawing",
            ),
            (
                "article.md",
                &journal.after.markdown,
                &disk.markdown,
                "markdown",
            ),
        ] {
            if value != old {
                atomic(
                    &self.document.join(name),
                    value.as_deref().ok_or("invalid journal target")?,
                )?;
            }
            checkpoint(stage);
        }
        if self.read_disk()? != journal.after {
            return Err("pair changed before publication finished".into());
        }
        fs::remove_file(self.journal_path())?;
        checkpoint("complete");
        Ok(())
    }
    pub fn recover(&self) -> Result<bool> {
        let Some(raw) = bytes(&self.journal_path())? else {
            return Ok(false);
        };
        let journal: Journal = serde_json::from_str(&raw)?;
        if journal.version != 1
            || journal.owner != self.owner()
            || journal.checksum != checksum(&journal.owner, &journal.before, &journal.after)?
            || journal.after.markdown.is_none()
            || journal.after.drawing.is_none()
        {
            return Err("invalid recovery journal".into());
        }
        self.finish(&journal, &|_| {})?;
        Ok(true)
    }
    pub fn snapshot(&self, draft: &Pair) -> Result<()> {
        let disk = self.read()?;
        let record = Journal {
            version: 1,
            owner: self.owner(),
            before: disk.clone(),
            after: draft.clone(),
            checksum: checksum(&self.owner(), &disk, draft)?,
        };
        atomic(
            &self.state.join("draft.json"),
            &serde_json::to_string(&record)?,
        )
    }
    pub fn restore_snapshot(&self) -> Result<(Pair, bool)> {
        let raw = bytes(&self.state.join("draft.json"))?.ok_or("no draft")?;
        let snapshot: Journal = serde_json::from_str(&raw)?;
        if snapshot.version != 1
            || snapshot.owner != self.owner()
            || snapshot.checksum != checksum(&snapshot.owner, &snapshot.before, &snapshot.after)?
        {
            return Err("invalid draft".into());
        }
        Ok((snapshot.after, self.read_disk()? != snapshot.before))
    }
}
