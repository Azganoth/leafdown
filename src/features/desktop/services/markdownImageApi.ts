import { invoke } from "@tauri-apps/api/core";

import type {
  ResolveMarkdownImageTargetArgs,
  ResolveMarkdownImageTargetResult,
  FetchRemoteImageArgs,
  ReadMarkdownImageArgs,
} from "@/features/storage";

export const RESOLVE_MARKDOWN_IMAGE_TARGET_COMMAND = "resolve_markdown_image_target";
export const FETCH_REMOTE_IMAGE_COMMAND = "fetch_remote_image";
export const READ_MARKDOWN_IMAGE_COMMAND = "read_markdown_image";

export const resolveMarkdownImageTarget = ({
  allowOutsideFolder,
  documentPath,
  folderContextPath,
  target,
}: ResolveMarkdownImageTargetArgs) =>
  invoke<ResolveMarkdownImageTargetResult>(RESOLVE_MARKDOWN_IMAGE_TARGET_COMMAND, {
    allowOutsideFolder,
    documentPath,
    folderContextPath,
    target,
  });

export const fetchRemoteImage = ({ target }: FetchRemoteImageArgs) =>
  invoke<ArrayBuffer>(FETCH_REMOTE_IMAGE_COMMAND, { target });

export const readMarkdownImage = ({
  allowOutsideFolder,
  documentPath,
  folderContextPath,
  target,
}: ReadMarkdownImageArgs) =>
  invoke<ArrayBuffer>(READ_MARKDOWN_IMAGE_COMMAND, {
    allowOutsideFolder,
    documentPath,
    folderContextPath,
    target,
  });
