export interface ResolveMarkdownLinkTargetArgs {
  allowOutsideFolder: boolean;
  documentPath: string | null;
  folderContextPath: string | null;
  target: string;
}

export type ResolveMarkdownLinkTargetResult =
  | { kind: "externalWeb"; url: string }
  | { kind: "localMarkdown"; path: string }
  | { kind: "localFile"; path: string }
  | { kind: "missing"; path: string }
  | { kind: "untitledRelative" }
  | { kind: "outsideFolder"; path: string }
  | { kind: "unsupportedTarget" }
  | { kind: "invalidPath"; path: string }
  | { kind: "permissionDenied"; path: string; message: string }
  | { kind: "metadataFailed"; path: string; message: string };

export interface OpenMarkdownLinkTargetArgs {
  allowOutsideFolder: boolean;
  documentPath: string | null;
  folderContextPath: string | null;
  target: string;
}

export type OpenMarkdownLinkTargetError =
  | { kind: "unsupportedTarget" }
  | { kind: "openFailed"; path: string; message: string };
