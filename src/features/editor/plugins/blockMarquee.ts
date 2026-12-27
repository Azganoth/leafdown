import { GapCursor } from "@milkdown/kit/prose/gapcursor";
import { Selection, TextSelection, type EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

import { findScrollingAncestor } from "../utils/scrollingAncestor";
import {
  getBlockMarqueePreview,
  leafdownBlockSelectionPluginKey,
  type BlockMarqueeState,
} from "./blockMarqueeState";
import {
  BlockSelection,
  createHierarchicalBlockSelection,
  getSelectableBlockIndexes,
  getSelectableBlockTargets,
  getSelectedBlockTargets,
  type SelectableBlockTarget,
} from "./blockSelection";
import {
  getBlockSelectionEditingBookmark,
  isStructuralBlockSelection,
} from "./blockSelectionKeyboard";
import { dropChosenSearchMatch } from "./search";

interface Point {
  x: number;
  y: number;
}

export interface MeasuredBlock extends SelectableBlockTarget {
  element: Element;
  rect: DOMRect;
}

const DRAG_THRESHOLD = 5;
const SCROLL_EDGE = 48;
const MAX_SCROLL_STEP = 18;

export type BlockMarqueeClick = "clearSelection" | "moveCaret";

interface BlockMarqueePress {
  pointerId: number;
  target: Element;
  origin: Point;
  start: Point;
  pointer: Point;
  scroller: Element | null;
  doc: EditorState["doc"];
  selection: Selection;
  click: BlockMarqueeClick;
  active: boolean;
}

const getBounds = (origin: Point, pointer: Point) => {
  const left = Math.min(origin.x, pointer.x);
  const top = Math.min(origin.y, pointer.y);
  return {
    left,
    right: Math.max(origin.x, pointer.x, left + 1),
    top,
    bottom: Math.max(origin.y, pointer.y, top + 1),
  };
};

const getFirstRenderedDescendantTop = (view: EditorView, { pos, node }: MeasuredBlock) => {
  const { doc } = view.state;
  const targets = getSelectableBlockTargets(doc);
  const ownerIndex = getSelectableBlockIndexes(doc).get(pos)!;
  const end = pos + node.nodeSize;
  for (let index = ownerIndex + 1; index < targets.length && targets[index].pos < end; index += 1) {
    const element = view.nodeDOM(targets[index].pos);
    if (element instanceof Element && element.getClientRects().length > 0) {
      return element.getBoundingClientRect().top;
    }
  }
  return Infinity;
};

const getMarqueeSelection = (
  view: EditorView,
  bounds: ReturnType<typeof getBounds>,
  blocks: MeasuredBlock[],
  backward: boolean,
) => {
  const { doc } = view.state;
  const hits = blocks.filter(
    ({ rect }) =>
      rect.left < bounds.right &&
      rect.right > bounds.left &&
      rect.top < bounds.bottom &&
      rect.top + Math.max(rect.height, 1) > bounds.top,
  );
  const first = hits.find((block, index) => {
    const { pos, node } = block;
    const next = hits[index + 1];
    if (!next || next.pos >= pos + node.nodeSize) return true;

    // A container's own leading area selects it in full. A drag that starts beside its
    // descendants can reach their rows from the root gutter.
    return bounds.top < getFirstRenderedDescendantTop(view, block);
  });
  const last = hits.at(-1);
  if (!first || !last) return null;

  // A range reaching into a later owner must use the owner's full slice if it selects the owner.
  const range = createHierarchicalBlockSelection(doc, first.pos, last.pos);
  const end = getSelectedBlockTargets(range).at(-1)?.pos ?? last.pos;
  return backward
    ? createHierarchicalBlockSelection(doc, end, first.pos)
    : end === last.pos
      ? range
      : createHierarchicalBlockSelection(doc, first.pos, end);
};

export class BlockMarquee {
  private readonly view: EditorView;
  private readonly rectangle: HTMLDivElement;
  private readonly window: Window;
  private press: BlockMarqueePress | null = null;
  private listeners: AbortController | null = null;
  private frame: number | null = null;

  constructor(
    view: EditorView,
    overlay: HTMLElement,
    private readonly getClickBehavior: (
      target: Element,
      x: number,
      y: number,
    ) => BlockMarqueeClick | null,
    private readonly measureBlocks: (top: number, bottom: number) => MeasuredBlock[],
    private readonly onActivate: () => void,
  ) {
    this.view = view;
    const doc = view.dom.ownerDocument;
    this.window = doc.defaultView!;
    this.rectangle = doc.createElement("div");
    this.rectangle.className = "leafdown-block-marquee";
    this.rectangle.setAttribute("aria-hidden", "true");
    this.rectangle.hidden = true;
    overlay.prepend(this.rectangle);
    doc.addEventListener("pointerdown", this.handlePointerDown, true);
  }

  get element() {
    return this.rectangle;
  }

  update() {
    const { press, view } = this;
    if (
      press &&
      (view.state.doc !== press.doc ||
        !view.state.selection.eq(press.selection) ||
        (press.active && !getBlockMarqueePreview(view.state)))
    ) {
      this.reset();
    }
  }

  destroy() {
    this.view.dom.ownerDocument.removeEventListener("pointerdown", this.handlePointerDown, true);
    this.reset();
  }

  private readonly handlePointerDown = (event: PointerEvent) => {
    const { target, clientX: x, clientY: y, pointerId } = event;
    if (
      this.press ||
      !(target instanceof Element) ||
      event.defaultPrevented ||
      event.pointerType !== "mouse" ||
      !event.isPrimary ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }

    const click = this.getClickBehavior(target, x, y);
    if (!click) return;

    event.preventDefault();
    const { view } = this;
    const { left, top } = view.dom.getBoundingClientRect();
    const scroller = findScrollingAncestor(view.dom);
    this.press = {
      pointerId,
      target,
      origin: { x: x - left, y: y - top },
      start: { x, y },
      pointer: { x, y },
      doc: view.state.doc,
      selection: view.state.selection,
      click,
      scroller,
      active: false,
    };

    this.listeners = new AbortController();
    const options = { capture: true, signal: this.listeners.signal };
    const doc = view.dom.ownerDocument;
    doc.addEventListener("pointermove", this.handlePointerMove, options);
    doc.addEventListener("pointerup", this.handlePointerUp, options);
    doc.addEventListener("pointercancel", this.handleLostPointer, options);
    doc.addEventListener("lostpointercapture", this.handleLostPointer, options);
    doc.addEventListener("keydown", this.handleKeyDown, options);
    doc.addEventListener("scroll", this.schedule, options);
    this.window.addEventListener("resize", this.schedule, options);
    this.window.addEventListener("blur", this.cancel, options);
    if (event.isTrusted) view.dom.setPointerCapture?.(pointerId);
  };

  private readonly handlePointerMove = (event: PointerEvent) => {
    const { press } = this;
    if (!press || event.pointerId !== press.pointerId) return;
    if ((event.buttons & 1) === 0) return this.cancel();

    press.pointer = { x: event.clientX, y: event.clientY };
    if (!press.active) {
      const distance = Math.hypot(press.pointer.x - press.start.x, press.pointer.y - press.start.y);
      if (distance < DRAG_THRESHOLD) return;
      press.active = true;
      this.onActivate();
      this.render(press);
    }
    this.schedule();
  };

  private readonly handlePointerUp = (event: PointerEvent) => {
    const { press, view } = this;
    if (!press || event.pointerId !== press.pointerId || event.button !== 0) return;
    press.pointer = { x: event.clientX, y: event.clientY };
    const selection = press.active ? this.measure(press).selection : null;
    this.reset();

    if (!press.active) {
      if (isStructuralBlockSelection(view.state)) {
        this.clearSelectionOnClick(press);
      } else if (press.click === "moveCaret") {
        this.replayBackgroundClick(press);
      }
      return;
    }
    if (!selection) {
      this.setPreview(null);
      return;
    }
    dropChosenSearchMatch(view);
    view.focus();
    view.dispatch(
      view.state.tr.setSelection(selection).setMeta(leafdownBlockSelectionPluginKey, "released"),
    );
  };

  private clearSelectionOnClick({ click, start }: BlockMarqueePress) {
    const { view } = this;
    dropChosenSearchMatch(view);
    const { selection, doc } = view.state;
    const hit = click === "moveCaret" ? view.posAtCoords({ left: start.x, top: start.y }) : null;
    const remembered = getBlockSelectionEditingBookmark(view.state)?.resolve(doc);
    const head = selection instanceof BlockSelection ? selection.$headBlock.pos + 1 : 0;
    const $near = doc.resolve(
      hit?.pos ?? (remembered instanceof TextSelection ? remembered.head : head),
    );
    const caret =
      Selection.findFrom($near, 1, true) ??
      Selection.findFrom($near, -1, true) ??
      new GapCursor(doc.resolve(0));
    view.dispatch(view.state.tr.setSelection(caret).setMeta("pointer", true));
    view.focus();
  }

  // Canceling pointerdown suppresses compatibility mouse events. Forward a plain click through
  // the editor's mouse hooks and supply the caret placement for the synthetic event.
  private replayBackgroundClick({ target, start }: BlockMarqueePress) {
    if (!target.isConnected) return;
    const { view } = this;
    const previous = view.state.selection;
    const mouse = {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: start.x,
      clientY: start.y,
    };
    if (target.dispatchEvent(new MouseEvent("mousedown", { ...mouse, buttons: 1 }))) {
      if (view.state.selection.eq(previous)) {
        const hit = view.posAtCoords({ left: start.x, top: start.y });
        if (hit) {
          const caret = TextSelection.near(view.state.doc.resolve(hit.pos));
          view.dispatch(view.state.tr.setSelection(caret).setMeta("pointer", true));
        }
      }
      view.focus();
    }
    (target.isConnected ? target : view.dom).dispatchEvent(new MouseEvent("mouseup", mouse));
  }

  private readonly handleLostPointer = (event: PointerEvent) => {
    if (event.pointerId === this.press?.pointerId) this.cancel();
  };

  private readonly handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" && !this.press?.active) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") this.cancel();
  };

  private readonly cancel = () => {
    const { press } = this;
    this.reset();
    if (press?.active) this.setPreview(null);
  };

  private reset() {
    const { press, frame } = this;
    this.press = null;
    this.frame = null;
    this.listeners?.abort();
    this.listeners = null;
    if (frame !== null) this.window.cancelAnimationFrame(frame);
    if (press && this.view.dom.hasPointerCapture?.(press.pointerId)) {
      this.view.dom.releasePointerCapture(press.pointerId);
    }
    this.rectangle.hidden = true;
  }

  private readonly schedule = () => {
    if (!this.press?.active || this.frame !== null) return;
    this.frame = this.window.requestAnimationFrame(() => {
      this.frame = null;
      const { press } = this;
      if (!press?.active) return;
      const scroller = press.scroller ?? this.view.dom.ownerDocument.scrollingElement;
      const { top, bottom } = this.viewport(press);
      const edge = Math.min(SCROLL_EDGE, (bottom - top) / 2);
      const fromTop = press.pointer.y - top;
      const fromBottom = bottom - press.pointer.y;
      const direction = fromTop < fromBottom ? -1 : 1;
      const distance = Math.min(fromTop, fromBottom);
      const before = scroller?.scrollTop;
      if (scroller && edge > 0 && distance < edge) {
        const speed = Math.ceil(MAX_SCROLL_STEP * Math.min(1, (edge - distance) / edge));
        scroller.scrollTop += direction * speed;
      }
      this.render(press);
      if (scroller?.scrollTop !== before) this.schedule();
    });
  };

  private viewport(press: BlockMarqueePress) {
    const rect = press.scroller?.getBoundingClientRect();
    return {
      left: Math.max(0, rect?.left ?? 0),
      right: Math.min(this.window.innerWidth, rect?.right ?? Infinity),
      top: Math.max(0, rect?.top ?? 0),
      bottom: Math.min(this.window.innerHeight, rect?.bottom ?? Infinity),
    };
  }

  private measure(press: BlockMarqueePress) {
    const { left, top } = this.view.dom.getBoundingClientRect();
    const viewport = this.viewport(press);
    const origin = { x: left + press.origin.x, y: top + press.origin.y };
    const pointer = {
      x: Math.min(viewport.right, Math.max(viewport.left, press.pointer.x)),
      y: Math.min(viewport.bottom, Math.max(viewport.top, press.pointer.y)),
    };
    const bounds = getBounds(origin, pointer);
    return {
      bounds,
      selection: getMarqueeSelection(
        this.view,
        bounds,
        this.measureBlocks(bounds.top, bounds.bottom),
        pointer.y < origin.y,
      ),
    };
  }

  private render(press: BlockMarqueePress) {
    const { bounds, selection } = this.measure(press);
    const { style } = this.rectangle;
    style.left = `${String(bounds.left)}px`;
    style.top = `${String(bounds.top)}px`;
    style.width = `${String(bounds.right - bounds.left)}px`;
    style.height = `${String(bounds.bottom - bounds.top)}px`;
    this.rectangle.hidden = false;

    const previous = getBlockMarqueePreview(this.view.state);
    if (
      previous &&
      (selection === null
        ? previous.selection === null
        : previous.selection && selection.eq(previous.selection))
    )
      return;
    this.setPreview({ selection });
  }

  private setPreview(value: BlockMarqueeState) {
    this.view.dispatch(this.view.state.tr.setMeta(leafdownBlockSelectionPluginKey, value));
  }
}
