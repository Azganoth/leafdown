import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { Plugin, TextSelection, type EditorState } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";

import { localizer, t, type MessageValues } from "@/lib/i18n";
import { isPrimaryModifierEvent } from "@/lib/input";
import type { Disposable } from "@/lib/lifecycle";

import { canInsertBlockAtBoundary, type BoundaryInsertKind } from "../commands/inserting/blocks";
import {
  cancelSurfaceUpdate,
  type EditorSurface,
  isEditorHidden,
  measureEditorSurface,
  scheduleSurfaceUpdate,
  getEditorSurfaceElementAt,
  isEditorSurfaceElement,
  markEditorOverlay,
} from "../utils/editorSurface";
import { getRenderedLinkAtTarget } from "../utils/renderedLinks";
import { bindOverlayScroll, findScrollingAncestor } from "../utils/scrollingAncestor";
import { BlockMarquee, type BlockMarqueeClick, type MeasuredBlock } from "./blockMarquee";
import { getBlockMarqueePreview, leafdownBlockSelectionPluginKey } from "./blockMarqueeState";
import {
  BlockSelection,
  createHierarchicalBlockSelection,
  getSelectableBlockIndexes,
  getSelectableBlockTargets,
  getSelectedBlockTargets,
} from "./blockSelection";
import { isStructuralBlockSelection } from "./blockSelectionKeyboard";
import {
  canMoveSelectedBlocksToBoundary,
  moveSelectedBlocksToBoundary,
} from "./blockSelectionOperations";
import { isHeadingFoldMarkerAt } from "./headingFold";

const BLOCK_HANDLE_SELECTOR = "[data-leafdown-block-handle]";
const BLOCK_DRAG_THRESHOLD = 5;
const BOUNDARY_INSERT_KINDS: readonly BoundaryInsertKind[] = [
  "paragraph",
  "heading1",
  "heading2",
  "heading3",
  "heading4",
  "heading5",
  "heading6",
  "image",
  "drawing",
  "blockquote",
  "callout",
  "unorderedList",
  "orderedList",
  "taskList",
  "codeBlock",
  "table",
  "horizontalRule",
  "listItem",
];

export interface BlockInsertionRequest {
  boundary: number;
  document: ProseMirrorNode;
  kinds: readonly BoundaryInsertKind[];
  source: "pointer" | "keyboard";
  anchor: Element;
  onDismiss: () => void;
}

export interface BlockInsertionOptions {
  onRequest?: (request: BlockInsertionRequest) => void;
}

const getBlockLabelValues = (node: ProseMirrorNode): MessageValues => {
  switch (node.type.name) {
    case "blockquote":
      return { block: "blockquote" };
    case "bullet_list":
    case "ordered_list":
      return { block: "list" };
    case "code_block":
      return { block: "codeBlock" };
    case "definition_list":
      return { block: "definitionList" };
    case "footnote_definition":
      return { block: "footnoteDefinition" };
    case "heading":
      return { block: "heading", level: Number(node.attrs.level ?? 1) };
    case "horizontal_rule":
    case "thematic_break":
      return { block: "horizontalRule" };
    case "list_item":
      return { block: "listItem" };
    case "paragraph":
      return { block: "paragraph" };
    case "table":
      return { block: "table" };
    default:
      return { block: "other" };
  }
};

const labelBlockHandle = (handle: HTMLButtonElement, node: ProseMirrorNode) => {
  handle.setAttribute(
    "aria-label",
    t("editor.blockSelection.selectHandle", getBlockLabelValues(node)),
  );
};

const getSelectionDecorations = (state: EditorState) => {
  const preview = getBlockMarqueePreview(state);
  const selection = preview ? preview.selection : state.selection;
  return selection instanceof BlockSelection
    ? DecorationSet.create(
        state.doc,
        getSelectedBlockTargets(selection).map(({ node, pos }) =>
          Decoration.node(pos, pos + node.nodeSize, { class: "leafdown-selected-block" }),
        ),
      )
    : DecorationSet.empty;
};

const getOverlayOwner = (view: EditorView) =>
  view.root.nodeType === Node.DOCUMENT_NODE ? (view.root as Document).body : view.root;

const getHandle = (event: Event) =>
  event.target instanceof Element
    ? event.target.closest<HTMLButtonElement>(BLOCK_HANDLE_SELECTOR)
    : null;

const readHandlePosition = (handle: HTMLButtonElement) => {
  const pos = Number(handle.dataset.leafdownBlockPos);
  return Number.isSafeInteger(pos) ? pos : null;
};

const selectionContainsPosition = (selection: BlockSelection, pos: number) =>
  getSelectedBlockTargets(selection).some((target) => target.pos === pos);

