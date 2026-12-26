use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

use aws_lc_rs::{
    rand::SystemRandom,
    signature::{ECDSA_P256_SHA256_FIXED, KeyPair, UnparsedPublicKey},
};
use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use super::{
    ActiveHost, AdminError, Client, GrantRequest, HostingSecurity, Permissions, Policy,
    SecurityError, browser, now, secret,
};

mod store;
#[cfg(test)]
pub(crate) mod tests;
pub(super) use store::Store;

const ENROLLMENT_LIFETIME: Duration = Duration::from_secs(30 * 24 * 60 * 60);
const CHALLENGE_LIFETIME: Duration = Duration::from_secs(60);
const MAX_CHALLENGES: usize = 32;
const MAX_DEVICES: usize = 32;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Device {
    id: Uuid,
    name: String,
    origin: String,
    easy_configuration: Option<Uuid>,
    root: Uuid,
    folder: String,
    permissions: Permissions,
    expires_at: u64,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Enrollment {
    info: Device,
    installation: String,
    public_key: String,
    created_at: u64,
}

impl Enrollment {
    pub(super) fn id(&self) -> Uuid {
        self.info.id
    }

    pub(super) fn expires_at(&self) -> u64 {
        self.info.expires_at
    }

    pub(super) fn receipt(&self) -> serde_json::Value {
        json!({
            "id": self.info.id,
            "name": self.info.name,
            "installation": self.installation,
            "expiresAt": self.info.expires_at,
        })
    }

    fn check(&self, run: &ActiveHost) -> Result<(), SecurityError> {
        let info = &self.info;
        if now() < self.created_at
            || now() >= info.expires_at
            || info.expires_at
                != self
                    .created_at
                    .saturating_add(ENROLLMENT_LIFETIME.as_secs())
            || run.origin != info.origin
            || run.easy_configuration != info.easy_configuration
            || !info.permissions.read
            || !run
                .roots
                .iter()
                .any(|root| root.id == info.root && info.permissions.within(root))
        {
            return Err(SecurityError::Forbidden);
        }
        Ok(())
    }

    fn transcript(&self, run: Uuid, nonce: &str, challenge: &str) -> String {
        let info = &self.info;
        let p = info.permissions;
        json!([
            info.origin,
            info.root,
            info.id,
            info.expires_at,
            p.read,
            p.write,
            p.move_entries,
            p.delete,
            run,
            nonce,
            challenge
        ])
        .to_string()
    }
}

fn verify(public_key: &str, message: &str, signature: &str) -> Result<(), SecurityError> {
    let bytes = STANDARD
        .decode(public_key)
        .map_err(|_| SecurityError::Forbidden)?;
    let signature = STANDARD
        .decode(signature)
        .map_err(|_| SecurityError::Forbidden)?;
    UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, bytes)
        .verify(message.as_bytes(), &signature)
        .map_err(|_| SecurityError::Forbidden)
}

impl Store {
    fn current(&self) -> Result<Vec<Device>, AdminError> {
        let mut devices = Vec::new();
        for record in self.list()? {
            if record.info.expires_at <= now() {
                self.remove(record.id())?;
            } else {
                devices.push(record.info);
            }
        }
        devices.sort_by_key(|device| (device.expires_at, device.id));
        Ok(devices)
    }

    pub(super) fn enroll(
        &self,
        run: &ActiveHost,
        request: &GrantRequest,
        public_key: String,
        headers: &HeaderMap,
    ) -> Result<Enrollment, SecurityError> {
        let token = browser::credential(headers, "Bearer")?;
        let proof =
            browser::single(headers, "x-leafdown-signature")?.ok_or(SecurityError::Forbidden)?;
        verify(&public_key, &format!("Leafdown enroll v1\n{token}"), proof)?;
        let folder = run
            .roots
            .iter()
            .find(|root| root.id == request.root)
            .ok_or(SecurityError::Forbidden)?;
        if self
            .current()
            .map_err(|_| SecurityError::Unavailable)?
            .len()
            >= MAX_DEVICES
        {
            return Err(SecurityError::Unavailable);
        }
        let key = self
            .installation(true)
            .map_err(|_| SecurityError::Unavailable)?;
        let created_at = now();
        let record = Enrollment {
            info: Device {
                id: Uuid::new_v4(),
                name: request.name.clone(),
                origin: run.origin.clone(),
                easy_configuration: run.easy_configuration,
                root: folder.id,
                folder: folder.name.clone(),
                permissions: request.permissions,
                expires_at: created_at + ENROLLMENT_LIFETIME.as_secs(),
            },
            installation: STANDARD.encode(key.public_key()),
            public_key,
            created_at,
        };
        self.save(&record).map_err(|_| SecurityError::Unavailable)?;
        Ok(record)
    }
}

#[derive(Default)]
pub(super) struct Challenges {
    pending: HashMap<String, Challenge>,
    attempts: Vec<Instant>,
}

