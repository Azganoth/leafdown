import type { MarkdownNode } from "@milkdown/kit/transformer";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown, gfmToMarkdown } from "mdast-util-gfm";
import { toMarkdown } from "mdast-util-to-markdown";
import { gfm } from "micromark-extension-gfm";

import { getDocumentLinkTarget, isPosixPath, toFileUrl, toSlashPath } from "@/lib/path";

import { citationFromMarkdown, citationSyntax } from "./citationSyntax";
import { serializeMarkdownLink } from "./markdownDestination";
import { serializeMarkdownRoot, serializeMarkdownText } from "./markdownText";
import { mathFromMarkdown, mathSyntax } from "./mathSyntax";
import { parseWikiLink, transformWikiLinks, WIKI_LINK_MARKDOWN_TYPE } from "./wikiLinkMarkdown";

const isNetworkPath = (path: string) => !isPosixPath(path) && toSlashPath(path).startsWith("//");
const COLON_IN_FIRST_COMPONENT = /^[^/]*:/u;
const WINDOWS_ABSOLUTE_PATH = /^[a-z]:\//iu;
const FILE_URL_REQUIRED = /[#?\t\r\n]|^\s|\s$/u;

export const prepareMarkdownFileLink = (
  label: string,
  path: string,
  documentPath: string | null,
) => {
  if (isNetworkPath(path) || /[\r\n]/u.test(label)) return null;

  const target = getDocumentLinkTarget(documentPath, path);
  const posixBackslash = isPosixPath(path) && target.includes("\\");
  const windowsAbsolute = WINDOWS_ABSOLUTE_PATH.test(target) && !isPosixPath(path);
  const url =
    FILE_URL_REQUIRED.test(target) || posixBackslash
      ? toFileUrl(isPosixPath(path) ? path : toSlashPath(path))
      : COLON_IN_FIRST_COMPONENT.test(target) && !windowsAbsolute
        ? `./${target}`
        : target;
  return () =>
    toMarkdown(
      {
        type: "root",
        children: [
          {
            type: "paragraph",
            children: [{ type: "link", url, children: [{ type: "text", value: label }] }],
          },
        ],
      },
      {
        extensions: [gfmToMarkdown()],
        handlers: {
          root: serializeMarkdownRoot,
          link: serializeMarkdownLink,
          text: serializeMarkdownText,
        },
      },
    ).trimEnd();
};

const WIKI_PARSE_OPTIONS = {
  extensions: [mathSyntax, citationSyntax, gfm()],
  mdastExtensions: [mathFromMarkdown, citationFromMarkdown, gfmFromMarkdown()],
};
const PLAIN_WIKI_PATH = /^[\p{L}\p{N}\p{M} .()/-]+$/u;

const prepareWikiFileLink = (path: string, documentPath: string) => {
  if (isNetworkPath(path) || /[#?]/u.test(path)) return null;

  const relative = getDocumentLinkTarget(documentPath, path);
  const target = relative.startsWith("^") ? `./${relative}` : relative;
  const source = `[[${target}]]`;
  const wiki = parseWikiLink(source);
  if (wiki?.path !== target || wiki.heading || wiki.alias) {
    return null;
  }

  return { source, plain: PLAIN_WIKI_PATH.test(target) && !/\bwww\./iu.test(target) };
};

export const formatWikiFileLinks = (paths: string[], documentPath: string | null) => {
  if (!documentPath || paths.length === 0) return null;

  const links = paths.map((path) => prepareWikiFileLink(path, documentPath));
  if (!links.every((link) => link !== null)) return null;
  const sources = links.map(({ source }) => source);
  const markdown = sources.join("\n");
  if (links.every(({ plain }) => plain)) return markdown;

  const tree = fromMarkdown(markdown, WIKI_PARSE_OPTIONS) as MarkdownNode;
  transformWikiLinks(tree, markdown);
  const nodes =
    tree.children
      ?.flatMap((block) => (block.type === "paragraph" ? (block.children ?? []) : [block]))
      .filter((node) => node.type !== "text" || node.value !== "\n") ?? [];
  return nodes.length === sources.length &&
    nodes.every(
      (node, index) => node.type === WIKI_LINK_MARKDOWN_TYPE && node.source === sources[index],
    )
    ? markdown
    : null;
};
