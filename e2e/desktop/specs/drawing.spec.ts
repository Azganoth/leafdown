import { $, browser, expect } from "@wdio/globals";
import { readFile, stat } from "node:fs/promises";
import { Key } from "webdriverio";

import { getDesktopE2ERunContext } from "../support/runContext.js";
import { findMenuItem, openMenu, openRecentPath, selectFileMenuItem } from "../support/ui.js";

interface SavedDrawing {
  objects: { pressures?: number[]; id: string; label?: unknown; color: string; width: number }[];
}

type PointerStep = [
  type: "pointerdown" | "pointermove" | "pointerup",
  x: number,
  y: number,
  buttons: 0 | 1,
  pressure?: number,
];

// The embedded driver sends mouse events for pointer actions. Edgeless tracks
// primary pointer events, including the held button during a drag.
const pointOnSurface = (...steps: PointerStep[]) =>
  browser.execute((events) => {
    for (const [type, x, y, buttons, pressure] of events) {
      const target = document.elementFromPoint(x, y);
      if (!target?.closest(".affine-edgeless-viewport"))
        throw new Error("Drawing surface is obscured");
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          isPrimary: true,
          pointerId: 1,
          pointerType: "mouse",
          clientX: x,
          clientY: y,
          button: type === "pointermove" ? -1 : 0,
          buttons,
          pressure: pressure ?? (buttons ? 0.5 : 0),
        }),
      );
    }
  }, steps);

const selectTool = async (tool: "connector" | "shape" | "brush" | "highlighter") => {
  const toolbar = $(".drawing-surface edgeless-toolbar-widget");
  await toolbar.waitForDisplayed();
  // Edgeless starts at desktop width and pages its tools after measuring the modal.
  await browser.waitUntil(() =>
    toolbar.execute(
      (node) =>
        "containerWidth" in node && Math.abs(Number(node.containerWidth) - node.clientWidth) < 1,
    ),
  );
  await browser.waitUntil(
    () =>
      toolbar.execute((node) => {
        const zoom = document
          .querySelector(".drawing-surface affine-edgeless-zoom-toolbar-widget")
          ?.getBoundingClientRect();
        const dock = node.shadowRoot
          ?.querySelector(".edgeless-toolbar-container")
          ?.getBoundingClientRect();
        return !!(
          zoom?.width &&
          dock?.width &&
          (zoom.right <= dock.left || zoom.bottom <= dock.top)
        );
      }),
    { timeoutMsg: "Drawing zoom controls overlap the tool dock." },
  );
  const selector = `edgeless-${tool === "highlighter" || tool === "brush" ? "pen" : tool}-tool-button`;
  await browser.waitUntil(
    async () => {
      if (await toolbar.shadow$$(selector).length) return true;
      if (tool === "connector") return false;
      const direction = tool === "highlighter" ? "prev" : "next";
      const arrow = toolbar.shadow$(`.senior-nav-button-wrapper.${direction} .senior-nav-button`);
      if (!(await arrow.isDisplayed()) || (await arrow.getAttribute("disabled")) !== null)
        return false;
      await arrow.click();
      return false;
    },
    { timeoutMsg: `The drawing toolbar did not show ${tool}` },
  );
  const button = toolbar.shadow$(selector);
  // The driver calls click() on the exact element, bypassing its shadow children.
  const control = {
    connector: ".edgeless-connector-button",
    shape: "edgeless-toolbar-shape-draggable",
    brush: ".edgeless-pen-button",
    highlighter: ".edgeless-pen-button",
  }[tool];
  await button.shadow$(control).click();
  await expect($(".drawing-surface edgeless-editor")).toHaveAttribute(
    "data-tool",
    tool === "highlighter" ? "brush" : tool,
  );
  if (tool === "highlighter") {
    const menu = button.shadow$("edgeless-pen-menu");
    const highlighter = menu.shadow$("button[aria-label=Highlighter]");
    const pen = menu.shadow$("button[aria-label=Pen]");
    await highlighter.waitForDisplayed();
    const raisedTool = () =>
      menu.execute((node) => {
        const penTip = node.shadowRoot?.querySelector("button[aria-label=Pen] svg");
        const highlighterTip = node.shadowRoot?.querySelector("button[aria-label=Highlighter] svg");
        if (!penTip || !highlighterTip) throw new Error("Missing brush illustrations");
        const offset =
          penTip.getBoundingClientRect().top - highlighterTip.getBoundingClientRect().top;
        return offset < 0 ? "pen" : offset > 0 ? "highlighter" : null;
      });
    await expect(pen).toHaveAttribute("aria-pressed", "true");
    await browser.waitUntil(async () => (await raisedTool()) === "pen");
    await highlighter.click();
    await expect(highlighter).toHaveAttribute("aria-pressed", "true");
    await expect(pen).toHaveAttribute("aria-pressed", "false");
    await browser.waitUntil(async () => (await raisedTool()) === "highlighter");
  }
};

