use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize, de::DeserializeOwned};
use uuid::Uuid;

use super::{
    CaptureOptions, Revision, SavedBytes,
    native::{self, FileId, Identity},
};
use crate::{
    document::{fingerprint_bytes, fingerprint_reader},
    file_utils::{is_staging_path, stage_file},
    path_utils::{
        canonicalize_or_original, normalize_path_lexically, path_identity_key, path_to_string,
    },
    text_encoding::{DocumentEncoding, TextEncoding, detect_bom},
};

const FORMAT_VERSION: u32 = 1;
const ASSOCIATION: &str = "association.json";
const RECOVERY: &str = "association-recovery.json";
const PENDING: &str = "pending.json";
const REVISION_EXTENSION: &str = "revision";
const MAX_METADATA_BYTES: usize = 256 * 1024;
const MARKDOWN_RENAME_HEADROOM: u64 = 1024 * 1024;

#[derive(Clone, Copy)]
pub(super) struct Limits {
    pub(super) age_ns: u64,
    pub(super) count: usize,
    pub(super) document_bytes: u64,
    pub(super) total_bytes: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            age_ns: 30 * 24 * 60 * 60 * 1_000_000_000,
            count: 30,
            document_bytes: 100 * 1024 * 1024,
            total_bytes: 512 * 1024 * 1024,
        }
    }
}

pub(super) struct Store {
    pub(super) root: PathBuf,
    pub(super) limits: Limits,
    #[cfg(test)]
    pub(super) publish_error: std::cell::Cell<Option<io::ErrorKind>>,
    #[cfg(test)]
    pub(super) after_replace: std::cell::Cell<Option<fn(&Path)>>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Association {
    version: u32,
    document_id: Uuid,
    path: PathBuf,
    identity: Identity,
}

impl Association {
    fn write(&self, directory: &Path) -> io::Result<()> {
        write_json(&directory.join(RECOVERY), self)?;
        write_json(&directory.join(ASSOCIATION), self)
    }

    fn load(directory: &Path, id: Uuid) -> io::Result<Option<Self>> {
        for name in [ASSOCIATION, RECOVERY] {
            match read_json::<Self>(&directory.join(name)) {
                Ok(record)
                    if record.version == FORMAT_VERSION
                        && record.document_id == id
                        && record.path.is_absolute() =>
                {
                    return Ok(Some(record));
                }
                Ok(_) => {}
                Err(error)
                    if matches!(
                        error.kind(),
                        io::ErrorKind::NotFound | io::ErrorKind::InvalidData
                    ) => {}
                Err(error) => return Err(error),
            }
        }
        Ok(None)
    }
}

#[derive(Debug, Deserialize, Serialize)]
struct Pending {
    version: u32,
    prior: Identity,
    staged_id: FileId,
    sha256: String,
}

#[derive(Debug, Deserialize, Serialize)]
struct Header {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    drawing: Option<(u64, String)>,
    version: u32,
    document_id: Uuid,
    captured_at_ns: u64,
    revision: Revision,
}

struct Entry {
    header: Header,
    path: PathBuf,
    stored_bytes: u64,
}

pub(super) struct Lineage {
    id: Uuid,
    directory: PathBuf,
    association: Association,
}

pub(super) struct Capture {
    path: PathBuf,
    staged: File,
    existing: Option<Lineage>,
    replaced: Option<Lineage>,
    baseline: Option<Vec<u8>>,
    prior_drawing: Option<Vec<u8>>,
    baseline_encoding: Option<DocumentEncoding>,
    newest: Option<Header>,
}

impl Capture {
    pub(super) fn write_intent(&self, staged_path: &Path, sha256: &str) -> io::Result<()> {
        let Some(lineage) = &self.existing else {
            return Ok(());
        };
        let document_directory = staged_path.parent().ok_or(io::ErrorKind::InvalidInput)?;
        if native::free_bytes(document_directory)? < MARKDOWN_RENAME_HEADROOM
            || native::free_bytes(&lineage.directory)? < MARKDOWN_RENAME_HEADROOM
        {
            return Err(io::ErrorKind::StorageFull.into());
        }
        write_json(
            &lineage.directory.join(PENDING),
            &Pending {
                version: FORMAT_VERSION,
                prior: lineage.association.identity,
                staged_id: native::identity(&self.staged)?.id,
                sha256: sha256.to_owned(),
            },
        )
    }

