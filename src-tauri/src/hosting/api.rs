use std::{
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path as Route, Query, State},
    http::{HeaderMap, Method, StatusCode, header},
    response::{IntoResponse, Response},
    routing::any,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use pulldown_cmark::{Event, Parser, Tag};
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

use super::contract::{Access, Operation, Security, SecurityError};
use crate::{
    document::{MAX_MARKDOWN_FILE_SIZE_BYTES, fingerprint_bytes},
    folder::{allowed_assistant_name, valid_entry_name},
    mutation::{
        self,
        files::{Error, Root, Scope},
    },
    remote_image::{FetchPolicy, FetchRemoteImageError, fetch_image_bytes},
    text_encoding::decode_text,
};

const MAX_ASSET: u64 = 8 * 1024 * 1024;
const MAX_ENTRIES: usize = 10_000;
type Result<T> = std::result::Result<T, StatusCode>;

pub(super) struct Service {
    pub(super) root: Root,
    pub(super) id: Uuid,
    pub(super) security: Arc<dyn Security>,
    pub(super) receipts: Option<PathBuf>,
}

const OPERATION: &str = "x-leafdown-operation";
const ASSETS: &str = "x-leafdown-assets";

fn single<'a>(headers: &'a HeaderMap, name: &str) -> Result<Option<&'a str>> {
    let mut values = headers.get_all(name).iter();
    let first = values.next();
    if values.next().is_some() {
        return Err(StatusCode::BAD_REQUEST);
    }
    first
        .map(|h| h.to_str().map_err(|_| StatusCode::BAD_REQUEST))
        .transpose()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Parameters {
    #[serde(default)]
    path: String,
    destination: Option<String>,
}

pub(super) fn router(service: Arc<Service>) -> Router {
    Router::new()
        .route("/api/v1/{root}/{kind}", any(request))
        .layer(DefaultBodyLimit::max(MAX_MARKDOWN_FILE_SIZE_BYTES as usize))
        .with_state(service)
}

