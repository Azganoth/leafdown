import { $, browser, expect } from "@wdio/globals";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { Key } from "webdriverio";

import { getDesktopE2ERunContext } from "../support/runContext.js";
import {
  titledDialog,
  countDocumentTabs,
  ctrlClickElement,
  findDocumentTab,
  findMenuItem,
  findTreeItem,
  getSaveMenuItem,
  openRecentPath,
  selectFileMenuItem,
} from "../support/ui.js";

const EDITOR = "[data-testid=active-document-host] .ProseMirror";
const link = (source: string) =>
  $(`[data-testid=active-document-host] [data-type="wiki-link"][data-source="${source}"]`);

const waitForActiveEditorText = (text: string) =>
  browser.waitUntil(
    () =>
      browser.execute(
        (selector, expected) =>
          document.querySelector(selector)?.textContent?.includes(expected) ?? false,
        EDITOR,
        text,
      ),
    { timeoutMsg: `The active editor did not show "${text}".` },
  );

const caretIsInHeading = () =>
  browser.execute(() =>
    Boolean(globalThis.document.getSelection()?.anchorNode?.parentElement?.closest("h1")),
  );

const copyFromNavigator = async (name: string, format: string, source: string) => {
  const row = await findTreeItem(name);
  await row.execute((element) => {
    element.focus();
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }),
    );
  });
  const copyAs = await findMenuItem((label) => label === "Copy as");
  await copyAs.execute((element) => element.focus());
  await browser.keys(Key.ArrowRight);
  const submenu = $('[role="menu"][aria-label="Copy as"]');
  await expect(submenu).toBeDisplayed();
  await (await findMenuItem((label) => label === format)).click();
  await browser.waitUntil(
    () => browser.execute((expected) => document.body.dataset.navigatorCopy === expected, source),
    { timeoutMsg: `The navigator did not copy ${source}.` },
  );
  await expect(row).toBeFocused();
};

const pasteIntoParagraph = async (text: string) => {
  const paragraph = $(EDITOR).$(`p=${text}`);
  await paragraph.execute((node) => {
    const editor = node.closest<HTMLElement>(".ProseMirror");
    const selection = window.getSelection();
    const textNode = node.lastChild;
    if (!editor || !selection || !(textNode instanceof Text)) {
      throw new Error("The paste destination is unavailable.");
    }
    editor.focus();
    selection.collapse(textNode, textNode.length);
    document.dispatchEvent(new Event("selectionchange"));
    if (document.activeElement !== editor || !node.contains(selection.anchorNode)) {
      throw new Error("The editor caret did not enter the paste destination.");
    }
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", document.body.dataset.navigatorCopy ?? "");
    const paste = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData });
    if (editor.dispatchEvent(paste)) throw new Error("The editor did not handle the paste event.");
  });
};

const saveAndReopenPastedLink = async (path: string, text: string, source: string) => {
  await pasteIntoParagraph(text);
  const name = basename(path);
  const tab = await findDocumentTab(name);
  await (await getSaveMenuItem()).click();
  await browser.waitUntil(
    async () => (await readFile(path, "utf8")).split(/\r?\n/u).includes(text + source),
    { timeoutMsg: `The intended paragraph did not save the copied link ${source}.` },
  );
  await expect(tab.$('[data-testid="document-tab-close"]')).not.toHaveAttribute("data-unsaved");

  const tabs = await countDocumentTabs();
  await selectFileMenuItem("Close document");
  await browser.waitUntil(async () => (await countDocumentTabs()) === tabs - 1, {
    timeoutMsg: "The saved link document did not close.",
  });
  await (await findTreeItem(name)).click();
};

