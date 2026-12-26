use std::{
    ffi::OsString,
    fs,
    io::{self, BufRead, Read, Write},
};

use serde::Serialize;
use serde_json::{Value, json};

use crate::hosting::contract::Operation;
use crate::mutation::files::{Error, Result, Root};
use crate::{document::detect_line_ending, folder::allowed_assistant_name, mutation};

#[cfg(test)]
mod tests;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalAssistantSetup {
    executable: String,
    writable: bool,
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum SetupError {
    InvalidFolder,
    Unavailable,
}

pub(crate) fn local_setup(folder: String) -> std::result::Result<LocalAssistantSetup, SetupError> {
    let root = Root::new(folder.into()).map_err(|_| SetupError::InvalidFolder)?;
    let executable = std::env::current_exe()
        .map_err(|_| SetupError::Unavailable)?
        .into_os_string()
        .into_string()
        .map_err(|_| SetupError::Unavailable)?;
    Ok(LocalAssistantSetup {
        executable,
        writable: root.writable,
    })
}

#[tauri::command]
pub(crate) async fn local_assistant_setup(
    folder: String,
) -> std::result::Result<LocalAssistantSetup, SetupError> {
    tauri::async_runtime::spawn_blocking(move || local_setup(folder))
        .await
        .map_err(|_| SetupError::Unavailable)?
}

pub(super) const MAX_REQUEST: u64 = 32 * 1024 * 1024;
const MAX_ENTRIES: usize = 10_000;
const SEARCH_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq)]
enum Grant {
    Read,
    Create,
    Update,
    Organize,
}

struct Tool {
    name: &'static str,
    description: &'static str,
    grant: Grant,
    arguments: &'static [&'static str],
}

const TOOLS: &[Tool] = &[
    Tool {
        name: "list",
        description: "List Markdown files and folders. Use an empty path for the root and / between names.",
        grant: Grant::Read,
        arguments: &["path"],
    },
    Tool {
        name: "search",
        description: "Find files containing literal text, case sensitive, recursively. Use an empty path for the root.",
        grant: Grant::Read,
        arguments: &["path", "query"],
    },
    Tool {
        name: "read",
        description: "Read saved Markdown and its revision. Documents with drawing companions are read-only.",
        grant: Grant::Read,
        arguments: &["path"],
    },
    Tool {
        name: "create",
        description: "Create a new UTF-8 Markdown file at a free relative path.",
        grant: Grant::Create,
        arguments: &["path", "content"],
    },
    Tool {
        name: "update",
        description: "Replace the saved Markdown at the revision returned by read. Supply the complete text including line endings.",
        grant: Grant::Update,
        arguments: &["path", "content", "revision"],
    },
    Tool {
        name: "create_folder",
        description: "Create one new directory under an existing folder.",
        grant: Grant::Organize,
        arguments: &["path"],
    },
    Tool {
        name: "copy",
        description: "Copy a saved Markdown revision to a new file. Drawing companions are unsupported. Links remain unchanged.",
        grant: Grant::Organize,
        arguments: &["path", "destination", "revision"],
    },
];

impl Tool {
    fn schema(&self) -> Value {
        let mut properties = json!({});
        for name in self.arguments {
            properties[name] = json!({"type":"string"});
        }
        json!({
            "name": self.name, "description": self.description,
            "inputSchema": { "type":"object", "properties":properties, "required":self.arguments, "additionalProperties":false },
            "annotations":{"readOnlyHint":self.grant == Grant::Read,"destructiveHint":self.grant == Grant::Update,"openWorldHint":false}
        })
    }
}

struct Server {
    root: Root,
    grants: Vec<Grant>,
}

struct Tools<'a> {
    root: &'a Root,
    grants: &'a [Grant],
    authorize: &'a dyn Fn(Operation, &str) -> Result<()>,
}

impl Server {
    fn new(mut args: impl Iterator<Item = OsString>) -> Result<Self> {
        let root = Root::new(args.next().ok_or(Error::Denied)?.into())?;
        let mut grants = vec![Grant::Read];
        for arg in args {
            let grant = match arg.to_str() {
                Some("--create") => Grant::Create,
                Some("--update") => Grant::Update,
                Some("--organize") => Grant::Organize,
                _ => return Err(Error::Denied),
            };
            grants.push(grant);
        }
        Ok(Self { root, grants })
    }

    fn session(&self) -> Tools<'_> {
        Tools {
            root: &self.root,
            grants: &self.grants,
            authorize: &|_, _| Ok(()),
        }
    }
}

