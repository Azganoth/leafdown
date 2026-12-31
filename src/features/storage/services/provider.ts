import type { DrawingAsset, DrawingScene } from "@/features/document";

import type * as Documents from "../types/documents";
import type { DroppedPath, InspectDroppedPathArgs } from "../types/drops";
import type { EasyAction, EasyOverview, EasyProblem } from "../types/easyHosting";
import type * as Folders from "../types/folders";
import type { HostingAccess } from "../types/hostingAccess";
import type * as Images from "../types/images";
import type * as Links from "../types/links";
import type * as Search from "../types/search";
import type * as Sessions from "../types/sessions";

type Subscribe<T> = (listener: (payload: T) => void) => Promise<() => void>;

export interface DocumentProvider {
  readonly capabilities: {
    readonly nativePaths: boolean;
    readonly directories: boolean;
    readonly changeNotifications: boolean;
    readonly assetReads: boolean;
    readonly recoverableRemoval: boolean;
    readonly linkUpdates: boolean;
  };
  openMarkdownFile(args: Documents.OpenMarkdownFileArgs): Promise<Documents.OpenMarkdownFileResult>;
  saveMarkdownFile(args: Documents.SaveMarkdownFileArgs): Promise<Documents.SaveMarkdownFileResult>;
  saveSnapshotCopy(snapshot: Documents.SaveCopySnapshot): Promise<Documents.SaveMarkdownFileResult>;
  inspectMarkdownFile(
    args: Documents.InspectMarkdownFileArgs,
  ): Promise<Documents.MarkdownFileState>;
  trashDrawing(path: string, markdown: string, expected: string): Promise<void>;
  recoverDrawing(
    path: string,
    markdown: string,
    ids: string[],
    confirmed?: string,
  ): Promise<Documents.RecoveredDrawing>;
  clearAllDocumentHistory(): Promise<void>;

  inspectEntry(path: string): Promise<"file" | "directory">;
  openMarkdownFolder(
    args: Folders.OpenMarkdownFolderArgs,
  ): Promise<Folders.OpenMarkdownFolderResult>;
  scanMarkdownFolder(
    args: Folders.ScanMarkdownFolderArgs,
  ): Promise<Folders.ScanMarkdownFolderResult>;
  createFolderFile(args: Folders.CreateFolderFileArgs): Promise<Folders.FolderEntryResult>;
  createArticleDirectory(
    args: Folders.CreateArticleDirectoryArgs,
  ): Promise<Folders.FolderEntryResult>;
  renameFolderEntry(args: Folders.RenameFolderEntryArgs): Promise<Folders.FolderEntryResult>;
  trashFolderEntry(args: Folders.TrashFolderEntryArgs): Promise<void>;
  copyDestinationDirectory(args: Folders.CopyDirectoryArgs): Promise<string>;
  transferEntry(
    request: Folders.TransferRequest,
    control: Folders.DuplicateControl,
    index: number,
    total: number,
  ): Promise<Folders.TransferOutcome>;

  readFolderSearchFiles(
    args: Search.ReadFolderSearchFilesArgs,
  ): Promise<Search.FolderSearchFileOutcome[]>;
  preflightFolderReplacement(
    args: Search.FolderReplacementArgs,
  ): Promise<Search.FolderReplacementOutcome[]>;
  writeFolderReplacementFiles(
    args: Search.FolderReplacementArgs,
  ): Promise<Search.FolderReplacementOutcome[]>;

  resolveMarkdownLinkTarget(
    args: Links.ResolveMarkdownLinkTargetArgs,
  ): Promise<Links.ResolveMarkdownLinkTargetResult>;
  resolveWikiLinkTarget(
    args: Links.ResolveMarkdownLinkTargetArgs,
  ): Promise<Links.ResolveMarkdownLinkTargetResult>;
  resolveMarkdownImageTarget(
    args: Images.ResolveMarkdownImageTargetArgs,
  ): Promise<Images.ResolveMarkdownImageTargetResult>;
  assetUrl(path: string): string;
  readMarkdownImage(args: Images.ReadMarkdownImageArgs): Promise<ArrayBuffer>;

  onDocumentChanged: Subscribe<Documents.MarkdownDocumentChangedEventPayload>;
  watchMarkdownDocument(args: Documents.WatchMarkdownDocumentArgs): Promise<void>;
  unwatchMarkdownDocument(args: Documents.UnwatchMarkdownDocumentArgs): Promise<void>;
  onFolderChanged: Subscribe<Folders.FolderContextChangedEventPayload>;
  onFolderWatchError: Subscribe<Folders.FolderContextWatchErrorEventPayload>;
  watchMarkdownFolder(args: Folders.WatchMarkdownFolderArgs): Promise<void>;
  unwatchMarkdownFolder(args: Folders.UnwatchMarkdownFolderArgs): Promise<void>;
}

interface PickerOptions {
  title?: string;
  defaultPath?: string;
  filters?: { name: string; extensions: string[] }[];
}

type Position = { x: number; y: number };
type FileDrop =
  | { type: "enter" | "drop"; paths: string[]; position: Position }
  | { type: "over"; position: Position }
  | { type: "leave" };

