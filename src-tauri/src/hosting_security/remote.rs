use std::{
    fs::File,
    io::Read,
    net::{Ipv4Addr, SocketAddr},
    path::{Path, PathBuf},
    sync::Arc,
};

use serde::Deserialize;
use tokio_rustls::{
    TlsAcceptor,
    rustls::{
        ServerConfig,
        client::danger::ServerCertVerifier,
        crypto::aws_lc_rs,
        pki_types::{CertificateDer, PrivateKeyDer, ServerName, UnixTime, pem::PemObject},
        version::TLS13,
    },
};
use uuid::Uuid;
use x509_parser::parse_x509_certificate;

use super::AdminError;

const MAX_PEM_BYTES: u64 = 256 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RemoteSettings {
    address: Ipv4Addr,
    port: u16,
    hostname: String,
    chain: PathBuf,
    key: PathBuf,
}

pub(crate) struct VerifiedRemote {
    pub(crate) easy_configuration: Option<Uuid>,
    pub(super) address: SocketAddr,
    pub(super) origin: String,
    pub(super) tls: TlsAcceptor,
    pub(crate) certificate: Vec<u8>,
    pub(crate) expires: u64,
}

impl VerifiedRemote {
    pub(crate) fn address(&self) -> SocketAddr {
        self.address
    }
}

fn pem(path: &Path, root: &Path) -> Option<Vec<u8>> {
    if !path.is_absolute()
        || !matches!(path.components().next(), Some(std::path::Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_)))
    {
        return None;
    }
    let path = path.canonicalize().ok()?;
    if path.starts_with(root) || !path.is_file() {
        return None;
    }
    let mut data = Vec::new();
    File::open(path)
        .ok()?
        .take(MAX_PEM_BYTES + 1)
        .read_to_end(&mut data)
        .ok()?;
    (data.len() as u64 <= MAX_PEM_BYTES).then_some(data)
}

impl RemoteSettings {
    pub(crate) fn managed(
        address: Ipv4Addr,
        port: u16,
        hostname: String,
        directory: &Path,
    ) -> Self {
        let folder = directory.join("certs").join(&hostname);
        Self {
            address,
            port,
            hostname,
            chain: folder.join("fullchain.pem"),
            key: folder.join("privkey.pem"),
        }
    }

    pub(crate) fn verify(&self, root: &Path) -> Result<VerifiedRemote, AdminError> {
        let verifier =
            rustls_platform_verifier::Verifier::new(Arc::new(aws_lc_rs::default_provider()))
                .map_err(|_| AdminError::Unavailable)?;
        self.verify_with(root, &verifier)
            .ok_or(AdminError::Unavailable)
    }

    pub(crate) fn verify_with(
        &self,
        root: &Path,
        verifier: &dyn ServerCertVerifier,
    ) -> Option<VerifiedRemote> {
        let host = self.hostname.to_ascii_lowercase();
        if !self.address.is_private()
            || self.port == 0
            || !host.contains('.')
            || host.ends_with('.')
            || host.ends_with(".localhost")
            || !host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.'))
        {
            return None;
        }
        let name = ServerName::try_from(host.as_str()).ok()?;
        let url = tauri::Url::parse(&format!("https://{host}:{}", self.port)).ok()?;
        if !matches!(name, ServerName::DnsName(_)) || url.domain()? != host {
            return None;
        }
        let root = root.canonicalize().ok()?;
        let chain = CertificateDer::pem_slice_iter(&pem(&self.chain, &root)?)
            .collect::<Result<Vec<_>, _>>()
            .ok()?;
        let (leaf, rest) = chain.split_first()?;
        let (_, parsed) = parse_x509_certificate(leaf).ok()?;
        if parsed.is_ca() || parsed.issuer() == parsed.subject() || !parsed.validity().is_valid() {
            return None;
        }
        let parsed_leaf = tokio_rustls::rustls::server::ParsedCertificate::try_from(leaf).ok()?;
        tokio_rustls::rustls::client::verify_server_name(&parsed_leaf, &name).ok()?;
        verifier
            .verify_server_cert(leaf, rest, &name, &[], UnixTime::now())
            .ok()?;
        let expires = parsed.validity().not_after.timestamp().try_into().ok()?;
        let certificate = leaf.to_vec();
        let key = PrivateKeyDer::from_pem_slice(&pem(&self.key, &root)?).ok()?;
        let config = ServerConfig::builder_with_provider(Arc::new(aws_lc_rs::default_provider()))
            .with_protocol_versions(&[&TLS13])
            .ok()?
            .with_no_client_auth()
            .with_single_cert(chain, key)
            .ok()?;
        Some(VerifiedRemote {
            easy_configuration: None,
            address: (self.address, self.port).into(),
            origin: url.origin().ascii_serialization(),
            tls: TlsAcceptor::from(Arc::new(config)),
            certificate,
            expires,
        })
    }
}

