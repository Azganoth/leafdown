import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type { LaunchedDocumentPath, ReceivedWindowTab } from "@/features/storage";

export const TAKE_LAUNCH_DOCUMENT_PATHS_COMMAND = "take_launch_document_paths";

export const LAUNCH_DOCUMENTS_EVENT = "leafdown://launch-documents";

export const openFileInNewWindow = (documentPath: string, recordRecent = true) =>
  invoke<void>("open_new_window", { documentPath, ...(!recordRecent && { recordRecent }) });

export const takeLaunchDocumentPaths = () =>
  invoke<LaunchedDocumentPath[]>(TAKE_LAUNCH_DOCUMENT_PATHS_COMMAND);

/** Calls `handler` when a later launch routes documents to this window for it to take. */
export const listenForLaunchDocuments = (handler: () => void) =>
  getCurrentWindow().listen<void>(LAUNCH_DOCUMENTS_EVENT, handler);

export const OPEN_NEW_WINDOW_COMMAND = "open_new_window";
export const openNewWindow = () => invoke<void>(OPEN_NEW_WINDOW_COMMAND);

export const PREPARE_DOCUMENT_TAB_WINDOW = "prepare_document_tab_window";
export const RECEIVE_DOCUMENT_TAB_WINDOW = "receive_document_tab_window";
export const FINISH_DOCUMENT_TAB_WINDOW = "finish_document_tab_window";

export const tabWindowTransfer = {
  prepare: () => invoke<string>(PREPARE_DOCUMENT_TAB_WINDOW),
  receive: () => invoke<ReceivedWindowTab>(RECEIVE_DOCUMENT_TAB_WINDOW),
  finish: (destination: string, tab: unknown) =>
    invoke<boolean>(FINISH_DOCUMENT_TAB_WINDOW, { destination, tab }),
};
