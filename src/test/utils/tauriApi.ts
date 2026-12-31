import { OPEN_WEBVIEW_DEVTOOLS_COMMAND } from "@/commands/actions/help";
import { GET_DIAGNOSTICS_SUMMARY_COMMAND } from "@/features/desktop";
import { INSPECT_DROPPED_PATH_COMMAND } from "@/features/desktop/services/dropApi";
import {
  CREATE_ARTICLE_DIRECTORY_COMMAND,
  CREATE_FOLDER_FILE_COMMAND,
  OPEN_FOLDER_ASSET_COMMAND,
  OPEN_MARKDOWN_FOLDER_COMMAND,
  RENAME_FOLDER_ENTRY_COMMAND,
  SCAN_MARKDOWN_FOLDER_COMMAND,
  COPY_DESTINATION_DIRECTORY_COMMAND,
  DUPLICATE_FOLDER_ENTRY_COMMAND,
  FOLDER_CLIPBOARD_COMMAND,
  TRASH_FOLDER_ENTRY_COMMAND,
  UNWATCH_MARKDOWN_FOLDER_COMMAND,
  WATCH_MARKDOWN_FOLDER_COMMAND,
} from "@/features/desktop/services/folderContextApi";
import {
  PREFLIGHT_FOLDER_REPLACEMENT_COMMAND,
  READ_FOLDER_SEARCH_FILES_COMMAND,
  WRITE_FOLDER_REPLACEMENT_FILES_COMMAND,
} from "@/features/desktop/services/folderSearchApi";
import {
  CLEAR_KEPT_SESSION_COMMAND,
  REPORT_WINDOW_SESSION_COMMAND,
  RESTORE_WINDOW_SESSION_COMMAND,
} from "@/features/desktop/services/keptSessionApi";
import {
  FINISH_DOCUMENT_TAB_WINDOW,
  PREPARE_DOCUMENT_TAB_WINDOW,
  RECEIVE_DOCUMENT_TAB_WINDOW,
  TAKE_LAUNCH_DOCUMENT_PATHS_COMMAND,
} from "@/features/desktop/services/launchDocumentApi";
import {
  INSPECT_MARKDOWN_FILE_COMMAND,
  OPEN_MARKDOWN_FILE_COMMAND,
  SAVE_MARKDOWN_COPY_COMMAND,
  SAVE_MARKDOWN_FILE_COMMAND,
  UNWATCH_MARKDOWN_DOCUMENT_COMMAND,
  WATCH_MARKDOWN_DOCUMENT_COMMAND,
  WRITE_HTML_EXPORT_COMMAND,
} from "@/features/desktop/services/markdownDocumentApi";
import {
  FETCH_REMOTE_IMAGE_COMMAND,
  READ_MARKDOWN_IMAGE_COMMAND,
  RESOLVE_MARKDOWN_IMAGE_TARGET_COMMAND,
} from "@/features/desktop/services/markdownImageApi";
import {
  OPEN_MARKDOWN_LINK_TARGET_COMMAND,
  RESOLVE_MARKDOWN_LINK_TARGET_COMMAND,
  RESOLVE_WIKI_LINK_TARGET_COMMAND,
} from "@/features/desktop/services/markdownLinkApi";
import { DECLINE_WINDOW_CLOSE_COMMAND } from "@/features/desktop/services/windowCloseApi";
import {
  CLAIM_WINDOW_DOCUMENT_COMMAND,
  LIST_OTHER_DRAFTS_COMMAND,
  NOTIFY_DOCUMENTS_MOVED_COMMAND,
  NOTIFY_DOCUMENTS_REMOVED_COMMAND,
  SET_WINDOW_DOCUMENTS_COMMAND,
} from "@/features/desktop/services/windowDocumentsApi";
import type { DiagnosticsSummary } from "@/features/diagnostics";
import type {
  ReportWindowSessionArgs,
  LaunchedDocumentPath,
  ReceivedWindowTab,
  RestoredWindowSession,
  OtherDraft,
  ClaimWindowDocumentArgs,
  ClaimWindowDocumentResult,
  DocumentPathPayload,
  DocumentsMovedPayload,
  SetWindowDocumentsArgs,
  InspectMarkdownFileArgs,
  MarkdownFileState,
  OpenMarkdownFileArgs,
  OpenMarkdownFileResult,
  SaveCopySnapshot,
  SaveMarkdownFileArgs,
  SaveMarkdownFileResult,
  UnwatchMarkdownDocumentArgs,
  WatchMarkdownDocumentArgs,
  WriteHtmlExportArgs,
  FetchRemoteImageArgs,
  ReadMarkdownImageArgs,
  ResolveMarkdownImageTargetArgs,
  ResolveMarkdownImageTargetResult,
  OpenMarkdownLinkTargetArgs,
  ResolveMarkdownLinkTargetArgs,
  ResolveMarkdownLinkTargetResult,
  CopyDirectoryArgs,
  FolderClipboardAction,
  ClipboardFiles,
  CreateArticleDirectoryArgs,
  CreateFolderFileArgs,
  FolderEntryResult,
  OpenMarkdownFolderArgs,
  OpenMarkdownFolderResult,
  RenameFolderEntryArgs,
  ScanMarkdownFolderArgs,
  ScanMarkdownFolderResult,
  TransferRequest,
  TransferOutcome,
  TrashFolderEntryArgs,
  UnwatchMarkdownFolderArgs,
  WatchMarkdownFolderArgs,
  FolderReplacementArgs,
  FolderReplacementOutcome,
  FolderSearchFileOutcome,
  ReadFolderSearchFilesArgs,
  DroppedPath,
  InspectDroppedPathArgs,
} from "@/features/storage";
import { CHECK_FOR_UPDATES_COMMAND, type UpdateCheck } from "@/features/updates";

