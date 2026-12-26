use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use axum::{Router, http::HeaderMap};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::State;
use tokio_rustls::TlsAcceptor;
use uuid::Uuid;

use crate::hosting::contract::{Access, Operation, Security, SecurityError};

mod assistant;
pub(crate) use assistant::AssistantAccess;
mod browser;
pub(crate) mod devices;
mod pairing;
pub(crate) use pairing::PairingAction;
mod remote;
pub(crate) use remote::{RemoteSettings, VerifiedRemote};
#[cfg(test)]
mod tests;
mod transport;

const PAIRING_LIFETIME: Duration = Duration::from_mins(10);
const GRANT_LIFETIME: Duration = Duration::from_hours(24);
const MAX_GRANTS: usize = 128;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SharedRoot {
    pub(crate) id: Uuid,
    pub(crate) name: String,
    pub(crate) write: bool,
    pub(crate) organize: bool,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Client {
    Browser,
    Desktop,
    Assistant,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Permissions {
    read: bool,
    write: bool,
    move_entries: bool,
    delete: bool,
}

impl Permissions {
    fn within(self, root: &SharedRoot) -> bool {
        (!self.write || root.write) && (!(self.move_entries || self.delete) || root.organize)
    }

    fn allows(self, operation: Operation) -> bool {
        match operation {
            Operation::List | Operation::Read | Operation::Asset => self.read,
            Operation::Create | Operation::Update | Operation::CreateDirectory => self.write,
            Operation::Move => self.move_entries,
            Operation::Delete => self.delete,
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct GrantRequest {
    host: Uuid,
    root: Uuid,
    name: String,
    client: Client,
    permissions: Permissions,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Grant {
    id: Uuid,
    device: Option<Uuid>,
    request: GrantRequest,
    pairing: bool,
    expires_at: u64,
    #[serde(skip)]
    deadline: Instant,
    #[serde(skip)]
    browser_proof: Option<[u8; 32]>,
}

impl Grant {
    fn live(&self) -> bool {
        Instant::now() < self.deadline && now() < self.expires_at
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn secret() -> Result<String, AdminError> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|_| AdminError::Unavailable)?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn digest(token: &str) -> [u8; 32] {
    Sha256::digest(token.as_bytes()).into()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IssuedGrant {
    grant: Grant,
    credential: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AccessSummary {
    host: Uuid,
    easy_configuration: Option<Uuid>,
    origin: String,
    fingerprint: String,
    certificate: String,
    certificate_expires_at: u64,
    roots: Vec<SharedRoot>,
    grants: Vec<Grant>,
    pairing: Option<pairing::Window>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum AdminError {
    InvalidGrant,
    PairingChanged,
    HostChanged,
    LimitReached,
    CertificateExpired,
    Unavailable,
}

struct ActiveHost {
    id: Uuid,
    easy_configuration: Option<Uuid>,
    origin: String,
    certificate: Vec<u8>,
    certificate_expires_at: u64,
    roots: Vec<SharedRoot>,
    grants: HashMap<[u8; 32], Grant>,
    pairing: Option<pairing::Window>,
    tokens: HashMap<[u8; 32], assistant::Token>,
    challenges: devices::Challenges,
}

#[derive(Default, Clone)]
pub(crate) struct HostingSecurity(Arc<Mutex<Option<ActiveHost>>>, Arc<devices::Store>);

pub(crate) struct SecureHost {
    tls: TlsAcceptor,
    policy: Policy,
    fingerprint: String,
}

#[derive(Clone)]
struct Policy {
    security: HostingSecurity,
    host: Uuid,
    origin: String,
    audience: Client,
}

impl HostingSecurity {
    pub(crate) fn start(
        &self,
        address: SocketAddr,
        roots: Vec<SharedRoot>,
    ) -> Result<SecureHost, AdminError> {
        if !address.ip().is_loopback() {
            return Err(AdminError::Unavailable);
        }
        let (tls, certificate, expires) = transport::loopback_tls(address.ip())?;
        let origin = tauri::Url::parse(&format!("https://{address}"))
            .map_err(|_| AdminError::Unavailable)?
            .origin()
            .ascii_serialization();
        self.activate(
            VerifiedRemote {
                easy_configuration: None,
                address,
                origin,
                tls,
                certificate,
                expires,
            },
            roots,
        )
    }

    pub(crate) fn activate(
        &self,
        identity: VerifiedRemote,
        roots: Vec<SharedRoot>,
    ) -> Result<SecureHost, AdminError> {
        let VerifiedRemote {
            easy_configuration,
            address,
            origin,
            tls,
            certificate,
            expires: certificate_expires_at,
        } = identity;
        if address.port() == 0
            || certificate_expires_at <= now()
            || roots.is_empty()
            || roots.iter().enumerate().any(|(i, root)| {
                root.id.is_nil()
                    || root.name.trim().is_empty()
                    || roots[..i].iter().any(|other| other.id == root.id)
            })
        {
            return Err(AdminError::Unavailable);
        }
        let fingerprint = crate::document::fingerprint_bytes(&certificate);
        let host = Uuid::new_v4();
        let mut active = self.0.lock().map_err(|_| AdminError::Unavailable)?;
        if active.is_some() {
            return Err(AdminError::Unavailable);
        }
        *active = Some(ActiveHost {
            id: host,
            easy_configuration,
            origin: origin.clone(),
            certificate,
            certificate_expires_at,
            roots,
            grants: HashMap::new(),
            pairing: None,
            tokens: HashMap::new(),
            challenges: devices::Challenges::default(),
        });
        Ok(SecureHost {
            tls,
            fingerprint,
            policy: Policy {
                security: self.clone(),
                host,
                origin,
                audience: Client::Desktop,
            },
        })
    }

    fn summary(&self) -> Result<Option<AccessSummary>, AdminError> {
        let mut active = self.0.lock().map_err(|_| AdminError::Unavailable)?;
        Ok(active.as_mut().map(|run| {
            run.grants.retain(|_, grant| grant.live());
            let mut grants: Vec<_> = run.grants.values().cloned().collect();
            grants.sort_by_key(|grant| (grant.expires_at, grant.id));
            AccessSummary {
                host: run.id,
                easy_configuration: run.easy_configuration,
                origin: run.origin.clone(),
                fingerprint: crate::document::fingerprint_bytes(&run.certificate),
                certificate: base64::engine::general_purpose::STANDARD.encode(&run.certificate),
                certificate_expires_at: run.certificate_expires_at,
                roots: run.roots.clone(),
                grants,
                pairing: run.pairing().cloned(),
            }
        }))
    }

    fn issue(&self, mut request: GrantRequest) -> Result<IssuedGrant, AdminError> {
        let mut active = self.0.lock().map_err(|_| AdminError::Unavailable)?;
        let run = active
            .as_mut()
            .filter(|run| run.id == request.host)
            .ok_or(AdminError::HostChanged)?;
        if now() >= run.certificate_expires_at {
            return Err(AdminError::CertificateExpired);
        }
        let root = run
            .roots
            .iter()
            .find(|r| r.id == request.root)
            .ok_or(AdminError::InvalidGrant)?;
        request.name = request.name.trim().to_owned();
        let p = request.permissions;
        if request.name.is_empty()
            || request.name.len() > 128
            || request.name.chars().any(char::is_control)
            || !(p.read || p.write || p.move_entries || p.delete)
            || !p.within(root)
            || (request.client == Client::Assistant && (!p.read || p.move_entries || p.delete))
        {
            return Err(AdminError::InvalidGrant);
        }
        run.require_grant_slot()?;
        let credential = secret()?;
        let pairing = request.client == Client::Browser;
        let lifetime = if pairing {
            PAIRING_LIFETIME
        } else {
            GRANT_LIFETIME
        };
        let grant = Grant {
            id: Uuid::new_v4(),
            device: None,
            request,
            pairing,
            deadline: Instant::now() + lifetime,
            browser_proof: None,
            expires_at: (now() + lifetime.as_secs()).min(run.certificate_expires_at),
        };
        run.grants.insert(digest(&credential), grant.clone());
        Ok(IssuedGrant { grant, credential })
    }

    fn revoke(&self, id: Uuid) -> Result<(), AdminError> {
        let _guard = crate::mutation::acquire().map_err(|_| AdminError::Unavailable)?;
        let mut active = self.0.lock().map_err(|_| AdminError::Unavailable)?;
        if let Some(run) = active.as_mut() {
            run.grants.retain(|_, grant| grant.id != id);
        }
        Ok(())
    }
}

impl SecureHost {
    pub(crate) fn id(&self) -> Uuid {
        self.policy.host
    }

    pub(crate) fn origin(&self) -> &str {
        &self.policy.origin
    }

    pub(crate) fn fingerprint(&self) -> &str {
        &self.fingerprint
    }

    pub(crate) fn acceptor(&self) -> TlsAcceptor {
        self.tls.clone()
    }

    pub(crate) fn policy(&self) -> Arc<dyn Security> {
        self.policy_for(Client::Desktop)
    }

    pub(crate) fn policy_for(&self, audience: Client) -> Arc<dyn Security> {
        Arc::new(Policy {
            audience,
            ..self.policy.clone()
        })
    }

    #[cfg(test)]
    fn wrap(&self, router: Router) -> Router {
        browser::protect(router, self.policy.clone(), Router::new())
    }

    pub(crate) fn wrap_with_mcp(
        &self,
        router: Router,
        root: Uuid,
        mcp: axum::routing::MethodRouter,
    ) -> Router {
        let assistant = assistant::routes(self, root, mcp);
        browser::protect(router, self.policy.clone(), assistant)
    }
}

impl Drop for SecureHost {
    fn drop(&mut self) {
        if let Ok(mut state) = self.policy.security.0.lock() {
            *state = None;
        }
    }
}

impl Policy {
    fn with_host<T>(
        &self,
        check: impl FnOnce(&mut ActiveHost) -> Result<T, SecurityError>,
    ) -> Result<T, SecurityError> {
        let mut state = self
            .security
            .0
            .lock()
            .map_err(|_| SecurityError::Unavailable)?;
        let run = state
            .as_mut()
            .filter(|run| run.id == self.host && now() < run.certificate_expires_at)
            .ok_or(SecurityError::Unavailable)?;
        check(run)
    }
}

fn relative(path: &str) -> bool {
    path.split('/').all(|part| {
        !matches!(part, "" | "." | "..")
            && !part.contains(['\\', ':'])
            && !part.chars().any(char::is_control)
    })
}

impl Security for Policy {
    fn authorize(&self, headers: &HeaderMap, access: Access<'_>) -> Result<(), SecurityError> {
        let mutation = !matches!(
            access.operation,
            Operation::List | Operation::Read | Operation::Asset
        );
        let grant = self.authenticate(headers, mutation)?;
        let target_ok = match (access.operation, access.destination) {
            (Operation::Move, Some(target)) => relative(target),
            (Operation::Move, None) | (_, Some(_)) => false,
            (_, None) => true,
        };
        if grant.request.root == access.root
            && !(self.audience == Client::Assistant && access.operation == Operation::Asset)
            && grant.request.permissions.allows(access.operation)
            && (relative(access.path)
                || (access.path.is_empty() && access.operation == Operation::List))
            && target_ok
        {
            Ok(())
        } else {
            Err(SecurityError::Forbidden)
        }
    }
}

#[tauri::command]
pub(crate) fn hosting_access(
    security: State<'_, HostingSecurity>,
) -> Result<Option<AccessSummary>, AdminError> {
    security.summary()
}

#[tauri::command]
pub(crate) fn update_browser_pairing(
    security: State<'_, HostingSecurity>,
    host: Uuid,
    action: PairingAction,
) -> Result<(), AdminError> {
    security.update_pairing(host, action)
}

#[tauri::command]
pub(crate) fn grant_hosting_access(
    security: State<'_, HostingSecurity>,
    request: GrantRequest,
) -> Result<IssuedGrant, AdminError> {
    security.issue(request)
}

#[tauri::command]
pub(crate) async fn revoke_hosting_access(
    security: State<'_, HostingSecurity>,
    id: Uuid,
) -> Result<(), AdminError> {
    let security = security.inner().clone();
    tauri::async_runtime::spawn_blocking(move || security.revoke(id))
        .await
        .map_err(|_| AdminError::Unavailable)?
}

#[cfg(test)]
impl HostingSecurity {
    pub(crate) fn test_summary(&self) -> serde_json::Value {
        serde_json::to_value(self.summary().unwrap()).unwrap()
    }

    pub(crate) fn active_for_test(&self) -> bool {
        self.summary().unwrap().is_some()
    }

    pub(crate) fn test_certificate(&self) -> Vec<u8> {
        self.0.lock().unwrap().as_ref().unwrap().certificate.clone()
    }

    pub(crate) fn test_credential(&self) -> String {
        self.test_token(Client::Desktop)
    }

    pub(crate) fn test_token(&self, client: Client) -> String {
        let summary = self.summary().unwrap().unwrap();
        let root = &summary.roots[0];
        self.issue(GrantRequest {
            host: summary.host,
            root: root.id,
            name: "test".into(),
            client,
            permissions: Permissions {
                read: true,
                write: root.write,
                move_entries: root.organize,
                delete: root.organize,
            },
        })
        .unwrap()
        .credential
    }
}
