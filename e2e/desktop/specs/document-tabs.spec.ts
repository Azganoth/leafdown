import { $, browser, expect } from "@wdio/globals";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Key } from "webdriverio";

import { getDiagnosticsSummary } from "../support/diagnostics.js";
import { getDesktopE2ERunContext } from "../support/runContext.js";
import {
  countDocumentTabs,
  dismissToasts,
  dispatchContextMenu,
  findDocumentTab,
  findMenuItem,
  findTreeItem,
  openRecentPath,
} from "../support/ui.js";

const ACTIVE_EDITOR = "[data-testid=active-document-host] .ProseMirror";

const isProcessRunning = (processId: number) => {
  try {
    process.kill(processId, 0);
    return true;
  } catch {
    return false;
  }
};

const waitForProcessExit = async (processId: number) => {
  const deadline = Date.now() + 10_000;

  while (Date.now() < deadline) {
    if (!isProcessRunning(processId)) {
      return;
    }

    await delay(100);
  }

  throw new Error(`The application process ${processId} did not exit after Close window.`);
};

const appendToActiveEditor = async (text: string) => {
  const editor = $(ACTIVE_EDITOR);

  await editor.execute((node) => {
    node.focus();
    const paragraph = node.querySelector("p");
    if (!paragraph) throw new Error("The tab fixture has no editable paragraph.");
    window.getSelection()!.collapse(paragraph, paragraph.childNodes.length);
    document.dispatchEvent(new Event("selectionchange"));
  });
  await browser.keys(text);
  await expect(editor).toHaveText(expect.stringContaining(text));
};

const waitForActiveGutters = () =>
  browser.waitUntil(
    () =>
      browser.execute(() => {
        const layers = [...document.querySelectorAll(".leafdown-block-gutter-layer")].filter(
          (layer) => layer.getClientRects().length > 0,
        );
        return (
          layers.length === 1 &&
          !!layers[0].querySelector(".leafdown-block-gutter")?.getClientRects().length
        );
      }),
    { timeoutMsg: "Only the active editor should display its block gutters after switching tabs." },
  );

const getTabGeometry = () =>
  browser.execute(() =>
    [...document.querySelectorAll('[data-testid="document-tab"]')].map((tab) => {
      const { width, x } = tab.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(tab.querySelector(".truncate")!);
      const text = range.getBoundingClientRect();
      return { width, x, textWidth: text.width, textX: text.x, textY: text.y };
    }),
  );

const getWorkspaceGaps = () =>
  browser.execute(() => {
    const tabs = document
      .querySelector('[data-testid="document-tab-list"]')!
      .getBoundingClientRect();
    const sidebar = document
      .querySelector('[data-testid="article-navigator-host"]')!
      .getBoundingClientRect();
    const card = document
      .querySelector('[data-testid="active-document-host"] [data-slot="card"]')!
      .getBoundingClientRect();
    const breadcrumbs = document
      .querySelector('nav[aria-label="Document path"]')!
      .getBoundingClientRect();
    return {
      above: breadcrumbs.top - tabs.bottom,
      beside: card.left - sidebar.right,
      belowBreadcrumbs: card.top - breadcrumbs.bottom,
    };
  });

const getFilenameGeometry = (item: WebdriverIO.Element) =>
  item.execute((row) => {
    const range = document.createRange();
    range.selectNodeContents(row.querySelector(".truncate")!);
    const { x, width } = range.getBoundingClientRect();
    return { x, width };
  });

// The driver drops Shift when it sends F10, so raise the chord on the focused target.
const openTabMenuWithKeyboard = (item: WebdriverIO.Element) =>
  item.execute((target) => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "F10",
        shiftKey: true,
      }),
    );
  });

