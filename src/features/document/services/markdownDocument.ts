import {
  startDiagnosticOperationTimer,
  writeDiagnosticOperationFailure,
  writeDiagnosticSlowOperation,
} from "@/features/diagnostics";
import {
  documentProvider,
  filePlatform,
  MARKDOWN_FILE_EXTENSIONS,
  type NewDocumentExtension,
  type OpenMarkdownFileResult,
  type SaveMarkdownFileResult,
} from "@/features/storage";
import { CancellationToken, raceWithCancellation } from "@/lib/cancellation";
import { t } from "@/lib/i18n";
import { notifyWarning } from "@/lib/toast";

import {
  isSameEncoding,
  type TextEncodingName,
  type DocumentEncoding,
} from "../utils/documentEncoding";
import {
  isInspectMarkdownFileError,
  isOpenMarkdownFileError,
  isSaveMarkdownFileError,
  type InspectMarkdownFileError,
  type OpenMarkdownFileError,
  type SaveMarkdownFileError,
} from "../utils/documentErrors";
import type { FileMetadataSnapshot, SavedDocumentState } from "../utils/documentState";
import type { DrawingChange } from "../utils/drawing";

export {
  MARKDOWN_FILE_EXTENSIONS,
  NEW_DOCUMENT_EXTENSIONS,
  type NewDocumentExtension,
  type MarkdownFileState,
} from "@/features/storage";
export type OpenedMarkdownDocument = OpenMarkdownFileResult;
export type SavedMarkdownDocument = SaveMarkdownFileResult;

export interface WriteMarkdownDocumentOptions {
  drawing?: DrawingChange;
  copy?: { sourcePath: string | null; confirmation?: { path: string; fingerprint: string } };
  expectedMetadata?: FileMetadataSnapshot | null;
  expectedFingerprint?: string;
  overwrite?: boolean;
  newLineage?: boolean;
  originalEncoding?: DocumentEncoding;
  originalFingerprint?: string;
}

const MARKDOWN_FILTERS = [{ name: "Markdown", extensions: [...MARKDOWN_FILE_EXTENSIONS] }];
const HTML_FILTERS = [{ name: "HTML", extensions: ["html", "htm"] }];
const HTML_EXTENSION = ".html";

export const selectMarkdownFilePath = () =>
  filePlatform.pickPath({
    directory: false,
    filters: MARKDOWN_FILTERS,
  });

export const selectMarkdownSavePath = (defaultPath: string, copy = false) =>
  filePlatform.savePath({
    title: copy ? t("document.copyDialog.title") : t("document.saveDialog.title"),
    filters: MARKDOWN_FILTERS,
    defaultPath,
  });

export const openMarkdownDocument = async (
  path: string,
  cancellationToken: CancellationToken = CancellationToken.None,
  encoding: TextEncodingName | null = null,
) => {
  const startedAtMs = startDiagnosticOperationTimer();

  try {
    const document = await raceWithCancellation(cancellationToken, () =>
      documentProvider.openMarkdownFile({ path, encoding }),
    );

    writeDocumentOperationTimingDiagnostic("openMarkdownDocument", startedAtMs, {
      outcome: "succeeded",
      path: document.path,
      sizeBytes: document.metadata.sizeBytes,
    });

    if (document.recoveryPath) notifyWarning(t("drawing.interrupted"), document.recoveryPath);
    return document;
  } catch (error) {
    if (isOpenMarkdownFileError(error)) {
      writeDocumentOperationFailureDiagnostic("openMarkdownDocument", error);
      writeDocumentOperationTimingDiagnostic("openMarkdownDocument", startedAtMs, {
        errorKind: error.kind,
        outcome: "failed",
        path: error.path,
      });
    }

    throw error;
  }
};