    pub(super) fn cancel_intent(&self) -> io::Result<()> {
        if let Some(lineage) = &self.existing {
            remove_file(&lineage.directory.join(PENDING))?;
        }
        Ok(())
    }
}

impl Store {
    pub(super) fn prepare(
        &self,
        path: &Path,
        staged_path: &Path,
        options: Option<CaptureOptions>,
    ) -> io::Result<Option<Capture>> {
        let record = options.is_some();
        let CaptureOptions {
            new_lineage,
            original_encoding,
            original_fingerprint,
            ..
        } = options.unwrap_or_default();
        let path = association_path(path)?;
        let original = open_optional(&path)?;
        let original_identity = original.as_ref().map(native::identity).transpose()?;
        let matching = self.find(&path, original_identity, original.as_ref())?;
        if !record && matching.is_none() {
            return Ok(None);
        }
        let (existing, replaced) = if new_lineage {
            (None, matching)
        } else {
            (matching, None)
        };
        let staged = File::open(staged_path)?;
        let newest = match &existing {
            Some(lineage) if record => self.newest_valid(lineage)?,
            _ => None,
        };

        let baseline = if record && newest.is_none() {
            original
                .map(|mut file| {
                    file.rewind()?;
                    read_bounded(file, self.limits.document_bytes)
                })
                .transpose()?
        } else {
            None
        };
        let baseline_encoding = baseline.as_deref().and_then(|bytes| {
            if let Some(bom) = detect_bom(bytes) {
                return Some(bom);
            }
            if let Some(encoding) = original_encoding
                && encoding.name != TextEncoding::Utf8
                && original_fingerprint
                    .as_ref()
                    .is_none_or(|sha| *sha == fingerprint_bytes(bytes))
            {
                return Some(DocumentEncoding {
                    name: encoding.name,
                    bom: false,
                });
            }
            std::str::from_utf8(bytes)
                .ok()
                .map(|_| DocumentEncoding::UTF8)
        });

        Ok(Some(Capture {
            prior_drawing: baseline
                .as_ref()
                .and_then(|_| crate::document::drawing::verified(&path).ok().flatten()),
            path,
            staged,
            existing,
            replaced,
            baseline,
            baseline_encoding,
            newest,
        }))
    }

    pub(super) fn finish(
        &self,
        capture: Capture,
        revision: Option<SavedBytes<'_>>,
        is_save: bool,
    ) -> io::Result<()> {
        let Capture {
            prior_drawing,
            path,
            staged,
            existing,
            replaced,
            baseline,
            baseline_encoding,
            newest,
        } = capture;
        let now = now_ns();
        let retained = is_save.then(|| self.unexpired_entries(now));
        if let Some(replaced) = replaced {
            detach(&replaced.directory)?;
        }
        let identity = native::identity(&staged)?;
        let id = existing
            .as_ref()
            .map_or_else(Uuid::new_v4, |lineage| lineage.id);
        let drawing =
            revision.and_then(|_| crate::document::drawing::verified(&path).ok().flatten());
        let association = Association {
            version: FORMAT_VERSION,
            document_id: id,
            path,
            identity,
        };
        let lineage = match existing {
            Some(mut lineage) => {
                association.write(&lineage.directory)?;
                remove_file(&lineage.directory.join(PENDING))?;
                lineage.association = association;
                lineage
            }
            None => {
                fs::create_dir_all(&self.root)?;
                ensure_directory(&self.root)?;
                let directory = self.root.join(id.to_string());
                fs::create_dir(&directory)?;
                association.write(&directory)?;
                Lineage {
                    id,
                    directory,
                    association,
                }
            }
        };

        let Some(retained) = retained else {
            return Ok(());
        };
        let mut retained = retained?;
        let Some(SavedBytes {
            content: bytes,
            sha256,
            encoding,
        }) = revision
        else {
            return self.enforce_limits(retained);
        };

        let mut added = Vec::new();
        let result = (|| {
            let latest_sha = match (&baseline, newest) {
                (Some(baseline), _) => {
                    let digest = fingerprint_bytes(baseline);
                    let entry = self.publish(
                        &lineage,
                        now,
                        baseline,
                        digest.clone(),
                        baseline_encoding,
                        prior_drawing.as_deref(),
                    )?;
                    added.push(entry.path.clone());
                    retained.push(entry);
                    Some((digest, prior_drawing.as_deref().map(fingerprint_bytes)))
                }
                (None, Some(header)) => Some((header.revision.sha256, header.drawing.map(|d| d.1))),
                _ => None,
            };
            if latest_sha != Some((sha256.to_owned(), drawing.as_deref().map(fingerprint_bytes))) {
                let entry = self.publish(
                    &lineage,
                    now.saturating_add(1),
                    bytes,
                    sha256.to_owned(),
                    Some(encoding),
                    drawing.as_deref(),
                )?;
                added.push(entry.path.clone());
                retained.push(entry);
            }
            self.enforce_limits(retained)
        })();
        if result.is_err() {
            for entry in added {
                let _ = remove_file(&entry);
            }
        }
        result
    }

