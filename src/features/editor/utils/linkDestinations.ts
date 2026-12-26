import type { MarkdownNode } from "@milkdown/kit/transformer";
import { fromMarkdown, type Extension } from "mdast-util-from-markdown";

import { decodeMarkdownText, readCharacterReference } from "./characterReferenceMarkdown";
import { FILE_LINK_PARSE_OPTIONS } from "./fileLinkMarkdown";
import { transformWikiLinks, WIKI_LINK_MARKDOWN_TYPE } from "./wikiLinkMarkdown";

export interface LinkDestination {
  from: number;
  to: number;
  raw: string;
  target: string;
  suffix: string;
  wiki: boolean;
}

const frontmatter = /^(---|\+\+\+|;;;)[ \t]*\r?\n(?:[^\n]*\n)*?\1[ \t]*(?:\r?\n|$)/u;

const referenceSuffix = (value: string) => {
  for (let offset = 0; offset < value.length; offset++) {
    const character = value[offset];
    if (character === "\\" && offset + 1 < value.length) {
      if (/[?#]/u.test(value[offset + 1])) return value.slice(offset);
      offset++;
      continue;
    }
    if (character === "#" || character === "?") return value.slice(offset);
    if (character === "&") {
      const reference = readCharacterReference(value, offset);
      if (!reference) continue;
      if (/[?#]/u.test(reference.decoded)) return value.slice(offset);
      offset += reference.source.length - 1;
    }
  }
  return "";
};

export const readImageDestinations = (source: string) => {
  const tree = fromMarkdown(source.replace(frontmatter, ""), FILE_LINK_PARSE_OPTIONS);
  const targets = new Set<string>();
  const definitions = new Map<string, string>();
  const references = new Set<string>();
  const visit = (node: typeof tree | (typeof tree.children)[number]) => {
    if (node.type === "image") targets.add(node.url);
    if (node.type === "imageReference") references.add(node.identifier);
    if (node.type === "definition" && !definitions.has(node.identifier))
      definitions.set(node.identifier, node.url);
    if ("children" in node) node.children.forEach(visit);
  };
  visit(tree);
  for (const id of references) {
    const target = definitions.get(id);
    if (target) targets.add(target);
  }
  return targets;
};

export const readLinkDestinations = (source: string) => {
  const body = source.replace(frontmatter, (header) => " ".repeat(header.length - 1) + "\n");
  const destinations: LinkDestination[] = [];
  const collect: Extension = {
    exit: {
      resourceDestination(token) {
        record(token.start.offset, token.end.offset);
      },
      definitionDestination(token) {
        record(token.start.offset, token.end.offset);
      },
    },
  };
  const record = (from: number, to: number) => {
    const raw = source.slice(from, to);
    const value = raw.startsWith("<") ? raw.slice(1, -1) : raw;
    const suffix = referenceSuffix(value);
    const target = decodeMarkdownText(value.slice(0, value.length - suffix.length));
    if (
      !target ||
      target !== target.trim() ||
      /^(?!file:\/\/|[a-z]:[\\/])[a-z][\w+.-]*:|^[/\\]{2}/iu.test(target)
    )
      return;
    destinations.push({ from, to, raw, target, suffix, wiki: false });
  };
  const tree = fromMarkdown(body, {
    ...FILE_LINK_PARSE_OPTIONS,
    mdastExtensions: [...FILE_LINK_PARSE_OPTIONS.mdastExtensions, collect],
  }) as MarkdownNode;
  transformWikiLinks(tree, body);
  const visit = (node: MarkdownNode) => {
    if (
      node.type === WIKI_LINK_MARKDOWN_TYPE &&
      typeof node.sourceOffset === "number" &&
      typeof node.path === "string" &&
      node.path
    ) {
      const from = node.sourceOffset + 2;
      destinations.push({
        from,
        to: from + node.path.length,
        raw: node.path,
        target: node.path,
        suffix: "",
        wiki: true,
      });
    }
    node.children?.forEach(visit);
  };
  visit(tree);
  return destinations.toSorted((a, b) => a.from - b.from);
};

export const writeLinkDestination = (link: LinkDestination, target: string) => {
  if (link.wiki) return target;
  const angle = link.raw.startsWith("<") || /\s/u.test(target);
  const value = link.raw.startsWith("<") ? link.raw.slice(1, -1) : link.raw;
  const original = value.slice(0, value.length - link.suffix.length).split("/");
  const parts = target.split("/");
  const escaped =
    parts
      .map((part, i) => {
        const prior = original[original.length - parts.length + i];
        if (prior && decodeMarkdownText(prior) === part) return prior;
        return part.replace(angle ? /[\\<>]|&(?=#?\w+;)/gu : /[\\<>()]|&(?=#?\w+;)/gu, "\\$&");
      })
      .join("/") + link.suffix;
  return angle ? "<" + escaped + ">" : escaped;
};
