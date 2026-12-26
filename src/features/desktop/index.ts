export { desktopFiles, desktopProvider } from "./services/desktopStorage";
export { desktopConnection } from "./services/connectedApi";
export { MARKDOWN_DOCUMENT_CHANGED_EVENT } from "./services/markdownDocumentApi";
export {
  FOLDER_CONTEXT_CHANGED_EVENT,
  FOLDER_CONTEXT_WATCH_ERROR_EVENT,
} from "./services/folderContextApi";

export { INSPECT_DROPPED_PATH_COMMAND } from "./services/dropApi";

export { desktopSessions, GET_DIAGNOSTICS_SUMMARY_COMMAND } from "./services/desktopSessions";
export {
  ACTIVATE_DOCUMENT_EVENT,
  DOCUMENTS_MOVED_EVENT,
  DOCUMENTS_REMOVED_EVENT,
  WINDOW_DOCUMENTS_CHANGED_EVENT,
} from "./services/windowDocumentsApi";
export { OPEN_NEW_WINDOW_COMMAND, LAUNCH_DOCUMENTS_EVENT } from "./services/launchDocumentApi";
export { QUIT_APPLICATION_COMMAND } from "./services/windowCloseApi";