import {
  countInvokeCalls,
  getLastInvokeArgs,
  mockInvokeCommands,
  type InvokeCommandHandler,
} from "./tauri";

interface TauriApiCommandArgs {
  inspectDroppedPath: InspectDroppedPathArgs;
  openMarkdownFile: OpenMarkdownFileArgs;
  saveMarkdownCopy: { request: SaveCopySnapshot };
  saveMarkdownFile: SaveMarkdownFileArgs;
  inspectMarkdownFile: InspectMarkdownFileArgs;
  watchMarkdownDocument: WatchMarkdownDocumentArgs;
  unwatchMarkdownDocument: UnwatchMarkdownDocumentArgs;
  scanMarkdownFolder: ScanMarkdownFolderArgs;
  openMarkdownFolder: OpenMarkdownFolderArgs;
  watchMarkdownFolder: WatchMarkdownFolderArgs;
  unwatchMarkdownFolder: UnwatchMarkdownFolderArgs;
  openFolderAsset: { folderPath: string; path: string };
  createFolderFile: CreateFolderFileArgs;
  createArticleDirectory: CreateArticleDirectoryArgs;
  renameFolderEntry: RenameFolderEntryArgs;
  copyDestinationDirectory: CopyDirectoryArgs;
  folderClipboard: { action: FolderClipboardAction };
  duplicateFolderEntry: { operationId: string; request: TransferRequest };
  trashFolderEntry: TrashFolderEntryArgs;
  resolveMarkdownImageTarget: ResolveMarkdownImageTargetArgs;
  fetchRemoteImage: FetchRemoteImageArgs;
  readMarkdownImage: ReadMarkdownImageArgs;
  writeHtmlExport: WriteHtmlExportArgs;
  resolveMarkdownLinkTarget: ResolveMarkdownLinkTargetArgs;
  resolveWikiLinkTarget: ResolveMarkdownLinkTargetArgs;
  openMarkdownLinkTarget: OpenMarkdownLinkTargetArgs;
  readFolderSearchFiles: ReadFolderSearchFilesArgs;
  preflightFolderReplacement: FolderReplacementArgs;
  writeFolderReplacementFiles: FolderReplacementArgs;
  takeLaunchDocumentPaths: undefined;
  prepareDocumentTabWindow: undefined;
  receiveDocumentTabWindow: undefined;
  finishDocumentTabWindow: { destination: string; tab: unknown };
  reportWindowSession: ReportWindowSessionArgs;
  restoreWindowSession: undefined;
  clearKeptSession: undefined;
  declineWindowClose: undefined;
  setWindowDocuments: SetWindowDocumentsArgs;
  listOtherDrafts: undefined;
  claimWindowDocument: ClaimWindowDocumentArgs;
  notifyDocumentsMoved: DocumentsMovedPayload;
  notifyDocumentsRemoved: DocumentPathPayload;
  openWebviewDevtools: undefined;
  getDiagnosticsSummary: undefined;
  checkForUpdates: undefined;
}

