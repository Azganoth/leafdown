mod hosted;
mod tree;

use std::{
    ffi::OsString,
    fs::{File, OpenOptions},
    io::{self, Read, Seek, Write},
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::OpenOptionsExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Component, Path, PathBuf, Prefix},
    ptr::{null, null_mut},
};

use serde::Serialize;
use windows_sys::Win32::{
    Foundation::{GENERIC_READ, GENERIC_WRITE, INVALID_HANDLE_VALUE},
    Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, CREATE_NEW, CommitTransaction, CreateDirectoryTransactedW,
        CreateFileTransactedW, CreateTransaction, DeleteFileTransactedW,
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, GetDriveTypeW,
        GetFileInformationByHandle, GetFinalPathNameByHandleW, GetShortPathNameW,
        GetVolumeInformationByHandleW, OPEN_EXISTING,
    },
    System::{SystemServices::FILE_SUPPORTS_TRANSACTIONS, WindowsProgramming::DRIVE_FIXED},
};

use crate::{
    document::{MAX_MARKDOWN_FILE_SIZE_BYTES, drawing, fingerprint_bytes},
    folder::allowed_assistant_name,
    revision_history::is_link,
    text_encoding::{DecodedText, DocumentEncoding, decode_text, encode_text},
};

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Error {
    Denied,
    Missing,
    Conflict,
    TooLarge,
    Encoding,
    InvalidArguments,
    Unavailable,
}

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::NotFound => Self::Missing,
            io::ErrorKind::AlreadyExists => Self::Conflict,
            io::ErrorKind::PermissionDenied => Self::Denied,
            _ => Self::Unavailable,
        }
    }
}

pub(crate) type Result<T> = std::result::Result<T, Error>;

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain([0]).collect()
}

fn actual_path(file: &File) -> Result<PathBuf> {
    let mut name = vec![0; 32768];
    let n = unsafe {
        GetFinalPathNameByHandleW(
            file.as_raw_handle(),
            name.as_mut_ptr(),
            name.len() as u32,
            0,
        )
    } as usize;
    if n == 0 || n >= name.len() {
        return Err(Error::Denied);
    }
    Ok(OsString::from_wide(&name[..n]).into())
}

fn short_path(path: &Path) -> Result<PathBuf> {
    let mut name = vec![0; 32768];
    let n = unsafe { GetShortPathNameW(wide(path).as_ptr(), name.as_mut_ptr(), name.len() as u32) }
        as usize;
    if n == 0 || n >= name.len() {
        return Err(Error::Denied);
    }
    Ok(OsString::from_wide(&name[..n]).into())
}

fn identity(file: &File, directory: bool) -> Result<(u32, u32, u32)> {
    let metadata = file.metadata()?;
    if is_link(&metadata) || directory != metadata.is_dir() || (!directory && !metadata.is_file()) {
        return Err(Error::Denied);
    }
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0
        || (!directory && info.nNumberOfLinks != 1)
    {
        return Err(Error::Denied);
    }
    Ok((
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
    ))
}

fn pin(path: &Path, directory: bool) -> Result<File> {
    pin_component(path, directory, false)
}

// Pin each component before opening the next. Denying share-write and share-delete
// prevents redirecting an already checked directory or swapping out a source file.
fn pin_component(path: &Path, directory: bool, allow_short_name: bool) -> Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)?;
    identity(&file, directory)?;
    let actual = actual_path(&file)?;
    if actual.file_name() != path.file_name()
        && (!allow_short_name || short_path(&actual)?.file_name() != path.file_name())
    {
        return Err(Error::Denied);
    }
    Ok(file)
}

pub(crate) struct Root {
    path: PathBuf,
    id: (u32, u32, u32),
    pub(crate) writable: bool,
}

pub(crate) struct Scope {
    path: PathBuf,
    _parents: Vec<File>,
}

