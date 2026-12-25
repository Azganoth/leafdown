import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type {
  DocumentEncoding,
  FileMetadataSnapshot,
  LineEnding,
  OpenMarkdownFileError,
} from "@/features/document";
import { handleUnexpectedError } from "@/lib/errors";

export const SCAN_MARKDOWN_FOLDER_COMMAND = "scan_markdown_folder";
export const OPEN_MARKDOWN_FOLDER_COMMAND = "open_markdown_folder";
export const WATCH_MARKDOWN_FOLDER_COMMAND = "watch_markdown_folder";
export const UNWATCH_MARKDOWN_FOLDER_COMMAND = "unwatch_markdown_folder";
export const OPEN_FOLDER_ASSET_COMMAND = "open_folder_asset";
export const CREATE_FOLDER_FILE_COMMAND = "create_folder_file";
export const CREATE_ARTICLE_DIRECTORY_COMMAND = "create_article_directory";
export const RENAME_FOLDER_ENTRY_COMMAND = "rename_folder_entry";
export const COPY_DESTINATION_DIRECTORY_COMMAND = "copy_destination_directory";
export const DUPLICATE_FOLDER_ENTRY_COMMAND = "duplicate_folder_entry";
export const TRASH_FOLDER_ENTRY_COMMAND = "trash_folder_entry";

export const FOLDER_CONTEXT_CHANGED_EVENT = "leafdown://folder-changed";

export const FOLDER_CONTEXT_WATCH_ERROR_EVENT = "leafdown://folder-watch-error";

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

export const scanMarkdownFolder = ({
  ignoredDirectories,
  path,
  sortOrder,
}: ScanMarkdownFolderArgs) =>
  invoke<ScanMarkdownFolderResult>(SCAN_MARKDOWN_FOLDER_COMMAND, {
    path,
    ignoredDirectories,
    sortOrder,
  });

export const openMarkdownFolder = ({
  ignoredDirectories,
  indexFileNames,
  path,
  sortOrder,
}: OpenMarkdownFolderArgs) =>
  invoke<OpenMarkdownFolderResult>(OPEN_MARKDOWN_FOLDER_COMMAND, {
    path,
    ignoredDirectories,
    indexFileNames,
    sortOrder,
  });

export const watchMarkdownFolder = ({
  ignoredDirectories,
  path,
  scopeGeneration,
  scopeId,
}: WatchMarkdownFolderArgs) =>
  invoke<void>(WATCH_MARKDOWN_FOLDER_COMMAND, {
    path,
    ignoredDirectories,
    scopeId,
    scopeGeneration,
  });

export const unwatchMarkdownFolder = ({ scopeGeneration, scopeId }: UnwatchMarkdownFolderArgs) =>
  invoke<void>(UNWATCH_MARKDOWN_FOLDER_COMMAND, {
    scopeId,
    scopeGeneration,
  });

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

export const copyDestinationDirectory = (args: CopyDirectoryArgs) =>
  invoke<string>(COPY_DESTINATION_DIRECTORY_COMMAND, { ...args });

export interface CopyConflict {
  kind: "conflict";
  path: string;
  merge: boolean;
  fingerprint: string | null;
}

export type CopyChoice = "keepBoth" | "skip" | "replace" | "merge" | "cancel";
export const FOLDER_CLIPBOARD_COMMAND = "folder_clipboard";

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

export const folderClipboard = (action: FolderClipboardAction) =>
  invoke<ClipboardFiles | null>(FOLDER_CLIPBOARD_COMMAND, { action });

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

export interface DuplicateFolderEntryArgs {
  operationId: string;
  request: {
    folderPath: string;
    path: string;
    directory: boolean;
    ignoredDirectories: string[];
    mode: "move" | "inspect" | "include" | "exclude";
    externalSource?: boolean;
    clipboardSequence?: number;
    destination?: { parent: string; protectedPaths: string[]; resolution?: CopyResolution };
  };
}

export type DuplicateOutcome =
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

interface CopyProgress {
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

export const duplicateFolderEntry = async (
  request: DuplicateFolderEntryArgs["request"],
  { signal, onProgress }: DuplicateControl,
  index: number,
  total: number,
): Promise<DuplicateOutcome> => {
  const window = getCurrentWindow();
  const operationId = crypto.randomUUID();
  const cancel = () => {
    void window
      .emit(`leafdown://cancel-copy-${operationId}`)
      .catch((error) => handleUnexpectedError(error, "cancelDuplicate"));
  };
  const unlisten = await window.listen<CopyProgress>(
    `leafdown://copy-${operationId}`,
    ({ payload }) => {
      if (signal.aborted) cancel();
      else
        onProgress({
          ...payload,
          index,
          total,
          ...(request.mode === "move" && { moving: true }),
          checking: request.mode === "inspect",
        });
    },
  );
  try {
    if (signal.aborted) return { kind: "cancelled" };
    signal.addEventListener("abort", cancel);
    return await invoke<DuplicateOutcome>(DUPLICATE_FOLDER_ENTRY_COMMAND, { request, operationId });
  } finally {
    signal.removeEventListener("abort", cancel);
    unlisten();
  }
};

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

export const openFolderAsset = (folderPath: string, path: string) =>
  invoke<void>(OPEN_FOLDER_ASSET_COMMAND, { folderPath, path });

export const createFolderFile = ({
  showAllFiles,
  defaultExtension,
  folderPath,
  name,
  parentPath,
}: CreateFolderFileArgs) =>
  invoke<FolderEntryResult>(CREATE_FOLDER_FILE_COMMAND, {
    showAllFiles,
    folderPath,
    parentPath,
    name,
    defaultExtension,
  });

export const createArticleDirectory = ({
  folderPath,
  name,
  parentPath,
}: CreateArticleDirectoryArgs) =>
  invoke<FolderEntryResult>(CREATE_ARTICLE_DIRECTORY_COMMAND, {
    folderPath,
    parentPath,
    name,
  });

export const renameFolderEntry = ({ directory, folderPath, name, path }: RenameFolderEntryArgs) =>
  invoke<FolderEntryResult>(RENAME_FOLDER_ENTRY_COMMAND, {
    directory,
    folderPath,
    path,
    name,
  });

export const trashFolderEntry = ({ directory, folderPath, path }: TrashFolderEntryArgs) =>
  invoke<void>(TRASH_FOLDER_ENTRY_COMMAND, {
    directory,
    folderPath,
    path,
  });