const createGutter = (doc: Document, node: ProseMirrorNode, pos: number) => {
  const gutter = doc.createElement("div");
  gutter.className = "leafdown-block-gutter";
  gutter.dataset.leafdownBlockPos = String(pos);
  gutter.toggleAttribute("data-table", node.type.spec.tableRole === "table");

  const markerSlot = doc.createElement("span");
  markerSlot.className = "leafdown-block-gutter__marker-slot";
  markerSlot.setAttribute("aria-hidden", "true");

  const insertionSlot = doc.createElement("span");
  insertionSlot.className = "leafdown-block-gutter__insertion-slot";
  insertionSlot.setAttribute("aria-hidden", "true");

  const handle = doc.createElement("button");
  handle.className = "leafdown-block-handle";
  handle.dataset.leafdownBlockHandle = "";
  handle.dataset.leafdownBlockPos = String(pos);
  handle.tabIndex = -1;
  handle.type = "button";
  labelBlockHandle(handle, node);

  gutter.append(markerSlot, insertionSlot, handle);
  return gutter;
};

class BlockSelectionView {
  private readonly overlay: HTMLDivElement;
  private readonly insertionButton: HTMLButtonElement;
  private readonly insertionIndicator: HTMLDivElement;
  private readonly status: HTMLDivElement;
  private readonly marquee: BlockMarquee;
  private readonly unbindScroll: () => void;
  private readonly localizationChange: Disposable;
  // Gutters, targets, and blocks cover only the blocks in view.
  private gutters = new Map<number, HTMLDivElement>();
  private targets = new Map<number, ProseMirrorNode>();
  private blocks = new Map<Element, number>();
  private selectedPositions = new Set<number>();
  private geometry = new Map<
    number,
    { gutter: DOMRect; block: DOMRect; interactiveLeft: number; interactiveRight: number }
  >();
  private hoveredPos: number | null = null;
  private hoveredHandleGutter: HTMLDivElement | null = null;
  private pendingCollapsePos: number | null = null;
  private pressedHandle: { x: number; y: number } | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private observedBlocks = new Set<Element>();
  private observedSurface: Element | null = null;
  private surface: DOMRect | null = null;
  private insertionTarget: {
    pos: number;
    boundary: number;
    kinds: readonly BoundaryInsertKind[];
    y: number;
  } | null = null;
  private insertionMenuOpen = false;

  constructor(
    private view: EditorView,
    private readonly insertion: BlockInsertionOptions,
  ) {
    const doc = view.dom.ownerDocument;
    this.overlay = doc.createElement("div");
    this.overlay.className = "leafdown-block-gutter-layer";
    markEditorOverlay(view, this.overlay);
    this.unbindScroll = bindOverlayScroll(this.overlay, view.dom);

    this.insertionIndicator = doc.createElement("div");
    this.insertionIndicator.className = "leafdown-block-insertion-indicator";
    this.insertionIndicator.hidden = true;
    this.insertionButton = doc.createElement("button");
    this.insertionButton.className = "leafdown-block-insertion-button";
    this.insertionButton.type = "button";
    this.insertionButton.tabIndex = -1;
    this.insertionButton.hidden = true;
    this.insertionButton.dataset.leafdownBlockInsert = "";
    this.labelInsertionButton();
    const plusIcon = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    plusIcon.setAttribute("viewBox", "0 0 24 24");
    plusIcon.setAttribute("aria-hidden", "true");
    const plusPath = doc.createElementNS("http://www.w3.org/2000/svg", "path");
    plusPath.setAttribute("d", "M12 5v14m-7-7h14");
    plusIcon.append(plusPath);
    this.insertionButton.append(plusIcon);
    this.overlay.append(this.insertionIndicator, this.insertionButton);

    this.status = doc.createElement("div");
    this.status.className = "leafdown-block-selection-status";
    this.status.setAttribute("aria-live", "polite");
    this.status.setAttribute("role", "status");

    getOverlayOwner(view).append(this.overlay, this.status);
    this.marquee = new BlockMarquee(
      view,
      this.overlay,
      this.getMarqueeClickBehavior,
      this.measureBlocks,
      () => {
        this.clearHover();
        this.clearInsertionTarget();
      },
    );
    this.overlay.addEventListener("mousedown", this.handleMouseDown);
    this.overlay.addEventListener("mouseup", this.handleMouseUp);
    this.insertionButton.addEventListener("mouseenter", this.showInsertionIndicator);
    this.insertionButton.addEventListener("mouseleave", this.hideInsertionIndicator);
    this.insertionButton.addEventListener("mousedown", this.preventInsertionMouseDown);
    this.insertionButton.addEventListener("click", this.openInsertionMenu);
    doc.addEventListener("mousemove", this.handleDragMove);
    doc.addEventListener("mousemove", this.handleHoverPointer, true);
    doc.addEventListener("mouseover", this.handleHoverPointer, true);
    doc.addEventListener("mousemove", this.handleInsertionPointer);
    doc.addEventListener("mouseover", this.handleInsertionPointer);
    doc.addEventListener("mouseup", this.handleDocumentMouseUp);
    doc.addEventListener("mouseleave", this.cancelPendingDrag);
    doc.addEventListener("mouseleave", this.clearHover);
    doc.addEventListener("mouseleave", this.handleInsertionLeave);
    doc.defaultView?.addEventListener("blur", this.cancelPendingDrag);
    doc.defaultView?.addEventListener("blur", this.clearHover);
    doc.defaultView?.addEventListener("blur", this.handleInsertionLeave);
    view.root.addEventListener("scroll", this.schedulePosition, true);
    view.dom.ownerDocument.defaultView?.addEventListener("resize", this.schedulePosition);

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(this.schedulePosition);
      this.resizeObserver.observe(view.dom);
    }

