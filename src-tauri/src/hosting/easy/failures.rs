use std::{
    cell::{Cell, RefCell},
    net::Ipv4Addr,
    sync::Arc,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use rcgen::{BasicConstraints, CertificateParams, DnType, IsCa, Issuer, KeyPair};
use tokio_rustls::rustls::{RootCertStore, client::WebPkiServerVerifier, crypto::aws_lc_rs};

use super::*;
use crate::test_utils::TestDirectory;

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Issue,
    Outage,
    Mismatch,
    Empty,
    Unchanged,
    Filtered,
    Changed,
    Disconnected,
    DropAfterSuccess,
    DropAfterFailure,
}

struct Provider {
    mode: Cell<Mode>,
    calls: RefCell<Vec<Operation>>,
    verifier: Arc<WebPkiServerVerifier>,
    issuer: Issuer<'static, KeyPair>,
}

impl Provider {
    fn new() -> Self {
        let mut params = CertificateParams::default();
        params
            .distinguished_name
            .push(DnType::CommonName, "Test issuer");
        params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        let key = KeyPair::generate().unwrap();
        let mut roots = RootCertStore::empty();
        roots
            .add(params.self_signed(&key).unwrap().der().clone())
            .unwrap();
        let verifier = WebPkiServerVerifier::builder_with_provider(
            Arc::new(roots),
            Arc::new(aws_lc_rs::default_provider()),
        )
        .build()
        .unwrap();
        Self {
            mode: Cell::new(Mode::Issue),
            calls: RefCell::new(Vec::new()),
            verifier,
            issuer: Issuer::new(params, key),
        }
    }

    fn issue(&self, dir: &Path, address: Ipv4Addr) {
        for child in ["registrations", "accounts"] {
            fs::create_dir_all(dir.join(child)).unwrap();
        }
        let label = format!("site-{}", self.calls.borrow().len());
        let hostname = format!("{label}.lancert.test");
        let file = dir
            .join("registrations")
            .join(format!("{}.json", address.to_string().replace('.', "_")));
        fs::write(file,serde_json::to_vec(&serde_json::json!({
            "target_ip":address,"api_url":cli::API,"acme_directory":cli::DIRECTORY,
            "credentials":{"hostname":hostname,"subdomain":label,"fulldomain":format!("_acme-challenge.{hostname}"),"username":Uuid::new_v4(),"password":"never-serialize"}
        })).unwrap()).unwrap();
        let account = dir
            .join("accounts")
            .join(fingerprint_bytes(cli::DIRECTORY.as_bytes()));
        fs::write(
            account.with_extension("pem"),
            "-----BEGIN EC PRIVATE KEY-----",
        )
        .unwrap();
        fs::write(account.with_extension("terms"), "accepted\n").unwrap();
        let folder = dir.join("certs").join(&hostname);
        fs::create_dir_all(&folder).unwrap();
        let key = KeyPair::generate().unwrap();
        let leaf = CertificateParams::new(vec![hostname])
            .unwrap()
            .signed_by(&key, &self.issuer)
            .unwrap();
        fs::write(
            folder.join("fullchain.pem"),
            format!(
                "-----BEGIN CERTIFICATE-----\n{}\n-----END CERTIFICATE-----\n",
                STANDARD.encode(leaf.der())
            ),
        )
        .unwrap();
        fs::write(
            folder.join("privkey.pem"),
            format!(
                "-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----\n",
                STANDARD.encode(key.serialize_der())
            ),
        )
        .unwrap();
    }
}

