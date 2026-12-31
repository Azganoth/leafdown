import { $, $$, browser, expect } from "@wdio/globals";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Key } from "webdriverio";

import { ARTIFACTS_DIR } from "../support/artifacts.js";
import { waitForDiagnosticRecord } from "../support/diagnostics.js";
import { getDesktopE2ERunContext } from "../support/runContext.js";
import {
  closeAllDocuments,
  ctrlClickAt,
  dismissToasts,
  findMenuItem,
  openMenu,
  openRecentPath,
} from "../support/ui.js";

const SURFACE_SELECTOR =
  "[data-testid=active-document-host] [data-testid='document-surface-scroll-area'] [data-slot='scroll-area-viewport']";

interface GutterGeometry {
  barHeight: number;
  barTop: number;
  barWidth: number;
  blockHeight: number;
  blockLeft: number;
  blockTop: number;
  blockTag: string;
  blockText: string;
  handleLeft: number;
  handleHeight: number;
  handleOpacity: string;
  handleRight: number;
  firstLineHeight: number;
  label: string | null;
  pos: string;
  tabIndex: number;
}

// ProseMirror keeps each rendered node's view description on its element, which is how a spec
// finds the block a handle at a position belongs to.
interface RenderedNode extends HTMLElement {
  pmViewDesc?: { dom: Node; node?: unknown; posBefore: number };
}

const handleGeometry = () =>
  browser.execute(() =>
    Array.from(document.querySelectorAll<HTMLButtonElement>("[data-leafdown-block-handle]")).map(
      (handle) => {
        const pos = handle.dataset.leafdownBlockPos ?? "";
        const block = Array.from(
          document.querySelectorAll<RenderedNode>(
            "[data-testid=active-document-host] .ProseMirror *",
          ),
        ).find(
          (element) =>
            element.pmViewDesc?.dom === element &&
            element.pmViewDesc.node !== undefined &&
            element.pmViewDesc.posBefore === Number(pos),
        );

        if (!block) throw new Error(`Rendered block ${pos} was not found.`);
        const handleRect = handle.getBoundingClientRect();
        const blockRect = block.getBoundingClientRect();
        const barStyle = getComputedStyle(handle, "::before");

        return {
          barHeight: Number.parseFloat(barStyle.height),
          barTop: Number.parseFloat(barStyle.insetBlockStart),
          barWidth: Number.parseFloat(barStyle.width),
          blockHeight: blockRect.height,
          blockLeft: blockRect.left,
          blockTop: blockRect.top,
          blockTag: block.tagName,
          blockText: block.textContent?.trim() ?? "",
          handleLeft: handleRect.left,
          handleHeight: handleRect.height,
          handleOpacity: getComputedStyle(handle).opacity,
          handleRight: handleRect.right,
          firstLineHeight: Number.parseFloat(
            getComputedStyle(handle).getPropertyValue("--leafdown-block-first-line"),
          ),
          label: handle.getAttribute("aria-label"),
          pos,
          tabIndex: handle.tabIndex,
        };
      },
    ),
  ) as Promise<GutterGeometry[]>;

const findGeometryForText = async (text: string) =>
  (await handleGeometry()).find(({ blockText }) => blockText === text);

// Only blocks in the document view have gutters, so a block below it is scrolled into view first.
const getGeometryForText = async (text: string) => {
  let geometry = await findGeometryForText(text);

  if (!geometry) {
    await browser.execute((blockText) => {
      Array.from(
        document.querySelectorAll<RenderedNode>(
          "[data-testid=active-document-host] .ProseMirror *",
        ),
      )
        .find(
          (element) =>
            element.pmViewDesc?.dom === element && element.textContent?.trim() === blockText,
        )
        ?.scrollIntoView({ block: "center" });
    }, text);
    await browser.waitUntil(
      async () => (geometry = await findGeometryForText(text)) !== undefined,
      {
        timeoutMsg: `Block handle was not found for: ${text}`,
      },
    );
  }

  return geometry!;
};

const moveToBlock = async (pos: string) => {
  const point = await browser.execute((blockPos) => {
    const block = Array.from(
      document.querySelectorAll<RenderedNode>("[data-testid=active-document-host] .ProseMirror *"),
    ).find(
      (element) =>
        element.pmViewDesc?.dom === element &&
        element.pmViewDesc.node !== undefined &&
        element.pmViewDesc.posBefore === Number(blockPos),
    );
    if (!block) throw new Error(`Rendered block ${blockPos} was not found.`);
    const rect = block.getBoundingClientRect();
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
  }, pos);

  await browser
    .action("pointer")
    .move({ duration: 0, origin: "viewport", x: point.x, y: point.y })
    .perform();
};

// Measured on the items themselves, since items below the view have no gutter.
const listItemGap = (before: string, after: string) =>
  browser.execute(
    (beforeText, afterText) => {
      const items = Array.from(
        document.querySelectorAll("[data-testid=active-document-host] .ProseMirror li"),
      );
      const first = items.find((item) => item.textContent?.trim() === beforeText);
      const second = items.find((item) => item.textContent?.trim() === afterText);
      if (!first || !second) {
        throw new Error(`List items were not found: ${beforeText}, ${afterText}`);
      }
      return second.getBoundingClientRect().top - first.getBoundingClientRect().bottom;
    },
    before,
    after,
  );

const listItemsInView = () =>
  browser.execute((surfaceSelector) => {
    const surface = document.querySelector(surfaceSelector)?.getBoundingClientRect();
    if (!surface) throw new Error("Document view was not found.");
    return Array.from(
      document.querySelectorAll("[data-testid=active-document-host] .ProseMirror li"),
    ).filter((item) => {
      const rect = item.getBoundingClientRect();
      return rect.bottom > surface.top && rect.top < surface.bottom;
    }).length;
  }, SURFACE_SELECTOR);

// Every list item in the document, in order, whether or not it is in view.
const listItemTexts = () =>
  browser.execute(() =>
    Array.from(
      document.querySelectorAll("[data-testid=active-document-host] .ProseMirror li"),
      (item) => item.textContent?.trim() ?? "",
    ),
  );

const getHandleSelectorForText = async (text: string) => {
  const geometry = await getGeometryForText(text);
  return `[data-leafdown-block-handle][data-leafdown-block-pos="${geometry.pos}"]`;
};

const getHandlePoint = async (handle: ReturnType<typeof $>) =>
  await handle.execute((node) => {
    const rect = node.getBoundingClientRect();
    return {
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
    };
  });

const moveToHandle = async (handle: ReturnType<typeof $>) => {
  const point = await getHandlePoint(handle);

  await browser
    .action("pointer")
    .move({ duration: 0, origin: "viewport", x: point.x, y: point.y })
    .perform();
};

// Use the rendered hit target through the complete mouse sequence.
const clickAt = (point: { x: number; y: number }) =>
  browser.execute(({ x, y }) => {
    const target = document.elementFromPoint(x, y);
    if (!target) throw new Error("Click target was not found.");
    for (const type of ["mousedown", "mouseup", "click"]) {
      target.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: type === "mousedown" ? 1 : 0,
          clientX: x,
          clientY: y,
        }),
      );
    }
  }, point);

