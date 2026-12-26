use std::{net::IpAddr, sync::Arc};

use rcgen::{CertificateParams, KeyPair};
use time::{Duration, OffsetDateTime};
use tokio_rustls::{
    TlsAcceptor,
    rustls::{ServerConfig, crypto::aws_lc_rs, pki_types::PrivatePkcs8KeyDer, version::TLS13},
};

use super::AdminError;

pub(super) fn loopback_tls(ip: IpAddr) -> Result<(TlsAcceptor, Vec<u8>, u64), AdminError> {
    let mut params =
        CertificateParams::new(vec![ip.to_string()]).map_err(|_| AdminError::Unavailable)?;
    let now = OffsetDateTime::now_utc();
    params.not_before = now - Duration::minutes(5);
    params.not_after = now + Duration::days(7);
    let expires_at = params
        .not_after
        .unix_timestamp()
        .try_into()
        .map_err(|_| AdminError::Unavailable)?;
    let key = KeyPair::generate().map_err(|_| AdminError::Unavailable)?;
    let cert = params
        .self_signed(&key)
        .map_err(|_| AdminError::Unavailable)?
        .der()
        .clone();
    let public = cert.to_vec();
    let config = ServerConfig::builder_with_provider(Arc::new(aws_lc_rs::default_provider()))
        .with_protocol_versions(&[&TLS13])
        .map_err(|_| AdminError::Unavailable)?
        .with_no_client_auth()
        .with_single_cert(
            vec![cert],
            PrivatePkcs8KeyDer::from(key.serialize_der()).into(),
        )
        .map_err(|_| AdminError::Unavailable)?;
    Ok((TlsAcceptor::from(Arc::new(config)), public, expires_at))
}
