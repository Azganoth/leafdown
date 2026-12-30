import { $, $$, browser, expect } from "@wdio/globals";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";

import { ARTIFACTS_DIR } from "../support/artifacts.js";
import { getDesktopE2ERunContext } from "../support/runContext.js";
import {
  countDocumentTabs,
  dismissToasts,
  dispatchContextMenu,
  findDocumentTab,
  findMenuItem,
  findTreeItem,
  openMenu,
  openSubmenu,
  openRecentPath,
  selectFileMenuItem,
} from "../support/ui.js";

const panel = () => $('[data-testid="folder-search-panel"]');
const queryField = () =>
  $('[data-testid="folder-search-panel"] input[aria-label="Search in folder"]');
const replacementField = () =>
  $('[data-testid="folder-search-panel"] input[aria-label="Replace with"]');
const status = () => $('[data-testid="folder-search-status"]').getProperty("textContent");
const replaceReport = () => $('[data-testid="folder-replace-report"]');
const fileRows = () => $$('[data-testid="folder-search-file"]');
const documentState = () => $('[data-testid="status-bar-document-state"]');
const unsavedPrompt = () => $('[data-slot="dialog-content"][data-open]');

// The WebDriver bridge drops held modifiers from synthetic keys, so chords are dispatched whole to
// the element that holds focus, where the application's listeners hear them as the keyboard's.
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

const findInFolder = () => pressKey("F", { ctrlKey: true, shiftKey: true });

const replaceInFolder = () => pressKey("H", { ctrlKey: true, shiftKey: true });

const isFocused = (selector: string) =>
  browser.execute((target) => document.activeElement?.matches(target) ?? false, selector);

const focusedRowLabel = () =>
  browser.execute(() => {
    const row = document.activeElement?.closest(
      '[data-testid="folder-search-panel"] [role="treeitem"]',
    );

    return row ? (row.getAttribute("aria-label") ?? row.textContent ?? "") : null;
  });

// A chosen match is drawn while focus stays in the results, and has to lie inside the scrolled
// document view.
const getChosenMatch = () =>
  browser.execute(() => {
    const chosen = Array.from(document.querySelectorAll(".leafdown-search-match--chosen"));
    const viewport = document.querySelector(
      '[data-testid=active-document-host] [data-testid="document-surface-scroll-area"] [data-slot="scroll-area-viewport"]',
    );

    if (chosen.length === 0 || !viewport) {
      return null;
    }

    const first = chosen[0].getBoundingClientRect();
    const last = chosen.at(-1)!.getBoundingClientRect();
    const view = viewport.getBoundingClientRect();

    return {
      inView: first.top >= view.top && last.bottom <= view.bottom,
      paragraph: chosen[0].closest("p")?.textContent ?? "",
      scrollTop: viewport.scrollTop,
      text: chosen.map((element) => element.textContent).join(""),
    };
  });

const waitForChosenMatch = async (paragraphText: string) => {
  await browser.waitUntil(
    async () => {
      const chosen = await getChosenMatch();

      return chosen?.inView === true && chosen.paragraph.includes(paragraphText);
    },
    { timeoutMsg: `The match in "${paragraphText}" was not chosen and scrolled into view.` },
  );

  return (await getChosenMatch())!;
};

// Rows are positioned by the virtual list, so two rows drawn at one height would read as one.
const expectRowsInPlace = async (screenshot: string) => {
  const rows = await browser.execute(() =>
    Array.from(
      document.querySelectorAll('[data-testid="folder-search-panel"] [role="treeitem"]'),
      (row) => ({ text: row.textContent ?? "", top: Math.round(row.getBoundingClientRect().top) }),
    ),
  );
  const tops = rows.map(({ top }) => top);

  if (new Set(tops).size !== tops.length) {
    await mkdir(ARTIFACTS_DIR, { recursive: true });
    await browser.saveScreenshot(path.join(ARTIFACTS_DIR, screenshot));
    throw new Error(`Folder search rows overlap: ${JSON.stringify(rows)}`);
  }
};

