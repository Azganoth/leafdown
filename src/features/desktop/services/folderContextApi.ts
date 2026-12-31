import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type {
  ScanMarkdownFolderArgs,
  ScanMarkdownFolderResult,
  OpenMarkdownFolderArgs,
  OpenMarkdownFolderResult,
  WatchMarkdownFolderArgs,
  UnwatchMarkdownFolderArgs,
  CreateFolderFileArgs,
  CreateArticleDirectoryArgs,
  RenameFolderEntryArgs,
  CopyDirectoryArgs,
  ClipboardFiles,
  FolderClipboardAction,
  TransferRequest,
  TransferOutcome,
  CopyProgress,
  DuplicateControl,
  TrashFolderEntryArgs,
  FolderEntryResult,
} from "@/features/storage";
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

export const scanMarkdownFolder = ({
  ignoredDirectories,
  path,
  sortOrder,
  shallow,
}: ScanMarkdownFolderArgs) =>
  invoke<ScanMarkdownFolderResult>(SCAN_MARKDOWN_FOLDER_COMMAND, {
    path,
    ignoredDirectories,
    sortOrder,
    ...(shallow && { shallow }),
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

export const copyDestinationDirectory = (args: CopyDirectoryArgs) =>
  invoke<string>(COPY_DESTINATION_DIRECTORY_COMMAND, { ...args });

export const FOLDER_CLIPBOARD_COMMAND = "folder_clipboard";

export const folderClipboard = (action: FolderClipboardAction) =>
  invoke<ClipboardFiles | null>(FOLDER_CLIPBOARD_COMMAND, { action });

export const duplicateFolderEntry = async (
  request: TransferRequest,
  { signal, onProgress }: DuplicateControl,
  index: number,
  total: number,
): Promise<TransferOutcome> => {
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
    return await invoke<TransferOutcome>(DUPLICATE_FOLDER_ENTRY_COMMAND, { request, operationId });
  } finally {
    signal.removeEventListener("abort", cancel);
    unlisten();
  }
};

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
