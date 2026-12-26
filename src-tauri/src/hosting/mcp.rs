use std::{cell::Cell, sync::Arc};

use axum::{
    Extension, Json,
    body::to_bytes,
    extract::{Request, State},
    http::{HeaderMap, Method, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{MethodRouter, any},
};
use serde_json::Value;

use super::{
    api::Service,
    contract::{Access, Operation, SecurityError},
};
use crate::{hosting_security::AssistantAccess, mcp, mutation::files::Error};

pub(super) fn endpoint(service: Arc<Service>) -> MethodRouter {
    any(request).with_state(service)
}

fn accepts(headers: &HeaderMap, mime: &str) -> bool {
    headers
        .get_all(header::ACCEPT)
        .iter()
        .filter_map(|h| h.to_str().ok())
        .flat_map(|value| value.split(','))
        .any(|value| {
            let mut parts = value.split(';');
            parts
                .next()
                .is_some_and(|s| s.trim().eq_ignore_ascii_case(mime))
                && parts.all(|p| {
                    p.trim()
                        .strip_prefix("q=")
                        .is_none_or(|q| q.parse::<f32>().is_ok_and(|v| v > 0.0 && v <= 1.0))
                })
        })
}

async fn request(
    State(service): State<Arc<Service>>,
    Extension(assistant): Extension<AssistantAccess>,
    request: Request,
) -> Result<Response, StatusCode> {
    let (parts, body) = request.into_parts();
    let headers = parts.headers;
    let mut versions = headers.get_all("mcp-protocol-version").iter();
    if let Some(version) = versions.next()
        && (!matches!(version.as_bytes(), b"2025-06-18" | b"2025-11-25")
            || versions.next().is_some())
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    if parts.method != Method::POST {
        return Ok((StatusCode::METHOD_NOT_ALLOWED, [(header::ALLOW, "POST")]).into_response());
    }
    if !accepts(&headers, "application/json") || !accepts(&headers, "text/event-stream") {
        return Err(StatusCode::NOT_ACCEPTABLE);
    }
    let mut types = headers.get_all(header::CONTENT_TYPE).iter();
    if !types
        .next()
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(';').next())
        .is_some_and(|s| s.trim().eq_ignore_ascii_case("application/json"))
        || types.next().is_some()
    {
        return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }
    let bytes = to_bytes(body, mcp::MAX_REQUEST as usize)
        .await
        .map_err(|_| StatusCode::PAYLOAD_TOO_LARGE)?;
    let root = Access {
        root: service.id,
        operation: Operation::List,
        path: "",
        destination: None,
    };
    if let Err(error) = assistant.authorize(&headers, root) {
        return Ok(assistant.failure(error));
    }
    tokio::task::spawn_blocking(move || {
        let message: Value = serde_json::from_slice(&bytes).map_err(|_| StatusCode::BAD_REQUEST)?;
        if message["jsonrpc"] != "2.0"
            || !message["method"].is_string()
            || message.get("params").is_some_and(|v| !v.is_object())
            || message.get("result").is_some()
            || message.get("error").is_some()
        {
            return Err(StatusCode::BAD_REQUEST);
        }
        if !assistant.write && mcp::requires_write(&message) {
            return Ok(assistant.insufficient_scope());
        }
        // The grant can expire or be revoked while a tool waits for publication.
        let failure = Cell::new(None);
        let authorize = |operation, path: &str| {
            assistant
                .authorize(
                    &headers,
                    Access {
                        operation,
                        path,
                        ..root
                    },
                )
                .map_err(|error| {
                    if error != SecurityError::Forbidden {
                        failure.set(Some(error));
                    }
                    Error::Denied
                })
        };
        let reply = mcp::stateless(&service.root, assistant.write, &authorize, message);
        Ok(match (failure.get(), reply) {
            (Some(error), _) => assistant.failure(error),
            (_, Some(response)) => Json(response).into_response(),
            (_, None) => StatusCode::ACCEPTED.into_response(),
        })
    })
    .await
    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
}