    pub(super) fn list(&self, path: &Path) -> io::Result<Vec<Revision>> {
        let now = now_ns();
        super::report_maintenance_failure(self.prune(now));
        let Some(lineage) = self.for_document(path)? else {
            return Ok(Vec::new());
        };
        let mut entries = self.entries(lineage.id, &lineage.directory)?;
        entries.sort_unstable_by_key(Entry::order);
        Ok(entries
            .into_iter()
            .rev()
            .filter(|entry| entry.header.captured_at_ns >= now.saturating_sub(self.limits.age_ns))
            .filter(|entry| entry.verify().is_ok())
            .map(|entry| entry.header.revision)
            .collect())
    }

    pub(super) fn read(&self, path: &Path, revision: Uuid) -> io::Result<Vec<u8>> {
        let now = now_ns();
        super::report_maintenance_failure(self.prune(now));
        let lineage = self.for_document(path)?.ok_or(io::ErrorKind::NotFound)?;
        let entry = Entry::open(
            lineage.id,
            revision,
            lineage.directory.join(revision_name(revision)),
        )?;
        if entry.header.captured_at_ns < now.saturating_sub(self.limits.age_ns) {
            return Err(io::ErrorKind::NotFound.into());
        }
        entry.read()
    }

    pub(super) fn clear_document(&self, path: &Path) -> io::Result<()> {
        if let Some(lineage) = self.for_document(path)? {
            self.remove_lineage(&lineage)?;
        }
        Ok(())
    }

    pub(super) fn clear_all(&self) -> io::Result<()> {
        let mut result = Ok(());
        for (_, directory) in self.directories()? {
            result = result.and(clear_directory(&directory));
        }
        result
    }

    pub(super) fn under_path(&self, path: &Path) -> io::Result<Vec<Lineage>> {
        let path = association_path(path)?;
        let mut matches = Vec::new();
        for lineage in self.lineages()? {
            if relative_to(&lineage.association.path, &path).is_some()
                && let Some(lineage) = self.reconcile(lineage)?
            {
                matches.push(lineage);
            }
        }
        Ok(matches)
    }

    pub(super) fn moved(
        &self,
        from: &Path,
        to: &Path,
        lineages: Vec<Lineage>,
        verified_copy: bool,
    ) -> io::Result<()> {
        let from = association_path(from)?;
        let to = association_path(to)?;
        let mut result = Ok(());
        for mut lineage in lineages {
            let Some(relative) = relative_to(&lineage.association.path, &from) else {
                continue;
            };
            let next = if relative.as_os_str().is_empty() {
                to.clone()
            } else {
                to.join(relative)
            };
            let update = (|| {
                let identity = native::identity(&File::open(&next)?)?;
                if verified_copy || identity == lineage.association.identity {
                    lineage.association.identity = identity;
                    lineage.association.path = next;
                    lineage.association.write(&lineage.directory)
                } else {
                    detach(&lineage.directory)
                }
            })();
            result = result.and(update);
        }
        result
    }

