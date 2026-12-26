use std::{
    net::{Ipv4Addr, SocketAddr},
    path::PathBuf,
    sync::{Arc, Mutex, PoisonError},
};

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, RunEvent, Runtime,
    menu::{Menu, MenuEvent, MenuItem},
    tray::TrayIconBuilder,
};

use self::{
    api::Service,
    server::{Bound, Server},
};
use crate::{
    hosting_security::{HostingSecurity, RemoteSettings, SecureHost, SharedRoot},
    launch,
    mutation::files::Root,
    window,
};

mod api;
mod browser;
pub(crate) mod contract;
mod mcp;
mod server;
#[cfg(test)]
pub(crate) mod tests;

const TRAY: &str = "document-host";
const CHANGED: &str = "leafdown://hosting-changed";

#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum HostError {
    InvalidRoot,
    Tray,
    Transport,
    Listener,
    AlreadyRunning,
    Unavailable,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Settings {
    folder: PathBuf,
    remote: Option<RemoteSettings>,
    write: bool,
    organize: bool,
    open_label: String,
    stop_label: String,
    quit_label: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    folder: PathBuf,
    url: String,
    certificate_sha256: String,
    write: bool,
    organize: bool,
}

struct Running {
    status: Status,
    live: Option<Live>,
}

struct Live {
    server: Server,
    security: SecureHost,
}

#[derive(Default)]
pub(crate) struct Hosting(Mutex<Option<Running>>);

impl Hosting {
    fn status(&self) -> Option<Status> {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
            .map(|run| run.status.clone())
    }

    #[cfg(test)]
    fn start(
        &self,
        security: &HostingSecurity,
        settings: &Settings,
        root: Root,
        port: u16,
        tray: impl FnOnce() -> Result<(), HostError>,
    ) -> Result<Status, HostError> {
        self.start_with(
            settings,
            root,
            (Ipv4Addr::LOCALHOST, port).into(),
            None,
            |address, roots| {
                security
                    .start(address, roots)
                    .map_err(|_| HostError::Transport)
            },
            tray,
        )
    }

    fn start_with(
        &self,
        settings: &Settings,
        root: Root,
        requested: SocketAddr,
        receipts: Option<PathBuf>,
        secure: impl FnOnce(SocketAddr, Vec<SharedRoot>) -> Result<SecureHost, HostError>,
        tray: impl FnOnce() -> Result<(), HostError>,
    ) -> Result<Status, HostError> {
        let mut state = self.0.lock().map_err(|_| HostError::Unavailable)?;
        if state.is_some() {
            return Err(HostError::AlreadyRunning);
        }
        let local = requested
            .ip()
            .is_loopback()
            .then(|| Bound::bind(requested))
            .transpose()?;
        let address = local.as_ref().map_or(requested, |bound| bound.address);
        let id = root.host_id();
        let write = root.writable && settings.write;
        let organize = root.writable && settings.organize;
        let name = root
            .path()
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or(HostError::InvalidRoot)?;
        let security = secure(
            address,
            vec![SharedRoot {
                id,
                name: name.to_owned(),
                write,
                organize,
            }],
        )?;
        let router = routes(&security, root, receipts);
        tray()?;
        let bound = match local {
            Some(bound) => bound,
            None => Bound::bind(requested)?,
        };
        let server = bound.serve(router, security.acceptor())?;
        let status = Status {
            folder: settings.folder.clone(),
            url: format!("{}/api/v1/{id}", security.origin()),
            certificate_sha256: security.fingerprint().to_owned(),
            write,
            organize,
        };
        *state = Some(Running {
            status: status.clone(),
            live: Some(Live { server, security }),
        });
        Ok(status)
    }

    fn drain(&self) {
        let mut state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(run) = state.as_mut().and_then(|active| active.live.take()) {
            run.server.shutdown();
            drop(run.security);
        }
    }

    fn finish_stop(&self, remove_tray: impl FnOnce()) -> bool {
        let mut state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if state.as_ref().is_none_or(|active| active.live.is_some()) {
            return false;
        }
        remove_tray();
        *state = None;
        true
    }

    fn shutdown(&self) {
        self.drain();
        self.finish_stop(|| {});
    }
}

fn routes(security: &SecureHost, root: Root, receipts: Option<PathBuf>) -> axum::Router {
    let service = Arc::new(Service {
        id: root.host_id(),
        root,
        security: security.policy(),
        receipts,
    });
    let documents = api::router(service.clone()).fallback(browser::asset);
    security.wrap_with_mcp(documents, service.id, mcp::endpoint(service))
}