struct Challenge {
    id: Uuid,
    nonce: String,
    deadline: Instant,
    expires_at: u64,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Action {
    Challenge {
        id: Uuid,
        nonce: String,
    },
    Renew {
        challenge: String,
        signature: String,
    },
    Forget {
        id: Uuid,
        signature: String,
    },
}

impl ActiveHost {
    fn challenge(
        &mut self,
        store: &Store,
        id: Uuid,
        nonce: String,
    ) -> Result<Response, SecurityError> {
        if nonce.len() != 44 || !STANDARD.decode(&nonce).is_ok_and(|bytes| bytes.len() == 32) {
            return Err(SecurityError::Forbidden);
        }
        let time = Instant::now();
        let attempts = &mut self.challenges.attempts;
        attempts.retain(|deadline| *deadline > time);
        if attempts.len() >= MAX_CHALLENGES {
            return Ok(StatusCode::TOO_MANY_REQUESTS.into_response());
        }
        let deadline = time + CHALLENGE_LIFETIME;
        attempts.push(deadline);
        let device = store.load(id).map_err(|_| SecurityError::Forbidden)?;
        device.check(self)?;
        let key = store
            .installation(false)
            .map_err(|_| SecurityError::Forbidden)?;
        if STANDARD.encode(key.public_key()) != device.installation {
            return Err(SecurityError::Forbidden);
        }
        let challenge = secret().map_err(|_| SecurityError::Unavailable)?;
        let transcript = device.transcript(self.id, &nonce, &challenge);
        let signature = key
            .sign(
                &SystemRandom::new(),
                format!("Leafdown host v1\n{transcript}").as_bytes(),
            )
            .map_err(|_| SecurityError::Unavailable)?;
        self.challenges
            .pending
            .retain(|_, proof| proof.deadline > time);
        self.challenges.pending.insert(
            challenge.clone(),
            Challenge {
                id,
                nonce,
                deadline,
                expires_at: now() + CHALLENGE_LIFETIME.as_secs(),
            },
        );
        Ok(Json(json!({
            "run": self.id, "challenge": challenge, "signature": STANDARD.encode(signature),
        }))
        .into_response())
    }

    fn renew(
        &mut self,
        store: &Store,
        challenge: &str,
        signature: &str,
    ) -> Result<Response, SecurityError> {
        let pending = self
            .challenges
            .pending
            .remove(challenge)
            .filter(|item| Instant::now() < item.deadline && now() < item.expires_at)
            .ok_or(SecurityError::Forbidden)?;
        let device = store
            .load(pending.id)
            .map_err(|_| SecurityError::Forbidden)?;
        device.check(self)?;
        let key = store
            .installation(false)
            .map_err(|_| SecurityError::Forbidden)?;
        if STANDARD.encode(key.public_key()) != device.installation {
            return Err(SecurityError::Forbidden);
        }
        let transcript = device.transcript(self.id, &pending.nonce, challenge);
        verify(
            &device.public_key,
            &format!("Leafdown browser v1\n{transcript}"),
            signature,
        )?;
        self.require_grant_slot()
            .map_err(|_| SecurityError::Unavailable)?;
        let request = GrantRequest {
            host: self.id,
            root: device.info.root,
            name: device.info.name.clone(),
            client: Client::Browser,
            permissions: device.info.permissions,
        };
        browser::start_session(self, Uuid::new_v4(), request, Some(&device))
    }

    fn end_sessions(&mut self, id: Uuid) {
        self.grants.retain(|_, grant| grant.device != Some(id));
        self.challenges
            .pending
            .retain(|_, pending| pending.id != id);
    }
}

impl HostingSecurity {
    pub(super) fn revoke_device(&self, id: Uuid) -> Result<(), AdminError> {
        let _guard = crate::mutation::acquire().map_err(|_| AdminError::Unavailable)?;
        let mut active = self.0.lock().map_err(|_| AdminError::Unavailable)?;
        self.1.remove(id)?;
        if let Some(run) = active.as_mut() {
            run.end_sessions(id);
        }
        Ok(())
    }
}

pub(super) async fn handle(
    State(policy): State<Policy>,
    headers: HeaderMap,
    Json(action): Json<Action>,
) -> Result<Response, StatusCode> {
    policy
        .check_origin(&headers, true)
        .map_err(browser::status)?;
    if headers.contains_key(header::AUTHORIZATION)
        || browser::single(&headers, browser::CSRF).map_err(browser::status)? != Some("device")
    {
        return Err(StatusCode::FORBIDDEN);
    }
    tokio::task::spawn_blocking(move || {
        let store = &policy.security.1;
        match action {
            Action::Challenge { id, nonce } => {
                policy.with_host(|run| run.challenge(store, id, nonce))
            }
            Action::Renew {
                challenge,
                signature,
            } => policy.with_host(|run| run.renew(store, &challenge, &signature)),
            Action::Forget { id, signature } => {
                policy.with_host(|_| {
                    let device = store.load(id).map_err(|_| SecurityError::Forbidden)?;
                    verify(
                        &device.public_key,
                        &format!("Leafdown forget v1\n{id}"),
                        &signature,
                    )
                })?;
                policy
                    .security
                    .revoke_device(id)
                    .map_err(|_| SecurityError::Unavailable)?;
                Ok(StatusCode::NO_CONTENT.into_response())
            }
        }
    })
    .await
    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
    .map_err(browser::status)
}

#[tauri::command]
pub(crate) async fn remembered_browsers(
    security: tauri::State<'_, HostingSecurity>,
) -> Result<Vec<Device>, AdminError> {
    let security = security.inner().clone();
    tauri::async_runtime::spawn_blocking(move || security.1.current())
        .await
        .map_err(|_| AdminError::Unavailable)?
}

#[tauri::command]
pub(crate) async fn revoke_remembered_browser(
    security: tauri::State<'_, HostingSecurity>,
    id: Uuid,
) -> Result<(), AdminError> {
    let security = security.inner().clone();
    tauri::async_runtime::spawn_blocking(move || security.revoke_device(id))
        .await
        .map_err(|_| AdminError::Unavailable)?
}
