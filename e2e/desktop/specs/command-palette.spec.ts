import { $, browser, expect } from "@wdio/globals";

import { getDesktopE2ERunContext } from "../support/runContext.js";
import {
  titledDialog,
  findMenuItem,
  openMenu,
  openSubmenu,
  openRecentPath,
} from "../support/ui.js";

const query = () => $('input[aria-label="Search commands"]');

const pressKey = (key: string, init: KeyboardEventInit = {}) =>
  browser.execute(
    (eventKey, eventInit) => {
      const target = document.activeElement ?? document.body;
      const event = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: eventKey,
        ...eventInit,
      });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    },
    key,
    init,
  );

const readSelection = () => browser.execute(() => document.getSelection()?.toString() ?? "");

const waitForEditorFocus = (afterCommand: string) =>
  browser.waitUntil(
    () =>
      browser.execute(
        () =>
          document.activeElement?.matches("[data-testid=active-document-host] .ProseMirror") ??
          false,
      ),
    { timeoutMsg: `Editor focus was not kept after ${afterCommand}.` },
  );

describe("desktop command palette", () => {
  it("expands the writing column from View and restores it from the palette", async () => {
    const { search } = await getDesktopE2ERunContext();
    await openRecentPath(search.path);
    const editor = $("[data-testid=active-document-host] .ProseMirror");
    await expect(editor).toBeDisplayed();
    const original = await browser.getWindowSize();
    try {
      await browser.setWindowSize(1440, 800);
      const centered = await editor.getSize("width");
      await openMenu("View");
      await (await findMenuItem((text) => text === "Full width")).click();
      await browser.waitUntil(async () => (await editor.getSize("width")) > centered);
      await pressKey("p", { ctrlKey: true, shiftKey: true });
      await expect(query()).toBeFocused();
      await query().setValue("Full width");
      await pressKey("Enter");
      await browser.waitUntil(async () => (await editor.getSize("width")) === centered);
    } finally {
      await browser.setWindowSize(original.width, original.height);
    }
  });

  it("preserves editor state, exposes unavailable commands, and transfers focus to a chosen dialog", async () => {
    const { search } = await getDesktopE2ERunContext();
    await openRecentPath(search.path);
    await expect($("[data-testid=active-document-host] .ProseMirror")).toBeDisplayed();
    await $("[data-testid=active-document-host] .ProseMirror > p:first-of-type").click();
    await browser.execute(() =>
      document
        .querySelector<HTMLElement>("[data-testid=active-document-host] .ProseMirror")
        ?.focus(),
    );
    await expect($("[data-testid=active-document-host] .ProseMirror")).toBeFocused();

    const before = await browser.execute(() => ({
      content: document.querySelector("[data-testid=active-document-host] .ProseMirror")?.innerHTML,
      selection: document.getSelection()?.anchorOffset,
    }));

    expect(await pressKey("p", { ctrlKey: true, shiftKey: true })).toBe(true);
    await expect(query()).toBeFocused();
    await query().setValue("add row below");
    const unavailable = $('[role="option"][aria-disabled="true"]');
    await expect(unavailable).toHaveText(expect.stringContaining("Add row below"));
    await expect(unavailable).not.toHaveText(
      expect.stringContaining("The editor command is not available."),
    );
    await expect($('[data-slot="dialog-footer"] [data-slot="button"]')).toBeDisabled();
    await pressKey("Enter");
    await expect(query()).toBeDisplayed();

    await pressKey("Escape");
    await expect(query()).not.toExist();
    await browser.waitUntil(
      () =>
        browser.execute(
          () =>
            document.activeElement?.matches("[data-testid=active-document-host] .ProseMirror") ??
            false,
        ),
      {
        timeoutMsg: `Editor focus was not restored after dismissing the palette: ${await browser.execute(() => document.activeElement?.outerHTML.slice(0, 200))}`,
      },
    );
    const after = await browser.execute(() => ({
      content: document.querySelector("[data-testid=active-document-host] .ProseMirror")?.innerHTML,
      selection: document.getSelection()?.anchorOffset,
    }));
    expect(after).toEqual(before);

    await openMenu("View");
    const paletteItem = await findMenuItem((text) => text.startsWith("Command palette"));
    const zoomItem = await findMenuItem((text) => text.startsWith("Zoom in"));
    expect((await paletteItem.getCSSProperty("padding-left")).value).toBe(
      (await zoomItem.getCSSProperty("padding-left")).value,
    );
    await paletteItem.click();
    await expect(query()).toBeFocused();
    await query().setValue("preferences");
    await pressKey("Enter");
    await expect(query()).not.toExist();
    await expect(titledDialog("Preferences")).toBeDisplayed();
    await browser.keys("Escape");
    await expect(titledDialog("Preferences")).not.toExist();
  });

  it("keeps the palette usable at a narrow window width", async () => {
    const originalSize = await browser.getWindowSize();
    try {
      await browser.setWindowSize(640, 600);
      await $("[data-testid=active-document-host] .ProseMirror > p:first-of-type").click();
      await browser.execute(() =>
        document
          .querySelector<HTMLElement>("[data-testid=active-document-host] .ProseMirror")
          ?.focus(),
      );
      expect(await pressKey("p", { ctrlKey: true, shiftKey: true })).toBe(true);
      await expect(query()).toBeFocused();
      const resultsViewport = $('[data-slot="dialog-content"] [data-slot="scroll-area-viewport"]');
      await expect(resultsViewport).toHaveAttribute("tabindex", "-1");
      await expect($('[data-slot="dialog-footer"] [data-slot="button"]')).toHaveAttribute(
        "tabindex",
        "0",
      );
      const layout = await browser.execute(() => {
        const input = document.querySelector('input[aria-label="Search commands"]');
        const popup = input?.closest('[data-slot="dialog-content"]');
        const results = popup?.querySelector('[data-slot="scroll-area-viewport"]');
        const footer = popup?.querySelector('[data-slot="dialog-footer"]');
        if (!input || !results || !footer) throw new Error("Palette sections were not found.");
        const resultBounds = results.getBoundingClientRect();
        const partialRow = [...results.querySelectorAll('[role="option"]')].some((option) => {
          const row = option.getBoundingClientRect();
          return row.top < resultBounds.bottom && row.bottom > resultBounds.bottom;
        });
        return {
          inputBottom: input.getBoundingClientRect().bottom,
          resultsTop: resultBounds.top,
          resultsBottom: resultBounds.bottom,
          footerTop: footer.getBoundingClientRect().top,
          partialRow,
          maxHeight: getComputedStyle(results).maxHeight,
          listHeight: resultBounds.height,
          rowHeight: results.querySelector('[role="option"]')?.getBoundingClientRect().height,
        };
      });
      expect(layout.inputBottom).toBeLessThan(layout.resultsTop);
      expect(layout.resultsBottom).toBeLessThan(layout.footerTop);
      if (layout.partialRow) throw new Error(`Palette row is clipped: ${JSON.stringify(layout)}`);
      await browser.execute(() => {
        const results = document
          .querySelector('input[aria-label="Search commands"]')
          ?.closest('[data-slot="dialog-content"]')
          ?.querySelector('[data-slot="scroll-area-viewport"]');
        if (results) results.scrollTop = results.scrollHeight;
      });
      const scrollLayout = await browser.execute(() => {
        const results = document
          .querySelector('input[aria-label="Search commands"]')
          ?.closest('[data-slot="dialog-content"]')
          ?.querySelector('[data-slot="scroll-area-viewport"]');
        if (!results) throw new Error("Palette results were not found.");
        const viewport = results.getBoundingClientRect();
        return [...results.querySelectorAll('[role="option"]')].some((option) => {
          const row = option.getBoundingClientRect();
          return (
            (row.top < viewport.top && row.bottom > viewport.top) ||
            (row.top < viewport.bottom && row.bottom > viewport.bottom)
          );
        });
      });
      expect(scrollLayout).toBe(false);
      await expect(query()).toBeDisplayed();
      await expect($('[data-slot="dialog-footer"] [data-slot="button"]')).toBeDisplayed();
      await query().setValue("save");
      await expect($('[role="option"][aria-selected="true"]')).toBeDisplayed();
      await pressKey("End");
      const bounds = await browser.execute(() => {
        const popup = document.querySelector('[data-slot="dialog-content"]');
        if (!popup) throw new Error("Command palette popup was not found.");
        const rect = popup.getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: window.innerWidth };
      });
      expect(bounds.left).toBeGreaterThanOrEqual(0);
      expect(bounds.right).toBeLessThanOrEqual(bounds.width);
      await pressKey("Escape");
      await expect(query()).not.toExist();
    } finally {
      await browser.setWindowSize(originalSize.width, originalSize.height);
    }
  });

  it("dispatches an editor command through the palette", async () => {
    await browser.execute(() =>
      document
        .querySelector<HTMLElement>("[data-testid=active-document-host] .ProseMirror")
        ?.focus(),
    );
    expect(await pressKey("p", { ctrlKey: true, shiftKey: true })).toBe(true);
    await expect(query()).toBeFocused();
    await query().setValue("select all");
    await pressKey("Enter");
    await expect(query()).not.toExist();

    const selectedText = await browser.execute(() => document.getSelection()?.toString() ?? "");
    expect(selectedText.length).toBeGreaterThan(100);
  });

  it("reaches the sentence commands from the Edit menu and the palette without shortcuts", async () => {
    const sentence = "The first lantern hangs by the door.";
    const placeCaretInSentence = () =>
      browser.execute((text) => {
        const paragraph = [
          ...document.querySelectorAll("[data-testid=active-document-host] .ProseMirror p"),
        ].find((element) => element.textContent === text);
        const node = paragraph?.firstChild;
        if (!node) throw new Error("Sentence paragraph was not found.");
        document
          .querySelector<HTMLElement>("[data-testid=active-document-host] .ProseMirror")
          ?.focus();
        document.getSelection()?.collapse(node, "The fir".length);
      }, sentence);

    await placeCaretInSentence();
    await openMenu("Edit");
    await openSubmenu("Select");
    await (await findMenuItem((text) => text === "Select sentence")).click();
    await browser.waitUntil(async () => (await readSelection()) === sentence, {
      timeoutMsg: `Select sentence selected: ${await readSelection()}`,
    });
    await waitForEditorFocus("Select sentence");
    expect(await readSelection()).toBe(sentence);

    await placeCaretInSentence();
    expect(await pressKey("p", { ctrlKey: true, shiftKey: true })).toBe(true);
    await expect(query()).toBeFocused();
    await query().setValue("delete sentence");
    await expect($('[role="option"][aria-selected="true"]')).toHaveText(
      expect.stringContaining("Delete sentence"),
    );
    await pressKey("Enter");
    await expect(query()).not.toExist();
    await browser.waitUntil(
      () =>
        browser.execute(
          (text) =>
            ![
              ...document.querySelectorAll("[data-testid=active-document-host] .ProseMirror p"),
            ].some((p) => p.textContent === text),
          sentence,
        ),
      { timeoutMsg: "Delete sentence left the sentence in place." },
    );

    await openMenu("Edit");
    await (await findMenuItem((text) => text.startsWith("Undo"))).click();
    await browser.waitUntil(
      () =>
        browser.execute(
          (text) =>
            [
              ...document.querySelectorAll("[data-testid=active-document-host] .ProseMirror p"),
            ].some((p) => p.textContent === text),
          sentence,
        ),
      { timeoutMsg: "Undo did not restore the deleted sentence." },
    );
    await waitForEditorFocus("Undo");
  });
});