interface TauriApiCommandResults {
  inspectDroppedPath: DroppedPath;
  openMarkdownFile: OpenMarkdownFileResult;
  saveMarkdownCopy: SaveMarkdownFileResult;
  saveMarkdownFile: SaveMarkdownFileResult;
  inspectMarkdownFile: MarkdownFileState;
  watchMarkdownDocument: void;
  unwatchMarkdownDocument: void;
  scanMarkdownFolder: ScanMarkdownFolderResult;
  openMarkdownFolder: OpenMarkdownFolderResult;
  watchMarkdownFolder: void;
  unwatchMarkdownFolder: void;
  openFolderAsset: void;
  createFolderFile: FolderEntryResult;
  createArticleDirectory: FolderEntryResult;
  renameFolderEntry: FolderEntryResult;
  copyDestinationDirectory: string;
  folderClipboard: ClipboardFiles | null;
  duplicateFolderEntry: TransferOutcome;
  trashFolderEntry: void;
  resolveMarkdownImageTarget: ResolveMarkdownImageTargetResult;
  fetchRemoteImage: ArrayBuffer;
  readMarkdownImage: ArrayBuffer;
  writeHtmlExport: void;
  resolveMarkdownLinkTarget: ResolveMarkdownLinkTargetResult;
  resolveWikiLinkTarget: ResolveMarkdownLinkTargetResult;
  openMarkdownLinkTarget: void;
  readFolderSearchFiles: FolderSearchFileOutcome[];
  preflightFolderReplacement: FolderReplacementOutcome[];
  writeFolderReplacementFiles: FolderReplacementOutcome[];
  takeLaunchDocumentPaths: LaunchedDocumentPath[];
  prepareDocumentTabWindow: string;
  receiveDocumentTabWindow: ReceivedWindowTab;
  finishDocumentTabWindow: boolean;
  reportWindowSession: void;
  restoreWindowSession: RestoredWindowSession | null;
  clearKeptSession: void;
  declineWindowClose: void;
  setWindowDocuments: void;
  listOtherDrafts: OtherDraft[];
  claimWindowDocument: ClaimWindowDocumentResult;
  notifyDocumentsMoved: void;
  notifyDocumentsRemoved: void;
  openWebviewDevtools: void;
  getDiagnosticsSummary: DiagnosticsSummary;
  checkForUpdates: UpdateCheck;
}

type TauriApiCommandName = keyof TauriApiCommandArgs;

type TauriApiCommandHandler<TCommand extends TauriApiCommandName> = (
  args: TauriApiCommandArgs[TCommand],
) => TauriApiCommandResults[TCommand] | Promise<TauriApiCommandResults[TCommand]>;

type TauriApiCommandHandlers = Partial<{
  [TCommand in TauriApiCommandName]: TauriApiCommandHandler<TCommand>;
}>;

