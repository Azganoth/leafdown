import { $, browser, expect } from "@wdio/globals";
import { readFile, stat } from "node:fs/promises";

import { getDesktopE2ERunContext } from "../support/runContext.js";
import { findMenuItem, openMenu, openRecentPath, selectFileMenuItem } from "../support/ui.js";

describe("linked drawing frames", () => {
  it("inserts a preview, edits the shared surface and saves its companion", async () => {
    const { drawing } = await getDesktopE2ERunContext();
    await openRecentPath(drawing.path);
    await $("[data-testid=active-document-host] .ProseMirror p").click();
    await openMenu("Insert");
    await (await findMenuItem((text) => text === "Drawing frame...")).click();
    await $("button=New frame").click();
    const frame = $("[data-testid=active-document-host] .drawing-frame");
    await expect(frame).toBeDisplayed();
    await frame.doubleClick();
    await $(".drawing-surface button[title=Shape]").click();
    await $(".drawing-surface canvas").click();
    await $("button=Done").click();
    await selectFileMenuItem("Save");
    await browser.waitUntil(async () =>
      (await readFile(drawing.path, "utf8")).includes("leafdown-frame:"),
    );
    const bytes = await readFile(drawing.path + ".drawing.json", "utf8");
    expect(JSON.parse(bytes)).toMatchObject({ version: 1, objects: [{ kind: "shape" }] });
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
    await $(".drawing-surface button[title=Pen]").click();
    await $(".drawing-surface canvas").click();
    await $("button=Done").click();
    await selectFileMenuItem("Save");
    await browser.waitUntil(async () =>
      (await readFile(drawing.path + ".drawing.json", "utf8")).includes('"kind":"pen"'),
    );
    expect(await readFile(drawing.path, "utf8")).toBe(markdown);
    expect((await stat(drawing.path)).mtimeMs).toBe(modified);
  });
});
