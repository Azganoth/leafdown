import type { DocumentEncoding, FileMetadataSnapshot, LineEnding } from "@/features/document";

import type { OpenMarkdownFileError } from "./documents";

export const ARTICLE_SORT_ORDERS = ["name", "modifiedDate", "type"] as const;
export type ArticleSortOrder = (typeof ARTICLE_SORT_ORDERS)[number];

export interface ArticleTree {
  name: string;
  path: string;
  children: ArticleTreeNode[];
}

export interface ArticleDirectoryNode {
  kind: "directory";
  name: string;
  path: string;
  children: ArticleTreeNode[];
}

export interface ArticleFileNode {
  kind: "file";
  name: string;
  path: string;
}

export interface UnsupportedFileNode {
  restriction?: "unsafe" | "possibleDrawing";
  kind: "unsupportedFile";
  name: string;
  path: string;
}

export type ArticleTreeNode = ArticleDirectoryNode | ArticleFileNode | UnsupportedFileNode;

export interface FolderIndexDocument {
  path: string;
  content: string;
  lineEnding: LineEnding | null;
  encoding: DocumentEncoding;
  metadata: FileMetadataSnapshot;
  fingerprint: string;
}

export interface ScanMarkdownFolderArgs {
  path: string;
  ignoredDirectories: string[];
  sortOrder: ArticleSortOrder;
  shallow?: boolean;
}

export interface ScanMarkdownFolderResult {
  path: string;
  tree: ArticleTree;
  isEmpty: boolean;
  warnings: ScanMarkdownFolderWarning[];
}

export type ScanMarkdownFolderError =
  | { kind: "invalidPath"; path: string }
  | { kind: "missingFolder"; path: string }
  | { kind: "permissionDenied"; path: string; message: string }
  | { kind: "metadataFailed"; path: string; message: string }
  | { kind: "notDirectory"; path: string }
  | { kind: "readDirectoryFailed"; path: string; message: string };

export type ScanMarkdownFolderWarning =
  | { kind: "invalidPath"; path: string }
  | { kind: "missingFolder"; path: string }
  | { kind: "permissionDenied"; path: string; message: string }
  | { kind: "metadataFailed"; path: string; message: string }
  | { kind: "readDirectoryFailed"; path: string; message: string }
  | { kind: "directoryEntryFailed"; path: string; message: string };

export interface OpenMarkdownFolderArgs extends ScanMarkdownFolderArgs {
  indexFileNames: string[];
}

export interface OpenMarkdownFolderResult {
  folder: ScanMarkdownFolderResult;
  indexDocument: FolderIndexDocument | null;
  indexError: OpenMarkdownFileError | null;
}

export type OpenMarkdownFolderError = { kind: "scanFailed"; error: ScanMarkdownFolderError };

export interface WatchMarkdownFolderArgs {
  path: string;
  ignoredDirectories: string[];
  scopeId: string;
  scopeGeneration: number;
}

export interface UnwatchMarkdownFolderArgs {
  scopeId: string;
  scopeGeneration: number;
}

export type WatchMarkdownFolderError =
  | { kind: "invalidPath"; path: string }
  | { kind: "missingFolder"; path: string }
  | { kind: "permissionDenied"; path: string; message: string }
  | { kind: "metadataFailed"; path: string; message: string }
  | { kind: "notDirectory"; path: string }
  | { kind: "watchFailed"; path: string; message: string }
  | { kind: "watcherStateFailed"; message: string };

export interface FolderContextChangedEventPayload {
  folderPath: string;
  paths: string[];
  possibleEntryPaths: string[];
}

export interface FolderContextWatchErrorEventPayload {
  folderPath: string;
  error: WatchMarkdownFolderError;
}

export interface CreateFolderFileArgs {
  showAllFiles: boolean;
  folderPath: string;
  parentPath: string;
  name: string;
  defaultExtension: string;
}

