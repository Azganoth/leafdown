import { invoke } from "@tauri-apps/api/core";

export const CLEAR_ALL_DOCUMENT_HISTORY_COMMAND = "clear_all_document_history";

export const clearAllDocumentHistory = () => invoke<void>(CLEAR_ALL_DOCUMENT_HISTORY_COMMAND);
