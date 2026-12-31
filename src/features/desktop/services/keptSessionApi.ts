import { invoke } from "@tauri-apps/api/core";

import type {
  ParkedDocument,
  ReportWindowSessionArgs,
  RestoredWindowSession,
} from "@/features/storage";

export const REPORT_WINDOW_SESSION_COMMAND = "report_window_session";
export const RESTORE_WINDOW_SESSION_COMMAND = "restore_window_session";
export const CLEAR_KEPT_SESSION_COMMAND = "clear_kept_session";

export const reportWindowSession = (args: ReportWindowSessionArgs) =>
  invoke<void>(REPORT_WINDOW_SESSION_COMMAND, { ...args });

export const restoreWindowSession = () =>
  invoke<RestoredWindowSession | null>(RESTORE_WINDOW_SESSION_COMMAND);

export const readParkedDocument = (contextId: string, path: string) =>
  invoke<ParkedDocument>("read_parked_document", { contextId, path });

export const moveParkedDocument = (contextId: string, expectedTab: unknown) =>
  invoke<void>("move_parked_document", { contextId, expectedTab });

export const detachRetainedFolder = (contextId: string) =>
  invoke<void>("detach_retained_folder", { contextId });

export const clearKeptSession = () => invoke<void>(CLEAR_KEPT_SESSION_COMMAND);
export const enableKeptSession = () => invoke<void>("enable_kept_session");