const toggleSearchOption = async (label: string, checked: boolean) => {
  await panel().$('button[aria-label^="Search options"]').click();
  const item = await $("aria/" + label);
  await expect(item).toHaveAttribute("aria-checked", String(checked));
  await item.click();
};

const searchFor = async (query: string, outcome: string) => {
  await queryField().setValue(query);
  await browser.waitUntil(async () => (await status()) === outcome, {
    timeoutMsg: `The folder search did not settle on "${outcome}".`,
  });
};

describe("desktop folder search", () => {
  it("searches the folder from the keyboard and opens a match while focus stays in the results", async () => {
    const { folderSearch } = await getDesktopE2ERunContext();

    await openRecentPath(folderSearch.folderPath);
    await expect($('[role="tree"]')).toBeDisplayed();
    await dismissToasts();

    await expect($('input[aria-label="Search file names and text"]')).toBeDisplayed();
    await expect($('[aria-label="Find options"]')).not.toExist();
    await $('[aria-label="Search by Both"]').click();
    await $("aria/Name").click();
    await $('input[aria-label="Filter articles"]').setValue("alpha");
    const nameBounds = await browser.execute(() => {
      const rect = document
        .querySelector('input[aria-label="Filter articles"]')!
        .getBoundingClientRect();
      return { x: rect.x, y: rect.y };
    });
    await pressKey("ArrowDown");
    await expect(await findTreeItem("alpha.md")).toBeFocused();
    expect(await findInFolder()).toBe(true);
    await expect(panel()).toBeDisplayed();
    await browser.waitUntil(() => isFocused('input[aria-label="Search in folder"]'), {
      timeoutMsg: "The query field did not take focus.",
    });

    const textBounds = await browser.execute(() => {
      const rect = document
        .querySelector('input[aria-label="Search in folder"]')!
        .getBoundingClientRect();
      return { x: rect.x, y: rect.y };
    });
    expect(textBounds).toEqual(nameBounds);
    expect(await dispatchContextMenu(await queryField().getElement())).toBe(false);
    await searchFor("lantern", "4 results in 2 files");
    await expect(
      panel().$('[data-testid="folder-search-status"] + [aria-hidden="true"]'),
    ).toHaveText("4 results");
    await expect($("aria/1 file skipped")).toBeDisplayed();

    const labels: (string | null)[] = [];

    for (const row of await fileRows().getElements()) {
      labels.push(await row.getAttribute("aria-label"));
    }

    expect(labels).toEqual([`notes${path.sep}beta.md, 2 results`, "alpha.md, 2 results"]);

    await pressKey("ArrowDown");
    expect(await focusedRowLabel()).toBe(`notes${path.sep}beta.md, 2 results`);

    await pressKey("ArrowDown");
    await pressKey("ArrowDown");
    await pressKey("Enter");

    await expect($('[data-testid=active-document-host] [contenteditable="true"]')).toBeDisplayed();

    const far = await waitForChosenMatch("The last lantern stands at the end.");

    expect(far.text).toBe("lantern");
    expect(far.scrollTop).toBeGreaterThan(0);
    expect(await focusedRowLabel()).toContain("The last lantern stands at the end.");

    await mkdir(ARTIFACTS_DIR, { recursive: true });
    await browser.saveScreenshot(path.join(ARTIFACTS_DIR, "folder-search-chosen-match.png"));

    const chosenRow = $('[data-testid="folder-search-match"][aria-selected="true"]');
    await expect(chosenRow).toBeFocused();
    expect(await pressKey("F10", { shiftKey: true })).toBe(true);
    await expect(await findMenuItem((text) => text === "Copy match")).toBeDisplayed();
    await browser.keys("Escape");
    await expect(chosenRow).toBeFocused();

    const background = (await fileRows().getElements())[1];
    expect(
      await background.execute((row) => {
        const options = { bubbles: true, cancelable: true, button: 1 };
        const down = new MouseEvent("mousedown", options);
        row.dispatchEvent(down);
        row.dispatchEvent(new MouseEvent("mouseup", options));
        row.dispatchEvent(new MouseEvent("auxclick", options));
        return down.defaultPrevented;
      }),
    ).toBe(true);
    const tab = await findDocumentTab(path.basename(folderSearch.nearPath));
    await expect(tab).toHaveAttribute("aria-selected", "false");
    await expect(tab).not.toHaveAttribute("data-preview");
    await expect(chosenRow).toBeFocused();
    expect(await getChosenMatch()).toEqual(far);
    await tab.execute((element) => {
      element.dispatchEvent(
        new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
      );
    });
    await browser.waitUntil(async () => (await countDocumentTabs()) === 1);
    await expect(chosenRow).toBeFocused();

    await pressKey("Escape");
    await expect(panel()).not.toExist();
    await expect($('[role="tree"][aria-label="Articles"]')).toBeDisplayed();
    expect(await isFocused("[data-testid=active-document-host] .ProseMirror")).toBe(true);
    expect(await browser.execute(() => document.getSelection()?.toString() ?? "")).toBe("lantern");
  });

  it("keeps Replace reachable when the navigator stacks above a short editor", async () => {
    const originalSize = await browser.getWindowSize();
    try {
      await browser.setWindowSize(400, 300);
      await pressKey("h", { ctrlKey: true });
      const editorPanel = $('[data-testid="editor-search-panel"]');
      await expect(editorPanel.$('input[aria-label="Replace with"]')).toBeDisplayed();
      await browser.waitUntil(
        () =>
          editorPanel.execute((element) => {
            const viewport = element
              .closest('[data-slot="scroll-area-viewport"]')
              ?.getBoundingClientRect();
            const bounds = element.getBoundingClientRect();
            const workspace = element
              .closest('[data-testid="document-workspace-host"]')
              ?.getBoundingClientRect();
            return Boolean(
              viewport &&
              workspace &&
              bounds.top >= Math.max(viewport.top, workspace.top) - 1 &&
              bounds.bottom <= Math.min(viewport.bottom, workspace.bottom) + 1,
            );
          }),
        { timeoutMsg: "The stacked document pane clipped the replacement controls." },
      );
      await pressKey("Escape");
      await expect(editorPanel).not.toExist();
    } finally {
      await browser.setWindowSize(originalSize.width, originalSize.height);
    }
  });

  it("opens a match in a new tab, keeping and searching another tab's unsaved edits", async () => {
    const { folderSearch } = await getDesktopE2ERunContext();
    const farMarkdown = await readFile(folderSearch.farPath, "utf8");
    const farName = path.basename(folderSearch.farPath);

    // Where the typed text lands depends on the harness, so the editor's own text decides how many
    // matches the unsaved document holds.
    await $('[data-testid=active-document-host] [contenteditable="true"]').addValue("Unsaved ");
    await expect(documentState()).toHaveText("Unsaved");

    const editorText = await $(
      '[data-testid=active-document-host] [contenteditable="true"]',
    ).getText();
    const unsavedMatches = editorText.match(/lantern/giu)?.length ?? 0;
    const unsavedOutcome = `${unsavedMatches + 2} results in 2 files`;

    await findInFolder();
    await expect(panel()).toBeDisplayed();
    await expect(queryField()).toHaveValue("lantern");
    await browser.waitUntil(async () => (await status()) === unsavedOutcome, {
      timeoutMsg: "The folder search did not count the unsaved document's text.",
    });

    await pressKey("ArrowDown");
    await pressKey("End");
    expect(await focusedRowLabel()).toContain("in two pieces.");
    await pressKey("Enter");

    const pieces = await waitForChosenMatch("in two pieces.");

    expect(pieces.text).toBe("lantern");
    await expect(unsavedPrompt()).not.toExist();
    await expect(documentState()).not.toExist();
    expect(await countDocumentTabs()).toBe(2);
    await expect(await findDocumentTab(farName)).toHaveAttribute(
      "aria-label",
      `${farName}, unsaved`,
    );
    expect(await status()).toBe(unsavedOutcome);
    expect(await readFile(folderSearch.farPath, "utf8")).toBe(farMarkdown);

    await (await findDocumentTab(farName)).click();
    await selectFileMenuItem("Close document");
    await expect(unsavedPrompt()).toBeDisplayed();
    await $("aria/Discard changes").click();
    await browser.waitUntil(async () => (await countDocumentTabs()) === 1, {
      timeoutMsg: "Discarding did not close the edited tab.",
    });

    // The discarded document is read from its file again, which adds back the match the edit took.
    await browser.waitUntil(async () => (await status()) === "4 results in 2 files", {
      timeoutMsg: "The folder search did not read the discarded document from its file again.",
    });
    await expectRowsInPlace("folder-search-rows-after-switch.png");
  });

  it("fits a narrow window without scrolling sideways", async () => {
    const originalWindowSize = await browser.getWindowSize();

    try {
      await browser.setWindowSize(640, 720);
      await browser.saveScreenshot(path.join(ARTIFACTS_DIR, "folder-search-narrow.png"));

      const layout = await browser.execute(() => {
        const searchPanel = document.querySelector<HTMLElement>(
          '[data-testid="folder-search-panel"]',
        );
        const query = document.querySelector('input[aria-label="Search in folder"]');
        const sidebar = document.querySelector('[data-testid="article-navigator-host"]');
        const rows = Array.from(
          document.querySelectorAll<HTMLElement>(
            '[data-testid="folder-search-panel"] [role="treeitem"]',
          ),
        );

        if (!searchPanel || !query || !sidebar || rows.length === 0) {
          throw new Error("The folder search panel, its query, or its results are missing.");
        }

        return {
          overflows: searchPanel.scrollWidth > searchPanel.clientWidth,
          panelWidth: searchPanel.getBoundingClientRect().width,
          queryWidth: query.getBoundingClientRect().width,
          rowsFit: rows.every((row) => row.scrollWidth <= row.clientWidth + 1),
          sidebarWidth: sidebar.getBoundingClientRect().width,
          windowWidth: window.innerWidth,
        };
      });

      if (layout.overflows || !layout.rowsFit || layout.queryWidth < 120) {
        throw new Error(`The folder search view does not fit: ${JSON.stringify(layout)}`);
      }
    } finally {
      await browser.setWindowSize(originalWindowSize.width, originalWindowSize.height);
    }

    // The previous case closed a tab from the File menu, which took focus out of the panel.
    await findInFolder();
    await browser.waitUntil(() => isFocused('input[aria-label="Search in folder"]'), {
      timeoutMsg: "The query field did not take focus.",
    });
    await pressKey("Escape");
    await expect(panel()).not.toExist();
  });

  it("replaces across the folder only once the preview is applied, through the open document's editor", async () => {
    const { folderSearch } = await getDesktopE2ERunContext();
    const nearMarkdown = await readFile(folderSearch.nearPath, "utf8");
    const farMarkdown = await readFile(folderSearch.farPath, "utf8");

    await dismissToasts();
    expect(await replaceInFolder()).toBe(true);
    await expect(panel()).toBeDisplayed();
    await expect(queryField()).toHaveValue("lantern");
    await browser.waitUntil(() => isFocused('input[aria-label="Replace with"]'), {
      timeoutMsg: "The replacement field did not take focus.",
    });

    await replacementField().setValue("lamp");
    await browser.waitUntil(async () => (await status()) === "4 replacements in 2 files", {
      timeoutMsg: "The replacement was not planned.",
    });
    expect(await $$('[data-testid="folder-search-panel"] del')[0].getText()).toBe("lantern");
    expect(await $$('[data-testid="folder-search-panel"] ins')[0].getText()).toBe("lamp");
    expect(await readFile(folderSearch.nearPath, "utf8")).toBe(nearMarkdown);
    expect(await readFile(folderSearch.farPath, "utf8")).toBe(farMarkdown);

    await toggleSearchOption("Replace", true);
    await browser.waitUntil(() => isFocused('button[aria-label="Search options"]'), {
      timeoutMsg: "The search options button did not regain focus.",
    });
    await toggleSearchOption("Replace", false);
    await browser.waitUntil(() => isFocused('input[aria-label="Replace with"]'), {
      timeoutMsg: "Choosing Replace did not focus the replacement field.",
    });
    await expect(replacementField()).toHaveValue("lamp");
    await browser.waitUntil(async () => (await status()) === "4 replacements in 2 files", {
      timeoutMsg: "The replacement did not replan after reopening.",
    });

    const originalWindowSize = await browser.getWindowSize();

    try {
      await browser.setWindowSize(640, 720);
      await toggleSearchOption("File filters", false);
      await browser.waitUntil(() => isFocused('input[placeholder="docs/**/*.md"]'));
      const layout = await browser.execute(async () => {
        const searchPanel = document.querySelector('[data-testid="folder-search-panel"]');
        const action = searchPanel?.querySelector('[data-testid="folder-replace-all"]');
        const groups = searchPanel?.querySelectorAll('[data-slot="input-group"]');
        const toggles = searchPanel?.querySelectorAll('[aria-label="Find options"] button');
        const dividers = searchPanel?.querySelectorAll(
          '[data-testid="folder-search-filters"] [data-slot="separator"]',
        );
        const searchStatus = searchPanel?.querySelector('[data-testid="folder-search-status"]');

        if (
          !searchPanel ||
          !action ||
          groups?.length !== 4 ||
          toggles?.length !== 3 ||
          dividers?.length !== 2 ||
          !searchStatus
        ) {
          throw new Error("The folder search fields or the replacement action are missing.");
        }

        const gridTransitions = searchPanel
          .getAnimations({ subtree: true })
          .filter(
            (animation) =>
              animation instanceof CSSTransition &&
              animation.transitionProperty === "grid-template-rows",
          );
        await Promise.allSettled(gridTransitions.map((transition) => transition.finished));

        const [findRect, replaceRect, includeRect, excludeRect] = Array.from(groups, (group) =>
          group.getBoundingClientRect(),
        );
        const actionRect = action.getBoundingClientRect();
        const toolbarTop = toggles[0].getBoundingClientRect().top;
        const firstDivider = dividers[0].getBoundingClientRect();
        const lastDivider = dividers[1].getBoundingClientRect();

        return {
          overflows: searchPanel.scrollWidth > searchPanel.clientWidth,
          fieldsAligned:
            [replaceRect, includeRect, excludeRect].every(
              (rect) => Math.abs(findRect.left - rect.left) < 1,
            ) &&
            [actionRect, includeRect, excludeRect].every(
              (rect) => Math.abs(findRect.right - rect.right) < 1,
            ),
          fieldsStacked:
            findRect.bottom <= toolbarTop &&
            toggles[0].getBoundingClientRect().bottom <= replaceRect.top &&
            findRect.bottom + 6 <= replaceRect.top &&
            replaceRect.bottom + 6 <= includeRect.top &&
            includeRect.bottom + 6 <= excludeRect.top,
          actionBesideReplacement:
            !groups[1].contains(action) &&
            replaceRect.right + 4 <= actionRect.left &&
            Math.abs(actionRect.top - replaceRect.top) < 1 &&
            Math.abs(actionRect.bottom - replaceRect.bottom) < 1,
          filtersSeparated:
            replaceRect.bottom <= firstDivider.top &&
            firstDivider.bottom <= includeRect.top &&
            excludeRect.bottom <= lastDivider.top &&
            lastDivider.bottom <= searchStatus.getBoundingClientRect().top,
          togglesTogether: Array.from(toggles).every(
            (toggle) => Math.abs(toggle.getBoundingClientRect().top - toolbarTop) < 1,
          ),
        };
      });

      expect(layout).toEqual({
        overflows: false,
        fieldsAligned: true,
        fieldsStacked: true,
        actionBesideReplacement: true,
        filtersSeparated: true,
        togglesTogether: true,
      });
      await toggleSearchOption("File filters", true);
      await expect(
        panel().$('[data-testid="folder-search-filters"] > [data-slot="separator"]'),
      ).toBeDisplayed();
    } finally {
      await browser.setWindowSize(originalWindowSize.width, originalWindowSize.height);
    }

    await $('[data-testid="folder-search-panel"]').$("aria/Replace all").click();
    await browser.waitUntil(
      async () =>
        (await replaceReport().isExisting()) &&
        (await replaceReport().getText()).includes("Replaced 4 matches in 2 files."),
      { timeoutMsg: "The replacement did not report its outcome." },
    );

    // The open document, left on the near file by the previous case, is replaced in its editor and
    // saved. The bold half of the split match carries over, as Replace all keeps the formatting
    // the replaced text starts with.
    expect(await readFile(folderSearch.nearPath, "utf8")).toBe(
      "# Alpha\n\nThe lamp hangs by the door.\n\nA **lamp** in two pieces.\n",
    );
    // The far file is not open, so only its replaced lines change and it keeps the blank line it
    // ends with, which Save would drop.
    expect(await readFile(folderSearch.farPath, "utf8")).toBe(
      farMarkdown.replaceAll("lantern", "lamp"),
    );
    await expect(documentState()).not.toExist();
    expect(
      await $('[data-testid=active-document-host] [contenteditable="true"]').getText(),
    ).toContain("The lamp hangs by the door.");
    await browser.waitUntil(async () => (await status()) === "Nothing to replace", {
      timeoutMsg: "The folder was not planned again after the replacement.",
    });

    // Leafdown's own writes are not taken for changes made outside it.
    await browser.pause(1_000);
    expect(await $("aria/Reloaded from disk").isExisting()).toBe(false);
    expect(await $("aria/File changed outside Leafdown").isExisting()).toBe(false);

    await mkdir(ARTIFACTS_DIR, { recursive: true });
    await browser.saveScreenshot(path.join(ARTIFACTS_DIR, "folder-replace-report.png"));

    // The Replace all tooltip gets the first Escape while it is open.
    await replacementField().click();
    await $('[data-slot="tooltip-content"][data-open]').waitForExist({ reverse: true });
    expect(await pressKey("Escape")).toBe(true);
    await expect(panel()).not.toExist();
  });

  it("opens from the Edit menu with the query field focused", async () => {
    await openMenu("Edit");
    await openSubmenu("Find and replace");
    await (await findMenuItem((text) => text.startsWith("Find in folder..."))).click();

    await expect(panel()).toBeDisplayed();
    await browser.waitUntil(() => isFocused('input[aria-label="Search in folder"]'), {
      timeoutMsg: "The query field did not keep focus after the menu closed.",
    });

    await pressKey("Escape");
    await expect(panel()).not.toExist();
  });

  it("opens a scoped folder search and filters its files from the inline controls", async () => {
    await dispatchContextMenu(await findTreeItem("notes"));
    await (await findMenuItem((text) => text === "Find in this folder...")).click();
    await searchFor("the", "3 results in 1 file");

    const filters = panel().$('[data-testid="folder-search-filters"]');
    await toggleSearchOption("File filters, 1 active", false);
    const include = filters.$('input[placeholder="docs/**/*.md"]');
    const exclude = filters.$('input[placeholder="**/archive/**"]');
    await expect(include).toHaveValue("notes/**");
    await browser.waitUntil(() => isFocused('input[placeholder="docs/**/*.md"]'), {
      timeoutMsg: "The inline Include field did not take focus.",
    });

    const fieldsFit = await browser.execute(() => {
      const searchPanel = document.querySelector('[data-testid="folder-search-panel"]');
      const searchQueryInput = searchPanel?.querySelector('input[aria-label="Search in folder"]');
      const includeField = searchPanel?.querySelector('input[placeholder="docs/**/*.md"]');

      if (!searchPanel || !searchQueryInput || !includeField) {
        return false;
      }

      const panelBounds = searchPanel.getBoundingClientRect();
      const fieldBounds = includeField.getBoundingClientRect();

      return (
        fieldBounds.top >= searchQueryInput.getBoundingClientRect().bottom &&
        fieldBounds.left >= panelBounds.left &&
        fieldBounds.right <= panelBounds.right
      );
    });
    expect(fieldsFit).toBe(true);

    await exclude.setValue("**/beta.md");
    await browser.waitUntil(async () => (await status()) === "No results", {
      timeoutMsg: "The Exclude glob did not remove the scoped file.",
    });
    await pressKey("Escape");
    await expect(panel().$("aria/Search options, 2 active filters")).toBeFocused();
    await expect(include).not.toBeDisplayed();
    await expect(panel()).toBeDisplayed();
  });
});