// The embedded driver sends MouseEvents and reports no pressed buttons during a move.
const dispatchMarqueePointerAt = (
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  x: number,
  y: number,
) =>
  browser.execute(
    (eventType, clientX, clientY) => {
      const target =
        eventType === "pointercancel" ? document : document.elementFromPoint(clientX, clientY);
      if (!target) throw new Error(`No hit target at ${clientX}, ${clientY}.`);
      return !target.dispatchEvent(
        new PointerEvent(eventType, {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
          button: eventType === "pointermove" ? -1 : 0,
          buttons: eventType === "pointerdown" || eventType === "pointermove" ? 1 : 0,
          clientX,
          clientY,
        }),
      );
    },
    type,
    x,
    y,
  );

const setSidebarVisible = async (visible: boolean) => {
  await openMenu("View");
  const item = await findMenuItem((text) => text.startsWith("Toggle sidebar"));
  const changed = (await item.getAttribute("aria-checked")) !== String(visible);
  if (changed) {
    await item.click();
  } else {
    await browser.keys(Key.Escape);
  }
  await expect($('[data-slot="menubar-content"]')).not.toExist();
  return changed;
};

// Insertion slot points under the open menubar menu and below it, where only its backdrop lies.
const getGutterPointsAroundMenu = () =>
  browser.execute(() => {
    const menu = document.querySelector('[data-slot="menubar-content"]')?.getBoundingClientRect();
    if (!menu) return null;
    const points = Array.from(
      document.querySelectorAll(
        ".leafdown-block-gutter:not([hidden]) .leafdown-block-gutter__insertion-slot",
      ),
      (slot) => {
        const rect = slot.getBoundingClientRect();
        return {
          x: Math.round(rect.left + rect.width / 2),
          y: Math.round(rect.top + Math.min(rect.height / 2, 10)),
        };
      },
    ).filter(({ y }) => y > 0 && y < window.innerHeight);
    return {
      covered:
        points.find(
          ({ x, y }) =>
            x > menu.left + 4 && x < menu.right - 4 && y > menu.top + 4 && y < menu.bottom - 4,
        ) ?? null,
      outside: points.find(({ y }) => y > menu.bottom + 8) ?? null,
    };
  });

const dispatchEditorKey = (key: string, init: KeyboardEventInit = {}) =>
  browser.execute(
    (eventKey, eventInit) => {
      const editor = document.querySelector<HTMLElement>(
        "[data-testid=active-document-host] .ProseMirror",
      );

      if (!editor) throw new Error("Editor was not found.");

      const event = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: eventKey,
        ...eventInit,
      });
      editor.dispatchEvent(event);
      return event.defaultPrevented;
    },
    key,
    init,
  );

const cutSelectedBlocks = () =>
  browser.execute(() => {
    const clipboardData = new DataTransfer();
    const event = new ClipboardEvent("cut", { bubbles: true, cancelable: true, clipboardData });
    document.querySelector("[data-testid=active-document-host] .ProseMirror")?.dispatchEvent(event);
    return {
      text: clipboardData.getData("text/plain"),
      html: clipboardData.getData("text/html"),
    };
  });

const dispatchHandleGesture = async (handle: ReturnType<typeof $>, shiftKey = false) => {
  if (shiftKey) {
    await handle.execute((node) => {
      for (const type of ["mousedown", "mouseup"] as const) {
        node.dispatchEvent(
          new MouseEvent(type, {
            bubbles: true,
            button: 0,
            cancelable: true,
            shiftKey: true,
          }),
        );
      }
    });
    return;
  }

  const point = await getHandlePoint(handle);
  await browser
    .action("pointer")
    .move({ duration: 0, origin: "viewport", x: point.x, y: point.y })
    .down({ button: 0 })
    .perform();
  await browser.action("pointer").up({ button: 0 }).perform();
};