export const saveMarkdownDocument = async (
  path: string,
  content: string,
  encoding: DocumentEncoding,
  options: WriteMarkdownDocumentOptions = {},
) => {
  const expectedMetadata = options.expectedMetadata ?? null;
  const overwrite = options.overwrite ?? false;
  const originalEncoding =
    options.originalEncoding &&
    (options.originalFingerprint || !isSameEncoding(options.originalEncoding, encoding))
      ? options.originalEncoding
      : undefined;
  const capture =
    options.newLineage || originalEncoding || options.drawing || options.expectedFingerprint
      ? {
          expectedFingerprint: options.expectedFingerprint,
          ...(options.drawing && { drawing: options.drawing }),
          newLineage: options.newLineage,
          originalEncoding,
          originalFingerprint: options.originalFingerprint,
        }
      : undefined;
  const startedAtMs = startDiagnosticOperationTimer();

  try {
    const savedDocument = options.copy
      ? await documentProvider.saveSnapshotCopy({
          ...options.copy,
          path,
          content,
          encoding,
          drawing: options.drawing?.scene,
        })
      : await documentProvider.saveMarkdownFile({
          path,
          content,
          encoding,
          expectedMetadata,
          overwrite,
          capture,
        });

    writeDocumentOperationTimingDiagnostic("saveMarkdownDocument", startedAtMs, {
      hasExpectedMetadata: expectedMetadata !== null,
      outcome: "succeeded",
      overwrite,
      path: savedDocument.path,
      sizeBytes: savedDocument.metadata.sizeBytes,
    });

    if (savedDocument.historyWarning) {
      notifyWarning(t("document.history.saveWarning"));
    }
    if (savedDocument.recoveryPath)
      notifyWarning(t("drawing.interrupted"), savedDocument.recoveryPath);
    return savedDocument;
  } catch (error) {
    if (isSaveMarkdownFileError(error)) {
      writeDocumentOperationFailureDiagnostic("saveMarkdownDocument", error, {
        hasExpectedMetadata: expectedMetadata !== null,
        overwrite,
      });
      writeDocumentOperationTimingDiagnostic("saveMarkdownDocument", startedAtMs, {
        errorKind: error.kind,
        hasExpectedMetadata: expectedMetadata !== null,
        outcome: "failed",
        overwrite,
        path: error.path,
      });
    }

    throw error;
  }
};

export const inspectMarkdownDocument = async (
  {
    drawing,
    fingerprint,
    metadata,
    path,
  }: Pick<SavedDocumentState, "drawing" | "fingerprint" | "metadata" | "path">,
  cancellationToken: CancellationToken = CancellationToken.None,
) => {
  try {
    return await raceWithCancellation(cancellationToken, () =>
      documentProvider.inspectMarkdownFile({
        drawingVersion: drawing?.unavailable ? "unavailable" : (drawing?.fingerprint ?? undefined),
        fingerprint,
        metadata,
        path,
      }),
    );
  } catch (error) {
    if (isInspectMarkdownFileError(error)) {
      writeDocumentOperationFailureDiagnostic("inspectMarkdownDocument", error);
    }

    throw error;
  }
};

export const selectHtmlExportPath = (defaultPath: string) =>
  filePlatform.savePath({
    title: t("document.exportDialog.title"),
    filters: HTML_FILTERS,
    defaultPath,
  });

export const ensureHtmlExtension = async (path: string) =>
  (await filePlatform.extname(path)) ? path : `${path}${HTML_EXTENSION}`;

export const writeHtmlDocument = (
  path: string,
  content: string,
  sourceDocumentPath: string | null,
) => filePlatform.writeHtmlExport({ path, content, sourceDocumentPath });

export const ensureMarkdownExtension = async (
  path: string,
  defaultExtension: NewDocumentExtension,
) => ((await filePlatform.extname(path)) ? path : `${path}${defaultExtension}`);

const writeDocumentOperationFailureDiagnostic = (
  operation: "inspectMarkdownDocument" | "openMarkdownDocument" | "saveMarkdownDocument",
  error: InspectMarkdownFileError | OpenMarkdownFileError | SaveMarkdownFileError,
  context: Record<string, boolean> = {},
) => {
  void writeDiagnosticOperationFailure({
    context: {
      ...context,
      errorKind: error.kind,
      path: error.path,
    },
    feature: "document",
    operation,
  });
};

const writeDocumentOperationTimingDiagnostic = (
  operation: "openMarkdownDocument" | "saveMarkdownDocument",
  startedAtMs: number,
  context: Record<string, boolean | number | string | undefined>,
) => {
  writeDiagnosticSlowOperation({
    context,
    feature: "document",
    operation,
    startedAtMs,
  });
};