impl Services for Provider {
    fn invoke(&self, dir: &Path, op: Operation, _: &fs::File) -> Result<(), Error> {
        self.calls.borrow_mut().push(op);
        if self.mode.get() == Mode::DropAfterFailure {
            self.mode.set(Mode::Disconnected);
            return Err(Error::Provider);
        }
        if self.mode.get() == Mode::DropAfterSuccess {
            self.mode.set(Mode::Filtered);
        }
        if self.mode.get() == Mode::Outage {
            return Err(Error::Provider);
        }
        match op {
            Operation::Register(address) => self.issue(dir, address),
            Operation::Renew if self.mode.get() == Mode::Empty => {
                fs::remove_dir_all(dir.join("registrations"))?
            }
            Operation::Disable(_) => {
                fs::remove_dir_all(dir.join("registrations"))?;
                fs::create_dir(dir.join("registrations"))?;
            }
            _ => (),
        }
        if self.mode.get() == Mode::Mismatch {
            let folder = fs::read_dir(dir.join("certs"))?.next().unwrap()?.path();
            fs::write(folder.join("privkey.pem"), "wrong key")?;
        }
        Ok(())
    }
    fn check(&self, _: Endpoint) -> Result<(), Error> {
        match self.mode.get() {
            Mode::Changed => Err(Error::AddressChanged),
            Mode::Disconnected => Err(Error::Disconnected),
            _ => Ok(()),
        }
    }
    fn dns(&self, _: Endpoint, _: &str) -> Result<(), Error> {
        if self.mode.get() == Mode::Filtered {
            Err(Error::Dns)
        } else {
            Ok(())
        }
    }
    fn verify(&self, settings: &RemoteSettings, root: &Path) -> Result<VerifiedRemote, Error> {
        settings
            .verify_with(root, self.verifier.as_ref())
            .ok_or(Error::Certificate)
    }
}

fn selected() -> Endpoint {
    Endpoint {
        adapter: Uuid::new_v4(),
        address: Ipv4Addr::new(10, 1, 2, 3),
        port: 8443,
    }
}

#[test]
fn checks_on_wake_and_periodically_but_loss_and_expiry_end_the_run() {
    let mut timer = Schedule::new(100, 200);
    let expires = CHECK_SECONDS * 3;
    assert_eq!(timer.tick(102, 200, expires, Ok(())), Ok(false));
    assert_eq!(timer.tick(140, 36000, expires, Ok(())), Ok(true));
    assert_eq!(timer.tick(142, 36000, expires, Ok(())), Ok(false));
    assert_eq!(
        timer.tick(140 + CHECK_SECONDS, 36000, expires, Ok(())),
        Ok(true)
    );
    for error in [Error::AddressChanged, Error::Disconnected] {
        assert_eq!(
            timer.tick(expires - 1, 50000, expires, Err(error)),
            Err(error)
        );
    }
    assert_eq!(
        timer.tick(expires, 50000, expires, Ok(())),
        Err(Error::Certificate)
    );
}

#[test]
fn the_retry_deadline_survives_network_loss_and_a_slow_helper() {
    let _owner = private::TestOwner::current_user();
    let mut clock = Schedule::new(0, 0);
    let expires = CHECK_SECONDS + 3 * 3600;
    let deadline = 30 + CHECK_SECONDS;
    clock.completed(30, deadline);
    assert_eq!(clock.tick(CHECK_SECONDS, 0, expires, Ok(())), Ok(false));
    assert_eq!(clock.tick(deadline, 0, expires, Ok(())), Ok(true));
    for (mode, cause) in [
        (Mode::DropAfterFailure, Error::Disconnected),
        (Mode::DropAfterSuccess, Error::Dns),
    ] {
        let local = TestDirectory::new("easy-network-interruption");
        let store = Store::open(&local.path).unwrap();
        let root = local.create_directory("books");
        let provider = Provider::new();
        store.prepare(&provider, &root, selected(), None).unwrap();
        let old = store.read().unwrap().active.unwrap();
        provider.mode.set(mode);
        assert!(matches!(store.renew(&provider,&root,old.id), Err(e) if e == cause));
        drop(store);
        let store = Store::open(&local.path).unwrap();
        let saved = store.read().unwrap().active.unwrap();
        assert_eq!(saved.slot != old.slot, mode == Mode::DropAfterSuccess);
        if mode == Mode::DropAfterFailure {
            assert_eq!(saved.warning, Some(Error::Provider));
            assert!(saved.retry_after > now());
            provider.mode.set(Mode::Unchanged);
            store.renew(&provider, &root, old.id).unwrap();
            assert_eq!(provider.calls.borrow().len(), 2);
        }
    }
}

#[test]
fn cancelling_before_disclosure_or_retirement_has_no_effect() {
    for (publish_address, accept_terms) in [(true, false), (false, true), (false, false)] {
        let action = Action::Prepare {
            folder: PathBuf::new(),
            endpoint: selected(),
            replace: Some(Uuid::new_v4()),
            publish_address,
            accept_terms,
        };
        assert_eq!(action.consent(), Err(Error::ConsentRequired));
    }
    assert_eq!(
        Action::Retire {
            configuration: Uuid::new_v4(),
            confirm: false
        }
        .consent(),
        Err(Error::ConsentRequired)
    );
}