impl Tools<'_> {
    fn tools(&self) -> impl Iterator<Item = &'static Tool> {
        TOOLS.iter().filter(|tool| {
            (tool.grant == Grant::Read || self.root.writable) && self.grants.contains(&tool.grant)
        })
    }

    fn call(&self, name: &str, args: &Value) -> Result<Value> {
        let tool = self
            .tools()
            .find(|tool| tool.name == name)
            .ok_or(Error::Denied)?;
        if args.as_object().map(|a| a.len()) != Some(tool.arguments.len())
            || tool.arguments.iter().any(|key| !args[key].is_string())
        {
            return Err(Error::InvalidArguments);
        }
        let arg = |key: &str| args[key].as_str().ok_or(Error::InvalidArguments);
        let path = arg("path")?;
        match name {
            "list" => return discover(self, path, None, 0),
            "search" => return discover(self, path, Some(arg("query")?), SEARCH_BYTES),
            _ => (),
        }
        let _guard = mutation::acquire()?;
        let operation = match name {
            "read" | "copy" => Operation::Read,
            "create_folder" => Operation::CreateDirectory,
            "create" => Operation::Create,
            "update" => Operation::Update,
            _ => return Err(Error::Denied),
        };
        (self.authorize)(operation, path)?;
        let scope = self.root.scope()?;
        match name {
            "read" => {
                let entry = scope.resolve(path, false)?;
                let doc = entry.read()?;
                if doc.companion {
                    (self.authorize)(Operation::Read, &format!("{path}.drawing.json"))?;
                }
                Ok(
                    json!({"path":path, "content":doc.decoded.text, "revision":doc.revision,
                    "lineEnding":detect_line_ending(&doc.decoded.text), "encoding":doc.decoded.encoding,
                    "hasCompanion":doc.companion}),
                )
            }
            "create_folder" => {
                scope.resolve(path, true)?.mkdir()?;
                Ok(json!({"path":path}))
            }
            "create" | "update" => {
                let expected = if name == "update" {
                    Some(arg("revision")?)
                } else {
                    None
                };
                let revision =
                    scope
                        .resolve(path, false)?
                        .write(arg("content")?, expected, None)?;
                Ok(json!({"path":path,"revision":revision}))
            }
            "copy" => {
                let entry = scope.resolve(path, false)?;
                let destination = arg("destination")?;
                (self.authorize)(Operation::Create, destination)?;
                let revision =
                    entry.copy_to(&scope.resolve(destination, false)?, arg("revision")?)?;
                Ok(json!({"path":destination,"revision":revision}))
            }
            _ => Err(Error::Denied),
        }
    }
}

fn discover(
    tools: &Tools<'_>,
    path: &str,
    query: Option<&str>,
    mut remaining: u64,
) -> Result<Value> {
    if query == Some("") {
        return Err(Error::InvalidArguments);
    }
    let mut pending = vec![path.to_owned()];
    let mut entries = Vec::new();
    let mut skipped = 0;
    let mut inspected = 0;
    let mut truncated = false;
    'scan: while let Some(relative) = pending.pop() {
        // Pinned handles deny rename and replacement. Let desktop writers run between folders.
        let _guard = mutation::acquire()?;
        (tools.authorize)(Operation::List, &relative)?;
        let scope = tools.root.scope()?;
        let (items, _directory) = match scope
            .directory(&relative)
            .and_then(|dir| Ok((fs::read_dir(&dir.path)?, dir)))
        {
            Ok(dir) => dir,
            Err(error) if relative == path => return Err(error),
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
        for item in items {
            inspected += 1;
            if inspected > MAX_ENTRIES {
                truncated = true;
                break 'scan;
            }
            let Ok(item) = item else {
                skipped += 1;
                continue;
            };
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            let Ok(kind) = item.file_type() else {
                skipped += 1;
                continue;
            };
            let folder = kind.is_dir();
            if (!folder && !kind.is_file()) || !allowed_assistant_name(&name, folder) {
                continue;
            }
            let child = if relative.is_empty() {
                name
            } else {
                format!("{relative}/{name}")
            };
            (tools.authorize)(
                if folder {
                    Operation::List
                } else {
                    Operation::Read
                },
                &child,
            )?;
            if folder {
                if scope.directory(&child).is_err() {
                    skipped += 1;
                } else if query.is_some() {
                    pending.push(child);
                } else {
                    entries.push(json!({"path":child,"kind":"folder"}));
                }
                continue;
            }
            let found = scope.resolve(&child, false).and_then(|entry| {
                if let Some(query) = query {
                    entry.contains(query, &mut remaining)
                } else {
                    entry.inspect().map(|_| Some(true))
                }
            });
            match found {
                Ok(Some(true)) => entries.push(json!({"path":child,"kind":"document"})),
                Ok(Some(false)) => (),
                Ok(None) => {
                    truncated = true;
                    break 'scan;
                }
                Err(_) => skipped += 1,
            }
        }
    }
    Ok(json!({"entries":entries,"skipped":skipped,"truncated":truncated}))
}

