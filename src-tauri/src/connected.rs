mod credential;
#[cfg(test)]
mod tests;

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{Client, Method, header, redirect};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, Url, Window};
use uuid::Uuid;

use self::credential::Credential;

const MAX_RESPONSE: usize = 8 * 1024 * 1024;

#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Failure {
    Invalid,
    Storage,
    Unavailable,
    TooLarge,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Connection {
    url: String,
    token: String,
    certificate: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Request {
    kind: String,
    method: String,
    path: String,
    destination: Option<String>,
    revision: Option<String>,
    operation: Option<Uuid>,
    assets: Option<String>,
    body: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Reply {
    status: u16,
    replayed: bool,
    revision: Option<String>,
    paired: bool,
    body: String,
}

struct ClientSession {
    client: Client,
    url: Url,
    token: Credential,
    id: Uuid,
}

impl ClientSession {
    fn new(connection: Connection) -> Result<Self, Failure> {
        let url = Url::parse(&connection.url).map_err(|_| Failure::Invalid)?;
        let root = url
            .path()
            .strip_prefix("/api/v1/")
            .and_then(|s| Uuid::parse_str(s).ok())
            .ok_or(Failure::Invalid)?;
        if connection.url != format!("{}/api/v1/{root}", url.origin().ascii_serialization())
            || url.scheme() != "https"
        {
            return Err(Failure::Invalid);
        }
        let mut client = Client::builder()
            .https_only(true)
            .no_proxy()
            .redirect(redirect::Policy::none())
            .timeout(Duration::from_secs(30));
        if url.host_str() == Some("127.0.0.1") {
            let der = STANDARD
                .decode(connection.certificate.ok_or(Failure::Invalid)?)
                .map_err(|_| Failure::Invalid)?;
            let (_, cert) =
                x509_parser::parse_x509_certificate(&der).map_err(|_| Failure::Invalid)?;
            if cert.is_ca() || !cert.validity().is_valid() || cert.issuer() != cert.subject() {
                return Err(Failure::Invalid);
            }
            client = client.tls_certs_only([
                reqwest::Certificate::from_der(&der).map_err(|_| Failure::Invalid)?
            ]);
        } else if url.domain().is_none() || connection.certificate.is_some() {
            return Err(Failure::Invalid);
        }
        Ok(Self {
            client: client.build().map_err(|_| Failure::Unavailable)?,
            url,
            token: Credential::store(connection.token)?,
            id: Uuid::new_v4(),
        })
    }

    async fn send(&self, request: Request) -> Result<Reply, Failure> {
        let method = match (request.method.as_str(), request.kind.as_str()) {
            ("GET", "session" | "documents" | "directories" | "assets") => Method::GET,
            ("PUT", "documents" | "directories") => Method::PUT,
            ("POST", "documents" | "directories" | "remote-images") => Method::POST,
            ("DELETE", "documents" | "directories") => Method::DELETE,
            _ => return Err(Failure::Invalid),
        };
        let mut url = self.url.clone();
        url.path_segments_mut()
            .map_err(|_| Failure::Invalid)?
            .push(&request.kind);
        if !request.path.is_empty() {
            url.query_pairs_mut().append_pair("path", &request.path);
        }
        if let Some(to) = request.destination {
            url.query_pairs_mut().append_pair("destination", &to);
        }
        let mut call = self
            .client
            .request(method, url)
            .bearer_auth(self.token.read()?);
        if let Some(revision) = request.revision {
            call = if revision == "*" {
                call.header(header::IF_NONE_MATCH, "*")
            } else {
                call.header(header::IF_MATCH, revision)
            };
        }
        if let Some(id) = request.operation {
            call = call.header("x-leafdown-operation", id.to_string());
        }
        if let Some(assets) = request.assets {
            if assets.len() > 8192 || STANDARD.decode(&assets).is_err() {
                return Err(Failure::Invalid);
            }
            call = call.header("x-leafdown-assets", assets);
        }
        if let Some(body) = request.body {
            if body.len() > MAX_RESPONSE {
                return Err(Failure::TooLarge);
            }
            call = call.body(STANDARD.decode(body).map_err(|_| Failure::Invalid)?);
        }
        let mut response = call.send().await.map_err(|_| Failure::Unavailable)?;
        let status = response.status().as_u16();
        let replayed = response
            .headers()
            .get("x-leafdown-replayed")
            .is_some_and(|value| value == "true");
        let revision = response
            .headers()
            .get(header::ETAG)
            .and_then(|h| h.to_str().ok())
            .map(str::to_owned);
        let paired = response
            .headers()
            .get("x-leafdown-drawing")
            .is_some_and(|h| h == "paired");
        let limit = if request.kind == "remote-images" {
            crate::remote_image::MAX_IMAGE_BYTES
        } else {
            MAX_RESPONSE
        };
        let mut bytes = Vec::new();
        if response.status().is_success() {
            while let Some(chunk) = response.chunk().await.map_err(|_| Failure::Unavailable)? {
                if bytes.len() + chunk.len() > limit {
                    return Err(Failure::TooLarge);
                }
                bytes.extend_from_slice(&chunk);
            }
        }
        Ok(Reply {
            status,
            replayed,
            revision,
            paired,
            body: STANDARD.encode(bytes),
        })
    }
}

#[derive(Default)]
pub(crate) struct Connections(Mutex<HashMap<String, Arc<ClientSession>>>);

impl Connections {
    pub(crate) fn forget(&self, label: &str) {
        if let Ok(mut sessions) = self.0.lock() {
            sessions.remove(label);
        }
    }
}

#[tauri::command]
pub(crate) async fn open_connected_window(app: AppHandle, window: Window) -> Result<(), Failure> {
    crate::window::create_window(&app, format!("connected-{}", Uuid::new_v4()), Some(&window))
        .map(|_| ())
        .map_err(|_| Failure::Unavailable)
}

#[tauri::command]
pub(crate) async fn connect_folder(
    window: Window,
    connection: Connection,
) -> Result<Uuid, Failure> {
    if !window.label().starts_with("connected-") {
        return Err(Failure::Invalid);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let session = ClientSession::new(connection)?;
        let id = session.id;
        let state = window.state::<Connections>();
        let mut sessions = state.0.lock().map_err(|_| Failure::Unavailable)?;
        if window.get_webview_window(window.label()).is_none() {
            return Err(Failure::Unavailable);
        }
        sessions.insert(window.label().to_owned(), Arc::new(session));
        Ok(id)
    })
    .await
    .map_err(|_| Failure::Unavailable)?
}

#[tauri::command]
pub(crate) async fn connected_request(
    window: Window,
    connections: State<'_, Connections>,
    id: Uuid,
    request: Request,
) -> Result<Reply, Failure> {
    let session = connections
        .0
        .lock()
        .map_err(|_| Failure::Unavailable)?
        .get(window.label())
        .filter(|session| session.id == id)
        .cloned()
        .ok_or(Failure::Invalid)?;
    session.send(request).await
}

#[tauri::command]
pub(crate) fn disconnect_folder(window: Window, connections: State<'_, Connections>, id: Uuid) {
    if let Ok(mut sessions) = connections.0.lock() {
        sessions.retain(|label, session| label != window.label() || session.id != id);
    }
}