#[cfg(test)]
mod tests {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use rcgen::{BasicConstraints, CertificateParams, DnType, IsCa, Issuer, KeyPair};
    use tokio_rustls::rustls::{RootCertStore, client::WebPkiServerVerifier};

    use super::*;
    use crate::test_utils::TestDirectory;

    #[tokio::test]
    async fn remote_requires_an_explicit_interface_and_verified_chain_name_and_key() {
        let dir = TestDirectory::new("host-identity");
        let root = dir.create_directory("books");
        let mut params = CertificateParams::default();
        params
            .distinguished_name
            .push(DnType::CommonName, "test authority");
        params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        let ca = KeyPair::generate().unwrap();
        let mut roots = RootCertStore::empty();
        roots
            .add(params.self_signed(&ca).unwrap().der().clone())
            .unwrap();
        let verifier = WebPkiServerVerifier::builder_with_provider(
            Arc::new(roots.clone()),
            Arc::new(aws_lc_rs::default_provider()),
        )
        .build()
        .unwrap();
        let key = KeyPair::generate().unwrap();
        let cert = CertificateParams::new(vec!["books.example.test".into()])
            .unwrap()
            .signed_by(&key, &Issuer::new(params, ca))
            .unwrap();
        let pem = |kind: &str, bytes: &[u8]| {
            format!(
                "-----BEGIN {kind}-----\n{}\n-----END {kind}-----\n",
                STANDARD.encode(bytes)
            )
        };
        let mut settings = RemoteSettings {
            hostname: "Books.example.test".into(),
            address: Ipv4Addr::new(192, 168, 1, 2),
            port: 8443,
            chain: dir.write_file_with_content("chain.pem", pem("CERTIFICATE", cert.der())),
            key: dir.write_file_with_content("key.pem", pem("PRIVATE KEY", &key.serialize_der())),
        };
        let verify = |config: &RemoteSettings| config.verify_with(&root, verifier.as_ref());
        assert!(settings.verify(&root).is_err());
        let identity = verify(&settings).unwrap();
        assert_eq!(identity.origin, "https://books.example.test:8443");
        assert_eq!(
            identity.address(),
            SocketAddr::from(([192, 168, 1, 2], 8443))
        );
        let client = tokio_rustls::rustls::ClientConfig::builder_with_provider(Arc::new(
            aws_lc_rs::default_provider(),
        ))
        .with_protocol_versions(&[&TLS13])
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth();
        let connector = tokio_rustls::TlsConnector::from(Arc::new(client));
        let (outgoing, incoming) = tokio::io::duplex(65536);
        let (client, server) = tokio::join!(
            connector.connect(
                ServerName::try_from("books.example.test").unwrap(),
                outgoing
            ),
            identity.tls.accept(incoming)
        );
        assert_eq!(
            client.unwrap().get_ref().1.peer_certificates().unwrap()[0].as_ref(),
            identity.certificate
        );
        assert_eq!(
            server.unwrap().get_ref().1.server_name(),
            Some("books.example.test")
        );
        assert!(settings.verify_with(&dir.path, verifier.as_ref()).is_none());
        let alias = root.join("..");
        assert!(settings.verify_with(&alias, verifier.as_ref()).is_none());
        for address in [
            Ipv4Addr::UNSPECIFIED,
            Ipv4Addr::LOCALHOST,
            Ipv4Addr::new(203, 0, 113, 10),
        ] {
            settings.address = address;
            assert!(verify(&settings).is_none());
        }
        settings.address = Ipv4Addr::new(10, 0, 0, 1);
        for host in [
            "other.example.test",
            "books.example.test/",
            "127.0.0.1",
            "books.example.test@evil.test",
        ] {
            settings.hostname = host.into();
            assert!(verify(&settings).is_none());
        }
        settings.hostname = "books.example.test".into();
        settings.key = dir.write_file_with_content(
            "wrong.pem",
            pem("PRIVATE KEY", &KeyPair::generate().unwrap().serialize_der()),
        );
        assert!(verify(&settings).is_none());
    }
}
