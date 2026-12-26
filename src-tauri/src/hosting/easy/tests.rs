use std::{
    env,
    net::{Ipv4Addr, TcpListener},
    process::{Command, Stdio},
    sync::Arc,
    time::{Duration, Instant},
};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_rustls::{
    TlsConnector,
    rustls::{
        ClientConfig, RootCertStore,
        client::WebPkiServerVerifier,
        crypto::aws_lc_rs,
        pki_types::{CertificateDer, ServerName, pem::PemObject},
        version::TLS13,
    },
};

use super::*;
use crate::{
    hosting::{HostError, Settings},
    hosting_security::{HostingSecurity, devices::tests::TestBrowser},
    mutation::files::Root,
    test_utils::TestDirectory,
};

struct Isolated {
    cli: Cli,
    roots: RootCertStore,
}

impl Services for Isolated {
    fn check(&self, _: Endpoint) -> Result<(), Error> {
        Ok(())
    }

    fn dns(&self, endpoint: Endpoint, hostname: &str) -> Result<(), Error> {
        let answer = Command::new("node")
            .args([
                "-e",
                r#"
            const dns = new (require('node:dns').Resolver)()
            dns.setServers(['127.0.0.1:15353'])
            dns.resolve4(process.argv[1], (err, ips) => {
              if (err) process.exit(1)
              process.stdout.write(ips.join(' '))
            })
        "#,
                hostname,
            ])
            .output()
            .unwrap();
        endpoint.check_answers(
            String::from_utf8(answer.stdout)
                .unwrap()
                .split_whitespace()
                .map(|ip| ip.parse().unwrap()),
        )
    }

    fn invoke(&self, dir: &Path, operation: Operation, lock: &fs::File) -> Result<(), Error> {
        self.cli.invoke(dir, operation, lock)
    }

    fn verify(&self, settings: &RemoteSettings, root: &Path) -> Result<VerifiedRemote, Error> {
        let verifier = WebPkiServerVerifier::builder_with_provider(
            Arc::new(self.roots.clone()),
            Arc::new(aws_lc_rs::default_provider()),
        )
        .build()
        .unwrap();
        settings
            .verify_with(root, verifier.as_ref())
            .ok_or(Error::Certificate)
    }
}

fn endpoint() -> Endpoint {
    Endpoint {
        address: Ipv4Addr::new(192, 168, 50, 17),
        adapter: Uuid::new_v4(),
        port: TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .unwrap()
            .local_addr()
            .unwrap()
            .port(),
    }
}

fn launch(host: &Hosting, admin: &HostingSecurity, root: &Path, remote: VerifiedRemote) -> Status {
    let port = remote.address().port();
    let settings = Settings {
        folder: root.to_owned(),
        remote: None,
        easy_configuration: remote.easy_configuration,
        write: false,
        organize: false,
        open_label: "Open".into(),
        stop_label: "Stop".into(),
        quit_label: "Quit".into(),
    };
    host.start_with(
        &settings,
        Root::new(root.to_owned()).unwrap(),
        (Ipv4Addr::LOCALHOST, port).into(),
        None,
        |_, roots| {
            admin
                .activate(remote, roots)
                .map_err(|_| HostError::Transport)
        },
        || Ok(()),
    )
    .unwrap()
}

fn browser(host: &Hosting) -> TestBrowser {
    let state = host.running.lock().unwrap();
    let live = state.as_ref().unwrap().live.as_ref().unwrap();
    live.security.test_browser()
}

async fn served(roots: RootCertStore, status: &Status, credential: &str, code: u16) {
    let client = ClientConfig::builder_with_provider(Arc::new(aws_lc_rs::default_provider()))
        .with_protocol_versions(&[&TLS13])
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth();
    let url = tauri::Url::parse(&status.url).unwrap();
    let hostname = url.domain().unwrap();
    let port = url.port().unwrap();
    let socket = tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, port))
        .await
        .unwrap();
    let mut stream = TlsConnector::from(Arc::new(client))
        .connect(ServerName::try_from(hostname.to_owned()).unwrap(), socket)
        .await
        .unwrap();
    let peer = &stream.get_ref().1.peer_certificates().unwrap()[0];
    assert_eq!(fingerprint_bytes(peer), status.certificate_sha256);
    let request = format!(
        "GET {}/documents?path=one.md HTTP/1.1\r\nHost: {hostname}:{port}\r\nAuthorization: Bearer {credential}\r\nConnection: close\r\n\r\n",
        url.path()
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut response = [0; 12];
    stream.read_exact(&mut response).await.unwrap();
    assert_eq!(response.as_slice(), format!("HTTP/1.1 {code}").as_bytes());
}