fn install_tray(app: &AppHandle, settings: &Settings) -> Result<(), HostError> {
    let item = |id: &str, label: &str| {
        if label.trim().is_empty() || label.len() > 256 || label.chars().any(char::is_control) {
            return Err(HostError::Tray);
        }
        MenuItem::with_id(app, id, label, true, None::<&str>).map_err(|_| HostError::Tray)
    };
    let open = item("host-open", &settings.open_label)?;
    let stop = item("host-stop", &settings.stop_label)?;
    let quit = item("host-quit", &settings.quit_label)?;
    let menu = Menu::with_items(app, &[&open, &stop, &quit]).map_err(|_| HostError::Tray)?;
    let icon = app.default_window_icon().ok_or(HostError::Tray)?;
    TrayIconBuilder::with_id(TRAY)
        .icon(icon.clone())
        .tooltip("Leafdown")
        .menu(&menu)
        .build(app)
        .map_err(|_| HostError::Tray)?;
    Ok(())
}

pub(crate) fn on_menu(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        "host-open" => launch::show_editor(app),
        "host-stop" => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let _ = stop_hosting(app).await;
            });
        }
        "host-quit" => window::quit_from_tray(app),
        _ => {}
    }
}

pub(crate) fn on_run(app: &AppHandle, event: RunEvent) {
    match event {
        RunEvent::ExitRequested {
            code: None, api, ..
        } if app.state::<Hosting>().status().is_some() => api.prevent_exit(),
        RunEvent::Exit => app.state::<Hosting>().shutdown(),
        _ => {}
    }
}

#[tauri::command]
pub(crate) async fn start_hosting(app: AppHandle, settings: Settings) -> Result<Status, HostError> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = Root::new(settings.folder.clone()).map_err(|_| HostError::InvalidRoot)?;
        for dir in [
            app.path().app_data_dir(),
            app.path().app_local_data_dir(),
            app.path().app_config_dir(),
            app.path().app_log_dir(),
        ] {
            let private = dir.map_err(|_| HostError::InvalidRoot)?;
            let private = dunce::canonicalize(&private).unwrap_or(private);
            let path = root.path();
            if path.starts_with(&private) || private.starts_with(path) {
                return Err(HostError::InvalidRoot);
            }
        }
        let remote = settings
            .remote
            .as_ref()
            .map(|config| config.verify(root.path()))
            .transpose()
            .map_err(|_| HostError::Transport)?;
        let receipts = app
            .path()
            .app_local_data_dir()
            .map_err(|_| HostError::Unavailable)?
            .join("connected-receipts")
            .join(root.host_id().to_string());
        let address = remote.as_ref().map_or_else(
            || (Ipv4Addr::LOCALHOST, 0).into(),
            |remote| remote.address(),
        );
        let (send, receive) = std::sync::mpsc::channel();
        let handle = app.clone();
        app.run_on_main_thread(move || {
            let host = handle.state::<Hosting>();
            let result = host.start_with(
                &settings,
                root,
                address,
                Some(receipts),
                |address, roots| {
                    let security = handle.state::<HostingSecurity>();
                    match remote {
                        Some(identity) => security.activate(identity, roots),
                        None => security.start(address, roots),
                    }
                    .map_err(|_| HostError::Transport)
                },
                || install_tray(&handle, &settings),
            );
            if result.is_err() && host.status().is_none() {
                handle.remove_tray_by_id(TRAY);
            }
            if result.is_ok() {
                let _ = handle.emit(CHANGED, ());
            }
            let _ = send.send(result);
        })
        .map_err(|_| HostError::Unavailable)?;
        receive.recv().map_err(|_| HostError::Unavailable)?
    })
    .await
    .map_err(|_| HostError::Unavailable)?
}

#[tauri::command]
pub(crate) fn hosting_status(app: AppHandle) -> Option<Status> {
    app.state::<Hosting>().status()
}

#[tauri::command]
pub(crate) async fn stop_hosting(app: AppHandle) -> Result<(), HostError> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Hosting>().drain();
        let (send, receive) = std::sync::mpsc::channel();
        let handle = app.clone();
        app.run_on_main_thread(move || {
            if handle.state::<Hosting>().finish_stop(|| {
                handle.remove_tray_by_id(TRAY);
            }) {
                let _ = handle.emit(CHANGED, ());
                if handle.webview_windows().is_empty() {
                    handle.exit(0);
                }
            }
            let _ = send.send(());
        })
        .map_err(|_| HostError::Unavailable)?;
        receive.recv().map_err(|_| HostError::Unavailable)
    })
    .await
    .map_err(|_| HostError::Unavailable)?
}

pub(crate) fn quit_completed<R: Runtime>(closed: &tauri::Window<R>) {
    let app = closed.app_handle();
    if app.state::<Hosting>().status().is_some()
        && app
            .webview_windows()
            .keys()
            .all(|label| label == closed.label())
    {
        app.exit(0);
    }
}
