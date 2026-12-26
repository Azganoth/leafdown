use std::time::{Duration, Instant};

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use subtle::ConstantTimeEq;
use uuid::Uuid;

use super::{
    ActiveHost, AdminError, Client, GrantRequest, HostingSecurity, MAX_GRANTS, Permissions, Policy,
    SecurityError, browser, digest, now, secret,
};

const WINDOW_LIFETIME: Duration = Duration::from_mins(2);
const MAX_REQUESTS: usize = 8;
const MIN_POLL_INTERVAL: Duration = Duration::from_secs(1);

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum PairingAction {
    Open {
        root: Uuid,
    },
    Close {
        window: Uuid,
    },
    Approve {
        request: Uuid,
        permissions: Permissions,
    },
    Deny {
        request: Uuid,
    },
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Window {
    id: Uuid,
    root: Uuid,
    expires_at: u64,
    requests: Vec<Request>,
    #[serde(skip)]
    pub(super) deadline: Instant,
    #[serde(skip)]
    used: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    id: Uuid,
    comparison: String,
    approved: Option<Permissions>,
    #[serde(skip)]
    key: [u8; 32],
    #[serde(skip)]
    next_poll: Instant,
}

impl ActiveHost {
    pub(super) fn require_grant_slot(&mut self) -> Result<(), AdminError> {
        self.grants.retain(|_, grant| grant.live());
        let reserved = self.pairing().map_or(0, |window| {
            window
                .requests
                .iter()
                .filter(|item| item.approved.is_some())
                .count()
        });
        if self.grants.len() + reserved >= MAX_GRANTS {
            return Err(AdminError::LimitReached);
        }
        Ok(())
    }

    pub(super) fn pairing(&mut self) -> Option<&mut Window> {
        if self
            .pairing
            .as_ref()
            .is_some_and(|window| Instant::now() >= window.deadline || now() >= window.expires_at)
        {
            self.pairing = None;
        }
        self.pairing.as_mut()
    }

    fn update_pairing(&mut self, action: PairingAction) -> Result<(), AdminError> {
        if now() >= self.certificate_expires_at {
            return Err(AdminError::CertificateExpired);
        }
        match action {
            PairingAction::Open { root } => {
                if self.pairing().is_some() {
                    return Err(AdminError::PairingChanged);
                }
                if !self.roots.iter().any(|item| item.id == root) {
                    return Err(AdminError::InvalidGrant);
                }
                self.pairing = Some(Window {
                    id: Uuid::new_v4(),
                    root,
                    expires_at: (now() + WINDOW_LIFETIME.as_secs())
                        .min(self.certificate_expires_at),
                    deadline: Instant::now() + WINDOW_LIFETIME,
                    requests: Vec::new(),
                    used: Vec::new(),
                });
            }
            PairingAction::Close { window } => {
                if self.pairing().is_none_or(|current| current.id != window) {
                    return Err(AdminError::PairingChanged);
                }
                self.pairing = None;
            }
            PairingAction::Deny { request } => {
                let window = self.pairing().ok_or(AdminError::PairingChanged)?;
                let index = window
                    .requests
                    .iter()
                    .position(|item| item.id == request)
                    .ok_or(AdminError::PairingChanged)?;
                window.requests.remove(index);
            }
            PairingAction::Approve {
                request,
                permissions,
            } => {
                let root = self.pairing().ok_or(AdminError::PairingChanged)?.root;
                if !permissions.read
                    || !self
                        .roots
                        .iter()
                        .any(|r| r.id == root && permissions.within(r))
                {
                    return Err(AdminError::InvalidGrant);
                }
                self.require_grant_slot()?;
                let item = self
                    .pairing()
                    .and_then(|window| window.requests.iter_mut().find(|item| item.id == request))
                    .filter(|item| item.approved.is_none())
                    .ok_or(AdminError::PairingChanged)?;
                item.approved = Some(permissions);
            }
        }
        Ok(())
    }

    fn browser_request(
        &mut self,
        method: Method,
        headers: &HeaderMap,
    ) -> Result<Response, SecurityError> {
        let window = self.pairing().ok_or(SecurityError::Forbidden)?;
        if method == Method::POST {
            if headers.contains_key(header::AUTHORIZATION) {
                return Err(SecurityError::Forbidden);
            }
            if window.used.len() >= MAX_REQUESTS {
                return Ok(StatusCode::TOO_MANY_REQUESTS.into_response());
            }
            let token = secret().map_err(|_| SecurityError::Unavailable)?;
            let comparison = loop {
                let value = getrandom::u32().map_err(|_| SecurityError::Unavailable)?;
                let code = format!("{:06}", value % 1_000_000);
                if !window.used.contains(&code) {
                    break code;
                }
            };
            window.used.push(comparison.clone());
            window.requests.push(Request {
                id: Uuid::new_v4(),
                comparison: comparison.clone(),
                key: digest(&token),
                approved: None,
                next_poll: Instant::now(),
            });
            return Ok(Json(json!({"token":token, "comparison":comparison})).into_response());
        }

        let key = digest(browser::credential(headers, "Bearer")?);
        let index = window
            .requests
            .iter()
            .position(|item| bool::from(item.key.ct_eq(&key)))
            .ok_or(SecurityError::Unauthenticated)?;
        if method == Method::DELETE {
            window.requests.remove(index);
            return Ok(StatusCode::NO_CONTENT.into_response());
        }
        let item = &mut window.requests[index];
        let Some(permissions) = item.approved else {
            if Instant::now() < item.next_poll {
                return Ok(StatusCode::TOO_MANY_REQUESTS.into_response());
            }
            item.next_poll = Instant::now() + MIN_POLL_INTERVAL;
            return Ok(StatusCode::ACCEPTED.into_response());
        };

        let root = window.root;
        let item = window.requests.remove(index);
        let request = GrantRequest {
            host: self.id,
            client: Client::Browser,
            name: item.comparison,
            root,
            permissions,
        };
        browser::start_session(self, item.id, request)
    }
}

impl HostingSecurity {
    pub(super) fn update_pairing(
        &self,
        host: Uuid,
        action: PairingAction,
    ) -> Result<(), AdminError> {
        self.0
            .lock()
            .map_err(|_| AdminError::Unavailable)?
            .as_mut()
            .filter(|run| run.id == host)
            .ok_or(AdminError::HostChanged)?
            .update_pairing(action)
    }
}

pub(super) async fn handle(
    State(policy): State<Policy>,
    method: Method,
    headers: HeaderMap,
) -> Result<Response, StatusCode> {
    policy
        .check_origin(&headers, true)
        .map_err(browser::status)?;
    if browser::single(&headers, browser::CSRF).map_err(browser::status)? != Some("request") {
        return Err(StatusCode::FORBIDDEN);
    }
    policy
        .with_host(|run| run.browser_request(method, &headers))
        .map_err(browser::status)
}
