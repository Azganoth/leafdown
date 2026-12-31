import { $, browser, expect } from "@wdio/globals";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Key } from "webdriverio";

import { getDesktopE2ERunContext } from "../support/runContext.js";
import {
  closeAllDocuments,
  countDocumentTabs,
  dispatchContextMenu,
  findDocumentTab,
  findMenuItem,
  replaceEditorText,
  selectFileMenuItem,
  titledDialog,
} from "../support/ui.js";

const ACTIVE_EDITOR = "[data-testid=active-document-host] .ProseMirror";

const openFixture = async (name: string, markdown: string) => {
  const { dialogResponsePath, temporaryRoot } = await getDesktopE2ERunContext();
  const directory = path.join(temporaryRoot, "document-workspace-actions");
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, name);
  await writeFile(file, markdown);
  await writeFile(dialogResponsePath, JSON.stringify(file));
  await selectFileMenuItem("Open...");
  return file;
};

const waitForActiveEditorText = (text: string) =>
  browser.waitUntil(async () => (await $(ACTIVE_EDITOR).getText()).includes(text), {
    timeoutMsg: `The active editor did not show "${text}".`,
  });

const chooseDiscardChanges = async () =>
  (await findMenuItem((text) => text === "Discard changes…")).click();
const discardConfirmation = () => titledDialog("Unsaved changes");

describe("desktop document workspace actions", () => {
  it("discards changes from the status bar and an inactive tab without closing the file", async () => {
    const name = "discard-draft.md";
    const saved = "Original saved draft.\n";
    const file = await openFixture(name, saved);
    await waitForActiveEditorText(saved.trim());
    await replaceEditorText("Status bar draft");

    const status = $('[data-testid="status-bar-document-state"]');
    await status.click();
    await chooseDiscardChanges();
    await expect(discardConfirmation()).toHaveText(expect.stringContaining(name));
    await discardConfirmation().$("button=Keep editing").click();
    await waitForActiveEditorText("Status bar draft");
    await status.click();
    await chooseDiscardChanges();
    await discardConfirmation().$("button=Discard changes").click();
    await waitForActiveEditorText(saved.trim());
    await expect(status).not.toExist();
    await browser.waitUntil(() =>
      browser.execute(() => Boolean(document.activeElement?.closest(".ProseMirror"))),
    );

    await replaceEditorText("Inactive tab draft");
    await browser.keys([Key.Ctrl, "n", Key.NULL]);
    const fileTab = await findDocumentTab(name);
    await dispatchContextMenu(fileTab);
    await chooseDiscardChanges();
    await discardConfirmation().$("button=Discard changes").click();
    await expect(await findDocumentTab("Untitled")).toHaveAttribute("aria-selected", "true");
    await fileTab.click();
    await waitForActiveEditorText(saved.trim());
    expect(await countDocumentTabs()).toBe(2);
    expect(await readFile(file, "utf8")).toBe(saved);
    await closeAllDocuments();
  });

  it("centers list markers and the status bar dot in their respective rows", async () => {
    await openFixture("marker-alignment.md", "- Plain item\n- [ ] Task item\n");
    await waitForActiveEditorText("Task item");

    const markers = await browser.execute(() => {
      const list = document.querySelector("[data-testid=active-document-host] .ProseMirror ul")!;
      return Array.from(list.children).map((item) => {
        const marker = getComputedStyle(item, "::before");
        const line = item.querySelector("p")!.getBoundingClientRect();
        const box = item.getBoundingClientRect();
        return {
          x: box.left + parseFloat(marker.left) + parseFloat(marker.width) / 2,
          yFromLineCenter:
            box.top +
            parseFloat(marker.top) +
            parseFloat(marker.height) / 2 -
            (line.top + line.height / 2),
          mask: marker.maskImage,
        };
      });
    });
    expect(markers).toHaveLength(2);
    expect(markers[0].mask).toContain("list-bullet-disc.svg");
    expect(markers[0].x).toBeCloseTo(markers[1].x, 0);
    for (const marker of markers) expect(marker.yFromLineCenter).toBeCloseTo(0, 0);

    const editor = $(ACTIVE_EDITOR);
    await editor.click();
    await browser.keys([Key.Ctrl, Key.End, Key.NULL]);
    await editor.addValue(" draft");
    const status = $('[data-testid="status-bar-document-state"]');
    await expect(status).toHaveText("Unsaved");
    expect(
      await status.execute((state) => {
        const dot = state.querySelector('[aria-hidden="true"]')!.getBoundingClientRect();
        const label = state.lastElementChild!.getBoundingClientRect();
        return dot.top + dot.height / 2 - (label.top + label.height / 2);
      }),
    ).toBeCloseTo(0, 0);
    await closeAllDocuments();
  });

  it("moves a dirty saved tab to a new window without saving it", async () => {
    const source = await browser.getWindowHandle();
    const name = "move-draft.md";
    const saved = "Original document before the move.\n";
    const file = await openFixture(name, saved);
    await waitForActiveEditorText(saved.trim());
    await replaceEditorText("Moved draft");
    await selectFileMenuItem("New");
    await expect(await findDocumentTab("Untitled")).toHaveAttribute("aria-selected", "true");
    const original = await findDocumentTab(name);
    await dispatchContextMenu(original);
    await (await findMenuItem((text) => text === "Open in new window")).click();

    await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 2);
    const destination = (await browser.getWindowHandles()).find((handle) => handle !== source)!;
    await browser.switchToWindow(destination);
    await expect(await findDocumentTab(name)).toHaveAttribute("aria-selected", "true");
    await expect($(ACTIVE_EDITOR)).toHaveText(expect.stringContaining("Moved draft"));
    await expect($('[data-testid="status-bar-document-state"]')).toHaveText("Unsaved");
    expect(await readFile(file, "utf8")).toBe(saved);

    await browser.switchToWindow(source);
    await browser.waitUntil(async () => (await countDocumentTabs()) === 1);
    await expect(await findDocumentTab("Untitled")).toHaveAttribute("aria-selected", "true");
    await browser.switchToWindow(destination);
    await selectFileMenuItem("Close document");
    await discardConfirmation().$("button=Discard changes").click();
    await expect($(ACTIVE_EDITOR)).not.toExist();
    await selectFileMenuItem("Close window");
    await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 1);
    await browser.switchToWindow(source);
    await selectFileMenuItem("Close document");
  });
});
