use std::{fs, io, path::Path};

use serde::Deserialize;
use tauri::{AppHandle, Manager};

use super::{
    SaveCondition, SaveMarkdownFileError as Error, SaveMarkdownFileResult, drawing,
    fingerprint_reader, is_supported_markdown_path, read_file_metadata, save_metadata_error,
    save_write_error, write_markdown_file_with_history,
};
use crate::{
    kept_session::KeptSession,
    path_utils::{path_identity_key, path_to_string},
    revision_history::{CaptureOptions, History, same_file},
    text_encoding::DocumentEncoding,
    window_documents::WindowDocuments,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CopyRequest {
    path: String,
    source_path: Option<String>,
    content: String,
    encoding: DocumentEncoding,
    drawing: Option<drawing::Scene>,
    confirmation: Option<Confirmation>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Confirmation {
    path: String,
    fingerprint: String,
}

#[tauri::command]
pub(crate) async fn save_markdown_copy(
    app: AppHandle,
    request: CopyRequest,
) -> Result<SaveMarkdownFileResult, Error> {
    let path = request.path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        write_copy(
            &app.state::<History>(),
            &app.state::<WindowDocuments>(),
            &app.state::<KeptSession>(),
            request,
        )
    })
    .await
    .map_err(|error| Error::WriteFailed {
        path,
        message: error.to_string(),
    })?
}

pub(crate) fn same_target(target: &Path, other: &str) -> bool {
    let key = path_identity_key(&path_to_string(target));
    let path = Path::new(other);
    path_identity_key(other) == key
        || drawing::target(path)
            .is_ok_and(|resolved| path_identity_key(&path_to_string(&resolved)) == key)
        || (target.exists() && same_file(target, path).unwrap_or(false))
}

pub(crate) fn write_copy(
    history: &History,
    windows: &WindowDocuments,
    session: &KeptSession,
    request: CopyRequest,
) -> Result<SaveMarkdownFileResult, Error> {
    let path = Path::new(&request.path);
    if !path.is_absolute()
        || request
            .source_path
            .as_deref()
            .is_some_and(|p| !Path::new(p).is_absolute())
    {
        return Err(Error::InvalidPath { path: request.path });
    }
    if !is_supported_markdown_path(path) {
        return Err(Error::UnsupportedFileType { path: request.path });
    }
    let target =
        drawing::target(path).map_err(|error| save_write_error(error, path, &request.path))?;
    let destination = path_to_string(&target);
    let in_use = || Error::CopyTargetInUse {
        path: request.path.clone(),
    };
    if request.confirmation.as_ref().is_some_and(|confirmation| {
        path_identity_key(&confirmation.path) != path_identity_key(&destination)
    }) {
        return Err(Error::CopyTargetChanged { path: request.path });
    }
    let reservation = session
        .reserve_copy(windows, &destination)
        .ok_or_else(in_use)?;
    if request
        .source_path
        .iter()
        .chain(&reservation.held_paths)
        .any(|held| same_target(&target, held))
    {
        return Err(in_use());
    }
    write_markdown_file_with_history(
        history,
        &target,
        &request.content,
        request.encoding,
        SaveCondition::Copy {
            confirmed: request
                .confirmation
                .as_ref()
                .map(|value| value.fingerprint.as_str()),
        },
        CaptureOptions {
            drawing: request.drawing.map(drawing::Change::independent),
            new_lineage: true,
            ..Default::default()
        },
    )
}

pub(super) fn verify_destination(path: &Path, confirmed: Option<&str>) -> Result<(), Error> {
    let name = path_to_string(path);
    if !matches!(drawing::verified(path), Ok(None)) {
        return Err(Error::CopyDrawingConflict {
            path: path_to_string(&drawing::sibling(path)),
        });
    }
    let changed = || Error::CopyTargetChanged { path: name.clone() };
    let file = match fs::symlink_metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return if confirmed.is_none() {
                Ok(())
            } else {
                Err(changed())
            };
        }
        Ok(meta) if !meta.is_file() || crate::revision_history::is_link(&meta) => {
            return Err(changed());
        }
        Err(error) => return Err(save_write_error(error, path, &name)),
        Ok(_) => fs::File::open(path).map_err(|error| save_write_error(error, path, &name))?,
    };
    let fingerprint =
        fingerprint_reader(file).map_err(|error| save_write_error(error, path, &name))?;
    match confirmed {
        None => Err(Error::ExternalModification {
            current_metadata: read_file_metadata(path)
                .map_err(|error| save_metadata_error(error, &name))?,
            current_fingerprint: Some(fingerprint),
            path: name,
        }),
        Some(expected) if expected == fingerprint => Ok(()),
        Some(_) => Err(changed()),
    }
}
