import { invoke } from "@tauri-apps/api/core";

import type {
  ResolveMarkdownLinkTargetArgs,
  ResolveMarkdownLinkTargetResult,
  OpenMarkdownLinkTargetArgs,
} from "@/features/storage";

export const RESOLVE_MARKDOWN_LINK_TARGET_COMMAND = "resolve_markdown_link_target";
export const RESOLVE_WIKI_LINK_TARGET_COMMAND = "resolve_wiki_link_target";

export const resolveMarkdownLinkTarget = ({
  allowOutsideFolder,
  documentPath,
  folderContextPath,
  target,
}: ResolveMarkdownLinkTargetArgs) =>
  invoke<ResolveMarkdownLinkTargetResult>(RESOLVE_MARKDOWN_LINK_TARGET_COMMAND, {
    allowOutsideFolder,
    documentPath,
    folderContextPath,
    target,
  });

export const resolveWikiLinkTarget = ({
  allowOutsideFolder,
  documentPath,
  folderContextPath,
  target,
}: ResolveMarkdownLinkTargetArgs) =>
  invoke<ResolveMarkdownLinkTargetResult>(RESOLVE_WIKI_LINK_TARGET_COMMAND, {
    allowOutsideFolder,
    documentPath,
    folderContextPath,
    target,
  });

export const OPEN_MARKDOWN_LINK_TARGET_COMMAND = "open_markdown_link_target";

export const openMarkdownLinkTarget = ({
  allowOutsideFolder,
  documentPath,
  folderContextPath,
  target,
}: OpenMarkdownLinkTargetArgs) =>
  invoke<void>(OPEN_MARKDOWN_LINK_TARGET_COMMAND, {
    allowOutsideFolder,
    documentPath,
    folderContextPath,
    target,
  });