export interface FilePlatform {
  readonly nativeFiles: boolean;
  pickPath(options: PickerOptions & { directory: boolean }): Promise<string | null>;
  savePath(options: PickerOptions): Promise<string | null>;
  extname(path: string): Promise<string>;
  documentDir(): Promise<string>;
  join(...paths: string[]): Promise<string>;
  onFileDrop: Subscribe<FileDrop>;
  inspectDroppedPath(args: InspectDroppedPathArgs): Promise<DroppedPath>;
  folderClipboard(action: Folders.FolderClipboardAction): Promise<Folders.ClipboardFiles | null>;
  revealItemInDir(path: string): Promise<void>;
  openPath(path: string): Promise<void>;
  openUrl(url: string): Promise<void>;
  openFolderAsset(folderPath: string, path: string): Promise<void>;
  openMarkdownLinkTarget(args: Links.OpenMarkdownLinkTargetArgs): Promise<void>;
  writeHtmlExport(args: Documents.WriteHtmlExportArgs): Promise<void>;
  fetchRemoteImage(args: Images.FetchRemoteImageArgs): Promise<ArrayBuffer>;
  validateDrawingScene(scene: DrawingScene): Promise<void>;
  validateDrawingImage(data: string): Promise<DrawingAsset>;
}

export interface HostingSettings {
  easyConfiguration?: string;
  remote?: { address: string; port: number; hostname: string; chain: string; key: string };
  folder: string;
  write: boolean;
  organize: boolean;
  openLabel: string;
  stopLabel: string;
  quitLabel: string;
}

export interface HostingStatus {
  host: string;
  easyConfiguration: string | null;
  folder: string;
  url: string;
  certificateSha256: string;
  write: boolean;
  organize: boolean;
}

export interface Hosting {
  easy(action: EasyAction): Promise<EasyOverview>;
  onEasyProblem: Subscribe<EasyProblem>;
  openConnection?(): Promise<void>;
  status(): Promise<HostingStatus | null>;
  start(settings: HostingSettings): Promise<HostingStatus>;
  stop(): Promise<void>;
  onChanged: Subscribe<void>;
}

export interface SessionPlatform {
  readonly localAssistantSetup?: (folder: string) => Promise<{
    executable: string;
    writable: boolean;
  }>;
  readonly hosting?: Hosting;
  readonly hostingAccess?: HostingAccess;
  readonly diagnostics?: {
    log: Record<"error" | "info" | "warn", (message: string) => Promise<void>>;
    summary: () => Promise<Sessions.DiagnosticsSummary>;
  };
  windowLabel(): string;
  isFocused(): Promise<boolean>;
  onFocusChanged: Subscribe<boolean>;
  bringWindowForward(): Promise<void>;
  closeWindow(): Promise<void>;
  openNewWindow(): Promise<void>;
  quitApplication(): Promise<void>;
  onCloseRequested: Subscribe<Sessions.WindowCloseRequest>;
  declineWindowClose(): Promise<void>;
  openFileInNewWindow(path: string, recordRecent?: boolean): Promise<void>;
  readonly tabWindowTransfer?: {
    prepare(): Promise<string>;
    finish(destination: string, tab: unknown): Promise<boolean>;
    receive(): Promise<Sessions.ReceivedWindowTab>;
  };
  takeLaunchDocumentPaths(): Promise<Sessions.LaunchedDocumentPath[]>;
  listenForLaunchDocuments(handler: () => void): Promise<() => void>;

  listOtherDrafts(): Promise<Sessions.OtherDraft[]>;
  setWindowDocuments(args: Sessions.SetWindowDocumentsArgs): Promise<void>;
  claimWindowDocument(path: string, activate: boolean): Promise<Sessions.ClaimWindowDocumentResult>;
  notifyDocumentsMoved(
    fromPath: string,
    toPath: string,
    drawingVersions?: [string, string],
  ): Promise<void>;
  notifyDocumentsRemoved(path: string): Promise<void>;
  onWindowDocumentsChanged: Subscribe<Sessions.WindowDocumentsSnapshot>;
  onActivateDocument: Subscribe<Sessions.DocumentPathPayload>;
  onDocumentsMoved: Subscribe<Sessions.DocumentsMovedPayload>;
  onDocumentsRemoved: Subscribe<Sessions.DocumentPathPayload>;

  reportWindowSession(args: Sessions.ReportWindowSessionArgs): Promise<void>;
  restoreWindowSession(): Promise<Sessions.RestoredWindowSession | null>;
  readParkedDocument(contextId: string, path: string): Promise<Sessions.ParkedDocument>;
  moveParkedDocument(contextId: string, expectedTab: unknown): Promise<void>;
  detachRetainedFolder(contextId: string): Promise<void>;
  clearKeptSession(): Promise<void>;
  enableKeptSession(): Promise<void>;
  listNamedFolders(): Promise<Sessions.NamedFoldersSnapshot>;
  onNamedFoldersChanged: Subscribe<Sessions.NamedFoldersSnapshot>;
  focusFolderSession(path: string): Promise<boolean>;
  openFolderSessionInNewWindow(path: string): Promise<void>;
  createNamedFolder(
    id: string,
    name: string,
    path: string,
    options?: { isFile?: boolean; adoptCurrent?: boolean },
  ): Promise<string | null>;
  editNamedFolder(
    id: string,
    changes: { name?: string; path?: string; remove?: boolean; expectedRevision?: number },
  ): Promise<void>;
  selectNamedFolder(
    id: string | null,
    newWindow?: boolean,
    documentPath?: string,
    recoverDrafts?: boolean,
  ): Promise<
    { kind: "focused" } | { kind: "selected"; session: Sessions.RestoredWindowSession | null }
  >;
}

export let sessionPlatform: SessionPlatform;
export let documentProvider: DocumentProvider;
export let filePlatform: FilePlatform;

export const supportsNativeFiles = () => {
  if (!filePlatform) return false;
  return filePlatform.nativeFiles && documentProvider.capabilities.nativePaths;
};

export const installStorage = (
  provider: DocumentProvider,
  platform: FilePlatform,
  sessions: SessionPlatform,
) => {
  sessionPlatform = sessions;
  documentProvider = provider;
  filePlatform = platform;
};
