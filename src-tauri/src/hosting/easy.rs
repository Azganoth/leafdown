use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;
use windows_sys::Win32::System::WindowsProgramming::{
    QueryInterruptTime, QueryUnbiasedInterruptTime,
};

use self::{
    cli::{Cli, Operation},
    network::{Adapter, Endpoint},
    private::Store,
};
use super::{CHANGED, Hosting, Status};
use crate::{
    document::fingerprint_bytes,
    hosting_security::{RemoteSettings, VerifiedRemote},
};

mod cli;
#[cfg(test)]
mod failures;
mod network;
mod private;
#[cfg(test)]
mod tests;

const CHECK_SECONDS: u64 = 6 * 3600;
const PROBLEM: &str = "leafdown://easy-hosting-problem";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Problem {
    host: Uuid,
    easy_configuration: Uuid,
    reason: Error,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Error {
    ConsentRequired,
    Interrupted,
    ConfigurationChanged,
    InvalidAddress,
    AddressChanged,
    Disconnected,
    Dns,
    Helper,
    Provider,
    Storage,
    Registration,
    Certificate,
    Busy,
}

impl From<std::io::Error> for Error {
    fn from(_: std::io::Error) -> Self {
        Self::Storage
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Action {
    Inspect,
    Prepare {
        folder: PathBuf,
        endpoint: Endpoint,
        replace: Option<Uuid>,
        publish_address: bool,
        accept_terms: bool,
    },
    Retire {
        configuration: Uuid,
        confirm: bool,
    },
}

impl Action {
    fn consent(&self) -> Result<(), Error> {
        match self {
            Self::Inspect
            | Self::Prepare {
                publish_address: true,
                accept_terms: true,
                ..
            }
            | Self::Retire { confirm: true, .. } => Ok(()),
            _ => Err(Error::ConsentRequired),
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Configuration {
    id: Uuid,
    endpoint: Endpoint,
    hostname: String,
    fingerprint: String,
    expires_at: u64,
    slot: bool,
    retry_after: u64,
    warning: Option<Error>,
}

impl Configuration {
    fn directory(&self, store: &Store) -> PathBuf {
        store
            .path
            .join(format!("{}-{}", self.id, u8::from(self.slot)))
    }

    fn validate(&self, store: &Store) -> Result<(), Error> {
        let dir = self.directory(store);
        store.validate(&dir)?;
        if cli::registration(&dir, self.endpoint.address)? != self.hostname {
            return Err(Error::Registration);
        }
        cli::account(&dir)
    }

    fn verify(
        &self,
        store: &Store,
        services: &impl Services,
        root: &Path,
    ) -> Result<VerifiedRemote, Error> {
        self.validate(store)?;
        let settings = RemoteSettings::managed(
            self.endpoint.address,
            self.endpoint.port,
            self.hostname.clone(),
            &self.directory(store),
        );
        let mut remote = services.verify(&settings, root)?;
        remote.easy_configuration = Some(self.id);
        Ok(remote)
    }

    fn record(&mut self, remote: &VerifiedRemote) {
        self.expires_at = remote.expires;
        self.fingerprint = fingerprint_bytes(&remote.certificate);
        self.retry_after = 0;
        self.warning = None;
    }

    fn recorded(
        &self,
        store: &Store,
        services: &impl Services,
        root: &Path,
    ) -> Result<VerifiedRemote, Error> {
        let remote = self.verify(store, services, root)?;
        if self.fingerprint != fingerprint_bytes(&remote.certificate)
            || self.expires_at != remote.expires
        {
            return Err(Error::Certificate);
        }
        Ok(remote)
    }
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct State {
    active: Option<Configuration>,
    inactive: Vec<Configuration>,
    pending: Option<Configuration>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Overview {
    adapters: Vec<Adapter>,
    active: Option<Configuration>,
    inactive: Vec<Configuration>,
    network_error: Option<Error>,
    restart_error: Option<Error>,
    restart_required: bool,
}

trait Services {
    fn invoke(&self, dir: &Path, operation: Operation, lock: &fs::File) -> Result<(), Error>;
    fn check(&self, endpoint: Endpoint) -> Result<(), Error> {
        endpoint.check()
    }
    fn dns(&self, endpoint: Endpoint, hostname: &str) -> Result<(), Error> {
        endpoint.resolve(hostname)
    }
    fn verify(&self, settings: &RemoteSettings, root: &Path) -> Result<VerifiedRemote, Error> {
        settings.verify(root).map_err(|_| Error::Certificate)
    }
}

impl Services for Cli {
    fn invoke(&self, dir: &Path, operation: Operation, lock: &fs::File) -> Result<(), Error> {
        self.invoke(dir, operation, lock)
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

impl Store {
    fn read(&self) -> Result<State, Error> {
        let mut state = self.load()?;
        if let Some(mut attempt) = state.pending.take() {
            let dir = attempt.directory(self);
            let registration = self
                .validate(&dir)
                .and_then(|()| cli::registration(&dir, attempt.endpoint.address));
            attempt.warning = Some(match registration {
                Ok(name) => {
                    attempt.hostname = name;
                    Error::Interrupted
                }
                Err(error) => error,
            });
            state.inactive.push(attempt);
            self.save(&state)?;
        }
        Ok(state)
    }

    fn prepare(
        &self,
        services: &impl Services,
        root: &Path,
        endpoint: Endpoint,
        replace: Option<Uuid>,
    ) -> Result<(), Error> {
        let mut state = self.read()?;
        if state.active.as_ref().map(|c| c.id) != replace {
            return Err(Error::ConfigurationChanged);
        }
        services.check(endpoint)?;
        let mut candidate = Configuration {
            id: Uuid::new_v4(),
            endpoint,
            hostname: String::new(),
            fingerprint: String::new(),
            expires_at: 0,
            slot: false,
            retry_after: 0,
            warning: None,
        };
        let dir = candidate.directory(self);
        fs::create_dir(&dir)?;
        state.pending = Some(candidate.clone());
        self.save(&state)?;
        state.pending = None;
        let outcome = services.invoke(&dir, Operation::Register(endpoint.address), &self.lock);
        self.validate(&dir)?;
        candidate.hostname = match cli::registration(&dir, endpoint.address) {
            Ok(name) => name,
            Err(error) => {
                self.save(&state)?;
                return Err(outcome.err().unwrap_or(error));
            }
        };
        let verified = outcome.and_then(|()| {
            services.check(endpoint)?;
            services.dns(endpoint, &candidate.hostname)?;
            candidate.verify(self, services, root)
        });
        let remote = match verified {
            Ok(verified) => verified,
            Err(error) => {
                candidate.warning = Some(error);
                state.inactive.push(candidate);
                self.save(&state)?;
                return Err(error);
            }
        };
        candidate.record(&remote);
        if let Some(old) = state.active.replace(candidate) {
            state.inactive.push(old);
        }
        self.save(&state)
    }

    fn retire(&self, services: &impl Services, id: Uuid) -> Result<(), Error> {
        let mut state = self.read()?;
        let index = state
            .inactive
            .iter()
            .position(|c| c.id == id)
            .ok_or(Error::ConfigurationChanged)?;
        let old = &state.inactive[index];
        let dir = old.directory(self);
        self.validate(&dir)?;
        if cli::registration(&dir, old.endpoint.address)? != old.hostname {
            return Err(Error::Registration);
        }
        services.invoke(&dir, Operation::Disable(old.endpoint.address), &self.lock)?;
        self.validate(&dir)?;
        if fs::read_dir(dir.join("registrations"))?.next().is_some() {
            return Err(Error::Registration);
        }
        state.inactive.remove(index);
        self.save(&state)
    }

    fn renew(
        &self,
        services: &impl Services,
        root: &Path,
        id: Uuid,
    ) -> Result<(VerifiedRemote, Configuration), Error> {
        let mut state = self.read()?;
        let current = state
            .active
            .take()
            .filter(|c| c.id == id)
            .ok_or(Error::ConfigurationChanged)?;
        services.check(current.endpoint)?;
        current.validate(self)?;
        services.dns(current.endpoint, &current.hostname)?;
        let existing = current.recorded(self, services, root);
        if current.retry_after > now() {
            return existing
                .map(|remote| (remote, current.clone()))
                .map_err(|_| current.warning.unwrap_or(Error::Certificate));
        }
        let mut next = current.clone();
        next.slot = !current.slot;
        let dir = next.directory(self);
        self.stage(&current.directory(self), &dir)?;
        let mut previous = current.clone();
        previous.retry_after = now() + CHECK_SECONDS;
        previous.warning = Some(Error::Interrupted);
        state.active = Some(previous.clone());
        self.save(&state)?;
        let renewed = services
            .invoke(&dir, Operation::Renew, &self.lock)
            .and_then(|()| {
                let remote = next.verify(self, services, root)?;
                let fingerprint = fingerprint_bytes(&remote.certificate);
                if (fingerprint == current.fingerprint && existing.is_err())
                    || (fingerprint != current.fingerprint && remote.expires <= current.expires_at)
                {
                    return Err(Error::Certificate);
                }
                Ok(remote)
            });
        let result = match renewed {
            Ok(remote) => {
                next.record(&remote);
                state.active = Some(next.clone());
                Ok((remote, next))
            }
            Err(error) => {
                previous.warning = Some(error);
                previous.retry_after = now() + CHECK_SECONDS;
                state.active = Some(previous.clone());
                existing.map(|remote| (remote, previous)).map_err(|_| error)
            }
        };
        self.save(&state)?;
        services.check(current.endpoint)?;
        services.dns(current.endpoint, &current.hostname)?;
        result
    }
}

fn store(app: &AppHandle) -> Result<Store, Error> {
    Store::open(
        &app.path()
            .app_local_data_dir()
            .map_err(|_| Error::Storage)?,
    )
}

fn helper(app: &AppHandle) -> Result<Cli, Error> {
    Ok(Cli(app
        .path()
        .resource_dir()
        .map_err(|_| Error::Helper)?
        .join("lancert/lancert.exe")))
}

fn overview(
    store: &Store,
    services: &impl Services,
    status: Option<Status>,
) -> Result<Overview, Error> {
    let state = store.read()?;
    let adapters = network::adapters(true)?;
    let running = status
        .zip(state.active.as_ref())
        .filter(|(run, c)| run.easy_configuration == Some(c.id));
    let network_error = state.active.as_ref().and_then(|c| {
        services.check(c.endpoint).err().or_else(|| {
            running.as_ref()?;
            c.validate(store)
                .and_then(|()| services.dns(c.endpoint, &c.hostname))
                .err()
        })
    });
    let restart = running
        .filter(|(run, c)| run.certificate_sha256 != c.fingerprint)
        .map(|(run, c)| {
            if let Some(error) = network_error {
                return Err(error);
            }
            c.recorded(store, services, &run.folder).map(|_| ())
        });
    Ok(Overview {
        adapters,
        active: state.active,
        inactive: state.inactive,
        network_error,
        restart_required: matches!(restart, Some(Ok(()))),
        restart_error: restart.and_then(Result::err),
    })
}

#[tauri::command]
pub(crate) async fn easy_hosting(app: AppHandle, action: Action) -> Result<Overview, Error> {
    action.consent()?;
    tauri::async_runtime::spawn_blocking(move || {
        let store = store(&app)?;
        let hosting = app.state::<Hosting>();
        match action {
            Action::Inspect => (),
            Action::Prepare {
                folder,
                endpoint,
                replace,
                ..
            } => {
                if hosting.status().is_some() {
                    return Err(Error::Busy);
                }
                let root = super::shared_root(&app, folder).map_err(|_| Error::Storage)?;
                let result = store.prepare(&helper(&app)?, root.path(), endpoint, replace);
                let _ = app.emit(CHANGED, ());
                result?;
            }
            Action::Retire { configuration, .. } => {
                store.retire(&helper(&app)?, configuration)?;
                let _ = app.emit(CHANGED, ());
            }
        }
        overview(&store, &helper(&app)?, hosting.status())
    })
    .await
    .map_err(|_| Error::Storage)?
}

pub(super) fn for_start(
    app: &AppHandle,
    root: &Path,
    id: Uuid,
) -> Result<(VerifiedRemote, Watch, Store), Error> {
    let store = store(app)?;
    let (remote, config) = store.renew(&helper(app)?, root, id)?;
    Ok((
        remote,
        Watch {
            config,
            root: root.to_owned(),
        },
        store,
    ))
}

pub(super) struct Watch {
    config: Configuration,
    root: PathBuf,
}

struct Schedule {
    next: u64,
    slept: u64,
}

fn sleep_time() -> u64 {
    // Interrupt time includes sleep. Unbiased interrupt time counts only awake time.
    let (mut total, mut awake) = (0, 0);
    unsafe {
        QueryInterruptTime(&mut total);
        QueryUnbiasedInterruptTime(&mut awake);
    }
    total.saturating_sub(awake) / 10_000
}

impl Schedule {
    fn new(time: u64, slept: u64) -> Self {
        Self {
            next: time + CHECK_SECONDS,
            slept,
        }
    }

    fn completed(&mut self, time: u64, retry_after: u64) {
        self.next = if retry_after > time {
            retry_after
        } else {
            time + CHECK_SECONDS
        };
    }

    fn tick(
        &mut self,
        time: u64,
        slept: u64,
        expires: u64,
        connected: Result<(), Error>,
    ) -> Result<bool, Error> {
        connected?;
        if time >= expires {
            return Err(Error::Certificate);
        }
        let woke = slept.saturating_sub(self.slept) > 100;
        self.slept = slept;
        if time >= self.next || woke {
            self.next = time + CHECK_SECONDS;
            return Ok(true);
        }
        Ok(false)
    }
}

impl Watch {
    pub(super) fn check(&self) -> Result<(), Error> {
        self.config.endpoint.check()
    }

    pub(super) fn monitor(self, app: AppHandle, run: Uuid) {
        let mut schedule = Schedule::new(now(), sleep_time());
        schedule.completed(now(), self.config.retry_after);
        tauri::async_runtime::spawn(async move {
            let id = self.config.id;
            let (completed, updates) = std::sync::mpsc::channel();
            let mut checking = false;
            loop {
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                if !app.state::<Hosting>().is_live(run) {
                    break;
                }
                let endpoint = self.config.endpoint;
                let connected = tauri::async_runtime::spawn_blocking(move || endpoint.check())
                    .await
                    .unwrap_or(Err(Error::Disconnected));
                if let Ok((time, retry_after)) = updates.try_recv() {
                    checking = false;
                    schedule.completed(time, retry_after);
                }
                match schedule.tick(now(), sleep_time(), self.config.expires_at, connected) {
                    Err(reason) => {
                        let _ = super::stop_run(app.clone(), Some(run)).await;
                        let _ = app.emit(
                            PROBLEM,
                            Problem {
                                host: run,
                                easy_configuration: id,
                                reason,
                            },
                        );
                        break;
                    }
                    Ok(false) => continue,
                    Ok(true) if checking => continue,
                    Ok(true) => (),
                }
                checking = true;
                let completed = completed.clone();
                let handle = app.clone();
                let root = self.root.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let mut retry_after = 0;
                    let result = store(&handle).and_then(|store| {
                        if !handle.state::<Hosting>().is_live(run) {
                            return Ok(());
                        }
                        let result = store.renew(&helper(&handle)?, &root, id);
                        retry_after = store.read()?.active.map_or(0, |c| c.retry_after);
                        result.map(|_| ())
                    });
                    let _ = completed.send((now(), retry_after));
                    if handle.state::<Hosting>().is_live(run) {
                        if let Err(reason) = result {
                            let _ = handle.emit(
                                PROBLEM,
                                Problem {
                                    host: run,
                                    easy_configuration: id,
                                    reason,
                                },
                            );
                        }
                        let _ = handle.emit(CHANGED, ());
                    }
                });
            }
        });
    }
}