    pub(super) fn deleted(&self, lineages: Vec<Lineage>) -> io::Result<()> {
        let mut result = Ok(());
        for lineage in lineages {
            result = result.and(self.remove_lineage(&lineage));
        }
        result
    }

    fn remove_lineage(&self, lineage: &Lineage) -> io::Result<()> {
        clear_directory(&lineage.directory)
    }

    pub(super) fn observe(&self, path: &Path, missing: bool) -> io::Result<()> {
        if missing {
            self.find(&association_path(path)?, None, None)?;
        } else {
            self.for_document(path)?;
        }
        Ok(())
    }

    fn for_document(&self, path: &Path) -> io::Result<Option<Lineage>> {
        let path = association_path(path)?;
        let file = open_optional(&path)?;
        let identity = file.as_ref().map(native::identity).transpose()?;
        self.find(&path, identity, file.as_ref())
    }

    fn find(
        &self,
        path: &Path,
        identity: Option<Identity>,
        file: Option<&File>,
    ) -> io::Result<Option<Lineage>> {
        let key = path_key(path);
        let mut found: Option<Lineage> = None;
        for lineage in self.lineages()? {
            let association = &lineage.association;
            if path_key(&association.path) != key {
                // A matching identity at a different name is evidence to check the old path,
                // never permission to attach its history at the new path.
                if identity == Some(association.identity) {
                    self.reconcile(lineage)?;
                }
                continue;
            }
            if let Some(lineage) = self.reconcile_with(lineage, identity, file)? {
                if let Some(other) = found {
                    detach(&other.directory)?;
                    detach(&lineage.directory)?;
                    return Ok(None);
                }
                found = Some(lineage);
            }
        }
        Ok(found)
    }

    fn reconcile(&self, lineage: Lineage) -> io::Result<Option<Lineage>> {
        let file = open_optional(&lineage.association.path)?;
        let identity = file.as_ref().map(native::identity).transpose()?;
        self.reconcile_with(lineage, identity, file.as_ref())
    }

    fn reconcile_with(
        &self,
        mut lineage: Lineage,
        current: Option<Identity>,
        file: Option<&File>,
    ) -> io::Result<Option<Lineage>> {
        let pending_path = lineage.directory.join(PENDING);
        let expected = lineage.association.identity;
        let pending: Option<Pending> = match read_json(&pending_path) {
            Ok(pending) => Some(pending),
            Err(error) if error.kind() == io::ErrorKind::NotFound => None,
            Err(error) if error.kind() == io::ErrorKind::InvalidData => {
                if current == Some(expected) {
                    remove_file(&pending_path)?;
                    return Ok(Some(lineage));
                }
                detach(&lineage.directory)?;
                return Ok(None);
            }
            Err(error) => return Err(error),
        };

        if current == Some(expected) {
            if pending.is_some() {
                remove_file(&pending_path)?;
            }
            return Ok(Some(lineage));
        }
        if let (Some(intent), Some(current), Some(file)) = (pending, current, file)
            && intent.version == FORMAT_VERSION
            && intent.prior == expected
            && intent.staged_id == current.id
            && file.metadata()?.len() <= self.limits.document_bytes
            && fingerprint_reader(file)? == intent.sha256
        {
            lineage.association.identity = current;
            lineage.association.write(&lineage.directory)?;
            remove_file(&pending_path)?;
            return Ok(Some(lineage));
        }
        detach(&lineage.directory)?;
        Ok(None)
    }

    fn lineages(&self) -> io::Result<Vec<Lineage>> {
        let mut lineages = Vec::new();
        for (id, directory) in self.directories()? {
            if let Some(association) = Association::load(&directory, id)? {
                lineages.push(Lineage {
                    id,
                    directory,
                    association,
                });
            }
        }
        Ok(lineages)
    }

