import { convertFileSrc } from "@tauri-apps/api/core";
import { documentDir, extname, join } from "@tauri-apps/api/path";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";

import type { DocumentProvider, FilePlatform } from "@/features/storage";
import { toSlashPath } from "@/lib/path";

import { validateDrawingScene, validateDrawingImage } from "./drawingApi";
import { inspectDroppedPath } from "./dropApi";
import * as folders from "./folderContextApi";
import * as search from "./folderSearchApi";
import * as documents from "./markdownDocumentApi";
import * as images from "./markdownImageApi";
import * as links from "./markdownLinkApi";
import { clearAllDocumentHistory } from "./revisionHistoryApi";
import { onWindowEvent } from "./windowEvent";

export const desktopProvider: DocumentProvider = {
  capabilities: {
    nativePaths: true,
    directories: true,
    changeNotifications: true,
    assetReads: true,
    recoverableRemoval: true,
    linkUpdates: true,
  },
  openMarkdownFile: documents.openMarkdownFile,
  saveMarkdownFile: documents.saveMarkdownFile,
  saveSnapshotCopy: documents.saveMarkdownCopy,
  inspectMarkdownFile: documents.inspectMarkdownFile,
  trashDrawing: documents.trashDrawing,
  recoverDrawing: documents.recoverDrawing,
  clearAllDocumentHistory,

  async inspectEntry(path) {
    const entry = await inspectDroppedPath({ path });
    return entry.kind === "folder" ? "directory" : "file";
  },
  openMarkdownFolder: folders.openMarkdownFolder,
  scanMarkdownFolder: folders.scanMarkdownFolder,
  createFolderFile: folders.createFolderFile,
  createArticleDirectory: folders.createArticleDirectory,
  renameFolderEntry: folders.renameFolderEntry,
  trashFolderEntry: folders.trashFolderEntry,
  copyDestinationDirectory: folders.copyDestinationDirectory,
  transferEntry: folders.duplicateFolderEntry,

  readFolderSearchFiles: search.readFolderSearchFiles,
  preflightFolderReplacement: search.preflightFolderReplacement,
  writeFolderReplacementFiles: search.writeFolderReplacementFiles,

  resolveMarkdownLinkTarget: links.resolveMarkdownLinkTarget,
  resolveWikiLinkTarget: links.resolveWikiLinkTarget,
  resolveMarkdownImageTarget: images.resolveMarkdownImageTarget,
  assetUrl: (path) => convertFileSrc(toSlashPath(path)),
  readMarkdownImage: images.readMarkdownImage,

  onDocumentChanged: onWindowEvent(documents.MARKDOWN_DOCUMENT_CHANGED_EVENT),
  watchMarkdownDocument: documents.watchMarkdownDocument,
  unwatchMarkdownDocument: documents.unwatchMarkdownDocument,
  onFolderChanged: onWindowEvent(folders.FOLDER_CONTEXT_CHANGED_EVENT),
  onFolderWatchError: onWindowEvent(folders.FOLDER_CONTEXT_WATCH_ERROR_EVENT),
  watchMarkdownFolder: folders.watchMarkdownFolder,
  unwatchMarkdownFolder: folders.unwatchMarkdownFolder,
};

export const desktopFiles: FilePlatform = {
  nativeFiles: true,
  async pickPath(options) {
    const selected = await open({ ...options, multiple: false });
    return selected && !Array.isArray(selected) ? selected : null;
  },
  savePath: save,
  documentDir,
  extname,
  join,
  onFileDrop: (listener) => getCurrentWindow().onDragDropEvent(({ payload }) => listener(payload)),
  inspectDroppedPath,
  folderClipboard: folders.folderClipboard,
  revealItemInDir,
  openPath,
  openUrl,
  openFolderAsset: folders.openFolderAsset,
  openMarkdownLinkTarget: links.openMarkdownLinkTarget,
  writeHtmlExport: documents.writeHtmlExport,
  fetchRemoteImage: images.fetchRemoteImage,
  validateDrawingScene,
  validateDrawingImage,
};