pub(super) fn run(args: impl Iterator<Item = OsString>) -> Result<()> {
    let server = Server::new(args)?;
    serve(&server, io::stdin().lock(), io::stdout().lock())?;
    Ok(())
}

#[derive(Default, PartialEq)]
enum Phase {
    #[default]
    Start,
    Negotiated,
    Ready,
    Stateless,
}

fn serve(server: &Server, mut input: impl BufRead, mut out: impl Write) -> io::Result<()> {
    let tools = server.session();
    let mut phase = Phase::Start;
    let mut line = Vec::new();
    loop {
        line.clear();
        if input
            .by_ref()
            .take(MAX_REQUEST + 1)
            .read_until(b'\n', &mut line)?
            == 0
        {
            return Ok(());
        }
        let response = if line.len() as u64 > MAX_REQUEST {
            if !line.ends_with(b"\n") {
                input.skip_until(b'\n')?;
            }
            failure(&Value::Null, -32600, "Request too large")
        } else if let Ok(request) = serde_json::from_slice(&line) {
            let Some(response) = respond(&tools, &mut phase, request) else {
                continue;
            };
            response
        } else {
            failure(&Value::Null, -32700, "Parse error")
        };
        serde_json::to_writer(&mut out, &response)?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
}

fn failure(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}

pub(super) fn requires_write(message: &Value) -> bool {
    message["method"] == "tools/call"
        && message.get("id").is_some()
        && TOOLS
            .iter()
            .any(|tool| tool.grant != Grant::Read && message["params"]["name"] == tool.name)
}

pub(super) fn stateless(
    root: &Root,
    write: bool,
    authorize: &dyn Fn(Operation, &str) -> Result<()>,
    request: Value,
) -> Option<Value> {
    let grants: &[Grant] = if write {
        &[Grant::Read, Grant::Create, Grant::Update, Grant::Organize]
    } else {
        &[Grant::Read]
    };
    let tools = Tools {
        root,
        grants,
        authorize,
    };
    respond(&tools, &mut Phase::Stateless, request)
}

fn respond(server: &Tools<'_>, phase: &mut Phase, request: Value) -> Option<Value> {
    if request["jsonrpc"] != "2.0" || !request["method"].is_string() {
        return Some(failure(&Value::Null, -32600, "Invalid request"));
    }
    let method = request["method"].as_str()?;
    let params = &request["params"];
    let Some(id) = request.get("id") else {
        if method == "notifications/initialized" && *phase == Phase::Negotiated {
            *phase = Phase::Ready;
        }
        return None;
    };
    if !id.is_string() && !id.is_i64() && !id.is_u64() {
        return Some(failure(&Value::Null, -32600, "Invalid request id"));
    }
    let result = match method {
        "initialize" if matches!(phase, Phase::Start | Phase::Stateless) => {
            let version = match params["protocolVersion"].as_str() {
                Some("2025-06-18") => "2025-06-18",
                Some(v @ ("2025-03-26" | "2024-11-05")) if *phase == Phase::Start => v,
                Some(_) => "2025-11-25",
                None => return Some(failure(id, -32602, "Missing protocol version")),
            };
            *phase = Phase::Negotiated;
            json!({"protocolVersion":version,"capabilities":{"tools":{}},
                "serverInfo":{"name":"leafdown","version":env!("CARGO_PKG_VERSION")}})
        }
        "ping" => json!({}),
        _ if !matches!(phase, Phase::Ready | Phase::Stateless) => {
            return Some(failure(id, -32600, "Initialization required"));
        }
        "tools/list" => json!({"tools":server.tools().map(Tool::schema).collect::<Vec<_>>()}),
        "tools/call" => {
            let Some(name) = params["name"].as_str() else {
                return Some(failure(id, -32602, "Missing tool name"));
            };
            let (error, data) = match server.call(name, &params["arguments"]) {
                Ok(value) => (false, value),
                Err(error) => (true, json!({"error":error})),
            };
            json!({"content":[{"type":"text","text":data.to_string()}],"isError":error})
        }
        _ => return Some(failure(id, -32601, "Method not found")),
    };
    Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
}