    fn directories(&self) -> io::Result<Vec<(Uuid, PathBuf)>> {
        if !directory_exists(&self.root)? {
            return Ok(Vec::new());
        }
        let mut directories = Vec::new();
        for entry in fs::read_dir(&self.root)? {
            let entry = entry?;
            if let Some(id) = canonical_uuid(&entry.file_name().to_string_lossy())
                && entry.file_type()?.is_dir()
                && !native::is_link(&entry.metadata()?)
            {
                directories.push((id, entry.path()));
            }
        }
        Ok(directories)
    }

    fn newest_valid(&self, lineage: &Lineage) -> io::Result<Option<Header>> {
        let cutoff = now_ns().saturating_sub(self.limits.age_ns);
        let mut entries = self.entries(lineage.id, &lineage.directory)?;
        entries.sort_unstable_by_key(Entry::order);
        Ok(entries
            .into_iter()
            .rev()
            .find(|entry| entry.header.captured_at_ns >= cutoff && entry.verify().is_ok())
            .map(|entry| entry.header))
    }

    fn entries(&self, id: Uuid, directory: &Path) -> io::Result<Vec<Entry>> {
        let mut entries = Vec::new();
        for filename in fs::read_dir(directory)? {
            let path = filename?.path();
            if let Some(revision) = revision_id(&path)
                && let Ok(entry) = Entry::open(id, revision, path)
            {
                entries.push(entry);
            }
        }
        Ok(entries)
    }

    fn publish(
        &self,
        lineage: &Lineage,
        captured_at_ns: u64,
        bytes: &[u8],
        sha256: String,
        encoding: Option<DocumentEncoding>,
        drawing: Option<&[u8]>,
    ) -> io::Result<Entry> {
        let id = Uuid::new_v4();
        let header = Header {
            drawing: drawing.map(|v| (v.len() as u64, fingerprint_bytes(v))),
            version: FORMAT_VERSION,
            document_id: lineage.id,
            captured_at_ns,
            revision: Revision {
                id,
                captured_at_unix_ms: captured_at_ns / 1_000_000,
                size_bytes: bytes.len() as u64,
                sha256,
                encoding,
            },
        };
        let serialized = serde_json::to_vec(&header)?;
        let stored_bytes = drawing.unwrap_or_default().len() as u64
            + bytes.len() as u64
            + serialized.len() as u64
            + 4;
        if stored_bytes > self.limits.document_bytes.min(self.limits.total_bytes) {
            return Err(io::ErrorKind::FileTooLarge.into());
        }
        let path = lineage.directory.join(revision_name(id));
        stage_file(&path, |file| {
            file.write_all(&(serialized.len() as u32).to_le_bytes())?;
            file.write_all(&serialized)?;
            if let Some(data) = drawing {
                file.write_all(data)?;
            }
            #[cfg(test)]
            if let Some(error) = self.publish_error.take() {
                return Err(error.into());
            }
            file.write_all(bytes)
        })?
        .persist(&path)?;
        Ok(Entry {
            header,
            path,
            stored_bytes,
        })
    }

    pub(super) fn prune(&self, now: u64) -> io::Result<()> {
        self.enforce_limits(self.unexpired_entries(now)?)
    }

    fn unexpired_entries(&self, now: u64) -> io::Result<Vec<Entry>> {
        let mut all = Vec::new();
        let cutoff = now.saturating_sub(self.limits.age_ns);
        for (id, directory) in self.directories()? {
            for file in fs::read_dir(directory)? {
                let path = file?.path();
                if is_history_staging(&path) {
                    remove_file(&path)?;
                } else if let Some(revision) = revision_id(&path) {
                    match Entry::open(id, revision, path.clone()) {
                        Ok(entry) if entry.header.captured_at_ns >= cutoff => all.push(entry),
                        Ok(_) => remove_file(&path)?,
                        Err(error)
                            if matches!(
                                error.kind(),
                                io::ErrorKind::InvalidData | io::ErrorKind::UnexpectedEof
                            ) =>
                        {
                            remove_file(&path)?;
                        }
                        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                        Err(error) => return Err(error),
                    }
                }
            }
        }
        Ok(all)
    }

