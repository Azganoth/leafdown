import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import type { EditorState } from "@milkdown/kit/prose/state";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

import {
  finalizeSourceProjection,
  getSourceProjectionCanonicalState,
} from "../plugins/sourceProjection";
import { slugifyHeading } from "./headingAnchors";
import { parseWikiLink } from "./wikiLinkMarkdown";

export interface WikiHeading {
  text: string;
  position: number;
}

export const plainHeadingText = (node: ProseMirrorNode): string => {
  if (node.isText) return node.text ?? "";
  if (node.type.name === "wiki_link")
    return parseWikiLink(node.attrs.source as string)?.label ?? "";
  if (node.type.name === "image") return String(node.attrs.alt ?? "");
  if (node.type.name === "hardbreak") return " ";
  let text = "";
  node.forEach((child) => {
    text += plainHeadingText(child);
  });
  return text;
};

export const getWikiHeadings = (document: ProseMirrorNode): WikiHeading[] => {
  const headings: WikiHeading[] = [];
  document.descendants((node, position) => {
    if (node.type.name === "heading") {
      headings.push({ text: plainHeadingText(node), position: position + 1 });
      return false;
    }
    return true;
  });
  return headings;
};

export const findWikiHeading = (document: ProseMirrorNode, text: string) =>
  getWikiHeadings(document).find((heading) => heading.text === text) ?? null;

export const getWikiHeadingsFromState = (state: EditorState) =>
  getWikiHeadings(getSourceProjectionCanonicalState(state)?.doc ?? state.doc);

export const findWikiHeadingFromState = (state: EditorState, text: string) =>
  getWikiHeadingsFromState(state).find((heading) => heading.text === text) ?? null;

/**
 * The heading a Markdown `#fragment` reaches, by the anchors exported HTML gives headings and then
 * by their text, so a preview reaches the heading the exported page would.
 */
export const findFragmentHeading = (doc: ProseMirrorNode, fragment: string): WikiHeading | null => {
  const usedIds = new Set<string>();
  const headings = getWikiHeadings(doc).map((heading) => {
    const base = slugifyHeading(heading.text) || "section";
    let id = base;

    for (let suffix = 1; usedIds.has(id); suffix += 1) id = `${base}-${suffix}`;
    usedIds.add(id);

    return { heading, id };
  });
  const slug = slugifyHeading(fragment);

  return (
    headings.find(({ id }) => id === fragment)?.heading ??
    headings.find(({ heading }) => slug !== "" && slugifyHeading(heading.text) === slug)?.heading ??
    headings.find(({ heading }) => heading.text === fragment)?.heading ??
    null
  );
};

export type HeadingTarget = string | { fragment: string };

export const jumpToHeading = (view: EditorView, target: HeadingTarget, beforeJump?: () => void) => {
  const doc = getSourceProjectionCanonicalState(view.state)?.doc ?? view.state.doc;
  const heading =
    typeof target === "string"
      ? findWikiHeading(doc, target)
      : findFragmentHeading(doc, target.fragment);
  if (!heading) return false;
  beforeJump?.();
  finalizeSourceProjection(view);
  const selection = TextSelection.near(view.state.doc.resolve(heading.position), 1);
  view.focus();
  view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
  return true;
};
