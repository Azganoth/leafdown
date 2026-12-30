// @vitest-environment happy-dom

import { NodeSelection, TextSelection } from "@milkdown/kit/prose/state";
import { CellSelection } from "@milkdown/kit/prose/tables";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";

import { createLocalization, localizer, PSEUDO_LOCALE } from "@/lib/i18n";
import {
  dispatchDOMEvent,
  dispatchMouseEvent,
  dispatchMouseDown,
  dispatchMouseUp,
  dispatchKeyDown,
  stubElementsFromPoint,
} from "@/test/utils/events";
import { setupMilkdownEditorMount, type MountedMilkdownEditor } from "@/test/utils/milkdown";
import { withWindowsUserAgent } from "@/test/utils/platform";
import { selectTableCellRange, setTextSelection } from "@/test/utils/prosemirror";
import { waitFor } from "@/test/utils/react";

import {
  BlockSelection,
  createHierarchicalBlockSelection,
  getSelectableBlockTargets,
  getSelectedBlockTargets,
} from "./blockSelection";
import type { BlockInsertionRequest } from "./blockSelectionInteraction";
import { getSearchState, setSearchUpdate } from "./search";

const mountEditor = setupMilkdownEditorMount();

const getHandles = () => [
  ...document.querySelectorAll<HTMLButtonElement>("[data-leafdown-block-handle]"),
];

const getHandle = (pos: number) => {
  const handle = document.querySelector<HTMLButtonElement>(
    `[data-leafdown-block-handle][data-leafdown-block-pos="${String(pos)}"]`,
  );

  if (!handle) throw new Error(`Expected a block handle at ${String(pos)}.`);
  return handle;
};

const settleAnimationFrame = () =>
  new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });

const createRect = (left: number, top: number, height = 28, width = 200): DOMRect => ({
  bottom: top + height,
  height,
  left,
  right: left + width,
  top,
  width,
  x: left,
  y: top,
  toJSON: () => ({}),
});

const layOutParagraphGutters = async (mounted: MountedMilkdownEditor) => {
  const paragraphs = getSelectableBlockTargets(mounted.view.state.doc).filter(
    ({ node }) => node.type.name === "paragraph",
  );
  paragraphs.forEach(({ pos }, index) => {
    const node = mounted.view.nodeDOM(pos);
    const gutter = getHandle(pos).parentElement;
    if (!(node instanceof Element) || !gutter) throw new Error("Expected paragraph gutter.");
    const top = index === 0 ? 40 : 88;
    vi.spyOn(node, "getBoundingClientRect").mockReturnValue(createRect(100, top));
    vi.spyOn(gutter, "getBoundingClientRect").mockReturnValue(createRect(50, top, 28, 52));
    vi.spyOn(gutter.firstElementChild!, "getBoundingClientRect").mockReturnValue(
      createRect(50, top, 28, 12),
    );
  });
  dispatchDOMEvent(window, "resize");
  await settleAnimationFrame();
  return {
    button: document.querySelector<HTMLButtonElement>("[data-leafdown-block-insert]")!,
    indicator: document.querySelector<HTMLElement>(".leafdown-block-insertion-indicator")!,
    paragraphs,
  };
};

const layOutMarqueeBlocks = async (mounted: MountedMilkdownEditor, rects: DOMRect[]) => {
  const { view } = mounted;
  const blocks = getSelectableBlockTargets(view.state.doc);
  view.dom.style.paddingLeft = "100px";
  vi.spyOn(view.dom, "getBoundingClientRect").mockReturnValue(createRect(0, 0, 480, 360));
  blocks.forEach(({ pos }, index) => {
    const element = view.nodeDOM(pos);
    const gutter = getHandle(pos).parentElement;
    if (!(element instanceof Element) || !gutter) throw new Error("Expected rendered block.");
    const rect = rects[index];
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(rect);
    vi.spyOn(gutter, "getBoundingClientRect").mockReturnValue(
      createRect(rect.left - 40, rect.top, rect.height, 40),
    );
  });
  dispatchDOMEvent(window, "resize");
  await settleAnimationFrame();
  return {
    blocks,
    rectangle: document.querySelector<HTMLElement>(".leafdown-block-marquee")!,
    highlighted: () =>
      blocks
        .filter(({ pos }) =>
          (view.nodeDOM(pos) as Element).classList.contains("leafdown-selected-block"),
        )
        .map(({ pos }) => pos),
  };
};

