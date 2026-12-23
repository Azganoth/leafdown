import { $, browser, expect } from "@wdio/globals";
import { readFile, stat } from "node:fs/promises";

import { getDesktopE2ERunContext } from "../support/runContext.js";
import { findMenuItem, openMenu, openRecentPath, selectFileMenuItem } from "../support/ui.js";

interface SavedDrawing {
  objects: { id: string; label?: unknown; color: string; width: number }[];
}

const draw = async (tool: "shape" | "brush" | "highlighter") => {
  const button = tool === "shape" ? "shape" : "brush";
  await $(".drawing-surface edgeless-" + button + "-tool-button").click();
  if (tool === "highlighter") {
    const highlighter = $(".drawing-surface button[aria-label=Highlighter]");
    const pen = $(".drawing-surface button[aria-label=Pen]");
    const penTip = pen.$("svg");
    const highlighterTip = highlighter.$("svg");
    await expect(pen).toHaveAttribute("aria-pressed", "true");
    await browser.waitUntil(
      async () => (await penTip.getLocation()).y < (await highlighterTip.getLocation()).y,
    );
    await highlighter.click();
    await expect(highlighter).toHaveAttribute("aria-pressed", "true");
    await expect(pen).toHaveAttribute("aria-pressed", "false");
    await browser.waitUntil(
      async () => (await highlighterTip.getLocation()).y < (await penTip.getLocation()).y,
    );
  }
  const surface = $(".drawing-surface .affine-edgeless-viewport");
  const { width, height } = await surface.getSize();
  const { x, y } = await surface.getLocation();
  const left = Math.round(x + width * (tool === "shape" ? 0.32 : 0.55));
  const top = Math.round(y + height * 0.44);
  await browser
    .action("pointer")
    .move({ x: left, y: top })
    .down()
    .move({ x: left + 25, y: top + 15, duration: 100 })
    .move({ x: left + 108, y: top + 64, duration: 200 })
    .up()
    .perform();
  await $(".drawing-surface button[aria-label=Undo]").waitForEnabled();
  if (tool === "shape") {
    await browser
      .action("pointer")
      .move({ x: left + 52, y: top + 43 })
      .down()
      .up()
      .down()
      .up()
      .perform();
    await $("edgeless-shape-text-editor").waitForExist();
    await browser.keys("Alpha");
    await browser.keys("Escape");
    await $("edgeless-shape-text-editor").waitForExist({ reverse: true });
    await expect($("edgeless-editor")).toBeDisplayed();
  } else await $(".drawing-surface button[aria-label=Done]").click();
};

describe("linked drawing frames", () => {
  it("inserts a preview, edits the shared surface and saves its companion", async () => {
    const { drawing } = await getDesktopE2ERunContext();
    await openRecentPath(drawing.path);
    await $("[data-testid=active-document-host] .ProseMirror p").click();
    await $('button[aria-label="Drawing surface"]').click();
    const surface = $(".drawing-surface .affine-edgeless-viewport");
    await surface.waitForDisplayed();
    const { width, height } = await surface.getSize();
    const { x, y } = await surface.getLocation();
    const start = { x: Math.round(x + width * 0.32), y: Math.round(y + height * 0.45) };
    const end = { x: Math.round(x + width * 0.68), y: start.y };
    await $("edgeless-connector-tool-button").click();
    await browser.action("pointer").move(start).down().up().move(end).perform();
    const undo = $(".drawing-surface button[aria-label=Undo]");
    await expect(undo).not.toBeEnabled();
    await browser.action("pointer").move(end).down().up().perform();
    await undo.waitForEnabled();
    await $(".drawing-surface button[aria-label=Done]").click();
    await expect($(".drawing-frame")).not.toExist();
    await $("[data-testid=active-document-host] .ProseMirror p").click();
    await openMenu("Insert");
    await (await findMenuItem((text) => text === "Drawing frame...")).click();
    await $("button=New frame").click();
    const frame = $("[data-testid=active-document-host] .drawing-frame");
    await expect(frame).toBeDisplayed();
    await frame.doubleClick();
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
        }),
        expect.objectContaining({ kind: "pen" }),
      ]),
    );
    expect(await readFile(drawing.path, "utf8")).toBe(markdown);
    expect((await stat(drawing.path)).mtimeMs).toBe(modified);
  });
});