const draw = async (tool: "shape" | "brush" | "highlighter") => {
  await selectTool(tool);
  const surface = $(".drawing-surface .affine-edgeless-viewport");
  const { width, height } = await surface.getSize();
  const { x, y } = await surface.getLocation();
  const left = Math.round(x + width * (tool === "shape" ? 0.32 : 0.55));
  const top = Math.round(y + height * 0.44);
  await pointOnSurface(
    ["pointerdown", left, top, 1],
    ["pointermove", left + 25, top + 15, 1, tool === "highlighter" ? 0.25 : 0.5],
    ["pointermove", left + 50, top + 31, 1, tool === "highlighter" ? 0.75 : 0.5],
    ["pointermove", left + 108, top + 64, 1],
    ["pointerup", left + 108, top + 64, 0],
  );
  await $(".drawing-surface button[aria-label=Undo]").waitForEnabled();
  if (tool === "shape") {
    const cx = left + 52;
    const cy = top + 43;
    await expect($(".drawing-surface edgeless-editor")).toHaveAttribute("data-tool", "default");
    // BlockSuite dispatches double-clicks to the last hovered canvas element.
    await pointOnSurface(["pointermove", cx, cy, 0]);
    await pointOnSurface(
      ["pointerdown", cx, cy, 1],
      ["pointerup", cx, cy, 0],
      ["pointerdown", cx, cy, 1],
      ["pointerup", cx, cy, 0],
    );
    const label = $('edgeless-shape-text-editor [contenteditable="true"]');
    await label.waitForDisplayed();
    // Synthetic key presses do not raise beforeinput on contenteditable labels.
    await label.execute((node) => {
      node.dispatchEvent(
        new InputEvent("beforeinput", {
          inputType: "insertText",
          data: "Alpha",
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
    });
    await expect(label).toHaveText("Alpha");
    await browser.keys("Escape");
    await $("edgeless-shape-text-editor").waitForExist({ reverse: true });
    await expect($("edgeless-editor")).toBeDisplayed();
  } else await $(".drawing-surface button[aria-label=Done]").click();
};

describe("linked drawing frames", () => {
  it("inserts a preview, edits the shared surface and saves its companion", async () => {
    const { drawing } = await getDesktopE2ERunContext();
    await openRecentPath(drawing.path);
    await $("[data-testid=active-document-host] .ProseMirror > p:first-of-type").click();
    await $('button[aria-label="Drawing surface"]').click();
    const surface = $(".drawing-surface .affine-edgeless-viewport");
    await surface.waitForDisplayed();
    const done = $(".drawing-surface button[aria-label=Done]");
    await browser.tauri.execute(({ core }) =>
      core.invoke("plugin:window|set_focus", { label: "main" }),
    );
    await browser.waitUntil(
      () =>
        browser.execute(
          () => document.hasFocus() && document.activeElement?.matches("editor-host") === true,
        ),
      { timeoutMsg: "The drawing canvas did not receive native keyboard focus." },
    );
    // The embedded driver dispatches synthetic key events without native Tab traversal.
    const allowsTab = await browser.execute(() =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          code: "Tab",
          bubbles: true,
          composed: true,
          cancelable: true,
        }),
      ),
    );
    expect(allowsTab).toBe(true);
    expect(await done.execute((button) => button.tabIndex)).toBe(0);
    await done.execute((button) => button.focus());
    await expect(done).toBeFocused();
    await browser.keys(Key.ArrowDown);
    await expect($('.drawing-surface button[aria-label="Fit drawing"]')).toBeFocused();
    await browser.keys(Key.ArrowUp);
    await expect(done).toBeFocused();
    const { width, height } = await surface.getSize();
    const { x, y } = await surface.getLocation();
    const start = { x: Math.round(x + width * 0.32), y: Math.round(y + height * 0.45) };
    const end = { x: Math.round(x + width * 0.68), y: start.y };
    await selectTool("connector");
    await pointOnSurface(
      ["pointerdown", start.x, start.y, 1],
      ["pointerup", start.x, start.y, 0],
      ["pointermove", end.x, end.y, 0],
    );
    const undo = $(".drawing-surface button[aria-label=Undo]");
    await expect(undo).not.toBeEnabled();
    await pointOnSurface(["pointerdown", end.x, end.y, 1], ["pointerup", end.x, end.y, 0]);
    await undo.waitForEnabled();
    const redo = $(".drawing-surface button[aria-label=Redo]");
    for (const shortcut of [
      [Key.Ctrl, "y"],
      [Key.Ctrl, Key.Shift, "z"],
    ]) {
      await done.execute((button) => button.focus());
      await browser.keys([Key.Ctrl, "z", Key.NULL]);
      await redo.waitForEnabled();
      await $(".drawing-surface edgeless-editor[inert]").waitForExist({ reverse: true });
      await expect(undo).not.toBeEnabled();
      await browser.keys([...shortcut, Key.NULL]);
      await undo.waitForEnabled();
      await $(".drawing-surface edgeless-editor[inert]").waitForExist({ reverse: true });
      await expect(redo).not.toBeEnabled();
    }
    await done.click();
    await expect($(".drawing-frame")).not.toExist();
    await $("[data-testid=active-document-host] .ProseMirror > p:first-of-type").click();
    await openMenu("Insert");
    await (await findMenuItem((text) => text === "Drawing frame...")).click();
    await $("button=New frame").click();
    const frame = $("[data-testid=active-document-host] .drawing-frame");
    await expect(frame).toBeDisplayed();
    // The embedded driver's doubleClick emits two clicks without a dblclick.
    await frame.execute((node) => {
      node.dispatchEvent(
        new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }),
      );
    });
    await draw("shape");
    await draw("highlighter");
    await selectFileMenuItem("Save");
    await browser.waitUntil(async () =>
      (await readFile(drawing.path, "utf8")).includes("leafdown-frame:"),
    );
    const bytes = await readFile(drawing.path + ".drawing.json", "utf8");
    const saved: SavedDrawing = JSON.parse(bytes);
    expect(saved).toMatchObject({
      version: 1,
      objects: [
        { kind: "connector" },
        { kind: "shape", text: "Alpha", label: { align: "center" } },
        { kind: "highlighter" },
      ],
    });
    expect(new Set(saved.objects[2].pressures).size).toBeGreaterThan(1);
    await expect(frame.$("img")).toHaveAttribute("src", expect.stringContaining("blob:"));
    const markdown = await readFile(drawing.path, "utf8");
    expect(markdown).not.toContain("leafdown-drawing");
    const modified = (await stat(drawing.path)).mtimeMs;
    await selectFileMenuItem("Close document");
    await expect($("[data-testid=active-document-host] .drawing-frame")).not.toExist();
    await openRecentPath(drawing.path);
    const reopened = $("[data-testid=active-document-host] .drawing-frame");
    await expect(reopened.$("img")).toHaveAttribute("src", expect.stringContaining("blob:"));
    await reopened.click();
    await browser.keys("Enter");
    await draw("brush");
    await expect($("[data-testid=active-document-host] .ProseMirror")).toBeFocused();
    await expect(reopened).toHaveElementClass("ProseMirror-selectednode");
    await selectFileMenuItem("Save");
    await browser.waitUntil(async () =>
      (await readFile(drawing.path + ".drawing.json", "utf8")).includes('"kind":"pen"'),
    );
    const next: SavedDrawing = JSON.parse(await readFile(drawing.path + ".drawing.json", "utf8"));
    expect(next.objects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "shape",
          text: "Alpha",
          id: saved.objects[1].id,
          label: saved.objects[1].label,
        }),
        expect.objectContaining({
          kind: "highlighter",
          id: saved.objects[2].id,
          color: saved.objects[2].color,
          width: saved.objects[2].width,
          pressures: saved.objects[2].pressures,
        }),
        expect.objectContaining({ kind: "pen" }),
      ]),
    );
    expect(await readFile(drawing.path, "utf8")).toBe(markdown);
    expect((await stat(drawing.path)).mtimeMs).toBe(modified);
  });
});
