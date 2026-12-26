use std::{ptr, slice, sync::Mutex};

use aws_lc_rs::{
    rand::SystemRandom,
    signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair},
};
use uuid::Uuid;
use windows_sys::Win32::{
    Foundation::{ERROR_NOT_FOUND, GetLastError},
    Security::Credentials::{
        CRED_MAX_CREDENTIAL_BLOB_SIZE, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW,
        CredDeleteW, CredEnumerateW, CredFree, CredReadW, CredWriteW,
    },
};

use super::{AdminError, Enrollment};

type Result<T> = std::result::Result<T, AdminError>;

// CredEnumerateW can omit a just-written target while other credential operations are in flight.
static CREDENTIALS: Mutex<()> = Mutex::new(());

pub(crate) struct Store(String);

fn credential_prefix(isolated: bool, development: bool) -> String {
    if isolated {
        format!("Leafdown/Test/{}/", Uuid::new_v4())
    } else if development {
        "Leafdown/Dev/Browser/".into()
    } else {
        "Leafdown/Browser/".into()
    }
}

impl Default for Store {
    fn default() -> Self {
        Self(credential_prefix(
            cfg!(any(test, feature = "desktop-e2e")),
            tauri::is_dev(),
        ))
    }
}

fn blob(credential: &CREDENTIALW) -> Result<Vec<u8>> {
    if credential.Type != CRED_TYPE_GENERIC
        || credential.Persist != CRED_PERSIST_LOCAL_MACHINE
        || credential.CredentialBlob.is_null()
        || credential.CredentialBlobSize > CRED_MAX_CREDENTIAL_BLOB_SIZE
    {
        return Err(AdminError::Unavailable);
    }
    // CredentialBlob belongs to the CredReadW or CredEnumerateW allocation until CredFree.
    Ok(unsafe {
        slice::from_raw_parts(
            credential.CredentialBlob,
            credential.CredentialBlobSize as usize,
        )
    }
    .to_vec())
}

impl Store {
    fn target(&self, suffix: &str) -> Vec<u16> {
        self.0
            .encode_utf16()
            .chain(suffix.encode_utf16())
            .chain([0])
            .collect()
    }

    fn read(&self, suffix: &str) -> Result<Option<Vec<u8>>> {
        let _guard = CREDENTIALS.lock().map_err(|_| AdminError::Unavailable)?;
        let mut credential = ptr::null_mut();
        unsafe {
            if CredReadW(
                self.target(suffix).as_ptr(),
                CRED_TYPE_GENERIC,
                0,
                &mut credential,
            ) == 0
            {
                return if GetLastError() == ERROR_NOT_FOUND {
                    Ok(None)
                } else {
                    Err(AdminError::Unavailable)
                };
            }
            let data = blob(&*credential);
            CredFree(credential.cast());
            data.map(Some)
        }
    }

    fn write(&self, suffix: &str, mut bytes: Vec<u8>) -> Result<()> {
        let _guard = CREDENTIALS.lock().map_err(|_| AdminError::Unavailable)?;
        if bytes.len() > CRED_MAX_CREDENTIAL_BLOB_SIZE as usize {
            return Err(AdminError::Unavailable);
        }
        let mut target = self.target(suffix);
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: target.as_mut_ptr(),
            CredentialBlob: bytes.as_mut_ptr(),
            CredentialBlobSize: bytes.len() as u32,
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        if unsafe { CredWriteW(&credential, 0) } == 0 {
            return Err(AdminError::Unavailable);
        }
        Ok(())
    }

    fn delete(&self, suffix: &str) -> Result<()> {
        let _guard = CREDENTIALS.lock().map_err(|_| AdminError::Unavailable)?;
        unsafe {
            if CredDeleteW(self.target(suffix).as_ptr(), CRED_TYPE_GENERIC, 0) == 0
                && GetLastError() != ERROR_NOT_FOUND
            {
                return Err(AdminError::Unavailable);
            }
        }
        Ok(())
    }

    pub(super) fn installation(&self, create: bool) -> Result<EcdsaKeyPair> {
        let key = match self.read("Installation")? {
            Some(key) => key,
            None if create => {
                let key = EcdsaKeyPair::generate_pkcs8(
                    &ECDSA_P256_SHA256_FIXED_SIGNING,
                    &SystemRandom::new(),
                )
                .map_err(|_| AdminError::Unavailable)?;
                self.write("Installation", key.as_ref().to_vec())?;
                self.read("Installation")?.ok_or(AdminError::Unavailable)?
            }
            None => return Err(AdminError::Unavailable),
        };
        EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &key)
            .map_err(|_| AdminError::Unavailable)
    }

    pub(super) fn save(&self, device: &Enrollment) -> Result<()> {
        self.write(
            &format!("Device/{}", device.info.id),
            serde_json::to_vec(device).map_err(|_| AdminError::Unavailable)?,
        )
    }

    pub(super) fn remove(&self, id: Uuid) -> Result<()> {
        self.delete(&format!("Device/{id}"))
    }

    #[cfg(test)]
    pub(super) fn lose_installation(&self) {
        self.delete("Installation").unwrap();
    }

    pub(super) fn load(&self, id: Uuid) -> Result<Enrollment> {
        let data = self
            .read(&format!("Device/{id}"))?
            .ok_or(AdminError::InvalidGrant)?;
        let record: Enrollment =
            serde_json::from_slice(&data).map_err(|_| AdminError::Unavailable)?;
        if record.info.id != id {
            return Err(AdminError::InvalidGrant);
        }
        Ok(record)
    }

    pub(super) fn list(&self) -> Result<Vec<Enrollment>> {
        let _guard = CREDENTIALS.lock().map_err(|_| AdminError::Unavailable)?;
        let mut count = 0;
        let mut credentials = ptr::null_mut();
        unsafe {
            if CredEnumerateW(
                self.target("Device/*").as_ptr(),
                0,
                &mut count,
                &mut credentials,
            ) == 0
            {
                return if GetLastError() == ERROR_NOT_FOUND {
                    Ok(Vec::new())
                } else {
                    Err(AdminError::Unavailable)
                };
            }
            let records = slice::from_raw_parts(credentials, count as usize)
                .iter()
                .map(|item| {
                    serde_json::from_slice(&blob(&**item)?).map_err(|_| AdminError::Unavailable)
                })
                .collect();
            CredFree(credentials.cast());
            records
        }
    }
}

#[cfg(any(test, feature = "desktop-e2e"))]
impl Drop for Store {
    fn drop(&mut self) {
        for device in self.list().unwrap_or_default() {
            let _ = self.remove(device.info.id);
        }
        let _ = self.delete("Installation");
    }
}

#[test]
fn isolated_credentials_are_unique_even_in_packaged_test_builds() {
    let installed = credential_prefix(false, false);
    let development = credential_prefix(false, true);
    assert_ne!(installed, development);
    for dev in [false, true] {
        let first = credential_prefix(true, dev);
        let second = credential_prefix(true, dev);
        assert_ne!(first, second);
        assert!(!first.starts_with(&installed));
        assert!(!first.starts_with(&development));
    }
    assert_ne!(Store::default().0, Store::default().0);
}