const marqueePointer = (
  target: EventTarget,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  clientX: number,
  clientY: number,
  pointerType = "mouse",
) => {
  const event = new PointerEvent(type, {
    pointerType,
    pointerId: 1,
    isPrimary: true,
    button: 0,
    buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
  target.dispatchEvent(event);
  return event;
};

describe("block selection interaction", () => {
  it("previews only intersected blocks, shrinks, and commits a reversed range on release", async () => {
    const onContextPopupRequested = vi.fn();
    const onContentChanged = vi.fn();
    const markdown = "First\n\nSecond\n\nThird\n";
    const mounted = await mountEditor(markdown, { onContextPopupRequested, onContentChanged });
    const { view } = mounted;
    const { blocks, rectangle, highlighted } = await layOutMarqueeBlocks(
      mounted,
      [40, 88, 136].map((top) => createRect(100, top)),
    );
    const [first, second, third] = blocks.map(({ pos }) => pos);
    const previous = view.state.selection;

    expect(marqueePointer(view.dom, "pointerdown", 60, 100).defaultPrevented).toBe(true);
    expect(rectangle.hidden).toBe(true);
    marqueePointer(view.dom, "pointermove", 104, 140);
    expect(rectangle.hidden).toBe(false);
    expect(rectangle.style.width).toBe("44px");
    expect(highlighted()).toEqual([second, third]);
    expect(view.state.selection.eq(previous)).toBe(true);

    marqueePointer(view.dom, "pointermove", 104, 136);
    await settleAnimationFrame();
    expect(highlighted()).toEqual([second]);
    marqueePointer(view.dom, "pointermove", 100, 45);
    await settleAnimationFrame();
    expect(highlighted()).toEqual([]);
    marqueePointer(view.dom, "pointermove", 106, 45);
    await settleAnimationFrame();
    expect(highlighted()).toEqual([first, second]);
    expect(onContextPopupRequested).not.toHaveBeenCalled();

    marqueePointer(view.dom, "pointerup", 106, 45);
    expect(rectangle.hidden).toBe(true);
    expect(view.state.selection.toJSON()).toMatchObject({ anchor: second, head: first });
    expect(view.hasFocus()).toBe(true);
    expect(onContextPopupRequested).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ selectionKind: "block", source: "pointer" }),
    );
    expect(mounted.getMarkdown()).toBe(markdown);
    expect(onContentChanged).not.toHaveBeenCalled();
  });

  it("selects a block with a horizontal drag without sending Delete to the prior selection", async () => {
    const onContextPopupRequested = vi.fn();
    const markdown = "First\n\nSecond\n";
    const mounted = await mountEditor(markdown, { onContextPopupRequested });
    const { view } = mounted;
    const { blocks, rectangle, highlighted } = await layOutMarqueeBlocks(mounted, [
      createRect(100, 40),
      createRect(100, 88),
    ]);
    const [first, second] = blocks.map(({ pos }) => pos);
    dispatchMouseDown(getHandle(first), { button: 0 });
    dispatchMouseUp(getHandle(first), { button: 0 });
    await settleAnimationFrame();
    onContextPopupRequested.mockClear();

    marqueePointer(view.dom, "pointerdown", 60, 104);
    marqueePointer(view.dom, "pointermove", 106, 104);
    expect(highlighted()).toEqual([second]);
    expect(rectangle.style.height).toBe("1px");
    expect(dispatchKeyDown(view.dom, "Delete", { keyCode: 46 }).defaultPrevented).toBe(true);
    expect(mounted.getMarkdown()).toBe(markdown);
    expect(highlighted()).toEqual([second]);

    marqueePointer(view.dom, "pointerup", 106, 104);
    expect(view.state.selection.toJSON()).toMatchObject({ anchor: second, head: second });
    expect(onContextPopupRequested).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ selectionKind: "block", source: "pointer" }),
    );
  });

  it("starts from either side of the page inside the document viewport", async () => {
    let popupOpen = false;
    const onContextPopupRequested = vi.fn(() => (popupOpen = true));
    const onContextPopupClosed = vi.fn(() => (popupOpen = false));
    const onContentChanged = vi.fn();
    const mounted = await mountEditor("First\n\nSecond\n", {
      onContextPopupRequested,
      onContextPopupClosed,
      getContextPopupOpen: () => popupOpen,
      onContentChanged,
    });
    const { view, root } = mounted;
    root.style.overflowY = "auto";
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(createRect(0, 0, 480, 480));
    vi.spyOn(root, "clientWidth", "get").mockReturnValue(460);
    vi.spyOn(root, "clientHeight", "get").mockReturnValue(480);
    const { blocks, highlighted } = await layOutMarqueeBlocks(mounted, [
      createRect(100, 40),
      createRect(100, 88),
    ]);
    vi.mocked(view.dom.getBoundingClientRect).mockReturnValue(createRect(35, 0, 480, 325));
    const [first, second] = blocks.map(({ pos }) => pos);

    expect(marqueePointer(root, "pointerdown", 475, 45).defaultPrevented).toBe(false);
    for (const startX of [20, 420]) {
      expect(marqueePointer(root, "pointerdown", startX, 45).defaultPrevented).toBe(true);
      marqueePointer(view.dom, "pointermove", 185, 95);
      expect(highlighted()).toEqual([first, second]);
      marqueePointer(view.dom, "pointerup", 185, 95);
      expect(view.state.selection.toJSON()).toMatchObject({ anchor: first, head: second });

      marqueePointer(root, "pointerdown", startX, 45);
      expect(highlighted()).toEqual([first, second]);
      marqueePointer(root, "pointerup", startX, 45);
      expect(view.state.selection.empty).toBe(true);
      expect(highlighted()).toEqual([]);
      expect(popupOpen).toBe(false);
    }
    expect(onContextPopupRequested).toHaveBeenCalledTimes(2);
    expect(onContextPopupClosed).toHaveBeenCalledTimes(2);
    expect(onContentChanged).not.toHaveBeenCalled();
  });

  it("clears an atomic block selection without adding an editable paragraph", async () => {
    const markdown = "---\n";
    const mounted = await mountEditor(markdown);
    const { view } = mounted;
    const { blocks, highlighted } = await layOutMarqueeBlocks(mounted, [createRect(100, 40)]);
    const [block] = blocks;
    view.dispatch(
      view.state.tr.setSelection(createHierarchicalBlockSelection(view.state.doc, block.pos)),
    );

    marqueePointer(view.dom, "pointerdown", 60, 45);
    marqueePointer(view.dom, "pointerup", 60, 45);

    expect(view.state.selection.empty).toBe(true);
    expect(highlighted()).toEqual([]);
    expect(view.state.doc.childCount).toBe(1);
    expect(mounted.getMarkdown()).toBe(markdown);
  });

  it("places the caret on a gap click and selects a whole block on a straight drag from it", async () => {
    const mounted = await mountEditor("First\n\n**Second**\n");
    const { view } = mounted;
    const { blocks, highlighted, rectangle } = await layOutMarqueeBlocks(mounted, [
      createRect(100, 40),
      createRect(100, 88),
    ]);
    const [first, second] = blocks.map(({ pos }) => pos);
    vi.spyOn(view, "posAtCoords").mockReturnValue({ pos: 4, inside: first, affinity: 0 });
    const chooseMatch = () =>
      view.dispatch(
        setSearchUpdate(view.state.tr, {
          change: { chosen: { from: second + 1, to: second + 4 } },
        }),
      );

    chooseMatch();
    expect(marqueePointer(view.dom, "pointerdown", 185, 78).defaultPrevented).toBe(true);
    marqueePointer(view.dom, "pointerup", 185, 78);
    expect(rectangle.hidden).toBe(true);
    expect(view.state.selection).toBeInstanceOf(TextSelection);
    expect(view.state.selection.anchor).toBe(4);
    expect(view.hasFocus()).toBe(true);
    expect(getSearchState(view.state).chosen).toBeNull();

    view.dom.blur();
    chooseMatch();
    marqueePointer(view.dom, "pointerdown", 185, 78);
    marqueePointer(view.dom, "pointermove", 185, 55);
    expect(rectangle.style.width).toBe("1px");
    expect(highlighted()).toEqual([first]);
    marqueePointer(view.dom, "pointerup", 185, 55);
    expect(view.state.selection.toJSON()).toMatchObject({ anchor: first, head: first });
    expect(getSearchState(view.state).chosen).toBeNull();
  });

  it("clears selected blocks below the document before an ordinary click appends a paragraph", async () => {
    const markdown = "Last block\n";
    const onContentChanged = vi.fn();
    const mounted = await mountEditor(markdown, { onContentChanged });
    const { view } = mounted;
    const { highlighted } = await layOutMarqueeBlocks(mounted, [createRect(100, 40)]);
    vi.spyOn(view, "posAtCoords").mockReturnValue({ pos: 4, inside: 0, affinity: 0 });

    expect(marqueePointer(view.dom, "pointerdown", 185, 145).defaultPrevented).toBe(true);
    marqueePointer(view.dom, "pointermove", 185, 55);
    expect(highlighted()).toEqual([0]);
    marqueePointer(view.dom, "pointerup", 185, 55);
    expect(mounted.getMarkdown()).toBe(markdown);
    expect(onContentChanged).not.toHaveBeenCalled();

    marqueePointer(view.dom, "pointerdown", 185, 145);
    expect(view.state.doc.childCount).toBe(1);
    marqueePointer(view.dom, "pointerup", 185, 145);
    expect(view.state.selection.empty).toBe(true);
    expect(highlighted()).toEqual([]);
    expect(view.state.doc.childCount).toBe(1);
    expect(onContentChanged).not.toHaveBeenCalled();

    marqueePointer(view.dom, "pointerdown", 185, 145);
    marqueePointer(view.dom, "pointerup", 185, 145);
    expect(view.state.doc.childCount).toBe(2);
    expect(view.state.doc.lastChild?.type.name).toBe("paragraph");
    expect(view.state.doc.lastChild?.content.size).toBe(0);
    expect(view.state.selection.from).toBe(view.state.doc.content.size - 1);
    expect(view.hasFocus()).toBe(true);
    expect(onContentChanged).toHaveBeenCalledOnce();
  });

  it.each(["Escape", "pointercancel", "empty release"])(
    "keeps the previous structural selection after %s",
    async (cancel) => {
      let popupOpen = false;
      const onContextPopupRequested = vi.fn(() => (popupOpen = true));
      const onContextPopupClosed = vi.fn(() => (popupOpen = false));
      const mounted = await mountEditor("First\n\nSecond\n", {
        onContextPopupRequested,
        onContextPopupClosed,
        getContextPopupOpen: () => popupOpen,
      });
      const { view } = mounted;
      const { blocks, rectangle, highlighted } = await layOutMarqueeBlocks(mounted, [
        createRect(100, 40),
        createRect(100, 88),
      ]);
      const [first, second] = blocks.map(({ pos }) => pos);
      const previous = createHierarchicalBlockSelection(view.state.doc, second);
      view.dispatch(view.state.tr.setSelection(previous));
      view.focus();
      onContextPopupRequested.mockClear();

      marqueePointer(view.dom, "pointerdown", 60, 48);
      marqueePointer(view.dom, "pointermove", 110, 62);
      expect(highlighted()).toEqual([first]);
      expect(onContextPopupClosed).toHaveBeenCalledOnce();
      if (cancel === "Escape") {
        dispatchKeyDown(view.dom, "Escape");
      } else if (cancel === "pointercancel") {
        marqueePointer(view.dom, "pointercancel", 110, 62);
      }
      marqueePointer(view.dom, "pointerup", 96, 62);

      expect(rectangle.hidden).toBe(true);
      expect(view.state.selection.eq(previous)).toBe(true);
      expect(highlighted()).toEqual([second]);
      expect(onContextPopupRequested).not.toHaveBeenCalled();
    },
  );

  it("selects nested blocks independently and treats selected owners and atomic blocks as units", async () => {
    const mounted = await mountEditor(
      "- Parent\n  - Child A\n  - Child B\n\n> Quote A\n>\n> Quote B\n\n" +
        "| A | B |\n| --- | --- |\n| C | D |\n\n```\ncode\n```\n\n![Image](image.png)\n",
    );
    const { view } = mounted;
    const { blocks, highlighted } = await layOutMarqueeBlocks(mounted, [
      createRect(112, 40, 88),
      createRect(144, 72),
      createRect(144, 100),
      createRect(100, 150, 72),
      createRect(128, 154),
      createRect(128, 190),
      createRect(100, 240, 60),
      createRect(100, 324, 40),
      createRect(100, 388, 52),
    ]);
    const [parent, childA, childB, quote, quoteA, quoteB, table, code, image] = blocks.map(
      ({ pos }) => pos,
    );

    marqueePointer(view.dom, "pointerdown", 60, 78);
    marqueePointer(view.dom, "pointermove", 150, 106);
    expect(highlighted()).toEqual([childA, childB]);
    marqueePointer(view.dom, "pointerup", 150, 106);
    expect(view.state.selection.toJSON()).toMatchObject({ anchor: childA, head: childB });

    marqueePointer(view.dom, "pointerdown", 60, 166);
    marqueePointer(view.dom, "pointermove", 152, 202);
    expect(highlighted()).toEqual([quoteA, quoteB]);
    marqueePointer(view.dom, "pointerup", 152, 202);
    expect(view.state.selection.toJSON()).toMatchObject({ anchor: quoteA, head: quoteB });

    marqueePointer(view.dom, "pointerdown", 60, 54);
    marqueePointer(view.dom, "pointermove", 152, 160);
    expect(highlighted()).toEqual([parent, quote]);
    marqueePointer(view.dom, "pointerup", 152, 160);
    expect(view.state.selection.toJSON()).toMatchObject({ anchor: parent, head: quote });
    expect(view.state.selection.content().content.lastChild?.textContent).toBe("Quote AQuote B");

    marqueePointer(view.dom, "pointerdown", 60, 255);
    marqueePointer(view.dom, "pointermove", 106, 395);
    expect(highlighted()).toEqual([table, code, image]);
    marqueePointer(view.dom, "pointerup", 106, 395);
    expect(view.state.selection.toJSON()).toMatchObject({ anchor: table, head: image });
  });

  it("leaves touch, text, table cells, and overlay controls to their existing handlers", async () => {
    const mounted = await mountEditor("First\n\n| A | B |\n| --- | --- |\n| C | D |\n");
    const { blocks, rectangle } = await layOutMarqueeBlocks(mounted, [
      createRect(100, 40),
      createRect(100, 88, 60),
    ]);
    const { view } = mounted;
    const text = view.nodeDOM(blocks[0].pos) as HTMLElement;
    const cell = view.dom.querySelector("td")!;
    const insert = document.querySelector("[data-leafdown-block-insert]")!;
    for (const [target, x, y, pointerType] of [
      [view.dom, 60, 50, "touch"],
      [text, 110, 50, "mouse"],
      [cell, 110, 100, "mouse"],
      [getHandle(blocks[0].pos), 90, 50, "mouse"],
      [insert, 72, 50, "mouse"],
    ] as const) {
      expect(marqueePointer(target, "pointerdown", x, y, pointerType).defaultPrevented).toBe(false);
      marqueePointer(view.dom, "pointermove", 110, 110, pointerType);
      expect(rectangle.hidden).toBe(true);
    }
  });

  it.each([
    ["Paragraph text\n", true],
    ["# Heading text\n", true],
    ["Paragraph text\n", false],
  ] as const)(
    "keeps Ctrl-click in ordinary text out of node selection: %s, modifier held on release: %s",
    async (markdown, ctrlOnRelease) => {
      await withWindowsUserAgent(async () => {
        const mounted = await mountEditor(markdown);
        const target = mounted.view.nodeDOM(0) as HTMLElement;
        vi.spyOn(mounted.view, "posAtCoords").mockReturnValue({ pos: 3, inside: 0, affinity: 0 });

        dispatchMouseDown(target, { ctrl: true, clientX: 10, clientY: 10 });
        const release = dispatchMouseUp(target, { ctrl: ctrlOnRelease, clientX: 10, clientY: 10 });
        dispatchMouseEvent(target, "click", { ctrl: ctrlOnRelease, clientX: 10, clientY: 10 });

        expect(release.defaultPrevented).toBe(true);
        expect(mounted.view.state.selection).toBeInstanceOf(TextSelection);
        expect(mounted.view.state.selection.from).toBe(3);
        expect(mounted.view.hasFocus()).toBe(true);
        expect(mounted.view.dom.querySelector(".ProseMirror-selectednode")).toBeNull();
        expect(mounted.getMarkdown()).toBe(markdown);
      });
    },
  );

  it("preserves native atomic-node selection for Ctrl-click and plain click", async () => {
    await withWindowsUserAgent(async () => {
      const mounted = await mountEditor("---\n\nParagraph\n");
      const target = mounted.view.nodeDOM(0) as HTMLElement;
      vi.spyOn(mounted.view, "posAtCoords").mockReturnValue({ pos: 0, inside: 0, affinity: 0 });

      for (const ctrl of [false, true]) {
        mounted.view.dispatch(
          mounted.view.state.tr.setSelection(TextSelection.create(mounted.view.state.doc, 3)),
        );
        dispatchMouseDown(target, { ctrl, clientX: 10, clientY: 10 });
        dispatchMouseUp(target, { ctrl, clientX: 10, clientY: 10 });
        dispatchMouseEvent(target, "click", { ctrl, clientX: 10, clientY: 10 });
        assert.instanceOf(mounted.view.state.selection, NodeSelection);
        expect(mounted.view.state.selection.node.type.name).toBe("hr");
      }
    });
  });

  it("keeps one indicator position between adjacent sibling blocks", async () => {
    const onBlockInsertionRequested = vi.fn();
    const mounted = await mountEditor("First\n\nSecond\n", { onBlockInsertionRequested });
    const { button, indicator, paragraphs } = await layOutParagraphGutters(mounted);

    dispatchMouseEvent(document, "mousemove", { clientX: 76, clientY: 60 });
    expect(button.style.top).toBe("60px");
    expect(indicator.style.top).toBe("78px");
    dispatchMouseEvent(document, "mousemove", { clientX: 76, clientY: 78 });
    expect(button).not.toHaveAttribute("hidden");
    expect(button.style.top).toBe("78px");
    expect(indicator.style.top).toBe("78px");
    dispatchMouseEvent(document, "mousemove", { clientX: 76, clientY: 94 });
    expect(button.style.top).toBe("94px");
    expect(indicator.style.top).toBe("78px");
    dispatchMouseEvent(button, "click");
    expect(onBlockInsertionRequested).toHaveBeenCalledWith(
      expect.objectContaining({ boundary: paragraphs[0].pos + paragraphs[0].node.nodeSize }),
    );
  });

  it("leaves the insertion control to a menu covering its gutter until the menu is gone", async () => {
    const onBlockInsertionRequested = vi.fn();
    const mounted = await mountEditor("First\n\nSecond\n", { onBlockInsertionRequested });
    const { button, indicator, paragraphs } = await layOutParagraphGutters(mounted);
    const menu = document.createElement("div");
    document.body.append(menu);
    onTestFinished(() => menu.remove());
    let beneath: Element = mounted.view.dom.parentElement!;
    stubElementsFromPoint(() => [button, beneath, document.body]);

    dispatchMouseEvent(mounted.view.dom, "mousemove", { clientX: 76, clientY: 60 });
    expect(button).not.toHaveAttribute("hidden");

    beneath = menu;
    dispatchMouseEvent(button, "mouseover", { clientX: 76, clientY: 60 });
    expect(button).toHaveAttribute("hidden");
    expect(indicator).toHaveAttribute("hidden");

    dispatchMouseEvent(menu, "mousemove", { clientX: 76, clientY: 94 });
    expect(button).toHaveAttribute("hidden");
    expect(indicator).toHaveAttribute("hidden");

    beneath = mounted.view.dom;
    menu.remove();
    dispatchMouseEvent(mounted.view.dom, "mousemove", { clientX: 76, clientY: 94 });
    expect(button).not.toHaveAttribute("hidden");
    expect(button.style.top).toBe("94px");
    dispatchMouseEvent(button, "click");
    expect(onBlockInsertionRequested).toHaveBeenCalledOnce();
    expect(onBlockInsertionRequested).toHaveBeenCalledWith(
      expect.objectContaining({ boundary: paragraphs[1].pos }),
    );
  });

  it("tracks one insertion button across local depths and paints only the hovered boundary", async () => {
    const onBlockInsertionRequested = vi.fn((_request: BlockInsertionRequest) => {});
    const mounted = await mountEditor("- Parent\n  - First\n  - Second\n", {
      onBlockInsertionRequested,
    });
    const items = getSelectableBlockTargets(mounted.view.state.doc).filter(
      ({ node }) => node.type.name === "list_item",
    );
    items.forEach(({ pos }, index) => {
      const node = mounted.view.nodeDOM(pos);
      const gutter = getHandle(pos).parentElement;
      if (!(node instanceof Element) || !gutter) throw new Error("Expected local list gutter.");
      vi.spyOn(node, "getBoundingClientRect").mockReturnValue(
        createRect(100 + index * 24, 40 + index * 28, index === 0 ? 84 : 28),
      );
      vi.spyOn(gutter, "getBoundingClientRect").mockReturnValue(
        createRect(50 + index * 24, 40 + index * 28, index === 0 ? 84 : 28, 52),
      );
      vi.spyOn(gutter.firstElementChild!, "getBoundingClientRect").mockReturnValue(
        createRect(50 + index * 24, 40 + index * 28, index === 0 ? 84 : 28, 12),
      );
    });
    dispatchDOMEvent(window, "resize");
    await settleAnimationFrame();
    const button = document.querySelector<HTMLButtonElement>("[data-leafdown-block-insert]")!;
    const indicator = document.querySelector<HTMLElement>(".leafdown-block-insertion-indicator")!;

    dispatchMouseEvent(document, "mousemove", { clientX: 55, clientY: 72 });
    expect(button).toHaveAttribute("hidden");
    dispatchMouseEvent(document, "mousemove", { clientX: 95, clientY: 50 });
    expect(button).not.toHaveAttribute("hidden");
    expect(indicator).toHaveAttribute("hidden");
    dispatchMouseEvent(document, "mousemove", { clientX: 92, clientY: 90 });
    expect(button.style.top).toBe("90px");
    dispatchMouseEvent(button, "mousemove", { clientX: 92, clientY: 93 });
    expect(button.style.top).toBe("93px");
    expect(button.querySelector("svg path")).toHaveAttribute("d", "M12 5v14m-7-7h14");
    dispatchMouseEvent(button, "mouseenter");
    expect(indicator).not.toHaveAttribute("hidden");
    expect(indicator.style.top).toBe("96px");
    dispatchMouseEvent(button, "click");
    expect(onBlockInsertionRequested).toHaveBeenCalledWith(
      expect.objectContaining({
        boundary: items[1].pos + items[1].node.nodeSize,
        kinds: ["listItem"],
        source: "pointer",
      }),
    );
    expect(mounted.getMarkdown()).toBe("- Parent\n  - First\n  - Second\n");
    onBlockInsertionRequested.mock.lastCall![0].onDismiss();
    expect(button).toHaveAttribute("hidden");
    expect(indicator).toHaveAttribute("hidden");
    dispatchMouseEvent(document, "mousemove", { clientX: 92, clientY: 90 });
    dispatchMouseEvent(document, "mouseleave");
    expect(button).toHaveAttribute("hidden");
  });

  it("opens the same boundary menu from the focused editor without adding a tab stop", async () => {
    const onBlockInsertionRequested = vi.fn();
    const mounted = await mountEditor("First\n\nSecond\n", { onBlockInsertionRequested });
    mounted.view.focus();
    dispatchKeyDown(mounted.view.dom, "i", { ctrl: true, alt: true });
    expect(onBlockInsertionRequested).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "keyboard",
        boundary: getSelectableBlockTargets(mounted.view.state.doc)[0].node.nodeSize,
      }),
    );
    expect(
      document.querySelector<HTMLButtonElement>("[data-leafdown-block-insert]")?.tabIndex,
    ).toBe(-1);
  });
  describe("within a scrolled document view", () => {
    const blockTops = [0, 60, 150, 280, 330];
    const blockHeight = 60;

    const mountScrolled = async (onBlockInsertionRequested = vi.fn()) => {
      const mounted = await mountEditor("Above\n\nFirst\n\nSecond\n\nThird\n\nBelow\n", {
        onBlockInsertionRequested,
      });
      mounted.root.style.overflowY = "auto";
      vi.spyOn(mounted.root, "getBoundingClientRect").mockReturnValue(createRect(0, 100, 200, 400));
      const layer = document.querySelector(".leafdown-block-gutter-layer")!;
      vi.spyOn(layer, "getBoundingClientRect").mockReturnValue(createRect(0, 0, 768, 1024));
      const targets = getSelectableBlockTargets(mounted.view.state.doc);
      const nodeRects = targets.map(({ pos }, index) => {
        const node = mounted.view.nodeDOM(pos);
        if (!(node instanceof Element)) throw new Error("Expected a rendered paragraph.");
        return vi
          .spyOn(node, "getBoundingClientRect")
          .mockReturnValue(createRect(100, blockTops[index], blockHeight));
      });
      const getGutter = (index: number) => getHandle(targets[index].pos).parentElement!;
      const queryGutter = (index: number) =>
        document.querySelector<HTMLElement>(
          `.leafdown-block-gutter[data-leafdown-block-pos="${String(targets[index].pos)}"]`,
        );
      dispatchDOMEvent(window, "resize");
      await settleAnimationFrame();
      return { mounted, targets, nodeRects, getGutter, queryGutter, layer };
    };

    it("clips the control layer and fits each gutter to its block's visible part", async () => {
      const { getGutter, queryGutter, layer } = await mountScrolled();

      expect(layer).toHaveStyle({ clipPath: "inset(100px 624px 468px 0px)" });
      expect(queryGutter(0)).toBeNull();
      expect(getGutter(1).style).toMatchObject({ top: "100px", height: "20px" });
      expect(getGutter(1).style.getPropertyValue("--leafdown-block-first-line")).toBe("20px");
      expect(getGutter(2).style).toMatchObject({ top: "150px", height: "60px" });
      expect(getGutter(3).style).toMatchObject({ top: "280px", height: "20px" });
      expect(queryGutter(4)).toBeNull();
    });

    it("skips block measurements in hidden tabs and restores the gutters on return", async () => {
      const { mounted, targets, layer, getGutter } = await mountScrolled();
      const block = mounted.view.nodeDOM(targets[2].pos);
      if (!(block instanceof Element)) throw new Error("Expected a rendered paragraph.");
      const reads = vi.spyOn(block, "getClientRects");
      mounted.root.hidden = true;
      dispatchDOMEvent(document, "scroll");
      await settleAnimationFrame();
      expect(layer).toHaveAttribute("hidden");
      dispatchDOMEvent(document, "scroll");
      await settleAnimationFrame();
      expect(reads).not.toHaveBeenCalled();

      mounted.root.hidden = false;
      dispatchDOMEvent(window, "resize");
      await settleAnimationFrame();
      expect(reads).toHaveBeenCalled();
      expect(layer).not.toHaveAttribute("hidden");
      expect(getGutter(2).style.top).toBe("150px");
    });

    it("adds a gutter as its block scrolls into view and drops it once the block leaves", async () => {
      const { nodeRects, getGutter, queryGutter } = await mountScrolled();
      const handle = getHandle(Number(getGutter(2).dataset.leafdownBlockPos));

      nodeRects.forEach((rect, index) =>
        rect.mockReturnValue(createRect(100, blockTops[index] + 120, blockHeight)),
      );
      dispatchDOMEvent(document, "scroll");
      await settleAnimationFrame();

      expect(queryGutter(0)?.style).toMatchObject({ top: "120px", height: "60px" });
      expect(getGutter(2).style).toMatchObject({ top: "270px", height: "30px" });
      expect(getHandle(Number(getGutter(2).dataset.leafdownBlockPos))).toBe(handle);
      expect(queryGutter(3)).toBeNull();
      expect(queryGutter(4)).toBeNull();
    });

    it("tracks insertion only while the pointer is inside the view", async () => {
      const { getGutter } = await mountScrolled();
      const gutter = getGutter(1);
      const laidOut = (width: number) => () =>
        createRect(
          50,
          Number.parseFloat(gutter.style.top),
          Number.parseFloat(gutter.style.height),
          width,
        );
      vi.spyOn(gutter, "getBoundingClientRect").mockImplementation(laidOut(52));
      vi.spyOn(gutter.firstElementChild!, "getBoundingClientRect").mockImplementation(laidOut(12));
      dispatchDOMEvent(window, "resize");
      await settleAnimationFrame();
      const button = document.querySelector<HTMLButtonElement>("[data-leafdown-block-insert]")!;

      dispatchMouseEvent(document, "mousemove", { clientX: 76, clientY: 104 });
      expect(button).not.toHaveAttribute("hidden");
      expect(button.style.top).toBe("104px");
      dispatchMouseEvent(document, "mousemove", { clientX: 76, clientY: 96 });
      expect(button).toHaveAttribute("hidden");
    });

    it("keeps the keyboard insertion anchor inside the view", async () => {
      const onBlockInsertionRequested = vi.fn();
      const { mounted, targets, nodeRects } = await mountScrolled(onBlockInsertionRequested);
      const button = document.querySelector<HTMLButtonElement>("[data-leafdown-block-insert]")!;
      setTextSelection(mounted.view, targets[3].pos + 1);
      mounted.view.focus();

      dispatchKeyDown(mounted.view.dom, "i", { ctrl: true, alt: true });

      expect(onBlockInsertionRequested).toHaveBeenCalledWith(
        expect.objectContaining({ boundary: targets[3].pos + targets[3].node.nodeSize }),
      );
      expect(button.style.top).toBe("300px");

      nodeRects[3].mockReturnValue(createRect(100, 220, blockHeight));
      dispatchDOMEvent(window, "resize");
      await settleAnimationFrame();
      expect(button.style.top).toBe("280px");
    });

    it("scrolls a keyboard insertion target outside the view into it", async () => {
      const onBlockInsertionRequested = vi.fn();
      const { mounted, targets, nodeRects } = await mountScrolled(onBlockInsertionRequested);
      setTextSelection(mounted.view, targets[4].pos + 1);
      mounted.view.focus();
      const dispatch = mounted.view.dispatch.bind(mounted.view);
      vi.spyOn(mounted.view, "dispatch").mockImplementation((tr) => {
        if (tr.scrolledIntoView) nodeRects[4].mockReturnValue(createRect(100, 230, blockHeight));
        dispatch(tr);
      });

      dispatchKeyDown(mounted.view.dom, "i", { ctrl: true, alt: true });

      expect(onBlockInsertionRequested).toHaveBeenCalledWith(
        expect.objectContaining({ boundary: targets[4].pos + targets[4].node.nodeSize }),
      );
      expect(
        document.querySelector<HTMLButtonElement>("[data-leafdown-block-insert]")!.style.top,
      ).toBe("290px");
    });

    it("keeps the gutter of a container reaching into view from above", async () => {
      const mounted = await mountEditor("- Parent\n  - First\n  - Second\n\nAfter\n");
      mounted.root.style.overflowY = "auto";
      vi.spyOn(mounted.root, "getBoundingClientRect").mockReturnValue(createRect(0, 100, 200, 400));
      const targets = getSelectableBlockTargets(mounted.view.state.doc);
      const rects = [
        createRect(100, 40, 120),
        createRect(124, 70, 28),
        createRect(124, 130, 28),
        createRect(100, 200),
      ];
      targets.forEach(({ pos }, index) => {
        vi.spyOn(mounted.view.nodeDOM(pos) as Element, "getBoundingClientRect").mockReturnValue(
          rects[index],
        );
      });
      dispatchDOMEvent(window, "resize");
      await settleAnimationFrame();

      expect(getHandles().map((handle) => Number(handle.dataset.leafdownBlockPos))).toEqual([
        targets[0].pos,
        targets[2].pos,
        targets[3].pos,
      ]);
      expect(getHandle(targets[0].pos).parentElement?.style).toMatchObject({
        top: "100px",
        height: "60px",
      });
    });

    it("measures a bounded set of blocks on each edit of a long document", async () => {
      const markdown = Array.from({ length: 400 }, (_, index) => `Paragraph ${String(index)}`);
      const mounted = await mountEditor(`${markdown.join("\n\n")}\n`);
      mounted.root.style.overflowY = "auto";
      vi.spyOn(mounted.root, "getBoundingClientRect").mockReturnValue(createRect(0, 100, 200, 400));
      const targets = getSelectableBlockTargets(mounted.view.state.doc);
      const reads = targets.map(({ pos }, index) => {
        const node = mounted.view.nodeDOM(pos) as Element;
        // A folded section has no layout.
        if (index >= 150 && index < 250) {
          vi.spyOn(node, "getClientRects").mockReturnValue([] as unknown as DOMRectList);
        }
        return vi
          .spyOn(node, "getBoundingClientRect")
          .mockReturnValue(createRect(100, index * 40 - 12_000, 40));
      });
      const visible = targets.slice(302, 308).map(({ pos }) => pos);
      dispatchDOMEvent(window, "resize");
      await settleAnimationFrame();

      expect(getHandles().map((handle) => Number(handle.dataset.leafdownBlockPos))).toEqual(
        visible,
      );

      reads.forEach((read) => read.mockClear());
      mounted.view.dispatch(mounted.view.state.tr.insertText("Edited ", targets[0].pos + 1));

      expect(getHandles().map((handle) => Number(handle.dataset.leafdownBlockPos))).toEqual(
        visible.map((pos) => pos + "Edited ".length),
      );
      expect(reads.reduce((total, read) => total + read.mock.calls.length, 0)).toBeLessThan(30);
      expect(
        mounted.view.dom.querySelectorAll("[class*='leafdown-selec'], [data-leafdown-block-pos]"),
      ).toHaveLength(0);
    });
  });

  it("renders local non-tabbable handle, insertion, and marker slots for nested blocks", async () => {
    const mounted = await mountEditor("- Parent\n  - First\n  - Second\n\n> Quote\n");
    const targets = getSelectableBlockTargets(mounted.view.state.doc);

    expect(getHandles()).toHaveLength(targets.length);
    expect(getHandles().every((handle) => handle.tabIndex === -1)).toBe(true);
    expect(document.querySelectorAll(".leafdown-block-gutter__insertion-slot")).toHaveLength(
      targets.length,
    );
    expect(document.querySelectorAll(".leafdown-block-gutter__marker-slot")).toHaveLength(
      targets.length,
    );
  });

  it("positions nested handles at each block's rendered logical start", async () => {
    const mounted = await mountEditor("- Parent\n  - First\n  - Second\n");
    const listItems = getSelectableBlockTargets(mounted.view.state.doc).filter(
      ({ node }) => node.type.name === "list_item",
    );

    listItems.forEach(({ pos }, index) => {
      const node = mounted.view.nodeDOM(pos);
      if (!(node instanceof Element)) throw new Error("Expected a rendered list item.");
      vi.spyOn(node, "getBoundingClientRect").mockReturnValue(
        createRect(120 + index * 24, 40, index === 0 ? 84 : 28),
      );
    });

    dispatchDOMEvent(window, "resize");
    await settleAnimationFrame();

    expect(listItems.map(({ pos }) => getHandle(pos).parentElement?.style.left)).toEqual([
      "120px",
      "144px",
      "168px",
    ]);
    expect(listItems.map(({ pos }) => getHandle(pos).parentElement?.style.height)).toEqual([
      "84px",
      "28px",
      "28px",
    ]);
    expect(
      getHandle(listItems[0].pos).parentElement?.style.getPropertyValue(
        "--leafdown-block-first-line",
      ),
    ).toBe("28px");
  });

  it("repositions handles when a block resizes inside an editor that keeps its size", async () => {
    const observers: { callback: () => void; observed: Set<Element> }[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        private readonly entry: (typeof observers)[number];

        constructor(callback: () => void) {
          this.entry = { callback, observed: new Set() };
          observers.push(this.entry);
        }

        observe(element: Element) {
          this.entry.observed.add(element);
        }

        unobserve(element: Element) {
          this.entry.observed.delete(element);
        }

        disconnect() {
          this.entry.observed.clear();
        }
      },
    );
    const mounted = await mountEditor("First\n\nSecond\n");
    const [first, second] = getSelectableBlockTargets(mounted.view.state.doc);
    const firstNode = mounted.view.nodeDOM(first.pos);
    const secondNode = mounted.view.nodeDOM(second.pos);
    if (!(firstNode instanceof Element) || !(secondNode instanceof Element)) {
      throw new Error("Expected rendered paragraphs.");
    }
    const blockObserver = observers.find((observer) => observer.observed.has(firstNode));
    if (!blockObserver) throw new Error("Expected the top-level blocks to be observed.");
    const { observed } = blockObserver;

    expect(observed).toEqual(new Set([mounted.view.dom, firstNode, secondNode]));

    vi.spyOn(secondNode, "getBoundingClientRect").mockReturnValue(createRect(100, 60, 40));
    blockObserver.callback();
    await settleAnimationFrame();

    expect(getHandle(second.pos).parentElement?.style.top).toBe("60px");
    expect(getHandle(second.pos).parentElement?.style.height).toBe("40px");

    mounted.view.dispatch(mounted.view.state.tr.delete(first.pos, second.pos));

    expect(mounted.view.dom.children).toHaveLength(1);
    expect(observed).toEqual(new Set([mounted.view.dom, ...mounted.view.dom.children]));
    vi.unstubAllGlobals();
  });

  it("reveals only the handle for the hovered block", async () => {
    const mounted = await mountEditor("First\n\nSecond\n");
    const paragraphs = getSelectableBlockTargets(mounted.view.state.doc);
    const firstBlock = mounted.view.nodeDOM(paragraphs[0].pos);
    const secondBlock = mounted.view.nodeDOM(paragraphs[1].pos);

    if (!(firstBlock instanceof Element) || !(secondBlock instanceof Element)) {
      throw new Error("Expected rendered paragraph blocks.");
    }

    dispatchMouseEvent(firstBlock, "mousemove");
    expect(getHandle(paragraphs[0].pos).parentElement).toHaveAttribute("data-hovered");
    expect(getHandle(paragraphs[1].pos).parentElement).not.toHaveAttribute("data-hovered");

    dispatchMouseEvent(secondBlock, "mousemove");
    expect(getHandle(paragraphs[0].pos).parentElement).not.toHaveAttribute("data-hovered");
    expect(getHandle(paragraphs[1].pos).parentElement).toHaveAttribute("data-hovered");

    dispatchMouseEvent(document.body, "mousemove");
    expect(document.querySelector(".leafdown-block-gutter[data-hovered]")).toBeNull();

    const firstHandle = getHandle(paragraphs[0].pos);
    dispatchMouseEvent(firstHandle, "mousemove");
    expect(firstHandle.parentElement).toHaveAttribute("data-handle-hovered");

    dispatchMouseEvent(document.body, "mouseover");
    expect(firstHandle.parentElement).not.toHaveAttribute("data-handle-hovered");
  });

  it("selects on handle press, keeps editor focus, decorates the block, and opens the popup on release", async () => {
    const onContextPopupRequested = vi.fn();
    const mounted = await mountEditor("First\n\nSecond\n", { onContextPopupRequested });
    const first = getSelectableBlockTargets(mounted.view.state.doc)[0];
    const handle = getHandle(first.pos);

    dispatchMouseDown(handle, { button: 0 });

    expect(mounted.view.state.selection).toBeInstanceOf(BlockSelection);
    expect(document.activeElement).toBe(mounted.view.dom);
    expect(mounted.view.nodeDOM(first.pos)).toHaveClass("leafdown-selected-block");
    expect(onContextPopupRequested).not.toHaveBeenCalled();

    dispatchMouseUp(handle, { button: 0 });

    await waitFor(() => {
      expect(onContextPopupRequested).toHaveBeenCalledWith(
        expect.objectContaining({ selectionKind: "block", source: "pointer" }),
      );
    });
  });

  it("extends, reverses, and collapses a block range through handle gestures", async () => {
    const mounted = await mountEditor("First\n\nSecond\n\nThird\n");
    const paragraphs = getSelectableBlockTargets(mounted.view.state.doc);

    dispatchMouseDown(getHandle(paragraphs[2].pos), { button: 0 });
    dispatchMouseUp(getHandle(paragraphs[2].pos), { button: 0 });
    dispatchMouseDown(getHandle(paragraphs[0].pos), { button: 0, shift: true });

    const reversed = mounted.view.state.selection;
    assert.instanceOf(reversed, BlockSelection);
    expect(reversed.$anchorBlock.pos).toBe(paragraphs[2].pos);
    expect(reversed.$headBlock.pos).toBe(paragraphs[0].pos);
    expect(reversed.content().content.childCount).toBe(3);

    dispatchMouseDown(getHandle(paragraphs[1].pos), { button: 0 });
    expect(mounted.view.state.selection.content().content.childCount).toBe(3);
    dispatchMouseUp(getHandle(paragraphs[1].pos), { button: 0 });

    const collapsed = mounted.view.state.selection;
    assert.instanceOf(collapsed, BlockSelection);
    expect(collapsed.$anchorBlock.pos).toBe(paragraphs[1].pos);
    expect(collapsed.$headBlock.pos).toBe(paragraphs[1].pos);
  });

  it("keeps exact list-item endpoints when a handle range crosses list wrappers", async () => {
    const mounted = await mountEditor(`- Hyphen item
- Second hyphen item

+ Plus item starts another list

* Asterisk item starts another list
`);
    const listItems = getSelectableBlockTargets(mounted.view.state.doc).filter(
      ({ node }) => node.type.name === "list_item",
    );

    dispatchMouseDown(getHandle(listItems[1].pos), { button: 0 });
    dispatchMouseUp(getHandle(listItems[1].pos), { button: 0 });
    dispatchMouseDown(getHandle(listItems[2].pos), { button: 0, shift: true });

    const selection = mounted.view.state.selection;
    assert.instanceOf(selection, BlockSelection);
    expect(getSelectedBlockTargets(selection).map(({ node }) => node.textContent)).toEqual([
      "Second hyphen item",
      "Plus item starts another list",
    ]);
    expect(document.querySelectorAll("li.leafdown-selected-block")).toHaveLength(2);
    expect(mounted.view.nodeDOM(listItems[0].pos)).not.toHaveClass("leafdown-selected-block");
    expect(mounted.view.nodeDOM(listItems[3].pos)).not.toHaveClass("leafdown-selected-block");
  });

  it("prepares the selected range for dragging without opening the popup", async () => {
    const onContextPopupRequested = vi.fn();
    const mounted = await mountEditor("First\n\nSecond\n", { onContextPopupRequested });
    const paragraphs = getSelectableBlockTargets(mounted.view.state.doc);
    const selection = createHierarchicalBlockSelection(
      mounted.view.state.doc,
      paragraphs[0].pos,
      paragraphs[1].pos,
    );
    mounted.view.dispatch(mounted.view.state.tr.setSelection(selection));
    onContextPopupRequested.mockClear();

    const handle = getHandle(paragraphs[0].pos);
    dispatchMouseDown(handle, { button: 0 });
    dispatchMouseEvent(document, "mousemove", { buttons: 1, clientX: 20, clientY: 20 });
    expect(mounted.view.dom).toHaveAttribute("data-leafdown-block-dragging");
    dispatchMouseUp(document.body, { button: 0 });

    await settleAnimationFrame();

    expect(mounted.view.dom).not.toHaveAttribute("data-leafdown-block-dragging");
    expect(onContextPopupRequested).not.toHaveBeenCalled();
  });

  it("drops a handle-selected range at a valid sibling boundary", async () => {
    const mounted = await mountEditor("First\n\nSecond\n\nThird\n");
    const paragraphs = getSelectableBlockTargets(mounted.view.state.doc);
    mounted.view.dispatch(
      mounted.view.state.tr.setSelection(
        createHierarchicalBlockSelection(mounted.view.state.doc, paragraphs[0].pos),
      ),
    );
    const handle = getHandle(paragraphs[0].pos);
    const target = mounted.view.nodeDOM(paragraphs[2].pos);
    if (!(target instanceof Element)) throw new Error("Expected rendered drop target.");
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(createRect(100, 40));
    dispatchMouseDown(handle, { button: 0 });
    dispatchMouseEvent(document, "mousemove", { buttons: 1, clientX: 10, clientY: 20 });
    dispatchMouseUp(target, { button: 0, clientY: 65 });
    expect(mounted.getMarkdown()).toBe("Second\n\nThird\n\nFirst\n");
    expect(mounted.view.state.selection).toBeInstanceOf(BlockSelection);
  });

  it("cancels a pending handle drag when the window loses focus", async () => {
    const mounted = await mountEditor("First\n\nSecond\n");
    const first = getSelectableBlockTargets(mounted.view.state.doc)[0];
    const handle = getHandle(first.pos);

    dispatchMouseDown(handle, { button: 0 });
    dispatchMouseEvent(document, "mousemove", { buttons: 1, clientX: 20 });
    expect(mounted.view.dom).toHaveAttribute("data-leafdown-block-dragging");
    dispatchDOMEvent(window, "blur");
    dispatchMouseUp(document.body, { button: 0 });

    expect(mounted.view.dom).not.toHaveAttribute("data-leafdown-block-dragging");
    expect(mounted.getMarkdown()).toBe("First\n\nSecond\n");
  });

  it("announces block type or count without adding a tab stop", async () => {
    const mounted = await mountEditor("First\n\nSecond\n");
    const paragraphs = getSelectableBlockTargets(mounted.view.state.doc);

    dispatchMouseDown(getHandle(paragraphs[0].pos), { button: 0 });
    expect(document.querySelector("[role='status']")).toHaveTextContent("Paragraph selected");

    dispatchMouseDown(getHandle(paragraphs[1].pos), { button: 0, shift: true });
    expect(document.querySelector("[role='status']")).toHaveTextContent("2 blocks selected");
    expect(getHandles().every((handle) => handle.tabIndex === -1)).toBe(true);
  });

  it("re-translates handles and the announcement on a language switch without touching the document", async () => {
    const mounted = await mountEditor("## Title\n\nSecond\n");
    const [heading, paragraph] = getSelectableBlockTargets(mounted.view.state.doc);
    const insertionButton = document.querySelector("[data-leafdown-block-insert]");
    const status = document.querySelector("[role='status']");
    const pseudo = createLocalization(PSEUDO_LOCALE);

    dispatchMouseDown(getHandle(heading.pos), { button: 0 });
    dispatchMouseDown(getHandle(paragraph.pos), { button: 0, shift: true });
    const { doc, selection } = mounted.view.state;

    expect(getHandle(heading.pos)).toHaveAttribute("aria-label", "Select heading 2 block");
    expect(status).toHaveTextContent("2 blocks selected");

    try {
      localizer.setLanguage(PSEUDO_LOCALE, []);

      expect(getHandle(heading.pos)).toHaveAttribute(
        "aria-label",
        pseudo.t("editor.blockSelection.selectHandle", { block: "heading", level: 2 }),
      );
      expect(getHandle(paragraph.pos)).toHaveAttribute(
        "aria-label",
        pseudo.t("editor.blockSelection.selectHandle", { block: "paragraph" }),
      );
      expect(insertionButton).toHaveAttribute(
        "aria-label",
        pseudo.t("editor.blockSelection.insertAtBoundary"),
      );
      expect(status).toHaveTextContent(
        pseudo.t("editor.blockSelection.selectedCount", { count: 2 }),
      );
      expect(mounted.view.state.doc).toBe(doc);
      expect(mounted.view.state.selection.eq(selection)).toBe(true);
      expect(mounted.getMarkdown()).toBe("## Title\n\nSecond\n");
    } finally {
      localizer.setLanguage("en", []);
    }

    expect(getHandle(heading.pos)).toHaveAttribute("aria-label", "Select heading 2 block");
  });

  it("retains selected-handle presentation when a document change preserves the range", async () => {
    const mounted = await mountEditor("First\n\nSecond\n");
    const first = getSelectableBlockTargets(mounted.view.state.doc)[0];
    const selection = createHierarchicalBlockSelection(mounted.view.state.doc, first.pos);
    mounted.view.dispatch(mounted.view.state.tr.setSelection(selection));

    mounted.view.dispatch(mounted.view.state.tr.insertText("Edited ", first.pos + 1));

    expect(mounted.view.state.selection).toBeInstanceOf(BlockSelection);
    expect(getHandle(first.pos).parentElement).toHaveAttribute("data-selected");
  });

  it("keeps table cells under native CellSelection while exposing one atomic table handle", async () => {
    const mounted = await mountEditor("| A | B |\n| - | - |\n| C | D |\n");
    selectTableCellRange(mounted, { row: 0, col: 0 }, { row: 1, col: 1 });

    expect(mounted.view.state.selection).toBeInstanceOf(CellSelection);
    expect(getHandles()).toHaveLength(1);
    expect(getHandles()[0]).toHaveAccessibleName("Select table block");
  });

  it("keeps the table's block button at the boundary while approaching from the gutter", async () => {
    const onBlockInsertionRequested = vi.fn();
    const mounted = await mountEditor("| A | B |\n| - | - |\n| C | D |\n", {
      onBlockInsertionRequested,
    });
    const handle = getHandles()[0];
    const gutter = handle.parentElement!;
    const table = mounted.view.nodeDOM(0) as HTMLElement;
    vi.spyOn(table, "getBoundingClientRect").mockReturnValue(createRect(100, 60, 80));
    vi.spyOn(gutter, "getBoundingClientRect").mockReturnValue(createRect(30, 60, 80, 54));
    vi.spyOn(
      gutter.querySelector(".leafdown-block-gutter__insertion-slot")!,
      "getBoundingClientRect",
    ).mockReturnValue(createRect(40, 60, 80, 24));
    dispatchDOMEvent(window, "resize");
    await settleAnimationFrame();
    const button = document.querySelector<HTMLButtonElement>("[data-leafdown-block-insert]")!;
    dispatchMouseEvent(table.querySelector("th")!, "mousemove", { clientX: 108, clientY: 78 });
    expect(gutter).not.toHaveAttribute("data-hovered");
    dispatchMouseEvent(handle, "mousemove", { clientX: 74, clientY: 78 });
    expect(gutter).toHaveAttribute("data-handle-hovered");
    expect(button.style.top).toBe("60px");
    dispatchMouseEvent(button, "mousemove", { clientX: 52, clientY: 56 });
    expect(button).not.toHaveAttribute("hidden");
    dispatchMouseEvent(button, "click");
    expect(onBlockInsertionRequested).toHaveBeenCalledWith(
      expect.objectContaining({ boundary: 0 }),
    );
  });

  it("keeps native mouse selection across table cells", async () => {
    const mounted = await mountEditor("| A | B |\n| --- | --- |\n| C | D |\n");
    const cells = [...mounted.view.dom.querySelectorAll("th, td")];
    const firstPos = mounted.view.posAtDOM(cells[0], 0);
    const lastPos = mounted.view.posAtDOM(cells[3], 0);
    vi.spyOn(mounted.view, "posAtCoords").mockImplementation(({ left }) => {
      const pos = left === 10 ? firstPos : lastPos;
      return { pos, inside: pos - 1, affinity: 0 };
    });

    dispatchMouseDown(cells[0], { clientX: 10, clientY: 10 });
    dispatchMouseEvent(cells[3], "mousemove", { buttons: 1, clientX: 30, clientY: 30 });
    dispatchMouseUp(cells[3], { clientX: 30, clientY: 30 });

    expect(mounted.view.state.selection).toBeInstanceOf(CellSelection);
    expect(mounted.view.dom.querySelectorAll(".selectedCell")).toHaveLength(4);
  });
});
