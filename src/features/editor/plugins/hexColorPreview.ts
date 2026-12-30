import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, TextSelection, type Transaction } from "@milkdown/kit/prose/state";
import { AddMarkStep, RemoveMarkStep } from "@milkdown/kit/prose/transform";
import { DecorationSet, type Decoration, type EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";

import { isPrimaryModifierEvent, normalizeKeyboardKey } from "@/lib/input";

import { collectChangedRanges, type ChangedRange } from "../utils/changedRanges";
import { removeDecorationsWithin } from "../utils/codeBlockDecorations";
import { hexColorDecorations } from "../utils/hexColor";

export interface HexPreviewRequest {
  anchor: HTMLElement;
  hex: string;
  keyboard: boolean;
}

const key = new PluginKey<DecorationSet>("leafdownHexColor");
const DRAG_THRESHOLD = 4;
const SWATCH_TARGET = 19;
const UNDERLINE_ABOVE = 3;
const UNDERLINE_BELOW = 5;

const decorate = (doc: ProseMirrorNode, ranges: ChangedRange[], previous = DecorationSet.empty) => {
  const additions: Decoration[] = [];
  const visited = new Set<number>();
  let set = previous;
  for (const [from, to] of ranges) {
    doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isTextblock) return true;
      if (visited.has(pos)) return false;
      visited.add(pos);
      set = removeDecorationsWithin(set, pos, pos + node.nodeSize);
      node.forEach((child, offset) => {
        if (
          child.text &&
          (node.type.name === "code_block" ||
            child.marks.some((mark) => mark.type.name === "inlineCode"))
        ) {
          additions.push(...hexColorDecorations(child.text, pos + 1 + offset));
        }
      });
      return false;
    });
  }
  return set.add(doc, additions);
};

const updateColors = (tr: Transaction, value: DecorationSet) => {
  if (!tr.docChanged) return value;
  const ranges = collectChangedRanges(tr);
  tr.steps.forEach((step, index) => {
    if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) {
      const mapping = tr.mapping.slice(index + 1);
      ranges.push([mapping.map(step.from, -1), mapping.map(step.to, 1)]);
    }
  });
  return decorate(tr.doc, ranges, value.map(tr.mapping, tr.doc));
};

const usesSwatch = (anchor: HTMLElement) =>
  !anchor.closest("pre") && !!anchor.closest('[data-hex-preview="mixed"]');

const indicatorAt = (event: PointerEvent) => {
  const anchor =
    event.target instanceof Element ? event.target.closest<HTMLElement>(".leafdown-hex") : null;
  if (!anchor) return null;
  const rect = anchor.getBoundingClientRect();
  const { clientX: x, clientY: y } = event;
  if (usesSwatch(anchor))
    return x >= rect.left &&
      x <= rect.left + SWATCH_TARGET &&
      Math.abs(y - (rect.top + rect.bottom) / 2) <= SWATCH_TARGET / 2
      ? anchor
      : null;
  return x >= rect.left &&
    x <= rect.right &&
    y >= rect.bottom - UNDERLINE_ABOVE &&
    y <= rect.bottom + UNDERLINE_BELOW
    ? anchor
    : null;
};

const anchorAtCaret = (view: EditorView) => {
  const { selection } = view.state;
  if (!selection.empty) return null;
  for (const side of [1, -1]) {
    const { node } = view.domAtPos(selection.from, side);
    const anchor = node.parentElement?.closest<HTMLElement>(".leafdown-hex");
    if (anchor) return anchor;
  }
  return null;
};

export const createHexColorPreviewPlugin = (
  onPreview?: (request: HexPreviewRequest | null) => void,
) => {
  const open = (anchor: HTMLElement, keyboard: boolean) => {
    if (anchor.dataset.hex) onPreview?.({ anchor, hex: anchor.dataset.hex, keyboard });
  };
  return $prose(() => {
    let gesture: AbortController | undefined;
    let selecting = false;
    return new Plugin<DecorationSet>({
      key,
      state: {
        init: (_, state) => decorate(state.doc, [[0, state.doc.content.size]]),
        apply: updateColors,
      },
      props: {
        decorations: (state) => key.getState(state),
        handleKeyDown(view, event) {
          if (
            !onPreview ||
            !isPrimaryModifierEvent(event) ||
            !event.altKey ||
            normalizeKeyboardKey(event.key) !== "p"
          )
            return false;
          const anchor = anchorAtCaret(view);
          if (!anchor) return false;
          open(anchor, true);
          return true;
        },
        handleDOMEvents: {
          pointerdown(view, event) {
            if (
              !onPreview ||
              event.button !== 0 ||
              event.shiftKey ||
              event.ctrlKey ||
              event.altKey ||
              event.metaKey ||
              !event.isPrimary
            )
              return false;
            const anchor = indicatorAt(event);
            if (!anchor) return false;
            event.preventDefault();
            gesture?.abort();
            const controller = new AbortController();
            gesture = controller;
            const options = { signal: controller.signal, capture: true };
            const doc = view.dom.ownerDocument;
            const rect = anchor.getBoundingClientRect();
            let start = usesSwatch(anchor)
              ? view.posAtDOM(anchor, 0)
              : view.posAtCoords({
                  left: event.clientX,
                  top: (rect.top + rect.bottom) / 2,
                })?.pos;
            let dragged = false;
            const move = (next: PointerEvent) => {
              if (next.pointerId !== event.pointerId) return;
              dragged ||=
                Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) >
                DRAG_THRESHOLD;
              if (!dragged || start === undefined || start > view.state.doc.content.size) return;
              const overSwatch = usesSwatch(anchor) && anchor === indicatorAt(next);
              const end = overSwatch
                ? start
                : view.posAtCoords({ left: next.clientX, top: next.clientY })?.pos;
              if (end === undefined) return;
              const { doc: current, tr } = view.state;
              selecting = true;
              try {
                view.dispatch(
                  tr.setSelection(
                    TextSelection.between(current.resolve(start), current.resolve(end)),
                  ),
                );
                view.focus();
                // Revealing inline source can insert delimiters and remap the drag anchor.
                start = view.state.selection.anchor;
              } finally {
                selecting = false;
              }
            };
            doc.addEventListener("pointermove", move, options);
            doc.addEventListener("pointercancel", () => controller.abort(), options);
            doc.addEventListener(
              "pointerup",
              (next) => {
                if (next.pointerId !== event.pointerId) return;
                controller.abort();
                move(next);
                if (!dragged && anchor === indicatorAt(next)) open(anchor, false);
              },
              options,
            );
            return true;
          },
        },
      },
      view: () => ({
        update(view, previous) {
          if (previous.doc !== view.state.doc || !view.state.selection.eq(previous.selection))
            onPreview?.(null);
          if (!selecting && previous.doc !== view.state.doc) gesture?.abort();
        },
        destroy() {
          gesture?.abort();
        },
      }),
    });
  });
};