    fn enforce_limits(&self, mut all: Vec<Entry>) -> io::Result<()> {
        all.sort_unstable_by_key(Entry::order);
        let mut counts = HashMap::<Uuid, (usize, u64)>::new();
        let mut total = 0;
        for entry in &all {
            let (count, bytes) = counts.entry(entry.header.document_id).or_default();
            *count += 1;
            *bytes += entry.stored_bytes;
            total += entry.stored_bytes;
        }
        let mut retained = Vec::new();
        for entry in all {
            let (count, bytes) = counts.entry(entry.header.document_id).or_default();
            if *count > self.limits.count || *bytes > self.limits.document_bytes {
                remove_file(&entry.path)?;
                *count -= 1;
                *bytes -= entry.stored_bytes;
                total -= entry.stored_bytes;
            } else {
                retained.push(entry);
            }
        }
        for entry in retained {
            if total <= self.limits.total_bytes {
                break;
            }
            remove_file(&entry.path)?;
            total -= entry.stored_bytes;
            counts.entry(entry.header.document_id).or_default().0 -= 1;
        }
        for (id, directory) in self.directories()? {
            if counts.get(&id).is_none_or(|(count, _)| *count == 0) {
                detach(&directory)?;
                remove_empty_directory(&directory)?;
            }
        }
        Ok(())
    }
}

impl Entry {
    fn open(document_id: Uuid, revision_id: Uuid, path: PathBuf) -> io::Result<Self> {
        let mut file = open_regular(&path)?;
        let stored_bytes = file.metadata()?.len();
        let mut length = [0; 4];
        file.read_exact(&mut length)?;
        let length = u32::from_le_bytes(length) as usize;
        if length > MAX_METADATA_BYTES {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut header = vec![0; length];
        file.read_exact(&mut header)?;
        let header: Header = serde_json::from_slice(&header)?;
        if header.version != FORMAT_VERSION
            || header.document_id != document_id
            || header.revision.id != revision_id
            || header.revision.captured_at_unix_ms != header.captured_at_ns / 1_000_000
            || header.revision.size_bytes > Limits::default().document_bytes
            || header
                .drawing
                .as_ref()
                .is_some_and(|d| d.0 > crate::document::drawing::LIMIT)
            || stored_bytes
                != length as u64
                    + 4
                    + header.revision.size_bytes
                    + header.drawing.as_ref().map_or(0, |d| d.0)
        {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(Self {
            header,
            path,
            stored_bytes,
        })
    }

    fn order(&self) -> (u64, Uuid) {
        (self.header.captured_at_ns, self.header.revision.id)
    }

    fn open_content(&self) -> io::Result<File> {
        let mut file = open_regular(&self.path)?;
        if file.metadata()?.len() != self.stored_bytes {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let start = self.stored_bytes - self.header.revision.size_bytes;
        if let Some((length, digest)) = &self.header.drawing {
            file.seek(SeekFrom::Start(start - length))?;
            if &fingerprint_reader(Read::by_ref(&mut file).take(*length))? != digest {
                return Err(io::ErrorKind::InvalidData.into());
            }
        } else {
            file.seek(SeekFrom::Start(start))?;
        }
        Ok(file)
    }

    fn verify(&self) -> io::Result<()> {
        let content = self
            .open_content()?
            .take(self.header.revision.size_bytes + 1);
        if fingerprint_reader(content)? != self.header.revision.sha256 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(())
    }

    fn read(&self) -> io::Result<Vec<u8>> {
        let bytes = read_bounded(self.open_content()?, self.header.revision.size_bytes)?;
        if bytes.len() as u64 != self.header.revision.size_bytes
            || fingerprint_bytes(&bytes) != self.header.revision.sha256
        {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(bytes)
    }
}

fn revision_name(id: Uuid) -> String {
    format!("{id}.{REVISION_EXTENSION}")
}

pub(super) fn canonical_uuid(value: &str) -> Option<Uuid> {
    Uuid::parse_str(value)
        .ok()
        .filter(|id| id.to_string() == value)
}

fn revision_id(path: &Path) -> Option<Uuid> {
    (path.extension()?.to_str()? == REVISION_EXTENSION).then_some(())?;
    canonical_uuid(path.file_stem()?.to_str()?)
}

fn relative_to(path: &Path, parent: &Path) -> Option<PathBuf> {
    let mut rest = path.components();
    for component in parent.components() {
        if path_key(rest.next()?.as_os_str().as_ref()) != path_key(component.as_os_str().as_ref()) {
            return None;
        }
    }
    Some(rest.as_path().to_path_buf())
}

fn association_path(path: &Path) -> io::Result<PathBuf> {
    let path = std::path::absolute(path)?;
    let name = path.file_name().ok_or(io::ErrorKind::InvalidInput)?;
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    Ok(normalize_path_lexically(
        &Path::new(&canonicalize_or_original(parent)).join(name),
    ))
}

fn path_key(path: &Path) -> String {
    let path = path_to_string(path);
    if cfg!(windows) {
        path_identity_key(&path).to_lowercase()
    } else {
        path
    }
}

fn detach(directory: &Path) -> io::Result<()> {
    remove_file(&directory.join(RECOVERY))?;
    remove_file(&directory.join(ASSOCIATION))?;
    remove_file(&directory.join(PENDING))
}

fn clear_directory(directory: &Path) -> io::Result<()> {
    let mut result = detach(directory);
    for file in fs::read_dir(directory)? {
        let path = file?.path();
        if revision_id(&path).is_some() || is_history_staging(&path) {
            result = result.and(remove_file(&path));
        }
    }
    result.and(remove_empty_directory(directory))
}

fn is_history_staging(path: &Path) -> bool {
    if !is_staging_path(path) {
        return false;
    }
    let Some(staged) = path
        .file_stem()
        .and_then(|name| Path::new(name).file_stem())
    else {
        return false;
    };
    let target = Path::new(staged);
    target == Path::new(ASSOCIATION)
        || target == Path::new(RECOVERY)
        || target == Path::new(PENDING)
        || revision_id(target).is_some()
}

fn remove_empty_directory(path: &Path) -> io::Result<()> {
    match fs::remove_dir(path) {
        Err(error) if error.kind() == io::ErrorKind::DirectoryNotEmpty => Ok(()),
        result => result,
    }
}

fn open_optional(path: &Path) -> io::Result<Option<File>> {
    let open = || {
        if !fs::metadata(path)?.is_file() {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        File::open(path)
    };
    match open() {
        Ok(file) => Ok(Some(file)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn open_regular(path: &Path) -> io::Result<File> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_file() || native::is_link(&metadata) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    File::open(path)
}

fn ensure_directory(path: &Path) -> io::Result<()> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_dir() || native::is_link(&metadata) {
        return Err(io::ErrorKind::NotADirectory.into());
    }
    Ok(())
}

fn directory_exists(path: &Path) -> io::Result<bool> {
    match ensure_directory(path) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

fn remove_file(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

fn read_bounded(file: File, limit: u64) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(io::ErrorKind::FileTooLarge.into());
    }
    Ok(bytes)
}

fn read_json<T: DeserializeOwned>(path: &Path) -> io::Result<T> {
    let bytes = read_bounded(open_regular(path)?, MAX_METADATA_BYTES as u64).map_err(|error| {
        if error.kind() == io::ErrorKind::FileTooLarge {
            io::ErrorKind::InvalidData.into()
        } else {
            error
        }
    })?;
    serde_json::from_slice(&bytes).map_err(|_| io::ErrorKind::InvalidData.into())
}

fn write_json(path: &Path, record: &impl Serialize) -> io::Result<()> {
    let bytes = serde_json::to_vec(record)?;
    stage_file(path, |file| file.write_all(&bytes))?.persist(path)
}

pub(super) fn now_ns() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|duration| duration.as_nanos().try_into().ok())
        .unwrap_or_default()
}