export interface CreateArticleDirectoryArgs {
  folderPath: string;
  parentPath: string;
  name: string;
}

export interface RenameFolderEntryArgs {
  directory: boolean;
  folderPath: string;
  path: string;
  name: string;
}

export interface CopyDirectoryArgs {
  folderPath: string;
  parentPath: string;
  protectedPaths: string[];
  name?: string;
}

export interface CopyConflict {
  kind: "conflict";
  path: string;
  merge: boolean;
  fingerprint: string | null;
}

export type CopyChoice = "keepBoth" | "skip" | "replace" | "merge" | "cancel";
export interface ClipboardFiles {
  sequence: number;
  paths: string[];
  cut: boolean;
  own: boolean;
}

export type FolderClipboardAction =
  | { kind: "read" }
  | { kind: "status"; menuOpen: boolean }
  | { kind: "write"; folderPath: string; paths: string[]; cut: boolean }
  | { kind: "cancel"; sequence: number }
  | { kind: "finish"; sequence: number; completed: string[] };

export interface CopyDestination {
  clipboardSequence?: number;
  move?: boolean;
  parent: string;
  resolve: (
    source: string,
    conflict: CopyConflict,
  ) => Promise<{ choice: CopyChoice; applyAll: boolean }>;
}

export type CopyResolution =
  | { kind: "keepBoth" | "merge" | "finishMerge" }
  | { kind: "replace"; fingerprint: string; path: string };

export interface TransferRequest {
  folderPath: string;
  path: string;
  directory: boolean;
  ignoredDirectories: string[];
  mode: "move" | "inspect" | "include" | "exclude";
  externalSource?: boolean;
  clipboardSequence?: number;
  destination?: { parent: string; protectedPaths: string[]; resolution?: CopyResolution };
}

export type TransferOutcome =
  | {
      kind: "moved";
      path: string;
      drawingVersions: [string, string] | null;
      remainingPath: string | null;
      sessionSaved: boolean;
    }
  | { kind: "unchanged" }
  | CopyConflict
  | { kind: "merge"; path: string; children: { kind: "file" | "directory"; path: string }[] }
  | { kind: "ready" | "cancelled" | "skipped" }
  | { kind: "copied" | "ignored"; path: string };

export interface CopyProgress {
  path: string;
  bytes: number;
  files: number;
}

export interface DuplicateProgress extends CopyProgress {
  moving?: boolean;
  checking: boolean;
  index: number;
  total: number;
}

export interface DuplicateControl {
  signal: AbortSignal;
  onProgress: (progress: DuplicateProgress | null) => void;
}

export interface TrashFolderEntryArgs {
  directory: boolean;
  folderPath: string;
  path: string;
}

export interface FolderEntryResult {
  drawingVersions?: [string, string];
  path: string;
}

export type InvalidFolderEntryNameReason =
  | "empty"
  | "reservedName"
  | "invalidCharacter"
  | "trailingDotOrSpace";

export type FolderEntryApiError =
  | { kind: "invalidName"; name: string; reason: InvalidFolderEntryNameReason }
  | { kind: "unsupportedExtension"; name: string }
  | { kind: "alreadyExists"; path: string }
  | { kind: "outsideFolder"; path: string }
  | { kind: "invalidPath"; path: string }
  | { kind: "missingEntry"; path: string }
  | { kind: "notDirectory"; path: string }
  | { kind: "permissionDenied"; path: string; message: string }
  | { kind: "operationFailed"; path: string; message: string }
  | { kind: "protectedEntry"; path: string }
  | { kind: "unsafeTarget"; path: string }
  | { kind: "openFailed"; path: string }
  | { kind: "copyRecoveryRequired"; path: string; recoveryPath: string }
  | { kind: "partialMove"; path: string; remainingPath: string }
  | { kind: "partialCopy"; path: string; remainingPath: string; completed: boolean }
  | { kind: "partialTrash"; path: string }
  | { kind: "trashFailed"; path: string; message: string };