impl Root {
    pub(crate) fn new(path: PathBuf) -> Result<Self> {
        if !path.is_absolute()
            || path.parent().is_none()
            || !matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_)))
            || path.components().any(|part| {
                matches!(part, Component::ParentDir)
                    || part.as_os_str().to_string_lossy().contains('\0')
            })
        {
            return Err(Error::Denied);
        }
        let drive = path.ancestors().last().ok_or(Error::Denied)?;
        if unsafe { GetDriveTypeW(wide(drive).as_ptr()) } != DRIVE_FIXED {
            return Err(Error::Denied);
        }
        let parents = pin_root(&path)?;
        let folder = parents.last().ok_or(Error::Denied)?;
        let mut flags = 0;
        let writable = unsafe {
            GetVolumeInformationByHandleW(
                folder.as_raw_handle(),
                null_mut(),
                0,
                null_mut(),
                null_mut(),
                &mut flags,
                null_mut(),
                0,
            )
        } != 0
            && flags & FILE_SUPPORTS_TRANSACTIONS != 0;
        Ok(Self {
            path: actual_path(folder)?,
            id: identity(folder, true)?,
            writable,
        })
    }

    pub(crate) fn scope(&self) -> Result<Scope> {
        let parents = pin_root(&self.path)?;
        if identity(parents.last().ok_or(Error::Denied)?, true)? != self.id {
            return Err(Error::Denied);
        }
        Ok(Scope {
            path: self.path.clone(),
            _parents: parents,
        })
    }
}

fn pin_root(path: &Path) -> Result<Vec<File>> {
    let mut ancestors: Vec<_> = path
        .ancestors()
        .take_while(|p| p.parent().is_some())
        .collect();
    ancestors.reverse();
    // Windows can supply an 8.3 profile name in TEMP. Require exact names from the grant down.
    ancestors
        .into_iter()
        .map(|p| pin_component(p, true, p != path))
        .collect()
}

impl Scope {
    pub(crate) fn resolve(&self, relative: &str, directory: bool) -> Result<Entry<'_>> {
        let mut path = self.path.clone();
        let mut parents = Vec::new();
        let mut names = relative.split('/').peekable();
        while let Some(name) = names.next() {
            if parents.len() >= 64
                || !allowed_assistant_name(name, directory || names.peek().is_some())
            {
                return Err(Error::Denied);
            }
            path.push(name);
            if names.peek().is_some() {
                parents.push(pin(&path, true)?);
            }
        }
        Ok(Entry {
            path,
            scope: self,
            _parents: parents,
        })
    }

    pub(crate) fn directory(&self, relative: &str) -> Result<Directory<'_>> {
        if relative.is_empty() {
            return Ok(Directory {
                path: self.path.clone(),
                _scope: self,
                _pins: Vec::new(),
            });
        }
        let mut entry = self.resolve(relative, true)?;
        entry._parents.push(pin(&entry.path, true)?);
        Ok(Directory {
            path: entry.path,
            _scope: self,
            _pins: entry._parents,
        })
    }
}

pub(crate) struct Directory<'a> {
    _scope: &'a Scope,
    pub(crate) path: PathBuf,
    _pins: Vec<File>,
}

pub(crate) struct Entry<'a> {
    scope: &'a Scope,
    path: PathBuf,
    _parents: Vec<File>,
}

pub(crate) struct Document {
    pub(crate) decoded: DecodedText,
    pub(crate) revision: String,
    pub(crate) companion: bool,
    pub(crate) bytes: Vec<u8>,
    _file: File,
}

fn bounded(file: &File, limit: u64) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(Error::TooLarge);
    }
    Ok(bytes)
}

