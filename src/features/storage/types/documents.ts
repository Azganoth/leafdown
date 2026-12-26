import type {
  DocumentEncoding,
  TextEncodingName,
  FileMetadataSnapshot,
  LineEnding,
  DrawingState,
  DrawingChange,
  DrawingScene,
} from "@/features/document";

import markdownFileExtensions from "../../../../src-tauri/markdown-file-extensions.json";

export const MARKDOWN_FILE_EXTENSIONS: readonly string[] = markdownFileExtensions;

export const NEW_DOCUMENT_EXTENSIONS = [".md", ".markdown"] as const;

export type NewDocumentExtension = (typeof NEW_DOCUMENT_EXTENSIONS)[number];

export interface OpenMarkdownFileArgs {
  path: string;
  encoding?: TextEncodingName | null;
}

export interface OpenMarkdownFileResult {
  recoveryPath?: string;
  path: string;
  parentFolderPath: string;
  drawing?: DrawingState;
  metadata: FileMetadataSnapshot;
  content: string;
  lineEnding: LineEnding | null;
  encoding: DocumentEncoding;
  fingerprint: string;
}

export type OpenMarkdownFileError =
  | { kind: "unsupportedFileType"; path: string }
  | { kind: "invalidPath"; path: string }
  | { kind: "missingFile"; path: string }
  | { kind: "permissionDenied"; path: string; message: string }
  | {
      kind: "oversizedFile";
      path: string;
      sizeBytes: number;
      maxSizeBytes: number;
    }
  | { kind: "invalidEncoding"; path: string }
  | { kind: "irreversibleEncoding"; path: string; encoding: TextEncodingName }
  | { kind: "readFailed"; path: string; message: string }
  | { kind: "metadataFailed"; path: string; message: string };

export interface SaveMarkdownFileArgs {
  path: string;
  content: string;
  encoding: DocumentEncoding;
  expectedMetadata: FileMetadataSnapshot | null;
  overwrite: boolean;
  capture?: {
    expectedFingerprint?: string;
    drawing?: DrawingChange;
    newLineage?: boolean;
    originalEncoding?: DocumentEncoding;
    originalFingerprint?: string;
  };
}

export interface SaveCopySnapshot {
  path: string;
  sourcePath: string | null;
  content: string;
  encoding: DocumentEncoding;
  drawing?: DrawingScene;
  confirmation?: { path: string; fingerprint: string };
}

export interface SaveMarkdownFileResult {
  recoveryPath?: string;
  path: string;
  parentFolderPath: string;
  drawing?: DrawingState;
  metadata: FileMetadataSnapshot;
  fingerprint: string;
  historyWarning: boolean;
}

export type SaveMarkdownFileError =
  | { kind: "copyRecoveryRequired"; path: string; recoveryPath: string }
  | { kind: "copyTargetInUse" | "copyDrawingConflict" | "copyTargetChanged"; path: string }
  | { kind: "unsupportedFileType"; path: string }
  | { kind: "invalidPath"; path: string }
  | { kind: "missingFile"; path: string }
  | { kind: "missingParentFolder"; path: string; parentFolderPath: string }
  | { kind: "permissionDenied"; path: string; message: string }
  | {
      kind: "externalModification";
      path: string;
      currentMetadata: FileMetadataSnapshot;
      currentFingerprint?: string;
    }
  | {
      kind: "unrepresentableCharacters";
      path: string;
      encoding: TextEncodingName;
      characters: string[];
    }
  | { kind: "writeFailed"; path: string; message: string }
  | { kind: "metadataFailed"; path: string; message: string };

export interface WriteHtmlExportArgs {
  path: string;
  content: string;
  sourceDocumentPath: string | null;
}

export type WriteHtmlExportError =
  | { kind: "unsupportedFileType"; path: string }
  | { kind: "sourceDocument"; path: string }
  | { kind: "invalidPath"; path: string }
  | { kind: "missingParentFolder"; path: string; parentFolderPath: string }
  | { kind: "permissionDenied"; path: string; message: string }
  | { kind: "writeFailed"; path: string; message: string };

export interface InspectMarkdownFileArgs {
  drawingVersion?: string;
  path: string;
  metadata: FileMetadataSnapshot;
  fingerprint: string;
}

export type MarkdownFileState =
  | { kind: "unchanged" }
  | { kind: "metadataChanged"; metadata: FileMetadataSnapshot }
  | { kind: "contentChanged"; metadata: FileMetadataSnapshot; fingerprint: string }
  | { kind: "missing" };

export type InspectMarkdownFileError =
  | { kind: "unsupportedFileType"; path: string }
  | { kind: "invalidPath"; path: string }
  | { kind: "permissionDenied"; path: string; message: string }
  | { kind: "readFailed"; path: string; message: string }
  | { kind: "metadataFailed"; path: string; message: string };

export interface WatchMarkdownDocumentArgs {
  path: string;
  scopeId: string;
}

export interface UnwatchMarkdownDocumentArgs {
  scopeId: string;
}

export interface MarkdownDocumentChangedEventPayload {
  path: string;
}

export type WatchMarkdownDocumentError =
  | { kind: "unsupportedFileType"; path: string }
  | { kind: "invalidPath"; path: string }
  | { kind: "watchFailed"; path: string; message: string }
  | { kind: "watcherStateFailed"; message: string };

export interface RecoveredDrawing {
  path: string;
  owner: string;
  previousOwner: string;
  fingerprint: string;
  drawing: DrawingState | null;
}
