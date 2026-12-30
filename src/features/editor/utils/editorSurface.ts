import type { EditorView } from "@milkdown/kit/prose/view";

import { findScrollingAncestor } from "./scrollingAncestor";

export const EDITOR_OVERLAY_ATTRIBUTE = "data-leafdown-editor-overlay";

const overlayOwners = new WeakMap<Element, EditorView>();

export const markEditorOverlay = (view: EditorView, overlay: Element) => {
  overlay.setAttribute(EDITOR_OVERLAY_ATTRIBUTE, "");
  overlayOwners.set(overlay, view);
};

// An overlay is appended outside the editor, so whether a control in one belongs to a given
// editor is recorded rather than read from the tree.
export const isEditorChromeElement = (view: EditorView, element: Element) => {
  const overlay = element.closest(`[${EDITOR_OVERLAY_ATTRIBUTE}]`);

  return overlay ? overlayOwners.get(overlay) === view : view.dom.contains(element);
};

// Editor overlays lie over the document from outside it, so the element beneath them decides
// whether the pointer is over the document or over something covering it, such as a menu.
export const getEditorSurfaceElementAt = (
  view: EditorView,
  x: number,
  y: number,
  hit?: EventTarget | null,
) => {
  if (hit instanceof Element && view.dom.contains(hit)) return hit;
  return view.dom.ownerDocument
    .elementsFromPoint?.(x, y)
    .find((element) => !element.closest(`[${EDITOR_OVERLAY_ATTRIBUTE}]`));
};

export const isEditorSurfaceElement = (view: EditorView, element: Element | undefined) =>
  !element || element.contains(view.dom) || view.dom.contains(element);

export const isEditorHidden = (view: EditorView) => !!view.dom.closest("[hidden]");

export const measureEditorSurface = (view: EditorView) => {
  const scroller = findScrollingAncestor(view.dom);
  return { scroller, rect: scroller?.getBoundingClientRect() ?? null };
};

export type EditorSurface = ReturnType<typeof measureEditorSurface>;
type SurfaceUpdate = (surface: EditorSurface | null) => void;

const frames = new WeakMap<EditorView, { id: number; updates: Set<SurfaceUpdate> }>();

export const scheduleSurfaceUpdate = (view: EditorView, update: SurfaceUpdate) => {
  const pending = frames.get(view);
  if (pending) {
    pending.updates.add(update);
    return;
  }
  const window = view.dom.ownerDocument.defaultView;
  if (!window) return;
  const updates = new Set([update]);
  const id = window.requestAnimationFrame(() => {
    frames.delete(view);
    if (view.isDestroyed) return;
    const surface = isEditorHidden(view) ? null : measureEditorSurface(view);
    for (const callback of updates) callback(surface);
  });
  frames.set(view, { id, updates });
};

export const cancelSurfaceUpdate = (view: EditorView, update: SurfaceUpdate) => {
  const frame = frames.get(view);
  if (!frame || !frame.updates.delete(update) || frame.updates.size) return;
  view.dom.ownerDocument.defaultView?.cancelAnimationFrame(frame.id);
  frames.delete(view);
};
