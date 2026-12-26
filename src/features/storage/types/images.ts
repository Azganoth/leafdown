import { isTaggedPayload } from "@/lib/taggedPayload";

export interface ResolveMarkdownImageTargetArgs {
  allowOutsideFolder: boolean;
  documentPath: string | null;
  folderContextPath: string | null;
  target: string;
}

export type ResolveMarkdownImageTargetResult =
  | { kind: "renderable"; path: string }
  | { kind: "missing"; path: string }
  | { kind: "untitledRelative" }
  | { kind: "outsideFolder"; path: string }
  | { kind: "remoteBlocked"; host: string | null }
  | { kind: "unsupportedFormat" }
  | { kind: "unsupportedTarget" }
  | { kind: "invalidPath"; path: string }
  | { kind: "permissionDenied"; path: string; message: string }
  | { kind: "metadataFailed"; path: string; message: string };

export interface FetchRemoteImageArgs {
  target: string;
  documentPath?: string | null;
}

export type FetchRemoteImageError =
  | { kind: "unsavedImage" }
  | { kind: "invalidTarget" }
  | { kind: "insecureScheme" }
  | { kind: "blockedDestination" }
  | { kind: "insecureRedirect" }
  | { kind: "tooManyRedirects" }
  | { kind: "httpStatus"; status: number }
  | { kind: "tooLarge" }
  | { kind: "unsupportedType" }
  | { kind: "timeout" }
  | { kind: "network" };

export type ReadMarkdownImageArgs = ResolveMarkdownImageTargetArgs;

export type ReadMarkdownImageError =
  | { kind: "unresolved"; resolution: ResolveMarkdownImageTargetResult }
  | { kind: "tooLarge"; path: string; sizeBytes: number; maxSizeBytes: number }
  | { kind: "unsupportedContent"; path: string }
  | { kind: "readFailed"; path: string; message: string };

const READ_MARKDOWN_IMAGE_ERROR_KINDS = [
  "unresolved",
  "tooLarge",
  "unsupportedContent",
  "readFailed",
] as const satisfies readonly ReadMarkdownImageError["kind"][];

export const isReadMarkdownImageError = (error: unknown): error is ReadMarkdownImageError =>
  isTaggedPayload(error, READ_MARKDOWN_IMAGE_ERROR_KINDS);