#[test]
fn outages_empty_renewal_and_broken_keys_cannot_replace_a_good_pair() {
    let _owner = private::TestOwner::current_user();
    for (mode, expected) in [
        (Mode::Outage, Error::Provider),
        (Mode::Empty, Error::Registration),
        (Mode::Mismatch, Error::Certificate),
    ] {
        let local = TestDirectory::new("easy-outage");
        let store = Store::open(&local.path).unwrap();
        let root = local.create_directory("books");
        let provider = Provider::new();
        store.prepare(&provider, &root, selected(), None).unwrap();
        let saved = store.read().unwrap().active.unwrap();
        provider.mode.set(mode);
        let (pair, kept) = store.renew(&provider, &root, saved.id).unwrap();
        assert_eq!(kept.warning, Some(expected));
        assert_eq!(fingerprint_bytes(&pair.certificate), saved.fingerprint);
        assert_eq!(saved.slot, kept.slot);
        assert!(kept.retry_after > now());
        let store = {
            drop(store);
            Store::open(&local.path).unwrap()
        };
        store.renew(&provider, &root, saved.id).unwrap();
        assert_eq!(provider.calls.borrow().len(), 2);
        fs::remove_file(
            saved
                .directory(&store)
                .join("certs")
                .join(&saved.hostname)
                .join("privkey.pem"),
        )
        .unwrap();
        assert!(store.renew(&provider, &root, saved.id).is_err());
    }
}

#[test]
fn inspection_rechecks_dns_for_the_served_certificate_without_renewing() {
    let _owner = private::TestOwner::current_user();
    let local = TestDirectory::new("easy-dns");
    let store = Store::open(&local.path).unwrap();
    let root = local.create_directory("books");
    let provider = Provider::new();
    store.prepare(&provider, &root, selected(), None).unwrap();
    let saved = store.read().unwrap().active.unwrap();
    let status = Status {
        host: Uuid::new_v4(),
        easy_configuration: Some(saved.id),
        folder: root.clone(),
        url: format!("https://{}/api/v1/test", saved.hostname),
        certificate_sha256: saved.fingerprint,
        write: false,
        organize: false,
    };
    provider.mode.set(Mode::Filtered);
    assert!(matches!(
        store.renew(&provider, &root, saved.id),
        Err(Error::Dns)
    ));
    let inspect = || overview(&store, &provider, Some(status.clone())).unwrap();
    for _ in 0..2 {
        let blocked = inspect();
        assert_eq!(blocked.network_error, Some(Error::Dns));
        assert!(!blocked.restart_required);
        assert_eq!(blocked.restart_error, None);
    }
    assert_eq!(
        overview(&store, &provider, None).unwrap().network_error,
        None
    );
    provider.mode.set(Mode::Unchanged);
    assert_eq!(inspect().network_error, None);
    assert_eq!(provider.calls.borrow().len(), 1);
}

#[test]
fn loss_does_not_register_or_switch_and_retirement_requires_an_inactive_id() {
    let _owner = private::TestOwner::current_user();
    let local = TestDirectory::new("easy-loss");
    let store = Store::open(&local.path).unwrap();
    let root = local.create_directory("books");
    let provider = Provider::new();
    let endpoint = selected();
    assert!(store.renew(&provider, &root, Uuid::new_v4()).is_err());
    assert!(provider.calls.borrow().is_empty());
    store.prepare(&provider, &root, endpoint, None).unwrap();
    let old = store.read().unwrap().active.unwrap();
    let new = Endpoint {
        address: Ipv4Addr::new(10, 1, 2, 4),
        ..endpoint
    };
    assert_eq!(
        store.prepare(&provider, &root, new, None),
        Err(Error::ConfigurationChanged)
    );
    assert_eq!(
        store.retire(&provider, old.id),
        Err(Error::ConfigurationChanged)
    );
    for (mode, err) in [
        (Mode::Filtered, Error::Dns),
        (Mode::Changed, Error::AddressChanged),
        (Mode::Disconnected, Error::Disconnected),
    ] {
        provider.mode.set(mode);
        assert!(matches!(store.renew(&provider,&root,old.id),Err(e) if err == e));
    }
    assert_eq!(provider.calls.borrow().len(), 1);
    provider.mode.set(Mode::Mismatch);
    assert_eq!(
        store.prepare(&provider, &root, new, Some(old.id)),
        Err(Error::Certificate)
    );
    assert_eq!(store.read().unwrap().active.unwrap().id, old.id);
    provider.mode.set(Mode::Unchanged);
    store.renew(&provider, &root, old.id).unwrap();
    store.prepare(&provider, &root, new, Some(old.id)).unwrap();
    let current = store.read().unwrap().active.unwrap();
    assert_ne!(old.id, current.id);
    assert!(store.renew(&provider, &root, old.id).is_err());
    store.retire(&provider, old.id).unwrap();
    assert_eq!(store.read().unwrap().active.unwrap().id, current.id);
    assert_eq!(
        provider.calls.borrow().last(),
        Some(&Operation::Disable(endpoint.address))
    );
    let serialized = serde_json::to_string(&overview(&store, &provider, None).unwrap()).unwrap();
    for private in [
        "never-serialize",
        "PRIVATE KEY",
        "credentials",
        "api_url",
        "privkey.pem",
        "accounts",
        "registrations",
    ] {
        assert!(!serialized.contains(private));
    }
}