async fn request(
    State(service): State<Arc<Service>>,
    Route((root, kind)): Route<(Uuid, String)>,
    method: Method,
    Query(query): Query<Parameters>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response> {
    if method == Method::POST && kind == "remote-images" {
        return remote_image(service, root, query, headers, body).await;
    }
    let directory = kind == "directories";
    let operation = match (method, kind.as_str()) {
        (Method::GET, "documents") => Operation::Read,
        (Method::GET, "directories") => Operation::List,
        (Method::GET, "assets") => Operation::Asset,
        (Method::PUT, "documents") if headers.contains_key(header::IF_NONE_MATCH) => {
            Operation::Create
        }
        (Method::PUT, "documents") => Operation::Update,
        (Method::PUT, "directories") => Operation::CreateDirectory,
        (Method::POST, "directories" | "documents") => Operation::Move,
        (Method::DELETE, "directories" | "documents") => Operation::Delete,
        _ => return Err(StatusCode::METHOD_NOT_ALLOWED),
    };
    let path = normalize(&query.path)?;
    let destination = query.destination.as_deref().map(normalize).transpose()?;
    if (operation == Operation::Move) != destination.is_some()
        || (path.is_empty() && operation != Operation::List)
        || destination.as_deref() == Some("")
        || (!body.is_empty() && !matches!(operation, Operation::Create | Operation::Update))
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    tokio::task::spawn_blocking(move || {
        let access = Access {
            root,
            operation,
            path: &path,
            destination: destination.as_deref(),
        };
        service.authorize(&headers, access)?;
        let _guard = mutation::acquire().map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        service.execute(access, directory, &headers, body)
    })
    .await
    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
}

async fn remote_image(
    service: Arc<Service>,
    root: Uuid,
    query: Parameters,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response> {
    const MAX_TARGET: usize = 8192;
    static LOADS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
    let path = normalize(&query.path)?;
    if path.is_empty()
        || query.destination.is_some()
        || headers.contains_key(OPERATION)
        || headers.contains_key(ASSETS)
        || body.len() > MAX_TARGET
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    let target = std::str::from_utf8(&body).map_err(|_| StatusCode::BAD_REQUEST)?;
    let _permit = LOADS
        .try_acquire()
        .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?;
    let access = Access {
        root,
        operation: Operation::Asset,
        path: &path,
        destination: None,
    };
    service.authorize(&headers, access)?;
    let check = service.clone();
    let document = path.clone();
    let request = headers.clone();
    let url = target.to_owned();
    tokio::task::spawn_blocking(move || {
        let read = Access {
            root,
            operation: Operation::Read,
            path: &document,
            destination: None,
        };
        let doc = {
            let _guard = mutation::acquire().map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
            check.authorize(&request, read)?;
            let scope = check.root.scope().map_err(failure)?;
            scope
                .resolve(&document, false)
                .and_then(|entry| entry.read())
                .map_err(failure)?
        };
        if doc.companion {
            check.authorize(
                &request,
                Access {
                    path: &format!("{document}.drawing.json"),
                    ..read
                },
            )?;
        }
        let found = Parser::new(&doc.decoded.text).any(|event| {
            matches!(event, Event::Start(Tag::Image { dest_url, .. }) if dest_url.as_ref() == url)
        });
        if !found {
            return Err(StatusCode::UNPROCESSABLE_ENTITY);
        }
        Ok(())
    })
    .await
    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)??;
    service.authorize(&headers, access)?;
    let bytes = fetch_image_bytes(target, &FetchPolicy::for_app())
        .await
        .map_err(|error| match error {
            FetchRemoteImageError::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            FetchRemoteImageError::UnsupportedType => StatusCode::UNSUPPORTED_MEDIA_TYPE,
            FetchRemoteImageError::Timeout => StatusCode::GATEWAY_TIMEOUT,
            FetchRemoteImageError::Network | FetchRemoteImageError::HttpStatus { .. } => {
                StatusCode::BAD_GATEWAY
            }
            _ => StatusCode::FORBIDDEN,
        })?;
    service.authorize(&headers, access)?;
    Ok(([(header::CONTENT_TYPE, "application/octet-stream")], bytes).into_response())
}

fn normalize(path: &str) -> Result<String> {
    if path.is_empty() {
        return Ok(String::new());
    }
    let mut parts = Vec::new();
    for part in path.split('/') {
        match part {
            "." => continue,
            ".." => {
                parts.pop().ok_or(StatusCode::FORBIDDEN)?;
            }
            _ if valid_entry_name(part) && parts.len() < 64 => parts.push(part),
            _ => return Err(StatusCode::FORBIDDEN),
        }
    }
    Ok(parts.join("/"))
}

fn precondition(headers: &HeaderMap, create: bool) -> Result<Option<&str>> {
    let bad = StatusCode::PRECONDITION_FAILED;
    let (required, other) = if create {
        (header::IF_NONE_MATCH, header::IF_MATCH)
    } else {
        (header::IF_MATCH, header::IF_NONE_MATCH)
    };
    if headers.contains_key(other) || headers.get_all(&required).iter().count() > 1 {
        return Err(bad);
    }
    let value = headers
        .get(required)
        .ok_or(StatusCode::PRECONDITION_REQUIRED)?
        .to_str()
        .map_err(|_| bad)?;
    if create && value == "*" {
        return Ok(None);
    }
    let tag = value
        .strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .ok_or(bad)?;
    if create || tag.len() != 64 || !tag.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(bad);
    }
    Ok(Some(tag))
}

fn failure(error: Error) -> StatusCode {
    match error {
        Error::Denied => StatusCode::FORBIDDEN,
        Error::InvalidArguments => StatusCode::BAD_REQUEST,
        Error::Missing => StatusCode::NOT_FOUND,
        Error::Conflict => StatusCode::PRECONDITION_FAILED,
        Error::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
        Error::Encoding => StatusCode::UNSUPPORTED_MEDIA_TYPE,
        Error::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
    }
}

fn tagged(content: impl IntoResponse, revision: &str) -> Response {
    ([(header::ETAG, format!("\"{revision}\""))], content).into_response()
}

impl Service {
    fn authorize(&self, headers: &HeaderMap, access: Access<'_>) -> Result<()> {
        self.security
            .authorize(headers, access)
            .map_err(|error| match error {
                SecurityError::Unauthenticated => StatusCode::UNAUTHORIZED,
                SecurityError::Forbidden => StatusCode::FORBIDDEN,
                SecurityError::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
            })?;
        if access.root != self.id {
            return Err(StatusCode::FORBIDDEN);
        }
        Ok(())
    }

