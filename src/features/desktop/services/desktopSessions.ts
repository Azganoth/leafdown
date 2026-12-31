import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { error, info, warn } from "@tauri-apps/plugin-log";

import type { SessionPlatform } from "@/features/storage";
import { isWindowsPlatform } from "@/lib/platform";

import { prepareLocalAssistant } from "./assistantSetupApi";
import { hostingAccess } from "./hostingAccessApi";
import { hosting } from "./hostingApi";
import * as keptSession from "./keptSessionApi";
import * as launchDocument from "./launchDocumentApi";
import * as namedFolders from "./namedFoldersApi";
import * as windowClose from "./windowCloseApi";
import * as windowDocuments from "./windowDocumentsApi";
import { onWindowEvent } from "./windowEvent";

export const GET_DIAGNOSTICS_SUMMARY_COMMAND = "get_diagnostics_summary";

export const desktopSessions: SessionPlatform = {
  localAssistantSetup: isWindowsPlatform() ? prepareLocalAssistant : undefined,
  diagnostics: {
    log: { error, info, warn },
    summary: () => invoke(GET_DIAGNOSTICS_SUMMARY_COMMAND),
  },
  hosting: isWindowsPlatform() ? hosting : undefined,
  hostingAccess: isWindowsPlatform() ? hostingAccess : undefined,
  windowLabel: () => getCurrentWindow().label,
  isFocused: () => getCurrentWindow().isFocused(),
  onFocusChanged: (listener) =>
    getCurrentWindow().onFocusChanged(({ payload }) => listener(payload)),
  async bringWindowForward() {
    const appWindow = getCurrentWindow();
    await appWindow.unminimize();
    await appWindow.setFocus();
  },
  closeWindow: () => getCurrentWindow().close(),
  onCloseRequested: onWindowEvent(windowClose.WINDOW_CLOSE_REQUESTED_EVENT),
  onWindowDocumentsChanged: onWindowEvent(windowDocuments.WINDOW_DOCUMENTS_CHANGED_EVENT),
  onActivateDocument: onWindowEvent(windowDocuments.ACTIVATE_DOCUMENT_EVENT),
  onDocumentsMoved: onWindowEvent(windowDocuments.DOCUMENTS_MOVED_EVENT),
  onDocumentsRemoved: onWindowEvent(windowDocuments.DOCUMENTS_REMOVED_EVENT),
  onNamedFoldersChanged: onWindowEvent(namedFolders.NAMED_FOLDERS_CHANGED_EVENT),
  listOtherDrafts: windowDocuments.listOtherDrafts,
  setWindowDocuments: windowDocuments.setWindowDocuments,
  claimWindowDocument: windowDocuments.claimWindowDocument,
  notifyDocumentsMoved: windowDocuments.notifyDocumentsMoved,
  notifyDocumentsRemoved: windowDocuments.notifyDocumentsRemoved,
  reportWindowSession: keptSession.reportWindowSession,
  restoreWindowSession: keptSession.restoreWindowSession,
  readParkedDocument: keptSession.readParkedDocument,
  moveParkedDocument: keptSession.moveParkedDocument,
  detachRetainedFolder: keptSession.detachRetainedFolder,
  clearKeptSession: keptSession.clearKeptSession,
  enableKeptSession: keptSession.enableKeptSession,
  listNamedFolders: namedFolders.listNamedFolders,
  focusFolderSession: namedFolders.focusFolderSession,
  openFolderSessionInNewWindow: namedFolders.openFolderSessionInNewWindow,
  createNamedFolder: namedFolders.createNamedFolder,
  editNamedFolder: namedFolders.editNamedFolder,
  selectNamedFolder: namedFolders.selectNamedFolder,
  openFileInNewWindow: launchDocument.openFileInNewWindow,
  tabWindowTransfer: launchDocument.tabWindowTransfer,
  takeLaunchDocumentPaths: launchDocument.takeLaunchDocumentPaths,
  listenForLaunchDocuments: launchDocument.listenForLaunchDocuments,
  openNewWindow: launchDocument.openNewWindow,
  declineWindowClose: windowClose.declineWindowClose,
  quitApplication: windowClose.quitApplication,
};
