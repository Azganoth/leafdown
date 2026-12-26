use std::{net::SocketAddr, sync::Arc};

use axum::{
    Router,
    extract::Request,
    http::{HeaderMap, header},
    middleware::{self, Next},
    response::Response,
};
use tokio_rustls::{
    TlsAcceptor,
    rustls::{ServerConfig, pki_types::PrivatePkcs8KeyDer},
};
use uuid::Uuid;

use super::{
    HostError,
    contract::{Access, Operation, Security, SecurityError},
};
use crate::document::fingerprint_bytes;

pub(super) struct SharedRoot {
    pub(super) id: Uuid,
    pub(super) name: String,
    pub(super) write: bool,
    pub(super) organize: bool,
}

#[derive(Default)]
pub(crate) struct HostingSecurity {}

pub(super) struct SecureHost {
    tls: TlsAcceptor,
    certificate_sha256: String,
    pub(super) grant: Arc<LocalGrant>,
}

impl HostingSecurity {
    pub(super) fn start(
        &self,
        address: SocketAddr,
        roots: Vec<SharedRoot>,
    ) -> Result<SecureHost, HostError> {
        let [root] = roots.as_slice() else {
            return Err(HostError::InvalidRoot);
        };
        if !address.ip().is_loopback() || address.port() == 0 || root.name.is_empty() {
            return Err(HostError::Transport);
        }
        let grant = LocalGrant {
            root: root.id,
            token: Uuid::new_v4(),
            write: root.write,
            organize: root.organize,
        };
        let (tls, certificate_sha256) = certificate(address)?;
        Ok(SecureHost {
            tls,
            certificate_sha256,
            grant: Arc::new(grant),
        })
    }
}

impl SecureHost {
    pub(super) fn fingerprint(&self) -> &str {
        &self.certificate_sha256
    }

    pub(super) fn acceptor(&self) -> TlsAcceptor {
        self.tls.clone()
    }
    pub(super) fn policy(&self) -> Arc<dyn Security> {
        self.grant.clone()
    }
    pub(super) fn wrap(&self, router: Router) -> Router {
        router.layer(middleware::from_fn(harden))
    }
}

async fn harden(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        header::HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        header::HeaderValue::from_static(
            "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        ),
    );
    response
}

pub(super) struct LocalGrant {
    pub(super) token: Uuid,
    pub(super) root: Uuid,
    pub(super) write: bool,
    pub(super) organize: bool,
}

impl Security for LocalGrant {
    fn authorize(&self, headers: &HeaderMap, access: Access<'_>) -> Result<(), SecurityError> {
        if self.token.is_nil() {
            return Err(SecurityError::Unavailable);
        }
        if headers.contains_key(header::ORIGIN)
            || headers.get_all(header::AUTHORIZATION).iter().count() != 1
            || headers[header::AUTHORIZATION] != format!("Bearer {}", self.token)
        {
            return Err(SecurityError::Unauthenticated);
        }
        let permitted = match access.operation {
            Operation::Read | Operation::Asset | Operation::List => true,
            Operation::Create | Operation::Update | Operation::CreateDirectory => self.write,
            Operation::Move | Operation::Delete => self.organize,
        };
        if access.root != self.root
            || !permitted
            || (access.operation == Operation::Move) != access.destination.is_some()
            || (access.path.is_empty() && access.operation != Operation::List)
        {
            return Err(SecurityError::Forbidden);
        }
        Ok(())
    }
}

fn certificate(address: SocketAddr) -> Result<(TlsAcceptor, String), HostError> {
    let key = rcgen::generate_simple_self_signed(vec![address.ip().to_string()])
        .map_err(|_| HostError::Transport)?;
    let cert = key.cert.der().clone();
    let fingerprint = fingerprint_bytes(&cert);
    let tls = ServerConfig::builder_with_provider(Arc::new(
        tokio_rustls::rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .map_err(|_| HostError::Transport)?
    .with_no_client_auth()
    .with_single_cert(
        vec![cert],
        PrivatePkcs8KeyDer::from(key.signing_key.serialize_der()).into(),
    )
    .map_err(|_| HostError::Transport)?;
    Ok((TlsAcceptor::from(Arc::new(tls)), fingerprint))
}
