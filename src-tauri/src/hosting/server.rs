use std::{
    net::{Ipv4Addr, SocketAddr, TcpListener},
    sync::Arc,
    thread,
    time::Duration,
};

use axum::Router;
use hyper::server::conn::http1;
use hyper_util::{rt::TokioIo, service::TowerToHyperService};
use tokio::{
    runtime::Builder,
    sync::{Semaphore, oneshot},
    time::timeout,
};
use tokio_rustls::TlsAcceptor;

use super::HostError;

const CONNECTION_LIMIT: usize = 16;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

pub(super) struct Bound {
    listener: TcpListener,
    pub(super) address: SocketAddr,
}

impl Bound {
    pub(super) fn bind(port: u16) -> Result<Self, HostError> {
        let listener =
            TcpListener::bind((Ipv4Addr::LOCALHOST, port)).map_err(|_| HostError::Listener)?;
        let address = listener.local_addr().map_err(|_| HostError::Listener)?;
        listener
            .set_nonblocking(true)
            .map_err(|_| HostError::Listener)?;
        Ok(Self { listener, address })
    }

    pub(super) fn serve(self, router: Router, tls: TlsAcceptor) -> Result<Server, HostError> {
        let runtime = Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|_| HostError::Listener)?;
        let socket = {
            let _enter = runtime.enter();
            tokio::net::TcpListener::from_std(self.listener).map_err(|_| HostError::Listener)?
        };
        let (stop, mut stopped) = oneshot::channel();
        let thread = thread::Builder::new()
            .name("leafdown-host".into())
            .spawn(move || {
                runtime.block_on(async move {
                    let slots = Arc::new(Semaphore::new(CONNECTION_LIMIT));
                    loop {
                        let accepted = tokio::select! {
                            biased;
                            _ = &mut stopped => break,
                            result = socket.accept() => result,
                        };
                        let Ok((stream, _)) = accepted else {
                            tokio::time::sleep(Duration::from_millis(100)).await;
                            continue;
                        };
                        let Ok(slot) = slots.clone().try_acquire_owned() else {
                            continue;
                        };
                        let tls = tls.clone();
                        let service = TowerToHyperService::new(router.clone());
                        tokio::spawn(async move {
                            let _slot = slot;
                            let _ = timeout(REQUEST_TIMEOUT, async move {
                                if let Ok(stream) = tls.accept(stream).await {
                                    let _ = http1::Builder::new()
                                        .keep_alive(false)
                                        .max_buf_size(32 * 1024)
                                        .serve_connection(TokioIo::new(stream), service)
                                        .await;
                                }
                            })
                            .await;
                        });
                    }
                });
                // Dropping the dedicated runtime closes connections and joins accepted blocking writes.
                drop(runtime);
            })
            .map_err(|_| HostError::Listener)?;
        Ok(Server { stop, thread })
    }
}

pub(super) struct Server {
    stop: oneshot::Sender<()>,
    thread: thread::JoinHandle<()>,
}

impl Server {
    pub(super) fn shutdown(self) {
        let _ = self.stop.send(());
        if self.thread.join().is_err() {
            log::error!("Document host stopped unexpectedly");
        }
    }
}