    fn execute(
        &self,
        access: Access<'_>,
        directory: bool,
        headers: &HeaderMap,
        body: Bytes,
    ) -> Result<Response> {
        use Operation::*;
        self.authorize(headers, access)?;
        let scope = self.root.scope().map_err(failure)?;
        let path = access.path;
        let operation = single(headers, OPERATION)?;
        let assets = single(headers, ASSETS)?;
        if (operation.is_some() && access.operation != Update)
            || (assets.is_some() && operation.is_none())
        {
            return Err(StatusCode::BAD_REQUEST);
        }
        match access.operation {
            List => return self.list(&scope, headers, access),
            Asset => return asset(&scope, path),
            Read => {
                let doc = scope
                    .resolve(path, false)
                    .and_then(|e| e.read())
                    .map_err(failure)?;
                if doc.companion {
                    self.authorize(
                        headers,
                        Access {
                            path: &format!("{path}.drawing.json"),
                            ..access
                        },
                    )?;
                }
                return Ok(tagged(
                    (
                        [
                            (header::CONTENT_TYPE, "application/octet-stream"),
                            (
                                header::HeaderName::from_static("x-leafdown-drawing"),
                                if doc.companion { "paired" } else { "none" },
                            ),
                        ],
                        doc.bytes,
                    ),
                    &doc.revision,
                ));
            }
            _ if !self.root.writable => return Err(StatusCode::FORBIDDEN),
            _ => {}
        }
        let expected = precondition(
            headers,
            matches!(access.operation, Create | CreateDirectory),
        )?;
        let receipt = if let Some(operation) = operation {
            let id = Uuid::parse_str(operation).map_err(|_| StatusCode::BAD_REQUEST)?;
            let directory = self
                .receipts
                .as_ref()
                .ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
            fs::create_dir_all(directory).map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
            let private = Root::new(directory.clone())
                .map_err(failure)?
                .scope()
                .map_err(failure)?;
            let digest = fingerprint_bytes(
                &serde_json::to_vec(&(self.id, path, expected, fingerprint_bytes(&body), assets))
                    .map_err(|_| StatusCode::BAD_REQUEST)?,
            );
            Some((private, id, digest))
        } else {
            None
        };
        let recorded = match &receipt {
            Some((private, id, digest)) => private.receipt(*id, digest).map_err(failure)?,
            None => None,
        };
        let mut pins = Vec::new();
        if let Some(encoded) = assets {
            if encoded.len() > 8192 {
                return Err(StatusCode::PAYLOAD_TOO_LARGE);
            }
            let bytes = STANDARD
                .decode(encoded)
                .map_err(|_| StatusCode::BAD_REQUEST)?;
            let checks: Vec<(String, String)> =
                serde_json::from_slice(&bytes).map_err(|_| StatusCode::BAD_REQUEST)?;
            if checks.len() > 32 {
                return Err(StatusCode::PAYLOAD_TOO_LARGE);
            }
            for (asset_path, revision) in checks {
                let name = normalize(&asset_path)?;
                self.authorize(
                    headers,
                    Access {
                        path: &name,
                        operation: Asset,
                        ..access
                    },
                )?;
                asset_format(&name)?;
                let (bytes, file, directory) = scope
                    .pin_asset(&name, MAX_ASSET)
                    .map_err(|_| StatusCode::CONFLICT)?;
                if fingerprint_bytes(&bytes) != revision {
                    return Err(StatusCode::CONFLICT);
                }
                pins.push((file, directory));
            }
        }
        if let Some(revision) = recorded {
            return Ok(tagged(
                (StatusCode::NO_CONTENT, [("x-leafdown-replayed", "true")]),
                &revision,
            ));
        }
        let entry = scope.resolve(path, directory).map_err(failure)?;
        match access.operation {
            CreateDirectory => {
                entry.mkdir().map_err(failure)?;
                Ok(StatusCode::CREATED.into_response())
            }
            Create | Update => {
                let text = decode_text(body.to_vec(), None)
                    .map_err(|_| StatusCode::UNSUPPORTED_MEDIA_TYPE)?;
                let target = receipt
                    .as_ref()
                    .map(|(scope, id, digest)| (scope.receipt_path(*id), digest.as_str()));
                let revision = entry
                    .write_with_receipt(
                        &text.text,
                        expected,
                        Some(text.encoding),
                        target
                            .as_ref()
                            .map(|(path, digest)| (path.as_path(), *digest)),
                    )
                    .map_err(failure)?;
                Ok(tagged(
                    if expected.is_some() {
                        StatusCode::NO_CONTENT
                    } else {
                        StatusCode::CREATED
                    },
                    &revision,
                ))
            }
            Move | Delete => {
                let expected = expected.ok_or(StatusCode::PRECONDITION_REQUIRED)?;
                if directory {
                    let tree = scope
                        .tree(path, |child, _| {
                            let destination = access
                                .destination
                                .map(|to| format!("{to}{}", &child[path.len()..]));
                            self.authorize(
                                headers,
                                Access {
                                    path: child,
                                    destination: destination.as_deref(),
                                    ..access
                                },
                            )
                            .map_err(|_| Error::Denied)
                        })
                        .map_err(failure)?;
                    if tree.revision() != expected {
                        return Err(StatusCode::PRECONDITION_FAILED);
                    }
                    tree.apply(&scope, access.destination).map_err(failure)?;
                    return Ok(StatusCode::NO_CONTENT.into_response());
                }
                let target = access
                    .destination
                    .map(|dest| scope.resolve(dest, directory))
                    .transpose()
                    .map_err(failure)?;
                if let Some(target) = target {
                    let to = access.destination.ok_or(StatusCode::BAD_REQUEST)?;
                    self.authorize(
                        headers,
                        Access {
                            path: &format!("{path}.drawing.json"),
                            destination: Some(&format!("{to}.drawing.json")),
                            ..access
                        },
                    )?;
                    let revision = entry.move_document(&target, expected).map_err(failure)?;
                    return Ok(tagged(StatusCode::NO_CONTENT, &revision));
                }
                entry.delete_document(expected).map_err(failure)?;
                Ok(StatusCode::NO_CONTENT.into_response())
            }
            _ => Err(StatusCode::METHOD_NOT_ALLOWED),
        }
    }

