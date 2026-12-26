use std::{ptr, slice};

use uuid::Uuid;
use windows_sys::Win32::Security::Credentials::{
    CRED_PERSIST_SESSION, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree, CredReadW,
    CredWriteW,
};

use super::Failure;

pub(super) struct Credential(Vec<u16>);

impl Credential {
    pub(super) fn store(mut token: String) -> Result<Self, Failure> {
        if token.len() != 43
            || !token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        {
            return Err(Failure::Invalid);
        }
        let mut name: Vec<_> = format!("Leafdown/{}", Uuid::new_v4())
            .encode_utf16()
            .chain([0])
            .collect();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: name.as_mut_ptr(),
            CredentialBlob: token.as_mut_ptr(),
            CredentialBlobSize: token.len() as u32,
            Persist: CRED_PERSIST_SESSION,
            ..Default::default()
        };
        if unsafe { CredWriteW(&credential, 0) } == 0 {
            return Err(Failure::Storage);
        }
        Ok(Self(name))
    }

    pub(super) fn read(&self) -> Result<String, Failure> {
        let mut credential = ptr::null_mut();
        unsafe {
            if CredReadW(self.0.as_ptr(), CRED_TYPE_GENERIC, 0, &mut credential) == 0 {
                return Err(Failure::Storage);
            }
            let data = &*credential;
            let token = if data.CredentialBlobSize == 43 && !data.CredentialBlob.is_null() {
                std::str::from_utf8(slice::from_raw_parts(data.CredentialBlob, 43))
                    .ok()
                    .map(str::to_owned)
            } else {
                None
            };
            CredFree(credential.cast());
            token.ok_or(Failure::Storage)
        }
    }
}

impl Drop for Credential {
    fn drop(&mut self) {
        unsafe {
            CredDeleteW(self.0.as_ptr(), CRED_TYPE_GENERIC, 0);
        }
    }
}
