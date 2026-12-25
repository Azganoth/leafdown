import type { MarkdownNode } from "@milkdown/kit/transformer";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown, gfmToMarkdown } from "mdast-util-gfm";
import { toMarkdown } from "mdast-util-to-markdown";
import { gfm } from "micromark-extension-gfm";

import { getDocumentLinkTarget, getMarkdownLinkTarget, isPosixPath, toSlashPath } from "@/lib/path";

import { citationFromMarkdown, citationSyntax } from "./citationSyntax";
import { serializeMarkdownLink } from "./markdownDestination";
import { serializeMarkdownRoot, serializeMarkdownText } from "./markdownText";
import { mathFromMarkdown, mathSyntax } from "./mathSyntax";
import { parseWikiLink, transformWikiLinks, WIKI_LINK_MARKDOWN_TYPE } from "./wikiLinkMarkdown";

const isNetworkPath = (path: string) => !isPosixPath(path) && toSlashPath(path).startsWith("//");

export const prepareMarkdownFileLink = (
  label: string,
  path: string,
  documentPath: string | null,
) => {
  if (isNetworkPath(path) || /[\r\n]/u.test(label)) return null;

  const url = getMarkdownLinkTarget(documentPath, path);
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

export const FILE_LINK_PARSE_OPTIONS = {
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

  const tree = fromMarkdown(markdown, FILE_LINK_PARSE_OPTIONS) as MarkdownNode;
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