fn schedule(dir: &Path, config: &Configuration, due: bool) {
    let path = fs::read_dir(dir.join("registrations"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let mut data: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    data["renewal"] = serde_json::json!({
        "certificate_id":config.fingerprint,
        "renew_at": if due { "2000-01-01T00:00:00Z" } else { "2099-01-01T00:00:00Z" },
        "next_check":"2099-01-01T00:00:00Z"
    });
    fs::write(path, serde_json::to_vec(&data).unwrap()).unwrap();
}

#[tokio::test]
#[ignore = "requires scripts/test-lancert.ps1 with isolated DNS and Pebble"]
async fn packaged_lancert() {
    let mut roots = RootCertStore::empty();
    roots
        .add(CertificateDer::from_pem_file(env::var_os("LEAFDOWN_PEBBLE_ROOT").unwrap()).unwrap())
        .unwrap();
    let executable = env::current_exe()
        .unwrap()
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("lancert/lancert.exe");
    let services = Isolated {
        cli: Cli(executable),
        roots,
    };
    if let Some(path) = env::var_os("LEAFDOWN_INTERRUPTED_SETUP") {
        let path = PathBuf::from(path);
        let store = Store::open(&path).unwrap();
        store
            .prepare(&services, &path.join("books"), endpoint(), None)
            .unwrap();
        return;
    }
    let local = TestDirectory::new("lancert-packaged");
    let dir = TestDirectory::new("lancert-root");
    dir.write_file("one.md");
    let store = Store::open(&local.path).unwrap();
    let endpoint = endpoint();
    store.prepare(&services, &dir.path, endpoint, None).unwrap();
    let first = store.read().unwrap().active.unwrap();
    assert!(first.expires_at <= now() + 60);
    let id = first.id;
    let path = first.directory(&store);
    assert!(
        RemoteSettings::managed(
            endpoint.address,
            endpoint.port,
            first.hostname.clone(),
            &path
        )
        .verify(&dir.path)
        .is_err()
    );
    schedule(&path, &first, false);
    let (identity, reused) = store.renew(&services, &dir.path, id).unwrap();
    assert_eq!(reused.warning, None);
    assert_eq!(first.fingerprint, reused.fingerprint);
    let host = Hosting::default();
    let admin = HostingSecurity::default();
    let running = launch(&host, &admin, &dir.path, identity);
    let summary = admin.test_summary();
    assert_eq!(summary["host"], running.host.to_string());
    assert_eq!(summary["easyConfiguration"], id.to_string());
    assert_eq!(summary["grants"], serde_json::json!([]));
    let original = browser(&host);
    let device = original.remember().await;
    let session = original.reconnect(&device).await;
    let mut timer = Schedule::new(now(), 0);
    let token = admin.test_credential();
    served(services.roots.clone(), &running, &token, 200).await;
    tokio::time::sleep(Duration::from_secs(2)).await;
    schedule(&reused.directory(&store), &reused, true);
    assert_eq!(timer.tick(now(), 1500, reused.expires_at, Ok(())), Ok(true));
    let (renewed, next) = store.renew(&services, &dir.path, id).unwrap();
    assert_eq!(next.warning, None);
    assert_eq!(next.id, id);
    assert!(next.expires_at > first.expires_at);
    assert_eq!(next.hostname, first.hostname);
    assert!(
        overview(&store, &services, host.status())
            .unwrap()
            .restart_required
    );
    let key = next
        .directory(&store)
        .join("certs")
        .join(&next.hostname)
        .join("privkey.pem");
    let hidden = key.with_extension("missing");
    fs::rename(&key, &hidden).unwrap();
    let unavailable = overview(&store, &services, host.status()).unwrap();
    assert!(!unavailable.restart_required);
    assert_eq!(unavailable.restart_error, Some(Error::Certificate));
    served(services.roots.clone(), &running, &token, 200).await;
    fs::rename(hidden, key).unwrap();
    assert_eq!(admin.test_summary()["host"], summary["host"]);
    assert_eq!(admin.test_summary()["fingerprint"], summary["fingerprint"]);
    original.assert_access(&session, true);
    host.shutdown();
    original.assert_access(&session, false);
    assert!(!admin.active_for_test());
    let restarted = launch(&host, &admin, &dir.path, renewed);
    assert!(!host.drain_run(Some(running.host)));
    assert!(host.is_live(restarted.host));
    assert_eq!(running.url, restarted.url);
    assert_ne!(running.host, restarted.host);
    assert_eq!(running.easy_configuration, restarted.easy_configuration);
    assert_ne!(running.certificate_sha256, restarted.certificate_sha256);
    served(services.roots.clone(), &restarted, &token, 401).await;
    let current = browser(&host);
    current.assert_access(&session, false);
    let fresh = current.reconnect(&device).await;
    assert_eq!(
        timer.tick(now(), 1500, next.expires_at, Err(Error::Disconnected)),
        Err(Error::Disconnected)
    );
    assert!(host.drain_run(Some(restarted.host)));
    current.assert_access(&fresh, false);
    assert!(!admin.active_for_test());
    assert!(host.finish_stop(|| {}));
    assert!(
        overview(&store, &services, host.status())
            .unwrap()
            .active
            .is_some()
    );
    assert!(host.status().is_none());
    let resumed = next.recorded(&store, &services, &dir.path).unwrap();
    launch(&host, &admin, &dir.path, resumed);
    let online = browser(&host);
    online.assert_access(&fresh, false);
    online.reconnect(&device).await;
    host.shutdown();
    let manual = RemoteSettings::managed(
        endpoint.address,
        endpoint.port,
        next.hostname.clone(),
        &next.directory(&store),
    );
    let manual = services.verify(&manual, &dir.path).unwrap();
    let same = launch(&host, &admin, &dir.path, manual);
    assert_eq!(same.url, running.url);
    assert_eq!(same.certificate_sha256, restarted.certificate_sha256);
    assert!(admin.test_summary()["easyConfiguration"].is_null());
    browser(&host).denied(&device).await;
    host.shutdown();
    let copy = Configuration {
        id: Uuid::new_v4(),
        ..next.clone()
    };
    store
        .stage(&next.directory(&store), &copy.directory(&store))
        .unwrap();
    let identity = copy.recorded(&store, &services, &dir.path).unwrap();
    let same = launch(&host, &admin, &dir.path, identity);
    assert_eq!(same.url, running.url);
    assert_eq!(same.certificate_sha256, restarted.certificate_sha256);
    assert_eq!(same.easy_configuration, Some(copy.id));
    browser(&host).denied(&device).await;
    host.shutdown();
    tokio::time::sleep(Duration::from_secs(
        next.expires_at.saturating_sub(now()) + 1,
    ))
    .await;
    assert!(next.verify(&store, &services, &dir.path).is_err());
    let (recovered, active) = store.renew(&services, &dir.path, id).unwrap();
    assert!(active.expires_at > next.expires_at);
    let recovered = launch(&host, &admin, &dir.path, recovered);
    assert_eq!(running.url, recovered.url);
    let client = browser(&host);
    let recovered_session = client.reconnect(&device).await;
    device.revoke(&admin);
    client.assert_access(&recovered_session, false);
    client.denied(&device).await;
    let other = client.remember().await;
    served(
        services.roots.clone(),
        &recovered,
        &admin.test_credential(),
        200,
    )
    .await;
    host.shutdown();
    let identity = active.recorded(&store, &services, &dir.path).unwrap();
    launch(&host, &admin, &dir.path, identity);
    browser(&host).denied(&device).await;
    browser(&host).reconnect(&other).await;
    host.shutdown();
    let changed = Endpoint {
        address: Ipv4Addr::new(192, 168, 50, 18),
        ..endpoint
    };
    store
        .prepare(&services, &dir.path, changed, Some(id))
        .unwrap();
    let replacement = store.read().unwrap().active.unwrap();
    assert_ne!(replacement.id, id);
    let identity = replacement.recorded(&store, &services, &dir.path).unwrap();
    let replaced = launch(&host, &admin, &dir.path, identity);
    assert_ne!(replaced.url, running.url);
    assert_eq!(replaced.easy_configuration, Some(replacement.id));
    browser(&host).denied(&other).await;
    assert_eq!(admin.test_summary()["grants"], serde_json::json!([]));
    host.shutdown();
    store.retire(&services, id).unwrap();
    assert_eq!(services.dns(endpoint, &first.hostname), Err(Error::Dns));
    interrupted_setup(&services);
}

fn interrupted_setup(services: &Isolated) {
    let local = TestDirectory::new("lancert-interruption");
    local.create_directory("books");
    let mut desktop = Command::new(env::current_exe().unwrap())
        .args([
            "--ignored",
            "--exact",
            "hosting::easy::tests::packaged_lancert",
        ])
        .env("LEAFDOWN_INTERRUPTED_SETUP", &local.path)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(60);
    let state = local.path("easy-hosting/state.json");
    loop {
        if let Ok(bytes) = fs::read(&state)
            && let Ok(state) = serde_json::from_slice::<State>(&bytes)
            && let Some(c) = state.pending
            && local
                .path(&format!(
                    "easy-hosting/{}-0/registrations/192_168_50_17.json",
                    c.id
                ))
                .is_file()
        {
            break;
        }
        if desktop.try_wait().unwrap().is_some() || Instant::now() > deadline {
            let _ = desktop.kill();
            let _ = desktop.wait();
            panic!("Registration did not reach the interruption point");
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    desktop.kill().unwrap();
    desktop.wait().unwrap();
    assert!(matches!(Store::open(&local.path), Err(Error::Busy)));
    let reopened = loop {
        match Store::open(&local.path) {
            Ok(store) => break store,
            Err(Error::Busy) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(100))
            }
            _ => panic!("Helper did not release the configuration"),
        }
    };
    let state = reopened.read().unwrap();
    assert!(state.active.is_none());
    assert_eq!(state.inactive.len(), 1);
    assert_eq!(state.inactive[0].warning, Some(Error::Interrupted));
    reopened.retire(services, state.inactive[0].id).unwrap();
}
