import type {
  DocumentEncoding,
  FileMetadataSnapshot,
  LineEnding,
  TextEncodingName,
} from "@/features/document";

import type { OpenMarkdownFileError } from "./documents";

export interface FolderSearchFileRequest {
  path: string;
  /** The metadata of the version already read, which the backend need not read again. */
  knownMetadata: FileMetadataSnapshot | null;
}

export type FolderSearchFileOutcome =
  | { kind: "unchanged"; path: string }
  | {
      kind: "read";
      path: string;
      content: string;
      lineEnding: LineEnding | null;
      encoding: DocumentEncoding;
      metadata: FileMetadataSnapshot;
      fingerprint: string;
    }
  | { kind: "skipped"; path: string; error: OpenMarkdownFileError }
  | { kind: "notArticle"; path: string };

export type ReadFolderSearchFilesError = { kind: "readFailed"; path: string; message: string };

export interface ReadFolderSearchFilesArgs {
  folderPath: string;
  files: FolderSearchFileRequest[];
}

export interface FolderReplacementFile {
  path: string;
  content: string;
  encoding: DocumentEncoding;
  expectedMetadata: FileMetadataSnapshot;
  expectedFingerprint: string;
}

export type FolderReplacementError =
  | { kind: "notArticle" }
  | { kind: "unrepresentableCharacters"; encoding: TextEncodingName; characters: string[] }
  | { kind: "permissionDenied"; message: string }
  | { kind: "readFailed"; message: string }
  | { kind: "writeFailed"; message: string };

export type FolderReplacementOutcome =
  | { kind: "ready"; path: string }
  | { kind: "written"; path: string }
  | { kind: "stale"; path: string; missing: boolean }
  | { kind: "failed"; path: string; error: FolderReplacementError };

export interface FolderReplacementArgs {
  folderPath: string;
  files: FolderReplacementFile[];
}
