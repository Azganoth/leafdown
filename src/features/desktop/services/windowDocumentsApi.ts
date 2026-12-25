import { invoke } from "@tauri-apps/api/core";

import type {
  OtherDraft,
  ClaimWindowDocumentResult,
  SetWindowDocumentsArgs,
  ClaimWindowDocumentArgs,
  DocumentsMovedPayload,
  DocumentPathPayload,
} from "@/features/storage";

export const LIST_OTHER_DRAFTS_COMMAND = "list_other_drafts";
export const listOtherDrafts = () => invoke<OtherDraft[]>(LIST_OTHER_DRAFTS_COMMAND);

export const SET_WINDOW_DOCUMENTS_COMMAND = "set_window_documents";
export const CLAIM_WINDOW_DOCUMENT_COMMAND = "claim_window_document";
export const NOTIFY_DOCUMENTS_MOVED_COMMAND = "notify_documents_moved";
export const NOTIFY_DOCUMENTS_REMOVED_COMMAND = "notify_documents_removed";

export const WINDOW_DOCUMENTS_CHANGED_EVENT = "leafdown://window-documents-changed";
export const ACTIVATE_DOCUMENT_EVENT = "leafdown://activate-document";
export const DOCUMENTS_MOVED_EVENT = "leafdown://documents-moved";
export const DOCUMENTS_REMOVED_EVENT = "leafdown://documents-removed";

export const setWindowDocuments = (args: SetWindowDocumentsArgs) =>
  invoke<void>(SET_WINDOW_DOCUMENTS_COMMAND, { ...args });

export const claimWindowDocument = (path: string, activate: boolean) =>
  invoke<ClaimWindowDocumentResult>(CLAIM_WINDOW_DOCUMENT_COMMAND, {
    path,
    activate,
  } satisfies ClaimWindowDocumentArgs);

export const notifyDocumentsMoved = (
  fromPath: string,
  toPath: string,
  drawingVersions?: [string, string],
) =>
  invoke<void>(NOTIFY_DOCUMENTS_MOVED_COMMAND, {
    fromPath,
    toPath,
    ...(drawingVersions && { drawingVersions }),
  } satisfies DocumentsMovedPayload);

export const notifyDocumentsRemoved = (path: string) =>
  invoke<void>(NOTIFY_DOCUMENTS_REMOVED_COMMAND, { path } satisfies DocumentPathPayload);