    this.localizationChange = localizer.onDidChange(this.relabel);
    this.rebuild();
    this.updateSelectionPresentation();
  }

  update(view: EditorView, previousState: EditorState) {
    this.view = view;
    this.marquee.update();

    if (view.state.doc !== previousState.doc) {
      this.rebuild();
      this.updateSelectionPresentation();
    } else {
      this.schedulePosition();

      if (!view.state.selection.eq(previousState.selection)) {
        this.updateSelectionPresentation();
      }
    }
  }

  destroy() {
    this.marquee.destroy();
    this.unbindScroll();
    this.localizationChange.dispose();
    this.overlay.removeEventListener("mousedown", this.handleMouseDown);
    this.overlay.removeEventListener("mouseup", this.handleMouseUp);
    this.insertionButton.removeEventListener("mouseenter", this.showInsertionIndicator);
    this.insertionButton.removeEventListener("mouseleave", this.hideInsertionIndicator);
    this.insertionButton.removeEventListener("mousedown", this.preventInsertionMouseDown);
    this.insertionButton.removeEventListener("click", this.openInsertionMenu);
    this.view.dom.ownerDocument.removeEventListener("mousemove", this.handleDragMove);
    this.view.dom.ownerDocument.removeEventListener("mousemove", this.handleHoverPointer, true);
    this.view.dom.ownerDocument.removeEventListener("mouseover", this.handleHoverPointer, true);
    this.view.dom.ownerDocument.removeEventListener("mousemove", this.handleInsertionPointer);
    this.view.dom.ownerDocument.removeEventListener("mouseover", this.handleInsertionPointer);
    this.view.dom.ownerDocument.removeEventListener("mouseup", this.handleDocumentMouseUp);
    this.view.dom.ownerDocument.removeEventListener("mouseleave", this.cancelPendingDrag);
    this.view.dom.ownerDocument.removeEventListener("mouseleave", this.clearHover);
    this.view.dom.ownerDocument.removeEventListener("mouseleave", this.handleInsertionLeave);
    this.view.dom.ownerDocument.defaultView?.removeEventListener("blur", this.cancelPendingDrag);
    this.view.dom.ownerDocument.defaultView?.removeEventListener("blur", this.clearHover);
    this.view.dom.ownerDocument.defaultView?.removeEventListener("blur", this.handleInsertionLeave);
    this.view.root.removeEventListener("scroll", this.schedulePosition, true);
    this.view.dom.ownerDocument.defaultView?.removeEventListener("resize", this.schedulePosition);
    this.resizeObserver?.disconnect();

    cancelSurfaceUpdate(this.view, this.position);

    this.cancelPendingDrag();
    this.overlay.remove();
    this.status.remove();
  }

  private labelInsertionButton() {
    this.insertionButton.setAttribute("aria-label", t("editor.blockSelection.insertAtBoundary"));
  }

  private readonly relabel = () => {
    this.labelInsertionButton();

    for (const [pos, gutter] of this.gutters) {
      const node = this.targets.get(pos);
      const handle = gutter.querySelector<HTMLButtonElement>(BLOCK_HANDLE_SELECTOR);

      if (node && handle) {
        labelBlockHandle(handle, node);
      }
    }

    this.updateSelectionPresentation();
  };

  private rebuild() {
    this.gutters = new Map();
    this.targets = new Map();
    this.position();
  }

  // The editor's minimum height hides layout changes inside a document shorter than it, such as
  // a font or text size change, so the blocks in view are watched as well.
  private observeBlocks() {
    if (!this.resizeObserver) {
      return;
    }

    const blocks = new Set(this.blocks.keys());

    for (const block of this.observedBlocks) {
      if (!blocks.has(block)) this.resizeObserver.unobserve(block);
    }

    for (const block of blocks) {
      if (!this.observedBlocks.has(block)) this.resizeObserver.observe(block);
    }

    this.observedBlocks = blocks;
  }

  // The layer spans the window, so it is clipped to the scrolled view that holds the document,
  // which hides and disarms any part of a control past that view's edges.
  private measureSurface({ scroller, rect }: EditorSurface) {
    if (this.resizeObserver && scroller !== this.observedSurface) {
      if (this.observedSurface) this.resizeObserver.unobserve(this.observedSurface);
      if (scroller) this.resizeObserver.observe(scroller);
      this.observedSurface = scroller;
    }

    this.surface = rect;

    if (!this.surface) {
      return null;
    }

    const layer = this.overlay.getBoundingClientRect();
    const insets = [
      this.surface.top - layer.top,
      layer.right - this.surface.right,
      layer.bottom - this.surface.bottom,
      this.surface.left - layer.left,
    ];
    return `inset(${insets.map((inset) => `${String(Math.max(inset, 0))}px`).join(" ")})`;
  }

  // Blocks start in document order, so the first block starting in view is found by bisection,
  // and the only blocks above it that reach into view are its predecessor and that block's
  // ancestors. Folded blocks have no layout and are passed over.
  private readonly measureBlocks = (top: number, bottom: number): MeasuredBlock[] => {
    const { doc } = this.view.state;
    const targets = getSelectableBlockTargets(doc);
    const measured = new Map<number, { element: Element; rect: DOMRect } | null>();
    const measure = (index: number) => {
      let measurement = measured.get(index);

      if (measurement === undefined) {
        const element = this.view.nodeDOM(targets[index].pos);
        measurement =
          element instanceof Element && element.getClientRects().length > 0
            ? { element, rect: element.getBoundingClientRect() }
            : null;
        measured.set(index, measurement);
      }

      return measurement;
    };
    const reachesIntoView = ({ rect }: { rect: DOMRect }) =>
      rect.top < bottom && rect.top + Math.max(rect.height, 1) > top;

    let low = 0;
    let high = targets.length;

    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      let rendered = middle;
      while (rendered < high && !measure(rendered)) rendered += 1;
      const measurement = rendered < high ? measure(rendered) : null;

      if (!measurement || measurement.rect.top >= top) {
        high = middle;
      } else {
        low = rendered + 1;
      }
    }

    const indexes: number[] = [];
    let above = low - 1;
    while (above >= 0 && !measure(above)) above -= 1;

    if (above >= 0) {
      const indexByPos = getSelectableBlockIndexes(doc);
      const $above = doc.resolve(targets[above].pos);

      for (let depth = 1; depth <= $above.depth; depth += 1) {
        const index = indexByPos.get($above.before(depth));
        if (index !== undefined) indexes.push(index);
      }

      indexes.push(above);
    }

    for (let index = low; index < targets.length; index += 1) {
      const measurement = measure(index);
      if (!measurement) continue;
      if (measurement.rect.top >= bottom) break;
      indexes.push(index);
    }

    return indexes.flatMap((index) => {
      const measurement = measure(index);
      if (!measurement || !reachesIntoView(measurement)) return [];
      return [{ ...targets[index], ...measurement }];
    });
  };

  private isInSurface(x: number, y: number) {
    const { surface } = this;
    return (
      !surface ||
      (x >= surface.left && x <= surface.right && y >= surface.top && y <= surface.bottom)
    );
  }

  private readonly schedulePosition = () => {
    if (this.overlay.hidden && isEditorHidden(this.view)) return;
    if (!this.insertionMenuOpen) this.clearInsertionTarget();
    scheduleSurfaceUpdate(this.view, this.position);
  };

  // Every layout read comes before every write, so a pass forces one layout of the document
  // however many blocks it holds, and a second of the control layer alone.
  private readonly position = (
    surface: EditorSurface | null = isEditorHidden(this.view)
      ? null
      : measureEditorSurface(this.view),
  ) => {
    if (!surface) {
      this.overlay.hidden = true;
      return;
    }
    if (this.overlay.hidden) this.overlay.hidden = false;
    const previousBlock = this.insertionTarget
      ? this.geometry.get(this.insertionTarget.pos)?.block
      : null;
    this.geometry.clear();
    const clipPath = this.measureSurface(surface);
    const visible = this.measureBlocks(
      this.surface?.top ?? 0,
      this.surface?.bottom ?? this.view.dom.ownerDocument.defaultView?.innerHeight ?? Infinity,
    ).map((block) => {
      const computed = this.view.dom.ownerDocument.defaultView?.getComputedStyle(block.element);
      return {
        ...block,
        lineHeight: Number.parseFloat(computed?.lineHeight ?? ""),
        rtl: computed?.direction === "rtl",
      };
    });

    if (clipPath) {
      this.overlay.style.clipPath = clipPath;
    } else {
      this.overlay.style.removeProperty("clip-path");
    }

    const gutters = new Map<number, HTMLDivElement>();
    const visibleBlocks = new Map<number, DOMRect>();
    this.blocks = new Map();

    for (const { pos, node, element, rect, lineHeight, rtl } of visible) {
      const reused = this.targets.get(pos) === node ? this.gutters.get(pos) : undefined;
      const gutter = reused ?? createGutter(this.view.dom.ownerDocument, node, pos);
      const top = Math.max(rect.top, this.surface?.top ?? -Infinity);
      const bottom = Math.min(
        rect.top + Math.max(rect.height, 1),
        this.surface?.bottom ?? Infinity,
      );
      const gutterHeight = bottom - top;
      const firstLineHeight = Number.isFinite(lineHeight)
        ? Math.min(gutterHeight, lineHeight)
        : Math.min(gutterHeight, 28);

      gutter.toggleAttribute("data-hovered", pos === this.hoveredPos);
      gutter.toggleAttribute("data-selected", this.selectedPositions.has(pos));
      gutter.toggleAttribute("data-rtl", rtl);
      gutter.style.left = `${String(rtl ? rect.right : rect.left)}px`;
      gutter.style.top = `${String(top)}px`;
      gutter.style.height = `${String(gutterHeight)}px`;
      gutter.style.setProperty(
        "--leafdown-block-first-line",
        `${String(Math.max(firstLineHeight, 1))}px`,
      );
      gutters.set(pos, gutter);
      visibleBlocks.set(pos, rect);
      this.blocks.set(element, pos);
    }

    const ordered = [
      this.marquee.element,
      this.insertionIndicator,
      this.insertionButton,
      ...gutters.values(),
    ];
    const { children } = this.overlay;

    if (
      ordered.length !== children.length ||
      ordered.some((element, index) => children[index] !== element)
    ) {
      this.overlay.replaceChildren(...ordered);
    }

    this.gutters = gutters;
    this.targets = new Map(visible.map(({ pos, node }) => [pos, node]));

    if (this.hoveredPos !== null && !this.gutters.has(this.hoveredPos)) {
      this.hoveredPos = null;
    }

    this.observeBlocks();

    for (const [pos, rect] of visibleBlocks) {
      const gutter = this.gutters.get(pos)!;
      const gutterRect = gutter.getBoundingClientRect();
      const markerRect = gutter.firstElementChild?.getBoundingClientRect();
      const isRtl = gutter.hasAttribute("data-rtl");
      this.geometry.set(pos, {
        gutter: gutterRect,
        block: rect,
        interactiveLeft: markerRect?.width
          ? isRtl
            ? gutterRect.left
            : markerRect.right
          : gutterRect.left,
        interactiveRight: markerRect?.width
          ? isRtl
            ? markerRect.left
            : gutterRect.right
          : gutterRect.right,
      });
    }
    if (
      this.insertionTarget &&
      !getSelectableBlockIndexes(this.view.state.doc).has(this.insertionTarget.pos)
    ) {
      this.clearInsertionTarget();
    } else if (this.insertionMenuOpen && this.insertionTarget) {
      const { pos, boundary, y } = this.insertionTarget;
      const before = previousBlock;
      const after = this.geometry.get(pos)?.block;
      if (before && after) {
        this.setInsertionTarget(pos, boundary, y + after.top - before.top);
        this.insertionIndicator.hidden = false;
      }
    }
  };

  private clearInsertionTarget() {
    this.insertionTarget = null;
    this.insertionButton.hidden = true;
    this.insertionIndicator.hidden = true;
  }

  private getSiblingBoundaryGeometry(boundary: number) {
    const $boundary = this.view.state.doc.resolve(boundary);
    const before = $boundary.nodeBefore;
    const after = $boundary.nodeAfter;
    const beforePos = before ? boundary - before.nodeSize : null;
    const beforeGeometry =
      beforePos !== null && this.targets.get(beforePos) === before
        ? this.geometry.get(beforePos)
        : undefined;
    const afterGeometry =
      after && this.targets.get(boundary) === after ? this.geometry.get(boundary) : undefined;
    return { beforeGeometry, afterGeometry };
  }

  private setInsertionTarget(pos: number, boundary: number, y: number, pointerX?: number) {
    const gutter = this.gutters.get(pos);
    const geometry = this.geometry.get(pos);
    if (!gutter || !geometry) return this.clearInsertionTarget();
    const kinds =
      this.insertionTarget?.pos === pos && this.insertionTarget.boundary === boundary
        ? this.insertionTarget.kinds
        : BOUNDARY_INSERT_KINDS.filter((kind) =>
            canInsertBlockAtBoundary(this.view.state, boundary, kind),
          );
    if (kinds.length === 0) return this.clearInsertionTarget();
    this.insertionTarget = { pos, boundary, kinds, y };
    const slot = gutter.querySelector(".leafdown-block-gutter__insertion-slot");
    const slotRect = slot?.getBoundingClientRect();
    const { gutter: gutterRect, block: nodeRect } = geometry;
    const x =
      slotRect && slotRect.width > 0
        ? slotRect.left + slotRect.width / 2
        : gutterRect.left + gutterRect.width / 2;
    this.insertionButton.style.left = `${String(x)}px`;
    this.insertionButton.hidden = false;
    const { beforeGeometry, afterGeometry } = this.getSiblingBoundaryGeometry(boundary);
    const beforeRect = beforeGeometry?.block;
    const afterRect = afterGeometry?.block;
    const indicatorRect = afterRect ?? beforeRect ?? nodeRect;
    const indicatorY =
      beforeRect && afterRect
        ? (beforeRect.bottom + afterRect.top) / 2
        : boundary === pos
          ? nodeRect.top
          : nodeRect.bottom;
    const buttonY = gutter.hasAttribute("data-table") ? indicatorY : y;
    this.insertionIndicator.hidden =
      pointerX === undefined || Math.hypot(pointerX - x, y - buttonY) > 12;
    this.insertionButton.style.top = `${String(
      this.surface ? Math.min(Math.max(buttonY, this.surface.top), this.surface.bottom) : buttonY,
    )}px`;
    this.insertionIndicator.style.left = `${String(indicatorRect.left)}px`;
    this.insertionIndicator.style.top = `${String(indicatorY)}px`;
    this.insertionIndicator.style.width = `${String(indicatorRect.width)}px`;
  }

  private readonly handleInsertionPointer = (event: MouseEvent) => {
    if (isEditorHidden(this.view)) return;
    if (this.insertionMenuOpen || this.pressedHandle || getBlockMarqueePreview(this.view.state))
      return;
    if (!this.isInSurface(event.clientX, event.clientY)) return this.clearInsertionTarget();
    const element = getEditorSurfaceElementAt(
      this.view,
      event.clientX,
      event.clientY,
      event.target,
    );
    // A nested heading's fold marker reaches into its container's insertion slot, and the marker,
    // standing nearer the pointer, keeps the press.
    if (
      !isEditorSurfaceElement(this.view, element) ||
      isHeadingFoldMarkerAt(element, event.clientX)
    ) {
      return this.clearInsertionTarget();
    }
    if (
      this.insertionTarget &&
      event.target instanceof Node &&
      this.insertionButton.contains(event.target) &&
      this.gutters.get(this.insertionTarget.pos)?.hasAttribute("data-table")
    )
      return;
    const candidates = [...this.geometry.entries()].flatMap(
      ([pos, { gutter: rect, block: nodeRect, interactiveLeft, interactiveRight }]) => {
        if (
          event.clientY < rect.top ||
          event.clientY > rect.bottom ||
          event.clientX < interactiveLeft ||
          event.clientX > interactiveRight
        )
          return [];
        const center = rect.left + rect.width / 2;
        return [{ pos, nodeRect, distance: Math.abs(event.clientX - center) }];
      },
    );
    candidates.sort((a, b) => a.distance - b.distance || b.pos - a.pos);
    const candidate = candidates[0];
    if (!candidate) {
      const gaps = [...this.targets.entries()].flatMap(([pos, node]) => {
        const boundary = pos + node.nodeSize;
        const beforeGeometry = this.geometry.get(pos);
        const afterGeometry = this.geometry.get(boundary);
        if (!beforeGeometry || !afterGeometry) return [];
        const beforeRect = beforeGeometry.block;
        const afterRect = afterGeometry.block;
        if (event.clientY <= beforeRect.bottom || event.clientY >= afterRect.top) return [];
        const gutters = [beforeGeometry, afterGeometry].filter(
          ({ interactiveLeft, interactiveRight }) =>
            event.clientX >= interactiveLeft && event.clientX <= interactiveRight,
        );
        if (gutters.length === 0) return [];
        const siblings = this.getSiblingBoundaryGeometry(boundary);
        if (siblings.beforeGeometry !== beforeGeometry || siblings.afterGeometry !== afterGeometry)
          return [];
        const distance = Math.min(
          ...gutters.map(({ gutter }) =>
            Math.abs(event.clientX - (gutter.left + gutter.width / 2)),
          ),
        );
        return [
          {
            pos: this.targets.get(boundary)?.type.spec.tableRole === "table" ? boundary : pos,
            boundary,
            distance,
          },
        ];
      });
      gaps.sort((a, b) => a.distance - b.distance || b.pos - a.pos);
      const gap = gaps[0];
      if (!gap) return this.clearInsertionTarget();
      return this.setInsertionTarget(gap.pos, gap.boundary, event.clientY, event.clientX);
    }
    const node = this.targets.get(candidate.pos);
    if (!node) return this.clearInsertionTarget();
    const boundary =
      event.clientY < candidate.nodeRect.top + candidate.nodeRect.height / 2
        ? candidate.pos
        : candidate.pos + node.nodeSize;
    this.setInsertionTarget(candidate.pos, boundary, event.clientY, event.clientX);
  };

  private readonly showInsertionIndicator = () => {
    if (this.insertionTarget) this.insertionIndicator.hidden = false;
  };

  private readonly hideInsertionIndicator = () => {
    if (!this.insertionMenuOpen) this.insertionIndicator.hidden = true;
  };

  private readonly handleInsertionLeave = () => {
    if (!this.insertionMenuOpen) this.clearInsertionTarget();
  };

  private readonly preventInsertionMouseDown = (event: MouseEvent) => event.preventDefault();

  private readonly openInsertionMenu = () => {
    const target = this.insertionTarget;
    if (!target || !this.insertion.onRequest) return;
    this.insertionMenuOpen = true;
    this.insertionIndicator.hidden = false;
    this.insertion.onRequest({
      boundary: target.boundary,
      document: this.view.state.doc,
      kinds: target.kinds,
      source: "pointer",
      anchor: this.insertionButton,
      onDismiss: this.dismissInsertionMenu,
    });
  };

  private readonly dismissInsertionMenu = () => {
    this.insertionMenuOpen = false;
    this.clearInsertionTarget();
  };

  openInsertionMenuFromKeyboard() {
    if (!this.insertion.onRequest) return false;
    const { selection, doc } = this.view.state;
    const pos = selection instanceof BlockSelection ? selection.$headBlock.pos : selection.head;
    const target = getSelectableBlockTargets(doc)
      .filter(({ node, pos: start }) => start <= pos && pos <= start + node.nodeSize)
      .at(-1);
    if (!target) return false;
    this.position();
    if (!this.geometry.has(target.pos)) {
      this.view.dispatch(this.view.state.tr.scrollIntoView());
      this.position();
    }
    const node = this.view.nodeDOM(target.pos);
    if (!(node instanceof Element)) return false;
    const rect = node.getBoundingClientRect();
    this.setInsertionTarget(target.pos, target.pos + target.node.nodeSize, rect.bottom);
    if (!this.insertionTarget) return false;
    this.insertionMenuOpen = true;
    this.insertionIndicator.hidden = false;
    this.insertion.onRequest({
      boundary: this.insertionTarget.boundary,
      document: this.view.state.doc,
      kinds: this.insertionTarget.kinds,
      source: "keyboard",
      anchor: this.insertionButton,
      onDismiss: this.dismissInsertionMenu,
    });
    return true;
  }

  private setHoveredPosition(pos: number | null) {
    if (pos === this.hoveredPos) {
      return;
    }

    if (this.hoveredPos !== null) {
      this.gutters.get(this.hoveredPos)?.removeAttribute("data-hovered");
    }

    this.hoveredPos = pos;

    if (pos !== null) {
      this.gutters.get(pos)?.setAttribute("data-hovered", "");
    }
  }

  // The innermost block in view that holds the target.
  private getBlockAt(target: EventTarget | null) {
    for (
      let element = target instanceof Element ? target : null;
      element && element !== this.view.dom;
      element = element.parentElement
    ) {
      const pos = this.blocks.get(element);
      if (pos !== undefined) return { element, pos };
    }

    return null;
  }

  private setHoveredHandleGutter(gutter: HTMLDivElement | null) {
    if (gutter === this.hoveredHandleGutter) return;
    this.hoveredHandleGutter?.removeAttribute("data-handle-hovered");
    this.hoveredHandleGutter = gutter;
    gutter?.setAttribute("data-handle-hovered", "");
  }

  private readonly handleHoverPointer = (event: MouseEvent) => {
    if (isEditorHidden(this.view)) return;
    if (getBlockMarqueePreview(this.view.state)) return;
    const target = event.target;
    if (!(target instanceof Element)) return this.clearHover();

    const block = this.view.dom.contains(target) ? this.getBlockAt(target) : null;
    this.setHoveredPosition(
      block && this.targets.get(block.pos)?.type.spec.tableRole !== "table" ? block.pos : null,
    );
    const handle = this.overlay.contains(target) ? getHandle(event) : null;
    const pos = handle ? readHandlePosition(handle) : null;
    this.setHoveredHandleGutter(pos === null ? null : (this.gutters.get(pos) ?? null));
  };

  private readonly clearHover = () => {
    this.setHoveredPosition(null);
    this.setHoveredHandleGutter(null);
  };

  private readonly getMarqueeClickBehavior = (
    target: Element,
    x: number,
    y: number,
  ): BlockMarqueeClick | null => {
    const { view } = this;
    if (
      this.insertionMenuOpen ||
      this.pressedHandle ||
      !isEditorSurfaceElement(view, target) ||
      target.closest(
        "a, button, input, textarea, select, td, th, [role=button], [contenteditable=false]",
      ) ||
      isHeadingFoldMarkerAt(target, x) ||
      !this.isInSurface(x, y) ||
      !isEditorSurfaceElement(view, getEditorSurfaceElementAt(view, x, y))
    ) {
      return null;
    }

    if (!view.dom.contains(target)) {
      const scroller = findScrollingAncestor(view.dom);
      if (!scroller?.contains(target)) return null;
      const { left, top } = scroller.getBoundingClientRect();
      const contentLeft = left + scroller.clientLeft;
      const contentTop = top + scroller.clientTop;
      return x >= contentLeft &&
        x < contentLeft + scroller.clientWidth &&
        y >= contentTop &&
        y < contentTop + scroller.clientHeight
        ? "clearSelection"
        : null;
    }

    const { left, right, top, bottom } = view.dom.getBoundingClientRect();
    const style = getComputedStyle(view.dom);
    const inRootGutter =
      y >= top &&
      y < bottom &&
      (style.direction === "rtl"
        ? x <= right && x > right - Number.parseFloat(style.paddingRight)
        : x >= left && x < left + Number.parseFloat(style.paddingLeft));
    if (inRootGutter) return "clearSelection";

    const block = this.getBlockAt(target);
    if (block && this.targets.get(block.pos)?.isTextblock) return null;

    const inLocalGutter = [...this.geometry.values()].some(
      ({ gutter }) => x >= gutter.left && x < gutter.right && y >= gutter.top && y < gutter.bottom,
    );
    if (inLocalGutter) return "clearSelection";

    return target === view.dom ||
      target.matches("ul, ol, blockquote, dl[data-type=definition-list], dd")
      ? "moveCaret"
      : null;
  };

  private updateSelectionPresentation() {
    const { selection } = this.view.state;
    const structural = isStructuralBlockSelection(this.view.state);
    const targets =
      structural && selection instanceof BlockSelection ? getSelectedBlockTargets(selection) : [];
    this.selectedPositions = new Set(targets.map(({ pos }) => pos));

    for (const [pos, gutter] of this.gutters) {
      gutter.toggleAttribute("data-selected", this.selectedPositions.has(pos));
    }

    if (!structural) {
      this.status.textContent = "";
      return;
    }

    if (!(selection instanceof BlockSelection)) {
      this.status.textContent = t("editor.blockSelection.documentSelected");
      return;
    }

    this.status.textContent =
      targets.length === 1
        ? t("editor.blockSelection.selected", getBlockLabelValues(targets[0].node))
        : t("editor.blockSelection.selectedCount", { count: targets.length });
  }

  private readonly handleMouseDown = (event: MouseEvent) => {
    if (event.button !== 0) {
      return;
    }

    const handle = getHandle(event);
    const pos = handle ? readHandlePosition(handle) : null;

    if (pos === null) {
      return;
    }

    event.preventDefault();
    this.pressedHandle = { x: event.clientX, y: event.clientY };
    const { selection } = this.view.state;
    let nextSelection: BlockSelection;

    if (event.shiftKey && selection instanceof BlockSelection) {
      nextSelection = createHierarchicalBlockSelection(
        this.view.state.doc,
        selection.$anchorBlock.pos,
        pos,
      );
    } else if (selection instanceof BlockSelection && selectionContainsPosition(selection, pos)) {
      nextSelection = selection;
      this.pendingCollapsePos = pos;
    } else {
      nextSelection = createHierarchicalBlockSelection(this.view.state.doc, pos);
    }

    if (!nextSelection.eq(selection)) {
      this.view.dispatch(this.view.state.tr.setSelection(nextSelection));
    }

    this.view.focus();
  };

  private readonly handleMouseUp = (event: MouseEvent) => {
    if (event.button !== 0 || this.pendingCollapsePos === null) {
      return;
    }

    const pos = this.pendingCollapsePos;
    this.pendingCollapsePos = null;

    if (!this.view.dom.hasAttribute("data-leafdown-block-dragging")) {
      this.view.dispatch(
        this.view.state.tr.setSelection(createHierarchicalBlockSelection(this.view.state.doc, pos)),
      );
    }
  };

  private getDropBoundary(event: MouseEvent) {
    const block = this.getBlockAt(event.target);
    const node = block && this.targets.get(block.pos);
    if (!block || !node) return null;

    const { top, height } = block.element.getBoundingClientRect();
    return event.clientY >= top + height / 2 ? block.pos + node.nodeSize : block.pos;
  }

  private readonly handleDragMove = (event: MouseEvent) => {
    const press = this.pressedHandle;
    if (!press || (event.buttons & 1) === 0) return;
    if (
      !this.view.dom.hasAttribute("data-leafdown-block-dragging") &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) >= BLOCK_DRAG_THRESHOLD
    ) {
      this.pendingCollapsePos = null;
      this.view.dom.setAttribute("data-leafdown-block-dragging", "");
    }
  };

  private readonly handleDocumentMouseUp = (event: MouseEvent) => {
    if (!this.pressedHandle || event.button !== 0) return;
    this.pressedHandle = null;
    if (this.view.dom.hasAttribute("data-leafdown-block-dragging")) {
      const boundary = this.getDropBoundary(event);
      if (boundary !== null && canMoveSelectedBlocksToBoundary(this.view.state, boundary)) {
        moveSelectedBlocksToBoundary(this.view, boundary);
      }
    }
    this.cancelPendingDrag();
  };

  private readonly cancelPendingDrag = () => {
    this.pressedHandle = null;
    this.pendingCollapsePos = null;
    this.view.dom.removeAttribute("data-leafdown-block-dragging");
  };
}

