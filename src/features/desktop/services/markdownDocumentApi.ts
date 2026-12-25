import { invoke } from "@tauri-apps/api/core";

import type {
  OpenMarkdownFileArgs,
  OpenMarkdownFileResult,
  SaveMarkdownFileArgs,
  SaveCopySnapshot,
  RecoveredDrawing,
  SaveMarkdownFileResult,
  WriteHtmlExportArgs,
  InspectMarkdownFileArgs,
  MarkdownFileState,
  WatchMarkdownDocumentArgs,
  UnwatchMarkdownDocumentArgs,
} from "@/features/storage";

export const OPEN_MARKDOWN_FILE_COMMAND = "open_markdown_file";
export const SAVE_MARKDOWN_COPY_COMMAND = "save_markdown_copy";
export const SAVE_MARKDOWN_FILE_COMMAND = "save_markdown_file";
export const INSPECT_MARKDOWN_FILE_COMMAND = "inspect_markdown_file";
export const WATCH_MARKDOWN_DOCUMENT_COMMAND = "watch_markdown_document";
export const UNWATCH_MARKDOWN_DOCUMENT_COMMAND = "unwatch_markdown_document";
export const WRITE_HTML_EXPORT_COMMAND = "write_html_export";
export const MARKDOWN_DOCUMENT_CHANGED_EVENT = "leafdown://document-changed";

export const openMarkdownFile = ({ encoding = null, path }: OpenMarkdownFileArgs) =>
  invoke<OpenMarkdownFileResult>(OPEN_MARKDOWN_FILE_COMMAND, { path, encoding });

export const saveMarkdownCopy = (request: SaveCopySnapshot) =>
  invoke<SaveMarkdownFileResult>(SAVE_MARKDOWN_COPY_COMMAND, { request });

export const saveMarkdownFile = ({
  capture,
  content,
  encoding,
  expectedMetadata,
  overwrite,
  path,
}: SaveMarkdownFileArgs) =>
  invoke<SaveMarkdownFileResult>(SAVE_MARKDOWN_FILE_COMMAND, {
    path,
    content,
    encoding,
    expectedMetadata,
    overwrite,
    ...(capture && { capture }),
  });

export const inspectMarkdownFile = ({
  drawingVersion,
  fingerprint,
  metadata,
  path,
}: InspectMarkdownFileArgs) =>
  invoke<MarkdownFileState>(INSPECT_MARKDOWN_FILE_COMMAND, {
    path,
    metadata,
    fingerprint,
    ...(drawingVersion && { drawingVersion }),
  });

export const watchMarkdownDocument = ({ path, scopeId }: WatchMarkdownDocumentArgs) =>
  invoke<void>(WATCH_MARKDOWN_DOCUMENT_COMMAND, { path, scopeId });

export const unwatchMarkdownDocument = ({ scopeId }: UnwatchMarkdownDocumentArgs) =>
  invoke<void>(UNWATCH_MARKDOWN_DOCUMENT_COMMAND, { scopeId });

export const writeHtmlExport = ({ content, path, sourceDocumentPath }: WriteHtmlExportArgs) =>
  invoke<void>(WRITE_HTML_EXPORT_COMMAND, { path, content, sourceDocumentPath });

export const trashDrawing = (path: string, markdown: string, expected: string) =>
  invoke<void>("trash_document_drawing", { path, markdown, expected });

export const recoverDrawing = (path: string, markdown: string, ids: string[], confirmed?: string) =>
  invoke<RecoveredDrawing>("recover_document_drawing", { path, markdown, ids, confirmed });