const TAURI_API_COMMANDS = {
  inspectDroppedPath: INSPECT_DROPPED_PATH_COMMAND,
  openMarkdownFile: OPEN_MARKDOWN_FILE_COMMAND,
  saveMarkdownCopy: SAVE_MARKDOWN_COPY_COMMAND,
  saveMarkdownFile: SAVE_MARKDOWN_FILE_COMMAND,
  inspectMarkdownFile: INSPECT_MARKDOWN_FILE_COMMAND,
  watchMarkdownDocument: WATCH_MARKDOWN_DOCUMENT_COMMAND,
  unwatchMarkdownDocument: UNWATCH_MARKDOWN_DOCUMENT_COMMAND,
  scanMarkdownFolder: SCAN_MARKDOWN_FOLDER_COMMAND,
  openMarkdownFolder: OPEN_MARKDOWN_FOLDER_COMMAND,
  watchMarkdownFolder: WATCH_MARKDOWN_FOLDER_COMMAND,
  unwatchMarkdownFolder: UNWATCH_MARKDOWN_FOLDER_COMMAND,
  openFolderAsset: OPEN_FOLDER_ASSET_COMMAND,
  createFolderFile: CREATE_FOLDER_FILE_COMMAND,
  createArticleDirectory: CREATE_ARTICLE_DIRECTORY_COMMAND,
  renameFolderEntry: RENAME_FOLDER_ENTRY_COMMAND,
  copyDestinationDirectory: COPY_DESTINATION_DIRECTORY_COMMAND,
  folderClipboard: FOLDER_CLIPBOARD_COMMAND,
  duplicateFolderEntry: DUPLICATE_FOLDER_ENTRY_COMMAND,
  trashFolderEntry: TRASH_FOLDER_ENTRY_COMMAND,
  resolveMarkdownImageTarget: RESOLVE_MARKDOWN_IMAGE_TARGET_COMMAND,
  fetchRemoteImage: FETCH_REMOTE_IMAGE_COMMAND,
  readMarkdownImage: READ_MARKDOWN_IMAGE_COMMAND,
  writeHtmlExport: WRITE_HTML_EXPORT_COMMAND,
  resolveMarkdownLinkTarget: RESOLVE_MARKDOWN_LINK_TARGET_COMMAND,
  resolveWikiLinkTarget: RESOLVE_WIKI_LINK_TARGET_COMMAND,
  openMarkdownLinkTarget: OPEN_MARKDOWN_LINK_TARGET_COMMAND,
  readFolderSearchFiles: READ_FOLDER_SEARCH_FILES_COMMAND,
  preflightFolderReplacement: PREFLIGHT_FOLDER_REPLACEMENT_COMMAND,
  writeFolderReplacementFiles: WRITE_FOLDER_REPLACEMENT_FILES_COMMAND,
  takeLaunchDocumentPaths: TAKE_LAUNCH_DOCUMENT_PATHS_COMMAND,
  prepareDocumentTabWindow: PREPARE_DOCUMENT_TAB_WINDOW,
  receiveDocumentTabWindow: RECEIVE_DOCUMENT_TAB_WINDOW,
  finishDocumentTabWindow: FINISH_DOCUMENT_TAB_WINDOW,
  reportWindowSession: REPORT_WINDOW_SESSION_COMMAND,
  restoreWindowSession: RESTORE_WINDOW_SESSION_COMMAND,
  clearKeptSession: CLEAR_KEPT_SESSION_COMMAND,
  declineWindowClose: DECLINE_WINDOW_CLOSE_COMMAND,
  setWindowDocuments: SET_WINDOW_DOCUMENTS_COMMAND,
  listOtherDrafts: LIST_OTHER_DRAFTS_COMMAND,
  claimWindowDocument: CLAIM_WINDOW_DOCUMENT_COMMAND,
  notifyDocumentsMoved: NOTIFY_DOCUMENTS_MOVED_COMMAND,
  notifyDocumentsRemoved: NOTIFY_DOCUMENTS_REMOVED_COMMAND,
  openWebviewDevtools: OPEN_WEBVIEW_DEVTOOLS_COMMAND,
  getDiagnosticsSummary: GET_DIAGNOSTICS_SUMMARY_COMMAND,
  checkForUpdates: CHECK_FOR_UPDATES_COMMAND,
} satisfies Record<TauriApiCommandName, string>;

export const mockTauriApi = (handlers: TauriApiCommandHandlers) => {
  const invokeHandlers = Object.fromEntries(
    Object.entries(handlers).map(([commandName, handler]) => [
      TAURI_API_COMMANDS[commandName as TauriApiCommandName],
      handler,
    ]),
  ) as Record<string, InvokeCommandHandler>;

  mockInvokeCommands(invokeHandlers);
};

export const tauriApiCommand = (commandName: TauriApiCommandName) =>
  TAURI_API_COMMANDS[commandName];

export const mockTauriApiCommand = <TCommand extends TauriApiCommandName>(
  commandName: TCommand,
  handler: TauriApiCommandHandler<TCommand>,
) => {
  mockInvokeCommands({
    [tauriApiCommand(commandName)]: handler as InvokeCommandHandler,
  });
};

export const countTauriApiCalls = (commandName: TauriApiCommandName) =>
  countInvokeCalls(TAURI_API_COMMANDS[commandName]);

export const getLastTauriApiArgs = <TCommand extends TauriApiCommandName>(commandName: TCommand) =>
  getLastInvokeArgs<TauriApiCommandArgs[TCommand]>(TAURI_API_COMMANDS[commandName]);