export const createLeafdownBlockSelectionPlugin = (insertion: BlockInsertionOptions = {}) =>
  $prose(() => {
    let presentation: BlockSelectionView | null = null;
    let primaryModifierClick = false;
    return new Plugin({
      key: leafdownBlockSelectionPluginKey,
      state: {
        init: () => null,
        apply: (transaction, value) => {
          const next = transaction.getMeta(leafdownBlockSelectionPluginKey) as
            | typeof value
            | undefined;
          if (next !== undefined) return next;
          return typeof value === "object" && (transaction.docChanged || transaction.selectionSet)
            ? null
            : value;
        },
      },
      props: {
        attributes: (state): Record<string, string> =>
          getBlockMarqueePreview(state) ? { "data-leafdown-block-marquee-active": "" } : {},
        decorations: (state) => getSelectionDecorations(state),
        handleDOMEvents: {
          mousedown: (_view, event) => {
            primaryModifierClick = event.button === 0 && isPrimaryModifierEvent(event);
            return false;
          },
        },
        handleClickOn: (view, pos, node, nodePos, event, direct) => {
          if (!direct || !node.isTextblock || event.button !== 0 || !primaryModifierClick) {
            return false;
          }

          const parent = view.state.doc.resolve(nodePos).parent;
          if (parent.type.spec.tableRole) return false;

          // ProseMirror records the modifier on mousedown and selects on mouseup. Links need
          // their rendered target until click; entering their source here would replace it.
          if (!getRenderedLinkAtTarget(view, event.target)) {
            view.dispatch(
              view.state.tr
                .setSelection(TextSelection.near(view.state.doc.resolve(pos)))
                .setMeta("pointer", true),
            );
            view.focus();
          }
          return true;
        },
        handleKeyDown: (_view, event) => {
          if (
            (event.metaKey || event.ctrlKey) &&
            event.altKey &&
            !event.shiftKey &&
            event.key.toLowerCase() === "i"
          ) {
            return presentation?.openInsertionMenuFromKeyboard() ?? false;
          }
          return false;
        },
      },
      view: (view) => {
        presentation = new BlockSelectionView(view, insertion);
        return presentation;
      },
    });
  });
