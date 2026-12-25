export interface InspectDroppedPathArgs {
  path: string;
}

export type DroppedPath =
  | { kind: "folder"; path: string }
  | { kind: "markdownFile"; path: string }
  | { kind: "unsupported"; path: string; drawingOwner?: string };

export type InspectDroppedPathError =
  | { kind: "invalidPath"; path: string }
  | { kind: "missingPath"; path: string }
  | { kind: "permissionDenied"; path: string; message: string }
  | { kind: "metadataFailed"; path: string; message: string };