describe("desktop document tabs", () => {
  it("targets inactive tabs by pointer and keyboard while the strip overflows", async () => {
    const originalSize = await browser.getWindowSize();
    try {
      const { callouts, citations, separator } = await getDesktopE2ERunContext();
      await openRecentPath(path.dirname(callouts.path));
      for (const file of [callouts, citations, separator]) {
        await openRecentPath(file.path);
        await findDocumentTab(path.basename(file.path));
      }
      for (let index = 0; index < 4; index += 1) {
        await $("aria/New").click();
      }
      const list = $('[data-testid="document-tab-list"]');
      const selected = () => list.$('[aria-selected="true"]');
      const activeName = "Untitled 4";
      await expect(selected()).toHaveAttribute("aria-label", activeName);
      const wideWidth = await list.execute((element) => element.clientWidth);
      await browser.setWindowSize(640, 720);
      await browser.waitUntil(
        () =>
          list.execute((element, previousWidth) => {
            const active = element.querySelector('[aria-selected="true"]')?.getBoundingClientRect();
            const bounds = element.getBoundingClientRect();
            return Boolean(
              active &&
              typeof previousWidth === "number" &&
              element.clientWidth < previousWidth &&
              element.scrollWidth > element.clientWidth &&
              active.left >= bounds.left - 1 &&
              active.right <= bounds.right + 1,
            );
          }, wideWidth),
        { timeoutMsg: "The selected tab did not stay visible as the strip narrowed." },
      );
      const calloutsName = path.basename(callouts.path);
      const citationsName = path.basename(citations.path);
      const tab = await findDocumentTab(calloutsName);
      await tab.scrollIntoView({ block: "nearest", inline: "nearest" });
      await dispatchContextMenu(tab);

      await expect($(`[role="menu"][aria-label="Actions for ${calloutsName}"]`)).toBeDisplayed();
      await expect(selected()).toHaveAttribute("aria-label", activeName);
      await browser.keys(Key.Escape);
      await expect(tab).toBeFocused();

      await browser.setWindowSize(600, 720);
      await browser.waitUntil(
        () =>
          list.execute((element) => {
            const focused = element.querySelector('[role="tab"]:focus')?.getBoundingClientRect();
            const bounds = element.getBoundingClientRect();
            return Boolean(
              focused && focused.left >= bounds.left - 1 && focused.right <= bounds.right + 1,
            );
          }),
        { timeoutMsg: "Resizing hid the keyboard-focused tab." },
      );
      await browser.keys(Key.ArrowRight);
      const citationsTab = await findDocumentTab(citationsName);
      await expect(citationsTab).toBeFocused();
      await openTabMenuWithKeyboard(citationsTab);
      await expect($(`[role="menu"][aria-label="Actions for ${citationsName}"]`)).toBeDisplayed();
      await browser.keys(Key.Escape);
      await expect(citationsTab).toBeFocused();
      await expect(selected()).toHaveAttribute("aria-label", activeName);

      const space = await $('[data-testid="document-tab-strip-space"]').getElement();
      await dispatchContextMenu(space);
      await (await findMenuItem((text) => text === "Close all tabs")).click();
      await expect($('[data-session-mode="folder-only"]')).toExist();
      expect(await countDocumentTabs()).toBe(0);

      await space.execute((target) => target.focus());
      await openTabMenuWithKeyboard(space);
      await expect(await findMenuItem((text) => text === "Close all tabs")).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await (await findMenuItem((text) => text.startsWith("New document"))).click();
      await expect(await findDocumentTab("Untitled")).toHaveAttribute("aria-selected", "true");
      await expect($('[role="menu"]')).not.toExist();
      await expect($(ACTIVE_EDITOR)).toBeFocused();
      await dispatchContextMenu(space);
      await (await findMenuItem((text) => text === "Close all tabs")).click();
      await expect($('[data-session-mode="folder-only"]')).toExist();
    } finally {
      await browser.setWindowSize(originalSize.width, originalSize.height);
    }
  });

  it("keeps each tab's unsaved edits and closes the window through one unsaved-documents dialog", async () => {
    const diagnostics = await getDiagnosticsSummary();
    const processId = Number(diagnostics.runId.slice(diagnostics.runId.lastIndexOf("-") + 1));
    const { callouts, citations, separator } = await getDesktopE2ERunContext();
    const calloutsName = path.basename(callouts.path);
    const citationsName = path.basename(citations.path);
    const separatorName = path.basename(separator.path);

    // A newer open cancels one still reading its file, so each tab appears before the next open.
    for (const filePath of [callouts.path, citations.path, separator.path]) {
      await openRecentPath(filePath);
      await findDocumentTab(path.basename(filePath));
    }
    expect(await countDocumentTabs()).toBe(3);
    await dismissToasts();

    await expect(await findDocumentTab(separatorName)).toHaveAttribute("aria-selected", "true");
    const { above, beside, belowBreadcrumbs } = await getWorkspaceGaps();
    expect(above).toBeGreaterThan(0);
    expect(belowBreadcrumbs).toBeGreaterThan(0);
    expect(Math.abs(above - beside)).toBeLessThanOrEqual(1);
    const tabGeometry = await getTabGeometry();
    for (const [index, tab] of tabGeometry.slice(1).entries()) {
      const previous = tabGeometry[index];
      expect(Math.abs(tab.x - previous.x - previous.width - above)).toBeLessThanOrEqual(1);
    }
    const filenameGeometry = await getFilenameGeometry(await findTreeItem(separatorName));
    await appendToActiveEditor("Separator tab edit");
    await expect(await findTreeItem(separatorName)).toHaveAttribute(
      "aria-description",
      "Unsaved changes",
    );

    await (await findDocumentTab(calloutsName)).click();
    await expect(await findDocumentTab(calloutsName)).toHaveAttribute("aria-selected", "true");
    expect(await getTabGeometry()).toEqual(tabGeometry);
    const inactiveSeparatorRow = await findTreeItem(separatorName);
    await expect(inactiveSeparatorRow).not.toHaveAttribute("aria-current");
    await expect(inactiveSeparatorRow).toHaveAttribute("aria-description", "Unsaved changes");
    expect(await getFilenameGeometry(inactiveSeparatorRow)).toEqual(filenameGeometry);
    await expect($(ACTIVE_EDITOR)).not.toHaveText(expect.stringContaining("Separator tab edit"));
    await waitForActiveGutters();
    await appendToActiveEditor("Callouts tab edit");

    await (await findDocumentTab(separatorName)).click();
    await expect($(ACTIVE_EDITOR)).toHaveText(expect.stringContaining("Separator tab edit"));
    await waitForActiveGutters();
    await expect($(ACTIVE_EDITOR)).not.toHaveText(expect.stringContaining("Callouts tab edit"));
    await expect(await findDocumentTab(calloutsName)).toHaveAttribute(
      "aria-label",
      `${calloutsName}, unsaved`,
    );
    await expect(await findDocumentTab(citationsName)).toHaveAttribute("aria-label", citationsName);

    await (await findDocumentTab(calloutsName)).click();
    await expect($(ACTIVE_EDITOR)).toHaveText(expect.stringContaining("Callouts tab edit"));

    const [first, , last] = await getTabGeometry();
    const y = Math.round(first.textY + 4);
    await browser
      .action("pointer")
      .move({ origin: "viewport", x: Math.round(last.x + last.width / 2), y })
      .down()
      .move({ origin: "viewport", x: Math.round(first.x + first.width / 4), y, duration: 250 })
      .perform(true);
    const preview = $('[data-testid="document-tab-drag-preview"]');
    await expect(preview).toHaveText(separatorName);
    await browser.waitUntil(async () => (await getTabGeometry())[0].x > first.x + 10, {
      timeoutMsg: "The first tab did not slide aside while the dragged tab was held.",
    });
    await browser.action("pointer").up().perform();
    await expect(preview).not.toExist();
    const reorderedTabs = await browser.execute(() =>
      [...document.querySelectorAll('[data-testid="document-tab"]')].map((tab) =>
        tab.getAttribute("aria-label"),
      ),
    );
    expect(reorderedTabs).toEqual([
      separatorName + ", unsaved",
      calloutsName + ", unsaved",
      citationsName,
    ]);
    await expect(await findDocumentTab(calloutsName)).toHaveAttribute("aria-selected", "true");
    await expect($(ACTIVE_EDITOR)).toHaveText(expect.stringContaining("Callouts tab edit"));

    const closeControl = $("aria/Close window");
    await closeControl.click();
    const prompt = $('[data-slot="dialog-content"][data-open]');
    await expect(prompt).toBeDisplayed();
    await expect(prompt).toHaveText(expect.stringContaining("2 documents have unsaved changes"));
    await expect(prompt).toHaveText(expect.stringContaining(calloutsName));
    await expect(prompt).toHaveText(expect.stringContaining(separatorName));
    await browser.keys(Key.Escape);
    await expect(prompt).not.toExist();
    expect(await countDocumentTabs()).toBe(3);
    expect(isProcessRunning(processId)).toBe(true);

    await closeControl.click();
    await expect($('[data-slot="dialog-content"][data-open]')).toBeDisplayed();
    await $("aria/Discard all").click();

    await waitForProcessExit(processId);
  });
});
