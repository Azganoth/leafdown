import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

import { revealFoldedPosition } from "../plugins/headingFold";
import { findScrollingAncestor } from "./scrollingAncestor";

interface HeadingScrollPin {
  position: number;
  scrollTop: number;
}

const HEADING_SCROLL_TAIL = "--leafdown-heading-scroll-tail";

export const headingOutlinePinKey = new PluginKey<HeadingScrollPin | null>(
  "leafdown-heading-outline",
);

export const getHeadingScrollTail = (viewport: HTMLElement) =>
  Number.parseFloat(viewport.style.getPropertyValue(HEADING_SCROLL_TAIL)) || 0;

const beginsDocument = (doc: ProseMirrorNode, position: number) => {
  const $position = doc.resolve(position);
  for (let depth = 0; depth <= $position.depth; depth += 1) {
    if ($position.index(depth) !== 0) return false;
  }
  return true;
};

export const navigateToHeadingPosition = (view: EditorView, position: number) => {
  revealFoldedPosition(view, position);

  const viewport = findScrollingAncestor(view.dom);
  const element = view.nodeDOM(position);
  if (element instanceof Element) {
    if (viewport) {
      const top = beginsDocument(view.state.doc, position)
        ? 0
        : element.getBoundingClientRect().top - view.dom.getBoundingClientRect().top;
      const shortfall = Math.ceil(top + viewport.clientHeight - viewport.scrollHeight);
      // Extend the scroll range only when a jump needs room beyond the end of the document.
      if (viewport.clientHeight > 0 && shortfall > 0) {
        viewport.classList.add("leafdown-heading-scroll-tail");
        viewport.style.setProperty(
          HEADING_SCROLL_TAIL,
          `${getHeadingScrollTail(viewport) + shortfall}px`,
        );
      }
      viewport.scrollTop = top;
    } else {
      element.scrollIntoView?.({ block: "start" });
    }
  }

  const selection = TextSelection.near(view.state.doc.resolve(position + 1), 1);
  view.dispatch(
    view.state.tr
      .setSelection(selection)
      .setMeta(headingOutlinePinKey, viewport ? { position, scrollTop: viewport.scrollTop } : null),
  );
  view.focus();
};
