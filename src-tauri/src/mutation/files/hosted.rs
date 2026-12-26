use std::{
    fs::File,
    io::{self, Write},
    os::windows::io::{AsRawHandle, FromRawHandle},
    path::Path,
    ptr::{null, null_mut},
};

use sha2::{Digest, Sha256};
use uuid::Uuid;
use windows_sys::Win32::{
    Foundation::{GENERIC_READ, INVALID_HANDLE_VALUE},
    Storage::FileSystem::{
        CreateDirectoryTransactedW, CreateFileTransactedW, DeleteFileTransactedW,
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, OPEN_EXISTING,
        RemoveDirectoryTransactedW,
    },
};

use super::{
    Directory, Entry, Error, Result, Root, Scope, Transaction, actual_path, bounded, identity, pin,
    wide,
};
use crate::{
    document::{drawing, fingerprint_bytes},
    folder::valid_entry_name,
};

impl Root {
    pub(crate) fn host_id(&self) -> Uuid {
        let hash = Sha256::digest(format!("leafdown-root:{:?}:{:?}", self.id, self.path));
        let mut bytes = [0; 16];
        bytes.copy_from_slice(&hash[..16]);
        Uuid::from_bytes(bytes)
    }

    pub(crate) fn path(&self) -> &Path {
        dunce::simplified(&self.path)
    }
}
impl Scope {
    pub(crate) fn receipt_path(&self, id: Uuid) -> std::path::PathBuf {
        self.path.join(id.to_string())
    }

    pub(crate) fn receipt(&self, id: Uuid, digest: &str) -> Result<Option<String>> {
        let file = match pin(&self.receipt_path(id), false) {
            Err(Error::Missing) => return Ok(None),
            other => other?,
        };
        let bytes = bounded(&file, 129)?;
        let (request, outcome) = std::str::from_utf8(&bytes)
            .ok()
            .and_then(|s| s.split_once(':'))
            .ok_or(Error::Conflict)?;
        if request != digest
            || outcome.len() != 64
            || !outcome.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err(Error::Conflict);
        }
        Ok(Some(outcome.to_owned()))
    }

    pub(crate) fn asset(&self, relative: &str, limit: u64) -> Result<Vec<u8>> {
        self.pin_asset(relative, limit).map(|(bytes, _, _)| bytes)
    }

    pub(crate) fn pin_asset(
        &self,
        relative: &str,
        limit: u64,
    ) -> Result<(Vec<u8>, File, Directory<'_>)> {
        let (parent, name) = relative.rsplit_once('/').unwrap_or(("", relative));
        if !valid_entry_name(name) {
            return Err(Error::InvalidArguments);
        }
        let directory = self.directory(parent)?;
        let file = pin(&directory.path.join(name), false)?;
        Ok((bounded(&file, limit)?, file, directory))
    }
}
pub(super) fn directory_revision(file: &File) -> Result<String> {
    let id = identity(file, true)?;
    Ok(fingerprint_bytes(
        format!("{:?}:{id:?}", actual_path(file)?).as_bytes(),
    ))
}

impl Directory<'_> {
    pub(crate) fn revision(&self) -> Result<String> {
        directory_revision(&pin(&self.path, true)?)
    }
}

impl Entry<'_> {
    pub(crate) fn move_document(&self, target: &Entry, expected: &str) -> Result<String> {
        if !std::ptr::eq(self.scope, target.scope) {
            return Err(Error::Denied);
        }
        let tx = Transaction::new()?;
        let source = drawing::sibling(&self.path);
        let companion = match tx.open(&source, false) {
            Ok(file) => {
                identity(&file, false)?;
                if actual_path(&file)? != source {
                    return Err(Error::Denied);
                }
                Some(bounded(&file, drawing::LIMIT)?)
            }
            Err(Error::Missing) => {
                tx.reserve_companion(&self.path)?;
                None
            }
            Err(error) => return Err(error),
        };
        let file = tx.open(&self.path, false)?;
        if actual_path(&file)? != self.path {
            return Err(Error::Denied);
        }
        let doc = self.document(file, companion.as_deref().map(fingerprint_bytes))?;
        if doc.revision != expected {
            return Err(Error::Conflict);
        }
        let next = if let Some(data) = companion {
            let moved =
                drawing::moved_bytes(&self.path, &target.path, &data).map_err(|_| Error::Denied)?;
            tx.open(&drawing::sibling(&target.path), true)?
                .write_all(&moved)?;
            tx.remove_file(&source)?;
            Some(fingerprint_bytes(&moved))
        } else {
            tx.reserve_companion(&target.path)?;
            None
        };
        let mut output = tx.open(&target.path, true)?;
        output.write_all(&doc.bytes)?;
        let revision = target.revision(&output, &doc.bytes, next.as_deref())?;
        drop(output);
        drop(doc);
        tx.remove_file(&self.path)?;
        tx.commit()?;
        Ok(revision)
    }

    pub(crate) fn delete_document(&self, expected: &str) -> Result<()> {
        let tx = Transaction::new()?;
        self.transfer_document(&tx, None, expected)?;
        tx.commit()
    }

    pub(super) fn transfer_document(
        &self,
        tx: &Transaction,
        to: Option<&Path>,
        expected: &str,
    ) -> Result<()> {
        tx.reserve_companion(&self.path)?;
        if let Some(target) = to {
            tx.reserve_companion(target)?;
        }
        let file = tx.open(&self.path, false)?;
        if actual_path(&file)? != self.path {
            return Err(Error::Denied);
        }
        let doc = self.document(file, None)?;
        if doc.revision != expected {
            return Err(Error::Conflict);
        }
        if let Some(target) = to {
            tx.open(target, true)?.write_all(&doc.bytes)?;
        }
        drop(doc);
        tx.remove_file(&self.path)
    }
}
impl Transaction {
    pub(super) fn mkdir(&self, path: &Path) -> Result<()> {
        if unsafe {
            CreateDirectoryTransactedW(null(), wide(path).as_ptr(), null(), self.0.as_raw_handle())
        } == 0
        {
            return Err(io::Error::last_os_error().into());
        }
        Ok(())
    }

    pub(super) fn remove_directory(&self, path: &Path) -> Result<()> {
        if unsafe { RemoveDirectoryTransactedW(wide(path).as_ptr(), self.0.as_raw_handle()) } == 0 {
            return Err(Error::Conflict);
        }
        Ok(())
    }

    pub(super) fn remove_file(&self, path: &Path) -> Result<()> {
        if unsafe { DeleteFileTransactedW(wide(path).as_ptr(), self.0.as_raw_handle()) } == 0 {
            return Err(io::Error::last_os_error().into());
        }
        Ok(())
    }

    pub(super) fn open_directory(&self, path: &Path) -> Result<File> {
        let raw = unsafe {
            CreateFileTransactedW(
                wide(path).as_ptr(),
                GENERIC_READ,
                FILE_SHARE_READ,
                null(),
                OPEN_EXISTING,
                FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS,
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
}