impl Entry<'_> {
    pub(crate) fn contains(&self, query: &str, remaining: &mut u64) -> Result<Option<bool>> {
        let mut file = pin(&self.path, false)?;
        let size = file.metadata()?.len();
        if size > MAX_MARKDOWN_FILE_SIZE_BYTES {
            return Err(Error::TooLarge);
        }
        if size > *remaining {
            return Ok(None);
        }
        *remaining -= size;
        let mut bytes = vec![0; size as usize];
        file.read_exact(&mut bytes)?;
        let decoded = decode_text(bytes, None).map_err(|_| Error::Encoding)?;
        Ok(Some(decoded.text.contains(query)))
    }

    pub(crate) fn read(&self) -> Result<Document> {
        let file = pin(&self.path, false)?;
        let sibling = drawing::sibling(&self.path);
        let companion = match pin(&sibling, false) {
            Ok(other) => Some(fingerprint_bytes(&bounded(&other, drawing::LIMIT)?)),
            Err(Error::Missing) => None,
            Err(error) => return Err(error),
        };
        self.document(file, companion)
    }

    fn document(&self, file: File, companion: Option<String>) -> Result<Document> {
        let bytes = bounded(&file, MAX_MARKDOWN_FILE_SIZE_BYTES)?;
        let revision = self.revision(&file, &bytes, companion.as_deref())?;
        let decoded = decode_text(bytes.clone(), None).map_err(|_| Error::Encoding)?;
        Ok(Document {
            decoded,
            revision,
            bytes,
            companion: companion.is_some(),
            _file: file,
        })
    }

    fn revision(&self, file: &File, bytes: &[u8], companion: Option<&str>) -> Result<String> {
        let id = identity(file, false)?;
        let digest = fingerprint_bytes(bytes);
        Ok(fingerprint_bytes(
            format!("{:?}:{id:?}:{digest}:{companion:?}", self.path).as_bytes(),
        ))
    }

    pub(crate) fn has_companion(&self) -> Result<bool> {
        match pin(&drawing::sibling(&self.path), false) {
            Ok(_) => Ok(true),
            Err(Error::Missing) => Ok(false),
            Err(error) => Err(error),
        }
    }

    pub(crate) fn inspect(&self) -> Result<()> {
        pin(&self.path, false).map(drop)
    }

    pub(crate) fn mkdir(&self) -> Result<()> {
        let tx = Transaction::new()?;
        if unsafe {
            CreateDirectoryTransactedW(
                null(),
                wide(&self.path).as_ptr(),
                null(),
                tx.0.as_raw_handle(),
            )
        } == 0
        {
            return Err(io::Error::last_os_error().into());
        }
        tx.commit()
    }

    pub(crate) fn copy_to(&self, destination: &Self, expected: &str) -> Result<String> {
        if !std::ptr::eq(self.scope, destination.scope) {
            return Err(Error::Denied);
        }
        let tx = Transaction::new()?;
        tx.reserve_companion(&self.path)?;
        let doc = self.document(pin(&self.path, false)?, None)?;
        if doc.revision != expected {
            return Err(Error::Conflict);
        }
        tx.reserve_companion(&destination.path)?;
        let mut file = tx.open(&destination.path, true)?;
        let revision = destination.revision(&file, &doc.bytes, None)?;
        file.write_all(&doc.bytes)?;
        drop(file);
        tx.commit()?;
        Ok(revision)
    }

    pub(crate) fn write(
        &self,
        content: &str,
        expected: Option<&str>,
        encoding: Option<DocumentEncoding>,
    ) -> Result<String> {
        self.write_with_receipt(content, expected, encoding, None)
    }

    pub(crate) fn write_with_receipt(
        &self,
        content: &str,
        expected: Option<&str>,
        encoding: Option<DocumentEncoding>,
        receipt: Option<(&Path, &str)>,
    ) -> Result<String> {
        if content.contains('\0') {
            return Err(Error::Encoding);
        }
        let tx = Transaction::new()?;
        tx.reserve_companion(&self.path)?;
        let mut file = tx.open(&self.path, expected.is_none())?;
        let encoding = if let Some(expected) = expected {
            if actual_path(&file)? != self.path {
                return Err(Error::Denied);
            }
            let current = self.document(file, None)?;
            if current.revision != expected {
                return Err(Error::Conflict);
            }
            file = current._file;
            if encoding.is_some_and(|requested| requested != current.decoded.encoding) {
                return Err(Error::Encoding);
            }
            current.decoded.encoding
        } else {
            encoding.unwrap_or(DocumentEncoding::UTF8)
        };
        let bytes = encode_text(content, encoding).map_err(|_| Error::Encoding)?;
        if bytes.len() as u64 > MAX_MARKDOWN_FILE_SIZE_BYTES {
            return Err(Error::TooLarge);
        }
        let revision = self.revision(&file, &bytes, None)?;
        file.rewind()?;
        file.set_len(0)?;
        file.write_all(&bytes)?;
        drop(file);
        if let Some((path, digest)) = receipt {
            // TxF publishes the outcome and the document together, even across a host restart.
            write!(tx.open(path, true)?, "{digest}:{revision}")?;
        }
        tx.commit()?;
        Ok(revision)
    }
}

