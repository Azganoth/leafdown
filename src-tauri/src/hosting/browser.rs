use axum::{
    http::{Method, StatusCode, Uri, header},
    response::{IntoResponse, Response},
};

include!(concat!(env!("OUT_DIR"), "/browser.rs"));

pub(super) async fn asset(method: Method, uri: Uri) -> Result<Response, StatusCode> {
    let path = match uri.path() {
        "/" => "/index.html",
        path if method == Method::GET && path.starts_with("/assets/") => path,
        _ => return Err(StatusCode::NOT_FOUND),
    };
    if method != Method::GET {
        return Err(StatusCode::METHOD_NOT_ALLOWED);
    }
    let data = bundled(path).ok_or(StatusCode::NOT_FOUND)?;
    let mime = match path.rsplit_once('.').map(|(_, ext)| ext) {
        Some("html") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript",
        Some("css") => "text/css",
        Some("woff2") => "font/woff2",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("wasm") => "application/wasm",
        _ => return Err(StatusCode::NOT_FOUND),
    };
    Ok(([(header::CONTENT_TYPE, mime)], data).into_response())
}