describe("desktop wiki links", () => {
  it("completes, resolves, and navigates links through real filesystem IPC", async () => {
    const { wikiLinks } = await getDesktopE2ERunContext();
    const specialName = "Plan #2.md";
    const wikiName = "Copied Plan.markdown";
    const receivingName = "paste-links.md";
    const receivingPath = join(wikiLinks.folderPath, receivingName);
    const wikiDestination = "Wiki link goes here.";
    const markdownDestination = "Markdown link goes here.";
    await writeFile(join(wikiLinks.folderPath, specialName), "# Special copied target\n");
    await writeFile(join(wikiLinks.folderPath, wikiName), "# Copied wiki target\n");
    await writeFile(
      receivingPath,
      `# Paste copied links\n\n${wikiDestination}\n\n${markdownDestination}\n`,
    );
    await openRecentPath(wikiLinks.folderPath);
    await (await findTreeItem("index.md")).click();

    await expect($(EDITOR)).toBeDisplayed();
    await expect(link("[[target|Target alias]]")).toHaveAttribute("data-wiki-status", "resolved");
    await expect(link("[[missing|Missing]]")).toHaveAttribute("data-wiki-status", "unresolved");

    await ctrlClickElement(await link("[[missing|Missing]]").getElement());
    await expect(
      $('//*[@data-slot="toast-title" and normalize-space(.)="Link target not found."]'),
    ).toBeDisplayed();

    await ctrlClickElement(await link("[[#Local heading|Jump local]]").getElement());
    await browser.waitUntil(caretIsInHeading, {
      timeoutMsg: "The same-document wiki link did not select its heading.",
    });

    await $(EDITOR).addValue(" [[ta");
    const suggestion = $(".leafdown-wiki-completion__option");
    await expect(suggestion).toHaveText("target.md");
    await suggestion.click();
    await browser.keys([Key.Ctrl, "s", Key.NULL]);
    await browser.waitUntil(
      async () => (await readFile(wikiLinks.indexPath, "utf8")).includes("[[target.md]]"),
      {
        timeoutMsg: "The completed wiki link was not saved with its source.",
      },
    );

    await ctrlClickElement(await link("[[target#Target heading|Target section]]").getElement());
    await waitForActiveEditorText("Target heading");
    await browser.waitUntil(caretIsInHeading, {
      timeoutMsg: "The cross-document wiki link did not select its heading.",
    });

    await (await findTreeItem("index.md")).click();
    const sidebar = $('[data-testid="article-navigator-host"]');
    const notice = sidebar.$('[role="status"][data-slot="card-footer"]');
    const getSidebarGeometry = () =>
      sidebar.execute((element) => {
        const list = element.querySelector('[data-slot="card-content"]')!.getBoundingClientRect();
        const firstRow = element.querySelector('[role="treeitem"]')!.getBoundingClientRect();
        return { listTop: list.top, listHeight: list.height, rowTop: firstRow.top };
      });
    const sidebarGeometry = await getSidebarGeometry();
    await expect(notice).toHaveAttribute("aria-hidden", "true");
    await ctrlClickElement(await link("[[../outside.md|Outside]]").getElement());
    await expect(titledDialog("Open outside folder?")).toBeDisplayed();
    await titledDialog("Open outside folder?").$("button=Open file").click();
    await waitForActiveEditorText("Outside heading");
    await expect(await findTreeItem("index.md")).toBeDisplayed();
    await expect(notice).toHaveAttribute("aria-hidden", "false");
    await expect(notice).toHaveText("This document is outside the open folder.");
    expect(await getSidebarGeometry()).toEqual(sidebarGeometry);

    await browser.execute(() => {
      Object.defineProperty(navigator.clipboard, "writeText", {
        configurable: true,
        value: async (text: string) => {
          document.body.dataset.navigatorCopy = text;
        },
      });
    });
    await (await findTreeItem(receivingName)).click();
    const wikiSource = `[[${wikiName}]]`;
    await copyFromNavigator(wikiName, "Wiki link", wikiSource);
    await saveAndReopenPastedLink(receivingPath, wikiDestination, wikiSource);
    const copiedWikiLink = $(`${EDITOR} p [data-type="wiki-link"][data-source="${wikiSource}"]`);
    await expect(copiedWikiLink).toHaveAttribute("data-wiki-status", "resolved");
    await ctrlClickElement(await copiedWikiLink.getElement());
    await waitForActiveEditorText("Copied wiki target");

    await (await findTreeItem(receivingName)).click();
    const slashFolder = wikiLinks.folderPath.replaceAll("\\", "/");
    const specialUrl = `file:///${encodeURI(slashFolder)}/Plan%20%232.md`;
    const markdownSource = `[${specialName}](${specialUrl})`;
    await copyFromNavigator(specialName, "Markdown link", markdownSource);
    await saveAndReopenPastedLink(receivingPath, markdownDestination, markdownSource);
    const copiedLink = $(`${EDITOR} p a[data-leafdown-local-link-target="${specialUrl}"]`);
    await expect(copiedLink).toBeDisplayed();
    await ctrlClickElement(await copiedLink.getElement());
    await waitForActiveEditorText("Special copied target");
  });
});
