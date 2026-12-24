import type { EditorView } from "@milkdown/kit/prose/view";

export interface RenderedLink {
  element: HTMLAnchorElement;
  target: string;
}

export interface RenderedLinkTextRange {
  from: number;
  to: number;
}

const isTextNode = (node: Node): node is Text => node.nodeType === Node.TEXT_NODE;

const findFirstTextNode = (node: Node): Text | null => {
  if (isTextNode(node) && node.data.length > 0) {
    return node;
  }

  for (const child of node.childNodes) {
    const textNode = findFirstTextNode(child);

    if (textNode) {
      return textNode;
    }
  }

  return null;
};

const findLastTextNode = (node: Node): Text | null => {
  if (isTextNode(node) && node.data.length > 0) {
    return node;
  }

  for (const child of Array.from(node.childNodes).toReversed()) {
    const textNode = findLastTextNode(child);

    if (textNode) {
      return textNode;
    }
  }

  return null;
};

export const getRenderedLinkAtTarget = (
  view: EditorView,
  target: EventTarget | null,
): RenderedLink | null => {
  if (!(target instanceof Element)) {
    return null;
  }

  const link = target.closest<HTMLAnchorElement>("a[href]");

  if (!link || !view.dom.contains(link)) {
    return null;
  }

  const href = link.getAttribute("href")?.trim();

  if (href) return { element: link, target: href };

  // Milkdown clears file URLs and drive paths from browser hrefs. Keep them inert
  // there and let Leafdown's native resolver validate the authored destination.
  try {
    const node = view.state.doc.nodeAt(view.posAtDOM(link, 0));
    const destination: unknown =
      node && view.state.schema.marks.link.isInSet(node.marks)?.attrs.href;
    const localTarget = typeof destination === "string" ? destination.trim() : "";
    return /^(?:file:\/\/\/|[a-z]:[\\/])/iu.test(localTarget)
      ? { element: link, target: localTarget }
      : null;
  } catch {
    return null;
  }
};

export const getRenderedLinkTextRange = (
  view: EditorView,
  link: HTMLAnchorElement,
): RenderedLinkTextRange | null => {
  const firstTextNode = findFirstTextNode(link);
  const lastTextNode = findLastTextNode(link);

  if (!firstTextNode || !lastTextNode) {
    return null;
  }

  try {
    const from = view.posAtDOM(firstTextNode, 0);
    const to = view.posAtDOM(lastTextNode, lastTextNode.data.length);

    return from <= to ? { from, to } : null;
  } catch {
    return null;
  }
};
