use std::{
    fs::{self, OpenOptions},
    net::Ipv4Addr,
    os::windows::{fs::OpenOptionsExt, process::CommandExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use serde::Deserialize;
use windows_sys::Win32::{
    Storage::FileSystem::FILE_SHARE_READ, System::Threading::CREATE_NO_WINDOW,
};

use super::Error;
use crate::document::{fingerprint_bytes, fingerprint_reader};

#[cfg(not(test))]
const API: &str = "https://lancert.dev";
#[cfg(not(test))]
const DIRECTORY: &str = "https://acme-v02.api.letsencrypt.org/directory";
#[cfg(not(test))]
const ZONE: &str = "lancert.dev";

#[cfg(test)]
pub(super) const API: &str = "http://127.0.0.1:18443";
#[cfg(test)]
pub(super) const DIRECTORY: &str = "https://127.0.0.1:14000/dir";
#[cfg(test)]
const ZONE: &str = "lancert.test";

#[derive(Deserialize)]
struct Registration {
    target_ip: Ipv4Addr,
    api_url: String,
    acme_directory: String,
    credentials: Credentials,
}

#[derive(Deserialize)]
struct Credentials {
    hostname: String,
    subdomain: String,
    fulldomain: String,
    username: uuid::Uuid,
    password: String,
}

pub(super) fn registration(dir: &Path, address: Ipv4Addr) -> Result<String, Error> {
    let name = format!("{}.json", address.to_string().replace('.', "_"));
    let folder = dir.join("registrations");
    let mut entries = fs::read_dir(&folder).map_err(|_| Error::Registration)?;
    if entries
        .next()
        .transpose()?
        .is_none_or(|e| e.file_name() != name.as_str())
        || entries.next().is_some()
    {
        return Err(Error::Registration);
    }
    let data: Registration =
        serde_json::from_slice(&fs::read(folder.join(name))?).map_err(|_| Error::Registration)?;
    let c = data.credentials;
    let label = &c.subdomain;
    if data.target_ip != address
        || data.api_url != API
        || data.acme_directory != DIRECTORY
        || label.is_empty()
        || label.len() > 63
        || label.starts_with('-')
        || label.ends_with('-')
        || !label
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        || c.hostname != format!("{label}.{ZONE}")
        || c.fulldomain != format!("_acme-challenge.{}", c.hostname)
        || c.username.is_nil()
        || c.password.is_empty()
    {
        return Err(Error::Registration);
    }
    Ok(c.hostname)
}

pub(super) fn account(dir: &Path) -> Result<(), Error> {
    let base = dir
        .join("accounts")
        .join(fingerprint_bytes(DIRECTORY.as_bytes()));
    if !fs::read(base.with_extension("pem"))?.starts_with(b"-----BEGIN EC PRIVATE KEY-----")
        || fs::read(base.with_extension("terms"))? != b"accepted\n"
    {
        return Err(Error::Registration);
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Operation {
    Register(Ipv4Addr),
    Renew,
    Disable(Ipv4Addr),
}

pub(super) struct Cli(pub(super) PathBuf);

impl Cli {
    pub(super) fn invoke(
        &self,
        dir: &Path,
        operation: Operation,
        lock: &fs::File,
    ) -> Result<(), Error> {
        let file = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(&self.0)
            .map_err(|_| Error::Helper)?;
        if !self.0.is_absolute()
            || fingerprint_reader(&file).map_err(|_| Error::Helper)? != env!("LANCERT_SHA256")
        {
            return Err(Error::Helper);
        }
        let mut command = Command::new(&self.0);
        command
            .creation_flags(CREATE_NO_WINDOW)
            .env_clear()
            .env(
                "SystemRoot",
                std::env::var_os("SystemRoot").ok_or(Error::Helper)?,
            )
            .current_dir(dir)
            // The empty lock file stays exclusively open even if Desktop exits first.
            .stdin(Stdio::from(lock.try_clone()?))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .args([
                "--api-url",
                API,
                "--acme-directory",
                DIRECTORY,
                "--config-dir",
            ])
            .arg(dir);
        #[cfg(test)]
        command
            .args(["--dns-server", "127.0.0.1:15353", "--ca-cert"])
            .arg(std::env::var_os("LEAFDOWN_PEBBLE_CA").ok_or(Error::Helper)?);
        match operation {
            Operation::Register(address) => command.arg("--accept-terms").arg(address.to_string()),
            Operation::Renew => command.arg("renew"),
            Operation::Disable(address) => {
                command.args(["disable", "--yes"]).arg(address.to_string())
            }
        };
        let mut child = command.spawn().map_err(|_| Error::Helper)?;
        let deadline = Instant::now() + Duration::from_mins(4);
        loop {
            match child.try_wait() {
                Ok(Some(status)) => return status.success().then_some(()).ok_or(Error::Provider),
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(150)),
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(Error::Provider);
                }
            }
        }
    }
}
