use axum::{
    http::{Method, StatusCode, Uri, header},
    response::{IntoResponse, Response},
};

use super::contract::MERMAID_RENDERER;

include!(concat!(env!("OUT_DIR"), "/browser.rs"));

pub(super) async fn asset(method: Method, uri: Uri) -> Result<Response, StatusCode> {
    let path = match uri.path() {
        "/" => "/index.html",
        "/sw.js" => "/sw.js",
        path if method == Method::GET && path.starts_with("/assets/") => path,
        _ => return Err(StatusCode::NOT_FOUND),
    };
    if method != Method::GET {
        return Err(StatusCode::METHOD_NOT_ALLOWED);
    }
    let data = bundled(path).ok_or(StatusCode::NOT_FOUND)?;
    if path == "/index.html" {
        let page = std::str::from_utf8(data).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        return Ok(axum::response::Html(page.replacen(
            "<head>",
            r#"<head><meta name="leafdown-hosted" content="1">"#,
            1,
        ))
        .into_response());
    }
    let mime = match path.rsplit_once('.').map(|(_, ext)| ext) {
        Some("html") if path == MERMAID_RENDERER => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript",
        Some("webmanifest") => "application/manifest+json",
        Some("css") => "text/css",
        Some("woff2") => "font/woff2",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("wasm") => "application/wasm",
        Some("txt")
            if matches!(
                path,
                "/assets/blocksuite-notices.txt"
                    | "/assets/leafdown-license.txt"
                    | "/assets/npm-notices.txt"
            ) =>
        {
            "text/plain; charset=utf-8"
        }
        Some("patch") if path.starts_with("/assets/blocksuite-patches/") => {
            "text/plain; charset=utf-8"
        }
        _ => return Err(StatusCode::NOT_FOUND),
    };
    Ok(([(header::CONTENT_TYPE, mime)], data).into_response())
}