// Closing the last transaction handle without a commit rolls back all changes.
// Never fall back to a check followed by an unguarded replacement.
struct Transaction(OwnedHandle);

impl Transaction {
    fn new() -> Result<Self> {
        let raw = unsafe { CreateTransaction(null_mut(), null_mut(), 0, 0, 0, 0, null()) };
        if raw == INVALID_HANDLE_VALUE {
            return Err(Error::Unavailable);
        }
        Ok(Self(unsafe { OwnedHandle::from_raw_handle(raw) }))
    }

    fn open(&self, path: &Path, create: bool) -> Result<File> {
        let raw = unsafe {
            CreateFileTransactedW(
                wide(path).as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                FILE_SHARE_READ,
                null(),
                if create { CREATE_NEW } else { OPEN_EXISTING },
                FILE_FLAG_OPEN_REPARSE_POINT,
                null_mut(),
                self.0.as_raw_handle(),
                null(),
                null(),
            )
        };
        if raw == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error().into());
        }
        Ok(unsafe { File::from_raw_handle(raw) })
    }

    fn reserve_companion(&self, path: &Path) -> Result<()> {
        let sibling = drawing::sibling(path);
        drop(self.open(&sibling, true)?);
        if unsafe { DeleteFileTransactedW(wide(&sibling).as_ptr(), self.0.as_raw_handle()) } == 0 {
            return Err(Error::Conflict);
        }
        Ok(())
    }

    fn commit(self) -> Result<()> {
        if unsafe { CommitTransaction(self.0.as_raw_handle()) } == 0 {
            return Err(io::Error::last_os_error().into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_utils::{TestDirectory, create_directory_symlink};

    #[test]
    fn windows_short_names_are_accepted_only_above_the_granted_folder() {
        let root = TestDirectory::new("short-profile");
        let profile = root.create_directory("Long Profile Name");
        let notes = root.create_directory("Long Profile Name/Notes");
        root.write_file("Long Profile Name/Notes/Example.md");
        let short = short_path(&profile).unwrap();
        let grant = Root::new(short.join("Notes")).unwrap();
        let scope = grant.scope().unwrap();
        assert_eq!(scope.path, notes.canonicalize().unwrap());
        assert!(scope.resolve("Example.md", false).unwrap().read().is_ok());
        assert!(scope.resolve("example.md", false).unwrap().read().is_err());
        if short.file_name() != profile.file_name() {
            assert!(Root::new(short.clone()).is_err());
            let outer = Root::new(root.path.clone()).unwrap();
            let alias = short.file_name().unwrap().to_str().unwrap();
            assert!(outer.scope().unwrap().directory(alias).is_err());
        }
        let redirect = root.path("redirect");
        if create_directory_symlink(&profile, &redirect).is_ok() {
            assert!(Root::new(redirect.join("Notes")).is_err());
        }
    }
}
