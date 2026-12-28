use axum::http::HeaderMap;
use uuid::Uuid;

pub(crate) const MERMAID_RENDERER: &str = "/assets/mermaid-renderer.html";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Operation {
    List,
    Read,
    Asset,
    Create,
    Update,
    CreateDirectory,
    Move,
    Delete,
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct Access<'a> {
    pub(crate) root: Uuid,
    pub(crate) operation: Operation,
    pub(crate) path: &'a str,
    pub(crate) destination: Option<&'a str>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SecurityError {
    Unauthenticated,
    Forbidden,
    Unavailable,
}

pub(crate) trait Security: Send + Sync {
    fn authorize(&self, headers: &HeaderMap, access: Access<'_>) -> Result<(), SecurityError>;
}
