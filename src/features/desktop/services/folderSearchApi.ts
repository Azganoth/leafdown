import { invoke } from "@tauri-apps/api/core";

import type {
  FolderSearchFileOutcome,
  ReadFolderSearchFilesArgs,
  FolderReplacementOutcome,
  FolderReplacementArgs,
} from "@/features/storage";

export const READ_FOLDER_SEARCH_FILES_COMMAND = "read_folder_search_files";
export const PREFLIGHT_FOLDER_REPLACEMENT_COMMAND = "preflight_folder_replacement";
export const WRITE_FOLDER_REPLACEMENT_FILES_COMMAND = "write_folder_replacement_files";

/** Outcomes for the first files requested, in order; the backend may stop before the last. */
export const readFolderSearchFiles = ({ files, folderPath }: ReadFolderSearchFilesArgs) =>
  invoke<FolderSearchFileOutcome[]>(READ_FOLDER_SEARCH_FILES_COMMAND, { folderPath, files });

/** Checks planned files without writing; outcomes for the first files requested, in order. */
export const preflightFolderReplacement = ({ files, folderPath }: FolderReplacementArgs) =>
  invoke<FolderReplacementOutcome[]>(PREFLIGHT_FOLDER_REPLACEMENT_COMMAND, { folderPath, files });

/** Writes planned files, each checked again just before it is written; outcomes for the first files. */
export const writeFolderReplacementFiles = ({ files, folderPath }: FolderReplacementArgs) =>
  invoke<FolderReplacementOutcome[]>(WRITE_FOLDER_REPLACEMENT_FILES_COMMAND, {
    folderPath,
    files,
  });
