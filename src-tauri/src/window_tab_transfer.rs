use std::{
    collections::HashMap,
    path::Path,
    sync::{Mutex, MutexGuard, PoisonError},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State, Window};
use tokio::sync::oneshot;

use crate::{
    document::is_supported_markdown_path,
    window::{self, OpenWindowError, WindowNumbering},
    window_documents::transfer_tab_ownership,
};

const READY_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Default)]
pub(crate) struct TabTransfers(Mutex<HashMap<String, PendingTransfer>>);

struct PendingTransfer {
    source: String,
    ready: Option<oneshot::Sender<()>>,
    send: oneshot::Sender<TabTransfer>,
    receive: Option<oneshot::Receiver<TabTransfer>>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TabTransfer {
    document: Value,
    view_state: Option<Value>,
}

impl TabTransfer {
    fn saved_file(&self) -> Result<Option<(String, bool)>, OpenWindowError> {
        let Some(unsaved) = self.document.get("isDirty").and_then(Value::as_bool) else {
            return Err(open_failed("Invalid document tab."));
        };
        if !self.document.get("content").is_some_and(Value::is_string) {
            return Err(open_failed("Invalid document tab."));
        }
        match self.document.get("status").and_then(Value::as_str) {
            Some("untitled")
                if self
                    .document
                    .get("id")
                    .and_then(Value::as_str)
                    .is_some_and(|id| {
                        id.strip_prefix("untitled:")
                            .is_some_and(|n| n.parse::<u32>().is_ok())
                    }) =>
            {
                Ok(None)
            }
            Some("saved") => self
                .document
                .get("path")
                .and_then(Value::as_str)
                .filter(|path| {
                    let path = Path::new(path);
                    path.is_absolute() && is_supported_markdown_path(path)
                })
                .map(|path| Some((path.to_owned(), unsaved)))
                .ok_or_else(|| open_failed("Invalid Markdown file path.")),
            _ => Err(open_failed("Invalid document tab.")),
        }
    }
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum ReceivedTab {
    None,
    Cancelled,
    Transferred { tab: TabTransfer },
}

impl TabTransfers {
    fn pending(&self) -> MutexGuard<'_, HashMap<String, PendingTransfer>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn open_failed(message: &str) -> OpenWindowError {
    OpenWindowError::OpenFailed {
        message: message.to_owned(),
    }
}

fn destroy_destination(app: &AppHandle, label: &str) {
    if let Some(destination) = app.get_webview_window(label)
        && let Err(error) = destination.destroy()
    {
        log::warn!("failed to close an incomplete tab transfer: {error}");
    }
}

#[tauri::command]
pub(crate) async fn prepare_document_tab_window(
    app: AppHandle,
    window: Window,
    numbering: State<'_, WindowNumbering>,
    transfers: State<'_, TabTransfers>,
) -> Result<String, OpenWindowError> {
    let label = numbering.next_label();
    let (ready, readiness) = oneshot::channel();
    let (send, receive) = oneshot::channel();
    transfers.pending().insert(
        label.clone(),
        PendingTransfer {
            source: window.label().to_owned(),
            ready: Some(ready),
            send,
            receive: Some(receive),
        },
    );

    let result = window::create_window(&app, label.clone(), Some(&window));
    if let Err(error) = result {
        transfers.pending().remove(&label);
        return Err(error);
    }

    if matches!(
        tokio::time::timeout(READY_TIMEOUT, readiness).await,
        Ok(Ok(()))
    ) {
        return Ok(label);
    }

    transfers.pending().remove(&label);
    destroy_destination(&app, &label);
    Err(open_failed("The new window did not become ready."))
}

#[tauri::command]
pub(crate) async fn receive_document_tab_window(
    window: Window,
    transfers: State<'_, TabTransfers>,
) -> Result<ReceivedTab, OpenWindowError> {
    let (ready, receive) = {
        let mut pending = transfers.pending();
        let Some(transfer) = pending.get_mut(window.label()) else {
            return Ok(ReceivedTab::None);
        };
        (transfer.ready.take(), transfer.receive.take())
    };
    let (Some(ready), Some(receive)) = (ready, receive) else {
        return Ok(ReceivedTab::Cancelled);
    };
    if ready.send(()).is_err() {
        return Ok(ReceivedTab::Cancelled);
    }
    Ok(match receive.await {
        Ok(tab) => ReceivedTab::Transferred { tab },
        Err(_) => ReceivedTab::Cancelled,
    })
}

#[tauri::command]
pub(crate) async fn finish_document_tab_window(
    app: AppHandle,
    window: Window,
    transfers: State<'_, TabTransfers>,
    destination: String,
    tab: Option<TabTransfer>,
) -> Result<bool, OpenWindowError> {
    let transfer = {
        let mut pending = transfers.pending();
        if !pending
            .get(&destination)
            .is_some_and(|entry| entry.source == window.label())
        {
            return Ok(false);
        }
        pending.remove(&destination)
    };
    let Some(transfer) = transfer else {
        return Ok(false);
    };
    let Some(tab) = tab else {
        destroy_destination(&app, &destination);
        return Ok(false);
    };
    let saved = match tab.saved_file() {
        Ok(saved) => saved,
        Err(error) => {
            destroy_destination(&app, &destination);
            return Err(error);
        }
    };
    let deliver = || transfer.send.send(tab).is_ok();
    let moved = if let Some((path, unsaved)) = saved {
        transfer_tab_ownership(&app, window.label(), &destination, &path, unsaved, deliver)
    } else {
        deliver()
    };
    if !moved {
        destroy_destination(&app, &destination);
    }
    Ok(moved)
}

pub(crate) fn forget_window_tab_transfers(window: &Window) {
    let app = window.app_handle();
    let destinations: Vec<_> = app
        .state::<TabTransfers>()
        .pending()
        .extract_if(|label, transfer| label == window.label() || transfer.source == window.label())
        .map(|(label, _)| label)
        .filter(|label| label != window.label())
        .collect();
    if !destinations.is_empty() {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            for label in destinations {
                destroy_destination(&app, &label);
            }
        });
    }
}