    fn list(&self, scope: &Scope, headers: &HeaderMap, access: Access<'_>) -> Result<Response> {
        if !access.path.is_empty()
            && let Ok(tree) = scope.tree(access.path, |child, directory| {
                let operation = if directory {
                    Operation::List
                } else {
                    Operation::Read
                };
                self.authorize(
                    headers,
                    Access {
                        path: child,
                        operation,
                        ..access
                    },
                )
                .map_err(|_| Error::Denied)
            })
        {
            let children: Vec<_> = tree
                .children()
                .map(|(path, directory)| json!({"path":path,"directory":directory}))
                .collect();
            return Ok(tagged(Json(children), &tree.revision()));
        }
        let dir = scope.directory(access.path).map_err(failure)?;
        let mut children = Vec::new();
        for (index, item) in fs::read_dir(&dir.path)
            .map_err(|e| failure(e.into()))?
            .enumerate()
        {
            if index >= MAX_ENTRIES {
                return Err(StatusCode::PAYLOAD_TOO_LARGE);
            }
            let item = item.map_err(|e| failure(e.into()))?;
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            let path = if access.path.is_empty() {
                name.clone()
            } else {
                format!("{}/{name}", access.path)
            };
            let directory = item.file_type().map_err(|e| failure(e.into()))?.is_dir();
            if !allowed_assistant_name(&name, directory) {
                continue;
            }
            let operation = if directory {
                Operation::List
            } else {
                Operation::Read
            };
            if self
                .authorize(
                    headers,
                    Access {
                        path: &path,
                        operation,
                        ..access
                    },
                )
                .is_err()
            {
                continue;
            }
            let paired = if directory {
                scope.directory(&path).map(|_| false)
            } else {
                scope.resolve(&path, false).and_then(|entry| {
                    entry.inspect()?;
                    entry.has_companion()
                })
            };
            if let Ok(paired) = paired {
                if paired
                    && self
                        .authorize(
                            headers,
                            Access {
                                path: &format!("{path}.drawing.json"),
                                ..access
                            },
                        )
                        .is_err()
                {
                    continue;
                }
                let mut child = json!({"path":path,"directory":directory});
                if paired {
                    child["paired"] = json!(true);
                }
                children.push(child);
            }
        }
        Ok(Json(children).into_response())
    }
}

fn asset_format(path: &str) -> Result<image::ImageFormat> {
    let ext = Path::new(path)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    Ok(match ext.as_str() {
        "png" => image::ImageFormat::Png,
        "jpg" | "jpeg" => image::ImageFormat::Jpeg,
        "webp" => image::ImageFormat::WebP,
        _ => return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE),
    })
}

fn asset(scope: &Scope, path: &str) -> Result<Response> {
    let format = asset_format(path)?;
    let bytes = scope.asset(path, MAX_ASSET).map_err(failure)?;
    if image::guess_format(&bytes).ok() != Some(format) {
        return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }
    let tag = fingerprint_bytes(&bytes);
    Ok(tagged(
        ([(header::CONTENT_TYPE, format.to_mime_type())], bytes),
        &tag,
    ))
}