describe("desktop block selection", () => {
  it("keeps Ctrl-click text as a caret and activates rendered links", async () => {
    const { modifierClick } = await getDesktopE2ERunContext();
    await openRecentPath(modifierClick.path);
    await expect($("[data-testid=active-document-host] .ProseMirror")).toBeDisplayed();
    await dismissToasts();

    for (const selector of [
      "[data-testid=active-document-host] .ProseMirror h1",
      "[data-testid=active-document-host] .ProseMirror > p:first-of-type",
    ]) {
      const target = $(selector);
      await target.scrollIntoView();
      const point = await target.execute((node) => {
        const text = node.firstChild;
        if (!(text instanceof Text)) throw new Error("Expected ordinary text.");
        const range = document.createRange();
        range.setStart(text, 5);
        range.setEnd(text, 6);
        const rect = range.getBoundingClientRect();
        return {
          x: Math.round(rect.left + rect.width / 2),
          y: Math.round(rect.top + rect.height / 2),
        };
      });
      await ctrlClickAt(point);
      await expect(
        $$("[data-testid=active-document-host] .ProseMirror-selectednode"),
      ).toBeElementsArrayOfSize(0);
      await expect($$(".leafdown-selected-block")).toBeElementsArrayOfSize(0);
      const caret = (await target.execute((node) => {
        const selection = window.getSelection();
        return {
          collapsed: selection?.isCollapsed,
          inside: node.contains(selection?.anchorNode ?? null),
          offset: selection?.anchorOffset,
        };
      })) as { collapsed: boolean; inside: boolean; offset: number };
      expect(caret.collapsed).toBe(true);
      expect(caret.inside).toBe(true);
      expect(caret.offset).toBeGreaterThanOrEqual(5);
      expect(caret.offset).toBeLessThanOrEqual(6);
    }

    for (const [label, href] of [
      ["External guide", "https://example.com/leafdown-modifier-click"],
      ["Missing guide", "missing-modifier-click.md"],
    ]) {
      const link = $(`[data-testid=active-document-host] .ProseMirror a[href="${href}"]`);
      await link.scrollIntoView();
      await link.moveTo();
      await link.waitForClickable();
      await ctrlClickAt(await getHandlePoint(link));
      if (label === "External guide") {
        await waitForDiagnosticRecord(
          (record) =>
            record.event === "desktopE2eOpenerSuppressed" &&
            record.command === "openUrl" &&
            record.request === "https://example.com/leafdown-modifier-click",
        );
      } else {
        await expect($('[data-slot="toast"]')).toHaveText(expect.stringContaining("not found"));
        await dismissToasts();
      }
      await expect(link).toBeDisplayed();
      await expect(
        $$("[data-testid=active-document-host] .ProseMirror-selectednode"),
      ).toBeElementsArrayOfSize(0);
    }

    const atom = $("[data-testid=active-document-host] .ProseMirror hr");
    await atom.scrollIntoView();
    await ctrlClickAt(await getHandlePoint(atom));
    await expect(atom).toHaveElementClass("ProseMirror-selectednode");

    const localLink = $(
      '[data-testid=active-document-host] .ProseMirror a[href="block-selection.md"]',
    );
    await localLink.scrollIntoView();
    await ctrlClickAt(await getHandlePoint(localLink));
    await expect($("[data-testid=active-document-host] .ProseMirror h1")).toHaveText(
      "Block selection fixture",
    );
  });

  it("renders a definition list with a selectable gutter", async () => {
    const { definitionList } = await getDesktopE2ERunContext();
    await closeAllDocuments();
    await openRecentPath(definitionList.path);
    await expect($('[data-testid="document-tab"][data-active]')).toHaveText(
      path.basename(definitionList.path),
    );
    await expect($('[data-slot="toast"][data-type="success"]')).not.toExist();
    await dismissToasts();

    const list = $(
      "[data-testid=active-document-host] .ProseMirror dl[data-type='definition-list']",
    );
    await expect(list).toBeDisplayed();
    await expect(list.$("dt")).toHaveText("Definition term");
    await expect(list.$("dd")).toHaveText("Definition body");
    await expect(list.$("dd")).toHaveAttribute("data-marker", "~");
    const styles = await list.execute((node) => ({
      borderWidth: getComputedStyle(node).borderInlineStartWidth,
      termColor: getComputedStyle(node.querySelector("dt")!).color,
      definitionColor: getComputedStyle(node.querySelector("dd")!).color,
    }));
    expect(styles.borderWidth).toBe("0px");
    expect(styles.definitionColor).toBe(styles.termColor);

    const geometry = (await handleGeometry()).find(({ blockTag }) => blockTag === "DL");
    if (!geometry) throw new Error("Definition list gutter was not found.");
    expect(geometry.handleRight).toBeLessThanOrEqual(geometry.blockLeft + 0.5);
    const handle = $(`[data-leafdown-block-handle][data-leafdown-block-pos="${geometry.pos}"]`);
    await handle.scrollIntoView();
    await dispatchHandleGesture(handle);
    await expect($('.leafdown-block-selection-status[role="status"]')).toHaveText(
      "Definition list selected",
    );
    await browser.keys(Key.Escape);
  });

  it("inserts a nested sibling from the moving gutter control and cancels without editing", async () => {
    const { blocks } = await getDesktopE2ERunContext();
    const originalWindowSize = await browser.getWindowSize();
    await closeAllDocuments();
    await openRecentPath(blocks.path);
    await expect($("[data-testid=active-document-host] .ProseMirror")).toBeDisplayed();
    await expect($('[data-testid="document-tab"][data-active]')).toHaveText(
      path.basename(blocks.path),
    );
    await expect($('[data-slot="toast"][data-type="success"]')).not.toExist();
    await dismissToasts();
    const target = await getGeometryForText("Nested first");
    const root = await getGeometryForText("Root paragraph with projected source.");
    const rootPoint = await $(
      `.leafdown-block-gutter[data-leafdown-block-pos="${root.pos}"] .leafdown-block-gutter__insertion-slot`,
    ).execute((node) => {
      const rect = node.getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + 4) };
    });
    await browser
      .action("pointer")
      .move({ origin: "viewport", x: rootPoint.x, y: rootPoint.y })
      .perform();
    const button = $("[data-leafdown-block-insert]");
    await expect(button).toBeDisplayed();
    const rootButtonX = await button.execute((node) => node.getBoundingClientRect().left);
    const selector = `.leafdown-block-gutter[data-leafdown-block-pos="${target.pos}"] .leafdown-block-gutter__insertion-slot`;
    const point = await $(selector).execute((node) => {
      const rect = node.getBoundingClientRect();
      return {
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(rect.top + Math.min(rect.height - 2, 20)),
      };
    });
    await browser.action("pointer").move({ origin: "viewport", x: point.x, y: point.y }).perform();
    await expect(button).toBeDisplayed();
    expect(await button.execute((node) => node.getBoundingClientRect().left)).toBeGreaterThan(
      rootButtonX,
    );
    expect(await button.getAttribute("tabindex")).toBe("-1");
    await button.moveTo();
    await expect($(".leafdown-block-insertion-indicator")).toBeDisplayed();
    await browser
      .action("pointer")
      .move({ origin: "viewport", x: point.x, y: Math.round(target.blockTop + 2) })
      .perform();
    const lineTop = await $(".leafdown-block-insertion-indicator").execute(
      (node) => node.getBoundingClientRect().top,
    );
    expect(lineTop).toBeCloseTo(target.blockTop, 0);
    await browser.action("pointer").move({ origin: "viewport", x: point.x, y: point.y }).perform();
    await button.click();
    await expect($("[data-testid='editor-block-insertion-menu']")).toBeDisplayed();
    await mkdir(ARTIFACTS_DIR, { recursive: true });
    await browser.saveScreenshot(path.join(ARTIFACTS_DIR, "block-insertion-menu.png"));
    await expect($("[data-testid='editor-block-insertion-menu'] [role='menuitem']")).toHaveText(
      "List item",
    );
    await browser.keys(Key.Escape);
    await expect($("[data-testid='editor-block-insertion-menu']")).not.toExist();

    await browser.setWindowSize(640, 720);
    await browser.execute(() => {
      const editor = document.querySelector<HTMLElement>(
        "[data-testid=active-document-host] .ProseMirror",
      );
      if (!editor) throw new Error("Editor was not found.");
      editor.dir = "rtl";
      window.dispatchEvent(new Event("resize"));
    });
    await browser.waitUntil(() =>
      browser.execute(
        (pos) =>
          document
            .querySelector(`.leafdown-block-gutter[data-leafdown-block-pos="${pos}"]`)
            ?.hasAttribute("data-rtl") ?? false,
        target.pos,
      ),
    );
    const rtlSlot = $(selector);
    const rtlPoint = await rtlSlot.execute((node) => {
      const rect = node.getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + 4) };
    });
    await browser
      .action("pointer")
      .move({ origin: "viewport", x: rtlPoint.x, y: rtlPoint.y })
      .perform();
    await expect(button).toBeDisplayed();
    const rtlPlacement = await browser.execute((pos) => {
      const block = Array.from(
        document.querySelectorAll<RenderedNode>(
          "[data-testid=active-document-host] .ProseMirror *",
        ),
      ).find(
        (element) =>
          element.pmViewDesc?.dom === element &&
          element.pmViewDesc.node !== undefined &&
          element.pmViewDesc.posBefore === Number(pos),
      );
      const gutter = document.querySelector<HTMLElement>(
        `.leafdown-block-gutter[data-leafdown-block-pos="${pos}"]`,
      );
      if (!block || !gutter) throw new Error("Nested block and gutter were not found.");
      return {
        blockRight: block.getBoundingClientRect().right,
        gutterLeft: gutter.getBoundingClientRect().left,
      };
    }, target.pos);
    expect(rtlPlacement.gutterLeft).toBeGreaterThanOrEqual(rtlPlacement.blockRight - 0.5);
    await browser.execute(() => {
      document
        .querySelector<HTMLElement>("[data-testid=active-document-host] .ProseMirror")
        ?.removeAttribute("dir");
      window.dispatchEvent(new Event("resize"));
    });
    await browser.waitUntil(() =>
      browser.execute(
        (pos) =>
          !document
            .querySelector(`.leafdown-block-gutter[data-leafdown-block-pos="${pos}"]`)
            ?.hasAttribute("data-rtl"),
        target.pos,
      ),
    );
    await browser.setWindowSize(originalWindowSize.width, originalWindowSize.height);
    expect(await listItemTexts()).toHaveLength(7);
    expect((await handleGeometry()).filter(({ blockTag }) => blockTag === "LI")).toHaveLength(
      await listItemsInView(),
    );

    await browser.action("pointer").move({ origin: "viewport", x: point.x, y: point.y }).perform();
    await button.click();
    await $("[data-testid='editor-block-insertion-menu'] [role='menuitem']").click();
    await browser.waitUntil(async () => (await listItemTexts()).length === 8);
    expect(
      await browser.execute(() => document.activeElement?.classList.contains("ProseMirror")),
    ).toBe(true);
    await browser.keys([Key.Ctrl, "z", Key.NULL]);
    await browser.waitUntil(async () => (await listItemTexts()).length === 7);
    expect(await dispatchEditorKey("i", { ctrlKey: true, altKey: true })).toBe(true);
    await expect($("[data-testid='editor-block-insertion-menu']")).toBeDisplayed();
    expect(await browser.execute(() => document.activeElement?.getAttribute("role"))).toBe(
      "menuitem",
    );
    await browser.keys(Key.Escape);
    await expect($("[data-testid='editor-block-insertion-menu']")).not.toExist();
    await browser.waitUntil(() =>
      browser.execute(() => document.activeElement?.classList.contains("ProseMirror")),
    );
  });

  it("leaves the gutter under an open menu to the menu and restores it after dismissal", async () => {
    const { blocks } = await getDesktopE2ERunContext();
    await closeAllDocuments();
    await openRecentPath(path.dirname(blocks.path));
    await openRecentPath(blocks.menuGutterPath);
    await expect($("[data-testid=active-document-host] .ProseMirror")).toBeDisplayed();
    await dismissToasts();
    const button = $("[data-leafdown-block-insert]");
    const indicator = $(".leafdown-block-insertion-indicator");
    const textBefore = await browser.execute(
      () => document.querySelector("[data-testid=active-document-host] .ProseMirror")?.textContent,
    );
    const sidebarShown = await setSidebarVisible(true);

    try {
      await openMenu("Help");
      await expect($('[data-slot="menubar-content"]')).toBeDisplayed();
      const points = await getGutterPointsAroundMenu();
      if (!points?.covered || !points.outside) {
        throw new Error(`The Help menu does not straddle the gutter: ${JSON.stringify(points)}`);
      }

      await browser
        .action("pointer")
        .move({ origin: "viewport", x: points.covered.x, y: points.covered.y })
        .perform();
      await expect(button).not.toBeDisplayed();
      await expect(indicator).not.toBeDisplayed();

      await browser
        .action("pointer")
        .move({ origin: "viewport", x: points.outside.x, y: points.outside.y })
        .perform();
      await expect(button).not.toBeDisplayed();
      await clickAt(points.outside);
      if (await $('[data-slot="menubar-content"]').isExisting()) {
        await browser.keys(Key.Escape);
      }
      await expect($('[data-slot="menubar-content"]')).not.toExist();
      await expect($("[data-testid='editor-block-insertion-menu']")).not.toExist();
      expect(await $$(".leafdown-selected-block").length).toBe(0);

      await browser
        .action("pointer")
        .move({ origin: "viewport", x: points.outside.x + 1, y: points.outside.y })
        .perform();
      await expect(button).toBeDisplayed();
      await button.click();
      await expect($("[data-testid='editor-block-insertion-menu']")).toBeDisplayed();
      await browser.keys(Key.Escape);
      await expect($("[data-testid='editor-block-insertion-menu']")).not.toExist();
      expect(
        await browser.execute(
          () =>
            document.querySelector("[data-testid=active-document-host] .ProseMirror")?.textContent,
        ),
      ).toBe(textBefore);
    } finally {
      if (await $('[data-slot="menubar-content"]').isExisting()) {
        await browser.keys(Key.Escape);
      }
      if (sidebarShown) await setSidebarVisible(false);
    }
  });

  it("selects from empty space around blocks, autoscrolls in both directions, and restores on Escape", async () => {
    const { blocks } = await getDesktopE2ERunContext();
    const originalWindowSize = await browser.getWindowSize();
    const editorSelector = "[data-testid=active-document-host] .ProseMirror";
    const popupSelector = "[data-testid='editor-context-popup']";
    const waitForPopup = (visible: boolean) =>
      browser.waitUntil(
        async () =>
          visible ? $(popupSelector).isDisplayed() : !(await $(popupSelector).isExisting()),
        {
          timeoutMsg: visible
            ? "The context popup did not open."
            : "The context popup did not close.",
        },
      );
    const selection = () =>
      browser.execute(
        (selector) =>
          Array.from(
            document.querySelector(selector)!.querySelectorAll(".leafdown-selected-block"),
            (block) => block.textContent,
          ),
        editorSelector,
      );
    try {
      await closeAllDocuments();
      await browser.setWindowSize(920, 460);
      await openRecentPath(blocks.path);
      await expect($(editorSelector)).toBeDisplayed();
      await dismissToasts();
      const viewport = $(SURFACE_SELECTOR);
      const rectangle = $(".leafdown-block-marquee");
      const scrollTop = async () => await viewport.execute((node) => node.scrollTop);
      await viewport.execute((node) => (node.scrollTop = 0));

      const points = await browser.execute((surfaceSelector) => {
        const editor = document.querySelector<HTMLElement>(
          "[data-testid=active-document-host] .ProseMirror",
        )!;
        const surface = document.querySelector(surfaceSelector)!.getBoundingClientRect();
        const editorRect = editor.getBoundingClientRect();
        const heading = editor.querySelector("h1")!.getBoundingClientRect();
        const paragraph = editor.querySelector("p")!.getBoundingClientRect();
        return {
          startX: Math.round(editorRect.left + 5),
          startY: Math.round(paragraph.top + paragraph.height / 2),
          insideX: Math.round(paragraph.left + 6),
          marginX: Math.round((editorRect.right + surface.right) / 2),
          gapY: Math.round((heading.bottom + paragraph.top) / 2),
          topY: Math.ceil(surface.top + 4),
          bottomY: Math.floor(surface.bottom - 4),
        };
      }, SURFACE_SELECTOR);
      const begin = () => dispatchMarqueePointerAt("pointerdown", points.startX, points.startY);

      expect(await begin()).toBe(true);
      await dispatchMarqueePointerAt("pointermove", points.insideX, points.startY);
      await expect(rectangle).toBeDisplayed();
      expect(await selection()).toEqual(["Root paragraph with projected source."]);
      expect(
        await rectangle.execute((element) => Math.round(element.getBoundingClientRect().width)),
      ).toBe(points.insideX - points.startX);
      await waitForPopup(false);
      await expect($("[data-leafdown-block-insert]")).not.toBeDisplayed();

      await dispatchMarqueePointerAt("pointermove", points.insideX + 72, points.bottomY);
      await browser.waitUntil(async () => (await scrollTop()) > 60, {
        timeoutMsg: "The marquee did not scroll down.",
      });
      await browser.waitUntil(
        async () => (await selection()).includes("Asterisk item starts another list"),
        { timeoutMsg: "The marquee did not select the last block below the initial view." },
      );
      await dispatchMarqueePointerAt("pointermove", points.insideX, points.topY);
      await browser.waitUntil(async () => (await scrollTop()) === 0);
      const reversedRange = ["Block selection fixture", "Root paragraph with projected source."];
      await browser.waitUntil(
        async () => JSON.stringify(await selection()) === JSON.stringify(reversedRange),
      );

      await dispatchMarqueePointerAt("pointerup", points.insideX, points.topY);
      await expect(rectangle).not.toBeDisplayed();
      await waitForPopup(true);
      expect(await selection()).toEqual(reversedRange);
      expect(
        await browser.execute(() => document.activeElement?.classList.contains("ProseMirror")),
      ).toBe(true);
      await expect($("[data-testid=document-tab][data-active] [data-unsaved]")).not.toExist();

      expect(await begin()).toBe(true);
      await dispatchMarqueePointerAt("pointermove", points.insideX, points.startY + 6);
      await expect(rectangle).toBeDisplayed();
      expect(await selection()).toEqual(["Root paragraph with projected source."]);
      await browser.keys(Key.Escape);
      await dispatchMarqueePointerAt("pointerup", points.insideX, points.startY + 6);
      await expect(rectangle).not.toBeDisplayed();
      await waitForPopup(false);
      expect(await selection()).toEqual(reversedRange);
      await expect($("[data-testid=document-tab][data-active] [data-unsaved]")).not.toExist();

      const handle = $(await getHandleSelectorForText("Root paragraph with projected source."));
      await clickAt(await getHandlePoint(handle));
      await waitForPopup(true);
      expect(await selection()).toEqual(["Root paragraph with projected source."]);

      const nestedSecond = await getGeometryForText("Nested second");
      const nestedFirst = await getGeometryForText("Nested first");
      const firstY = Math.round(nestedFirst.blockTop + nestedFirst.blockHeight / 2);
      const secondX = Math.round(nestedSecond.blockLeft + 6);
      const secondY = Math.round(nestedSecond.blockTop + nestedSecond.blockHeight / 2);
      expect(await dispatchMarqueePointerAt("pointerdown", points.startX, firstY)).toBe(true);
      await dispatchMarqueePointerAt("pointermove", secondX, secondY);
      await expect(rectangle).toBeDisplayed();
      expect(await selection()).toEqual(["Nested first", "Nested second"]);
      await dispatchMarqueePointerAt("pointerup", secondX, secondY);

      expect(await dispatchMarqueePointerAt("pointerdown", points.marginX, points.startY)).toBe(
        true,
      );
      await dispatchMarqueePointerAt("pointermove", points.insideX, points.startY);
      await expect(rectangle).toBeDisplayed();
      expect(await selection()).toEqual(["Root paragraph with projected source."]);
      await dispatchMarqueePointerAt("pointerup", points.insideX, points.startY);
      await waitForPopup(true);

      await dispatchMarqueePointerAt("pointerdown", points.marginX, points.startY);
      await dispatchMarqueePointerAt("pointerup", points.marginX, points.startY);
      await waitForPopup(false);
      expect(await selection()).toEqual([]);
      await expect($("[data-testid=document-tab][data-active] [data-unsaved]")).not.toExist();

      expect(await dispatchMarqueePointerAt("pointerdown", points.insideX, points.gapY)).toBe(true);
      await dispatchMarqueePointerAt("pointermove", points.insideX, points.startY);
      await expect(rectangle).toBeDisplayed();
      expect(await selection()).toEqual(["Root paragraph with projected source."]);
      await dispatchMarqueePointerAt("pointerup", points.insideX, points.startY);
      await waitForPopup(true);
    } finally {
      await dispatchMarqueePointerAt("pointercancel", 0, 0);
      await browser.setWindowSize(originalWindowSize.width, originalWindowSize.height);
    }
  });

  it("renders and operates hierarchical gutters in the assembled app", async () => {
    const { blocks } = await getDesktopE2ERunContext();
    await closeAllDocuments();
    await openRecentPath(path.dirname(blocks.path));
    await openRecentPath(blocks.path);
    await expect($("[data-testid=active-document-host] .ProseMirror")).toBeDisplayed();
    await expect($('[data-testid="document-tab"][data-active]')).toHaveText(
      path.basename(blocks.path),
    );
    await expect($('[data-slot="toast"][data-type="success"]')).not.toExist();
    await dismissToasts();

    await moveToHandle($(await getHandleSelectorForText("Nested second")));
    await browser.waitUntil(
      async () => (await findGeometryForText("Nested second"))?.handleOpacity === "1",
      { timeoutMsg: "Moving over the nested handle did not reveal it." },
    );
    await $('[data-testid="status-bar"]').moveTo();
    await browser.waitUntil(
      async () => (await handleGeometry()).every(({ handleOpacity }) => handleOpacity === "0"),
      { timeoutMsg: "A block handle stayed visible after moving to the status bar." },
    );

    const wideGeometry = await handleGeometry();
    expect(wideGeometry.length).toBeGreaterThanOrEqual(9);
    for (const [before, after] of [
      ["Nested first", "Nested second"],
      ["Hyphen item", "Second hyphen item"],
      ["Second hyphen item", "Plus item starts another list"],
      ["Plus item starts another list", "Asterisk item starts another list"],
    ]) {
      expect(Math.abs((await listItemGap(before, after)) - 8)).toBeLessThan(0.5);
    }
    const paragraphToListGap = await browser.execute(() => {
      const paragraph = Array.from(
        document.querySelectorAll<HTMLElement>(
          "[data-testid=active-document-host] .ProseMirror > p",
        ),
      ).find((node) => node.textContent?.startsWith("Root paragraph with"));
      const list = paragraph?.nextElementSibling;
      if (!paragraph || !list || list.tagName !== "UL") {
        throw new Error("Root paragraph and adjacent list were not found.");
      }
      return list.getBoundingClientRect().top - paragraph.getBoundingClientRect().bottom;
    });
    expect(Math.abs(paragraphToListGap - 16)).toBeLessThan(0.5);
    expect(wideGeometry.every(({ handleRight, blockLeft }) => handleRight <= blockLeft + 0.5)).toBe(
      true,
    );
    expect(wideGeometry.every(({ label, tabIndex }) => Boolean(label) && tabIndex === -1)).toBe(
      true,
    );
    const listItemLefts = new Set(
      wideGeometry.filter(({ blockTag }) => blockTag === "LI").map(({ blockLeft }) => blockLeft),
    );
    expect(listItemLefts.size).toBeGreaterThanOrEqual(2);

    await browser.setWindowSize(680, 720);
    await expect($('#article-navigator + [data-slot="resizable-handle"]')).toHaveAttribute(
      "aria-orientation",
      "vertical",
    );
    const breadcrumbRows = await $('[aria-label="Document path"] ol').execute(
      (list) => new Set([...list.children].map((item) => item.getBoundingClientRect().top)).size,
    );
    expect(breadcrumbRows).toBe(1);
    await browser.waitUntil(async () =>
      (await handleGeometry()).every(
        ({ blockLeft, handleLeft, handleRight }) =>
          handleLeft >= 0 && handleRight <= blockLeft + 0.5 && blockLeft < 640,
      ),
    );

    const multilineGeometry = await getGeometryForText("Root paragraph with projected source.");
    await moveToBlock(multilineGeometry.pos);
    await browser.waitUntil(async () => {
      const geometry = await handleGeometry();
      return geometry.find(({ pos }) => pos === multilineGeometry.pos)?.handleOpacity === "1";
    });
    const collapsedMultiline = await getGeometryForText("Root paragraph with projected source.");
    expect(collapsedMultiline.handleHeight).toBe(collapsedMultiline.blockHeight);
    expect(collapsedMultiline.blockHeight).toBeGreaterThan(collapsedMultiline.firstLineHeight);
    expect(collapsedMultiline.barHeight).toBe(16);
    expect(
      Math.abs(
        collapsedMultiline.barTop +
          collapsedMultiline.barHeight / 2 -
          collapsedMultiline.firstLineHeight / 2,
      ),
    ).toBeLessThan(0.5);

    const firstGeometry = await getGeometryForText("Nested first");
    await moveToBlock(firstGeometry.pos);
    await browser.waitUntil(async () => {
      const geometry = await handleGeometry();
      return geometry.find(({ pos }) => pos === firstGeometry.pos)?.handleOpacity === "1";
    });

    const hoveredGeometry = await handleGeometry();
    expect(
      hoveredGeometry.every(({ handleOpacity, pos }) =>
        pos === firstGeometry.pos ? handleOpacity === "1" : handleOpacity === "0",
      ),
    ).toBe(true);

    const first = $(await getHandleSelectorForText("Nested first"));
    await moveToHandle(first);
    await browser.waitUntil(async () => {
      const geometry = await handleGeometry();
      const hovered = geometry.find(({ pos }) => pos === firstGeometry.pos);
      return (
        hovered !== undefined &&
        Math.abs(hovered.barHeight - hovered.blockHeight) < 0.5 &&
        hovered.barWidth === 3
      );
    });

    await dispatchHandleGesture(first);
    await expect($("[data-testid='editor-context-popup']")).toBeDisplayed();
    const popupRows = await browser.execute(() => {
      const popup = document.querySelector<HTMLElement>("[data-testid='editor-context-popup']")!;
      const bounds = popup.getBoundingClientRect();
      const groups = new Map<string, DOMRect[]>();

      for (const control of popup.querySelectorAll<HTMLElement>("[data-toolbar-row]")) {
        const key = control.dataset.toolbarRow!;
        const row = groups.get(key) ?? [];
        row.push(control.getBoundingClientRect());
        groups.set(key, row);
      }

      return [...groups.values()].map((row) => ({
        count: row.length,
        leadingSpace: row[0].left - bounds.left,
        trailingSpace: bounds.right - row.at(-1)!.right,
        widths: row.map((control) => control.width),
      }));
    });
    expect(popupRows.some(({ count }) => count === 4)).toBe(true);
    expect(popupRows.filter(({ count }) => count === 1).length).toBeGreaterThanOrEqual(5);
    for (const row of popupRows) {
      expect(row.leadingSpace).toBeGreaterThanOrEqual(0);
      expect(row.trailingSpace).toBeGreaterThanOrEqual(0);
      expect(row.leadingSpace).toBeLessThanOrEqual(8);
      expect(row.trailingSpace).toBeLessThanOrEqual(8);
      expect(Math.max(...row.widths) - Math.min(...row.widths)).toBeLessThan(1);
    }
    const selectedFirstGeometry = await getGeometryForText("Nested first");
    expect(Math.abs(selectedFirstGeometry.blockLeft - firstGeometry.blockLeft)).toBeLessThan(0.5);
    await expect($("aria/Bold")).not.toExist();
    expect(
      await browser.execute(() => document.activeElement?.classList.contains("ProseMirror")),
    ).toBe(true);
    await expect($(".leafdown-block-selection-status[role='status']")).toHaveText(
      "List item selected",
    );

    const second = $(await getHandleSelectorForText("Nested second"));
    await dispatchHandleGesture(second, true);

    await browser.waitUntil(
      async () => (await $$(".leafdown-selected-block").getElements()).length === 2,
    );
    await expect($(".leafdown-block-selection-status[role='status']")).toHaveText(
      "2 blocks selected",
    );

    const rootHandle = $(await getHandleSelectorForText("Root paragraph with projected source."));
    await dispatchHandleGesture(rootHandle);
    const selectedRootGeometry = await getGeometryForText("Root paragraph with projected source.");
    expect(Math.abs(selectedRootGeometry.blockLeft - multilineGeometry.blockLeft)).toBeLessThan(
      0.5,
    );
    await browser.keys("Escape");
    await expect($("[data-testid='editor-context-popup']")).not.toExist();

    const secondHyphen = $(await getHandleSelectorForText("Second hyphen item"));
    const plus = $(await getHandleSelectorForText("Plus item starts another list"));
    await secondHyphen.execute((node) => {
      for (const type of ["mousedown", "mouseup"] as const) {
        node.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, cancelable: true }));
      }
    });
    await dispatchHandleGesture(plus, true);

    await browser.waitUntil(async () => {
      const selected = await browser.execute(() =>
        Array.from(document.querySelectorAll<HTMLElement>(".leafdown-selected-block")).map(
          (block) => ({ tag: block.tagName, text: block.textContent?.trim() ?? "" }),
        ),
      );
      return (
        selected.length === 2 &&
        selected.every(({ tag }) => tag === "LI") &&
        selected[0]?.text === "Second hyphen item" &&
        selected[1]?.text === "Plus item starts another list"
      );
    });
    await dispatchHandleGesture($(await getHandleSelectorForText("Nested first")));
    expect(
      await browser.execute(() => document.activeElement?.classList.contains("ProseMirror")),
    ).toBe(true);
    expect(await dispatchEditorKey("a", { ctrlKey: true })).toBe(true);
    await expect($(".leafdown-block-selection-status[role='status']")).toHaveText(
      "2 blocks selected",
    );
    expect(await dispatchEditorKey("ArrowUp")).toBe(true);
    await expect($(".leafdown-block-selection-status[role='status']")).toHaveText(
      "List item selected",
    );
    expect(await dispatchEditorKey("ArrowDown", { shiftKey: true })).toBe(true);
    await expect($(".leafdown-block-selection-status[role='status']")).toHaveText(
      "2 blocks selected",
    );
    expect(await dispatchEditorKey("Enter")).toBe(true);
    await expect($$(".leafdown-selected-block")).toBeElementsArrayOfSize(0);

    await dispatchHandleGesture(first);
    await dispatchEditorKey("a", { ctrlKey: true });
    await dispatchEditorKey("a", { ctrlKey: true });
    await dispatchEditorKey("a", { ctrlKey: true });
    await expect($(".leafdown-block-selection-status[role='status']")).toHaveText(
      "Document selected",
    );

    await mkdir(ARTIFACTS_DIR, { recursive: true });
    await browser.saveScreenshot(path.join(ARTIFACTS_DIR, "block-selection.png"));

    await browser.keys(Key.Escape);
    await expect($("[data-testid='editor-context-popup']")).not.toExist();

    const operationHandle = $(await getHandleSelectorForText("Nested first"));
    await operationHandle.scrollIntoView();
    await operationHandle.execute((node) => {
      for (const type of ["mousedown", "mouseup"] as const) {
        node.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, cancelable: true }));
      }
    });
    await expect($("[data-testid='editor-context-popup']")).toBeDisplayed();
    await expect(
      $('[role="toolbar"][aria-label="Context actions"] button[aria-label="Move block up"]'),
    ).toHaveAttribute("data-disabled");
    await expect(
      $('[role="toolbar"][aria-label="Context actions"] button[aria-label="Move block down"]'),
    ).not.toHaveAttribute("data-disabled");
    await $(
      '[role="toolbar"][aria-label="Context actions"] button[aria-label="Move block down"]',
    ).click();
    await expect(
      $('[role="toolbar"][aria-label="Context actions"] button[aria-label="Move block up"]'),
    ).not.toHaveAttribute("data-disabled");
    await browser.keys(Key.Escape);
    const movedTexts = await listItemTexts();
    expect(movedTexts.join(" | ")).toContain("Nested second | Nested first");
    await browser.waitUntil(() =>
      browser.execute(() => document.activeElement?.classList.contains("ProseMirror")),
    );
    await browser.keys([Key.Ctrl, "z", Key.NULL]);
    await browser.waitUntil(async () => {
      const texts = await listItemTexts();
      return texts.indexOf("Nested first") < texts.indexOf("Nested second");
    });

    await browser.keys([Key.Alt, Key.ArrowDown, Key.NULL]);
    const keyboardMovedTexts = await listItemTexts();
    expect(keyboardMovedTexts.join(" | ")).toContain("Nested second | Nested first");
    await browser.keys([Key.Ctrl, "z", Key.NULL]);
    await browser.waitUntil(async () => {
      const texts = await listItemTexts();
      return texts.indexOf("Nested first") < texts.indexOf("Nested second");
    });

    const dragHandle = $(await getHandleSelectorForText("Nested first"));
    await dragHandle.scrollIntoView();
    const start = await getHandlePoint(dragHandle);
    const target = await getGeometryForText("Nested second");
    await browser
      .action("pointer")
      .move({ origin: "viewport", x: start.x, y: start.y })
      .down({ button: 0 })
      .move({ origin: "viewport", x: start.x, y: start.y + 8, duration: 200 })
      .move({
        origin: "viewport",
        x: Math.round(target.blockLeft + 20),
        y: Math.round(target.blockTop + target.blockHeight - 3),
        duration: 400,
      })
      .up({ button: 0 })
      .perform();
    const textsAfterDrag = await listItemTexts();
    expect(textsAfterDrag.join(" | ")).toContain("Nested second | Nested first");

    await browser.keys([Key.Ctrl, "z", Key.NULL]);
    await browser.waitUntil(async () => {
      const texts = await listItemTexts();
      return texts.indexOf("Nested first") < texts.indexOf("Nested second");
    });

    const firstNested = $(await getHandleSelectorForText("Nested first"));
    const secondNested = $(await getHandleSelectorForText("Nested second"));
    await dispatchHandleGesture(firstNested);
    await dispatchHandleGesture(secondNested, true);
    await expect($(".leafdown-block-selection-status[role='status']")).toHaveText(
      "2 blocks selected",
    );
    const cutPayload = await cutSelectedBlocks();
    expect(cutPayload.text).toContain("Nested first");
    expect(cutPayload.text).toContain("Nested second");
    expect(cutPayload.html).toContain("Nested first");
    await browser.waitUntil(async () =>
      browser.execute(
        () =>
          !document
            .querySelector("[data-testid=active-document-host] .ProseMirror")
            ?.textContent?.includes("Nested first"),
      ),
    );
    await expect($("[data-testid=active-document-host] .ProseMirror")).toHaveText(
      expect.stringContaining("Parent item"),
    );
    await expect($("[data-testid=active-document-host] .ProseMirror")).not.toHaveText(
      expect.stringContaining("Nested second"),
    );
    await browser.saveScreenshot(path.join(ARTIFACTS_DIR, "block-selection-cut.png"));

    await browser.keys([Key.Ctrl, "z", Key.NULL]);
    await browser.waitUntil(async () =>
      browser.execute(() =>
        document
          .querySelector("[data-testid=active-document-host] .ProseMirror")
          ?.textContent?.includes("Nested second"),
      ),
    );
    await expect($$(".leafdown-selected-block")).toBeElementsArrayOfSize(2);
    await browser.execute(({ text, html }) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      clipboardData.setData("text/html", html);
      const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData });
      document
        .querySelector("[data-testid=active-document-host] .ProseMirror")
        ?.dispatchEvent(event);
    }, cutPayload);
    await browser.waitUntil(async () =>
      browser.execute(() =>
        document
          .querySelector("[data-testid=active-document-host] .ProseMirror")
          ?.textContent?.includes("Nested first"),
      ),
    );
    const pastedItems = await listItemTexts();
    expect(pastedItems.join(" | ")).toContain("Parent itemNested firstNested second");
    await browser.saveScreenshot(path.join(ARTIFACTS_DIR, "block-selection-pasted.png"));

    const pastedFirst = $(await getHandleSelectorForText("Nested first"));
    await dispatchHandleGesture(pastedFirst);
    expect(await dispatchEditorKey("Delete")).toBe(true);
    await browser.waitUntil(async () =>
      browser.execute(
        () =>
          !document
            .querySelector("[data-testid=active-document-host] .ProseMirror")
            ?.textContent?.includes("Nested first"),
      ),
    );
    await expect($("[data-testid=active-document-host] .ProseMirror")).toHaveText(
      expect.stringContaining("Nested second"),
    );
    await browser.saveScreenshot(path.join(ARTIFACTS_DIR, "block-selection-deleted.png"));
    await browser.keys([Key.Ctrl, "z", Key.NULL]);
    await expect($("[data-testid=active-document-host] .ProseMirror")).toHaveText(
      expect.stringContaining("Nested first"),
    );

    const crossParentStart = $(await getHandleSelectorForText("Second hyphen item"));
    const crossParentEnd = $(await getHandleSelectorForText("Plus item starts another list"));
    await dispatchHandleGesture(crossParentStart);
    await dispatchHandleGesture(crossParentEnd, true);
    await expect($(".leafdown-block-selection-status[role='status']")).toHaveText(
      "2 blocks selected",
    );
    const crossParentPayload = await cutSelectedBlocks();
    expect(crossParentPayload.text).toContain("Second hyphen item");
    expect(crossParentPayload.text).toContain("Plus item starts another list");
    expect(crossParentPayload.text).not.toContain("Hyphen item\n");
    expect(crossParentPayload.text).not.toContain("Asterisk item starts another list");
    await expect($("[data-testid=active-document-host] .ProseMirror")).toHaveText(
      expect.stringContaining("Hyphen item"),
    );
    await expect($("[data-testid=active-document-host] .ProseMirror")).toHaveText(
      expect.stringContaining("Asterisk item starts another list"),
    );
    await expect($("[data-testid=active-document-host] .ProseMirror")).not.toHaveText(
      expect.stringContaining("Second hyphen item"),
    );
    await expect($("[data-testid=active-document-host] .ProseMirror")).not.toHaveText(
      expect.stringContaining("Plus item starts another list"),
    );
    await browser.keys([Key.Ctrl, "z", Key.NULL]);
    await expect($("[data-testid=active-document-host] .ProseMirror")).toHaveText(
      expect.stringContaining("Plus item starts another list"),
    );
  });

  it("keeps gutter controls and their hit areas inside the scrolled document view", async () => {
    const { blocks } = await getDesktopE2ERunContext();
    await closeAllDocuments();
    await openRecentPath(blocks.path);
    const originalWindowSize = await browser.getWindowSize();
    await browser.setWindowSize(640, 400);
    await browser.keys(Key.Escape);
    await expect($("[data-testid='editor-context-popup']")).not.toExist();
    await expect($("[data-testid=active-document-host] .ProseMirror")).toHaveText(
      expect.stringContaining("Quote second"),
    );
    await dismissToasts();

    for (const [text, edge] of [
      ["Parent itemNested firstNested second", "top"],
      ["Quote firstQuote second", "bottom"],
    ] as const) {
      const { pos } = await getGeometryForText(text);
      await browser.execute(
        (blockPos, side, surfaceSelector) => {
          const viewport = document.querySelector<HTMLElement>(surfaceSelector);
          const block = Array.from(
            document.querySelectorAll<RenderedNode>(
              "[data-testid=active-document-host] .ProseMirror *",
            ),
          ).find(
            (element) =>
              element.pmViewDesc?.dom === element &&
              element.pmViewDesc.node !== undefined &&
              element.pmViewDesc.posBefore === Number(blockPos),
          );
          if (!viewport || !block) throw new Error("Document view or block was not found.");
          const surface = viewport.getBoundingClientRect();
          const rect = block.getBoundingClientRect();
          viewport.scrollTop +=
            rect.top + rect.height / 2 - (side === "top" ? surface.top : surface.bottom);
        },
        pos,
        edge,
        SURFACE_SELECTOR,
      );

      const boundary = await browser.waitUntil(
        () =>
          browser.execute(
            (blockPos, side, surfaceSelector) => {
              const viewport = document.querySelector<HTMLElement>(surfaceSelector);
              const block = Array.from(
                document.querySelectorAll<RenderedNode>(
                  "[data-testid=active-document-host] .ProseMirror *",
                ),
              ).find(
                (element) =>
                  element.pmViewDesc?.dom === element &&
                  element.pmViewDesc.node !== undefined &&
                  element.pmViewDesc.posBefore === Number(blockPos),
              );
              const gutter = document.querySelector<HTMLElement>(
                `.leafdown-block-gutter[data-leafdown-block-pos="${blockPos}"]`,
              );
              if (!viewport || !block || !gutter) return false;
              const surface = viewport.getBoundingClientRect();
              const rect = block.getBoundingClientRect();
              const edgeY = side === "top" ? surface.top : surface.bottom;
              if (rect.top >= edgeY || rect.bottom <= edgeY) return false;
              const gutterRect = gutter.getBoundingClientRect();
              const visibleTop = Math.max(rect.top, surface.top);
              const visibleBottom = Math.min(rect.bottom, surface.bottom);
              if (
                Math.abs(gutterRect.top - visibleTop) > 0.5 ||
                Math.abs(gutterRect.bottom - visibleBottom) > 0.5
              ) {
                return false;
              }
              const gutters = Array.from(
                document.querySelectorAll<HTMLElement>(".leafdown-block-gutter:not([hidden])"),
              ).map((node) => node.getBoundingClientRect());
              const slot = gutter.querySelector(".leafdown-block-gutter__insertion-slot");
              const handle = gutter.querySelector("[data-leafdown-block-handle]");
              if (!slot || !handle) return false;
              const slotRect = slot.getBoundingClientRect();
              const handleRect = handle.getBoundingClientRect();
              const outsideY = side === "top" ? surface.top - 2 : surface.bottom + 2;
              return {
                contained: gutters.every(
                  ({ top, bottom }) => top >= surface.top - 0.5 && bottom <= surface.bottom + 0.5,
                ),
                handleOutsideHit: Boolean(
                  document
                    .elementFromPoint(handleRect.left + handleRect.width / 2, outsideY)
                    ?.closest(".leafdown-block-gutter-layer"),
                ),
                insideY: Math.round(side === "top" ? surface.top + 3 : surface.bottom - 3),
                outsideY: Math.round(outsideY),
                slotX: Math.round(slotRect.left + slotRect.width / 2),
              };
            },
            pos,
            edge,
            SURFACE_SELECTOR,
          ),
        { timeoutMsg: `Gutter did not fit the visible part of "${text}" at the ${edge} edge.` },
      );
      if (!boundary) throw new Error("Boundary geometry was not measured.");
      expect(boundary.contained).toBe(true);
      expect(boundary.handleOutsideHit).toBe(false);

      const button = $("[data-leafdown-block-insert]");
      await browser
        .action("pointer")
        .move({ duration: 0, origin: "viewport", x: boundary.slotX, y: boundary.insideY })
        .perform();
      await expect(button).toBeDisplayed();
      expect(
        await browser.execute(
          ({ x, y }) =>
            Boolean(document.elementFromPoint(x, y)?.closest("[data-leafdown-block-insert]")),
          { x: boundary.slotX, y: boundary.outsideY },
        ),
      ).toBe(false);
      await browser
        .action("pointer")
        .move({ duration: 0, origin: "viewport", x: boundary.slotX, y: boundary.outsideY })
        .perform();
      await expect(button).not.toBeDisplayed();
    }

    await browser.setWindowSize(originalWindowSize.width, originalWindowSize.height);
  });
});
