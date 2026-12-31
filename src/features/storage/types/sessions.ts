export interface DiagnosticsSummary {
  appIdentifier: string;
  appName: string;
  appVersion: string;
  architecture: string;
  logDirectoryPath: string;
  logFileCount: number;
  logFileName: string;
  logFilePath: string;
  logMaxFileSizeBytes: number;
  operatingSystem: string;
  runId: string;
}

export interface OtherDraft {
  path: string;
  contextId: string | null;
}

export interface WindowDocument {
  path: string;
  unsaved: boolean;
}

export interface WindowDocumentsSnapshot {
  revision: number;
  windows: { windowLabel: string; documents: WindowDocument[] }[];
}

export type ClaimWindowDocumentResult =
  | { kind: "claimed" }
  | { kind: "openElsewhere" }
  | { kind: "copyPending" }
  | { kind: "ownedByContext"; contextId: string };

export interface SetWindowDocumentsArgs {
  documents: WindowDocument[];
  contextId?: string | null;
  folderPath?: string;
}

export interface ClaimWindowDocumentArgs {
  path: string;
  activate: boolean;
}

export interface DocumentsMovedPayload {
  drawingVersions?: [string, string];
  fromPath: string;
  toPath: string;
}

export interface DocumentPathPayload {
  path: string;
}

export type LaunchedDocumentPath = string | { path: string };

export type ReceivedWindowTab =
  | { kind: "none" }
  | { kind: "cancelled" }
  | { kind: "transferred"; tab: unknown };

export interface KeptWindowPayload {
  state: unknown;
  snapshotIds: string[];
}

export interface SnapshotText {
  id: string;
  text: string;
}

export interface ReportWindowSessionArgs {
  session: KeptWindowPayload;
  snapshots: SnapshotText[];
  contextId: string | null;
  restoreSession: boolean;
}

export interface RestoredWindowSession {
  state: unknown;
  contextId?: string;
  /** The text of each snapshot that could be read, by id. */
  snapshots: Record<string, string>;
}

export interface ParkedDocument {
  tab: unknown;
  snapshots: Record<string, string>;
}

export type KeptSessionError =
  | { kind: "unavailable" }
  | { kind: "invalidSnapshotId"; id: string }
  | { kind: "writeFailed"; message: string };

interface BookmarkFields {
  id: string;
  name: string;
  path: string;
  windowLabel: string | null;
  hasUnsavedDrafts: boolean;
}

export interface NamedFolder extends BookmarkFields {
  isFile?: false;
  tabCount?: number;
  contextId: string;
}

export interface FileBookmark extends BookmarkFields {
  isFile: true;
  contextId: null;
}

export type Bookmark = NamedFolder | FileBookmark;

export interface NamedFoldersSnapshot {
  revision: number;
  folders: Bookmark[];
  sessions: NamedFolder[];
}

export interface WindowCloseRequest {
  /** Set when the window closes while quitting or as the last window. */
  keepsSession: boolean;
}
