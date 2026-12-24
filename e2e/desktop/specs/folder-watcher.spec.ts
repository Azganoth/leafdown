import { $, $$, browser, expect } from "@wdio/globals";
import { mkdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { waitForDiagnosticRecord } from "../support/diagnostics.js";
import { getDesktopE2ERunContext } from "../support/runContext.js";
import { findMenuItem, findTreeItem, openMenu, openRecentPath } from "../support/ui.js";

const treeItemNames = () => $$('[role="treeitem"]').map((item) => item.getText());

const setShowAllFiles = async (shown: boolean) => {
  await openMenu("View");
  const item = await findMenuItem((text) => text.startsWith("Show all files"));
  await expect(item).toHaveAttribute("aria-checked", String(!shown));
  await item.click();
  await expect($('[data-slot="menubar-content"]')).not.toExist();
};

describe("desktop folder context watcher", () => {
  it("refreshes article navigation after an external filesystem change", async () => {
    const { folder } = await getDesktopE2ERunContext();

    await openRecentPath(folder.path);

    const initialArticle = await findTreeItem(folder.initialFileName);
    await expect(initialArticle).toBeDisplayed();
    await expect(initialArticle).toHaveAttribute("aria-current", "page");
    await expect($('[data-testid=active-document-host] [contenteditable="true"]')).toHaveText(
      expect.stringContaining(folder.initialMarker),
    );

    await waitForDiagnosticRecord(
      (record) =>
        record.event === "operationLifecycle" &&
        record.feature === "folder-context" &&
        record.operation === "folderContextWatcher" &&
        record.phase === "started",
    );

    await writeFile(folder.addedFilePath, `${folder.addedMarker}\n`);

    const addedArticle = await findTreeItem(folder.addedFileName);
    await expect(addedArticle).toBeDisplayed();
    await addedArticle.click();
    await expect(addedArticle).toHaveAttribute("aria-current", "page");
    await expect(addedArticle).toHaveAttribute("aria-selected", "false");
    await expect($('[data-testid=active-document-host] [contenteditable="true"]')).toHaveText(
      expect.stringContaining(folder.addedMarker),
    );
  });

  it("refreshes article navigation after an external directory rename", async () => {
    const { folder } = await getDesktopE2ERunContext();
    const directoryPath = path.join(folder.path, "watcher-directory");
    const renamedDirectoryPath = path.join(folder.path, "watcher-renamed");

    await mkdir(directoryPath);
    await writeFile(path.join(directoryPath, "nested.md"), "Nested article.\n");
    await expect(await findTreeItem("watcher-directory")).toBeDisplayed();

    await rename(directoryPath, renamedDirectoryPath);

    await expect(await findTreeItem("watcher-renamed")).toBeDisplayed();
    expect(await $$('[role="treeitem"]').map((item) => item.getText())).not.toContain(
      "watcher-directory",
    );
  });

  it("drops a directory whose name contains a dot after it moves out of the folder", async () => {
    const { folder } = await getDesktopE2ERunContext();
    const directoryPath = path.join(folder.path, "watcher.d");
    const movedDirectoryPath = path.join(path.dirname(folder.path), "watcher.d");

    await mkdir(directoryPath);
    await writeFile(path.join(directoryPath, "nested.md"), "Nested article.\n");
    await expect(await findTreeItem("watcher.d")).toBeDisplayed();

    await rename(directoryPath, movedDirectoryPath);

    await browser.waitUntil(
      async () =>
        !(await $$('[role="treeitem"]').map((item) => item.getText())).includes("watcher.d"),
      { timeoutMsg: "Tree item watcher.d stayed after its directory moved out of the folder." },
    );
  });

  it("selects project files separately and requests safe external opens only in the all-files view", async () => {
    const { folder } = await getDesktopE2ERunContext();
    const assetsPath = path.join(folder.path, "watcher-assets");
    const emptyPath = path.join(folder.path, "watcher-empty");
    const unsupportedPath = path.join(folder.path, "watcher-notes.txt");

    await mkdir(emptyPath);
    await mkdir(assetsPath);
    await writeFile(path.join(assetsPath, "cover.png"), "");
    await writeFile(unsupportedPath, "Plain text fixture.\n");
    const blockedPath = path.join(folder.path, "watcher-script.cmd");
    await writeFile(blockedPath, "");
    await expect(await findTreeItem("watcher-empty")).toBeDisplayed();
    expect(await treeItemNames()).not.toContain("watcher-notes.txt");
    await setShowAllFiles(true);

    const unsupportedRow = await findTreeItem("watcher-notes.txt");
    await expect(unsupportedRow).toHaveAttribute(
      "aria-description",
      "Double-click or press Enter to open in the default app.",
    );
    await expect(await findTreeItem("watcher-assets")).toHaveAttribute("aria-expanded", "false");
    await expect(await findTreeItem("watcher-empty")).not.toHaveAttribute("aria-expanded");

    const expectedOpenPath = await realpath(unsupportedPath);
    await unsupportedRow.click();
    await expect(unsupportedRow).toBeFocused();
    await expect(unsupportedRow).toHaveAttribute("aria-selected", "true");
    await browser.keys("F2");
    const editor = $('input[aria-label="File name"]');
    await editor.waitForDisplayed();
    expect(
      await editor.execute((element) => {
        const input = element as HTMLInputElement;
        return input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0);
      }),
    ).toBe("watcher-notes");
    await browser.keys("Escape");
    await expect(unsupportedRow).toBeFocused();
    await browser.keys("Enter");
    await waitForDiagnosticRecord(
      (record) =>
        record.event === "desktopE2eOpenerSuppressed" &&
        record.command === "openPath" &&
        typeof record.request === "string" &&
        path.normalize(record.request) === expectedOpenPath,
    );
    await expect($('[data-testid=active-document-host] [contenteditable="true"]')).toHaveText(
      expect.stringContaining(folder.addedMarker),
    );
    expect(await $$('[data-slot="toast"][data-type="error"]').length).toBe(0);

    const blocked = await findTreeItem("watcher-script.cmd");
    await blocked.click();
    await browser.keys("Enter");
    await expect($('[data-slot="toast"][data-type="error"]')).toHaveText(
      expect.stringContaining("Leafdown blocked external opening"),
    );
    await rm(blockedPath);
    await rm(unsupportedPath);

    await browser.waitUntil(
      async () =>
        !(await $$('[role="treeitem"]').map((item) => item.getText())).includes(
          "watcher-notes.txt",
        ),
      { timeoutMsg: "Tree item watcher-notes.txt stayed after its file was deleted." },
    );

    await setShowAllFiles(false);

    await expect(await findTreeItem("watcher-empty")).toBeDisplayed();
    expect(await treeItemNames()).not.toContain("watcher-assets");

    await rm(assetsPath, { recursive: true });
    await rm(emptyPath, { recursive: true });
  });
});