#[test]
fn interrupted_replacements_with_missing_or_unsafe_files_do_not_block_the_active_pair() {
    let _owner = private::TestOwner::current_user();
    for missing in [true, false] {
        let local = TestDirectory::new("easy-quarantine");
        let root = local.create_directory("books");
        let store = Store::open(&local.path).unwrap();
        let provider = Provider::new();
        store.prepare(&provider, &root, selected(), None).unwrap();
        let mut state = store.read().unwrap();
        let active = state.active.as_ref().unwrap().clone();
        let mut candidate = active.clone();
        candidate.id = Uuid::new_v4();
        candidate.hostname.clear();
        candidate.fingerprint.clear();
        candidate.expires_at = 0;
        if !missing {
            let dir = candidate.directory(&store);
            fs::create_dir(&dir).unwrap();
            let file = dir.join("unsafe");
            fs::write(&file, b"test").unwrap();
            fs::hard_link(file, dir.join("alias")).unwrap();
        }
        state.pending = Some(candidate);
        store.save(&state).unwrap();
        drop(store);
        let store = Store::open(&local.path).unwrap();
        let inspected = overview(&store, &provider, None).unwrap();
        assert_eq!(inspected.active.unwrap().id, active.id);
        assert_eq!(inspected.inactive[0].warning, Some(Error::Storage));
        let (_, renewed) = store.renew(&provider, &root, active.id).unwrap();
        assert_eq!(renewed.fingerprint, active.fingerprint);
        assert_eq!(
            provider.calls.borrow().as_slice(),
            [
                Operation::Register(active.endpoint.address),
                Operation::Renew
            ]
        );
    }
}

#[test]
fn reject_unprotected_storage_extra_registrations_and_linked_files_before_execution() {
    let _owner = private::TestOwner::current_user();
    let local = TestDirectory::new("easy-storage");
    local.create_directory("easy-hosting");
    assert!(matches!(Store::open(&local.path), Err(Error::Storage)));
    fs::remove_dir(local.path("easy-hosting")).unwrap();
    let store = Store::open(&local.path).unwrap();
    assert!(matches!(Store::open(&local.path), Err(Error::Busy)));
    let root = local.create_directory("books");
    let provider = Provider::new();
    store.prepare(&provider, &root, selected(), None).unwrap();
    let saved = store.read().unwrap().active.unwrap();
    let dir = saved.directory(&store);
    let extra = dir.join("registrations/extra.json");
    fs::write(&extra, b"{}").unwrap();
    assert!(store.renew(&provider, &root, saved.id).is_err());
    fs::remove_file(&extra).unwrap();
    let key = dir.join("certs").join(&saved.hostname).join("privkey.pem");
    fs::hard_link(&key, dir.join("backup")).unwrap();
    assert!(matches!(
        store.renew(&provider, &root, saved.id),
        Err(Error::Storage)
    ));
    assert_eq!(provider.calls.borrow().len(), 1);
    let fake = local.write_file("lancert.exe");
    assert_eq!(
        Cli(fake).invoke(&dir, Operation::Renew, &store.lock),
        Err(Error::Helper)
    );
}
