import { $, $$, browser, expect } from "@wdio/globals";
import { execFile } from "node:child_process";
import { access, mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { Key } from "webdriverio";

import {
  ACTIVE_EDITOR,
  NAMED_FOLDERS_DIALOG,
  appendToNamedDraft,
  closeNamedFolders,
  openNamedFolders,
} from "../support/namedFolders.js";
import { getDesktopE2ERunContext } from "../support/runContext.js";
import {
  titledDialog,
  countDocumentTabs,
  ctrlClickElement,
  dispatchContextMenu,
  findMenuItem,
  findTreeItem,
  openRecentPath,
  selectFileMenuItem,
} from "../support/ui.js";

const execFileAsync = promisify(execFile);
const WATCHER_SETTLE_MS = 1_000;

const runPowerShell = async (script: string) =>
  (
    await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script])
  ).stdout.trim();

const quotePowerShell = (value: string) => `'${value.replaceAll("'", "''")}'`;

// Restoring the item proves it reached the Recycle Bin and leaves the host's bin as it was. The
// bin records the long form of the folder, while a temporary directory can carry an 8.3 short
// name such as `RUNNER~1`, so the folder is resolved before comparing.
const restoreFromRecycleBin = async (originalPath: string) => {
  const { dir, name } = path.parse(originalPath);
  const deletedFrom = await realpath(dir);
  const output = await runPowerShell(`
    $bin = (New-Object -ComObject Shell.Application).Namespace(10)
    $item = $bin.Items() | Where-Object {
      $_.ExtendedProperty('System.Recycle.DeletedFrom') -eq ${quotePowerShell(deletedFrom)} -and
      [IO.Path]::GetFileNameWithoutExtension($_.Name) -eq ${quotePowerShell(name)}
    } | Select-Object -First 1
    if ($null -eq $item) {
      'missing; same name deleted from: ' + (($bin.Items() | Where-Object {
        [IO.Path]::GetFileNameWithoutExtension($_.Name) -eq ${quotePowerShell(name)}
      } | ForEach-Object { $_.ExtendedProperty('System.Recycle.DeletedFrom') }) -join '; ')
    } else { $item.InvokeVerb('undelete'); 'restored' }
  `);

  return output;
};

const exists = async (filePath: string) =>
  access(filePath).then(
    () => true,
    () => false,
  );

const waitForPath = (filePath: string, present: boolean) =>
  browser.waitUntil(async () => (await exists(filePath)) === present, {
    timeoutMsg: `${filePath} was expected to ${present ? "exist" : "be gone"}.`,
  });

const activeElementText = () =>
  browser.execute(() => globalThis.document.activeElement?.textContent?.trim() ?? "");

const pressMenuKey = (key: string) =>
  browser.execute((pressedKey) => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: pressedKey, bubbles: true, cancelable: true }),
    );
  }, key);

const readPosition = () =>
  browser.execute(() => {
    const active = document.querySelector(
      '[data-testid="active-document-host"] [contenteditable="true"]',
    );
    const selection = window.getSelection();
    const tree = document.querySelector('[role="tree"]')!;
    return {
      focused: active === document.activeElement,
      caret: selection?.anchorOffset,
      text: selection?.anchorNode?.textContent,
      scroll: tree.closest('[data-slot="scroll-area-viewport"]')!.scrollTop,
    };
  });

const openRowMenu = async (label: string) => {
  await dispatchContextMenu(await findTreeItem(label));
  await $('[role="menu"]').waitForDisplayed();
  await browser.waitUntil(() =>
    browser.execute(() => {
      const menu = document.querySelector('[role="menu"]');
      const titlebar = document.getElementById("leafdown-titlebar");
      return (
        !!menu &&
        !!titlebar &&
        menu.getBoundingClientRect().top >= titlebar.getBoundingClientRect().bottom
      );
    }),
  );
};

const openRootMenu = async () => {
  const trigger = await $(
    '[data-testid="article-navigator-host"] [data-slot="scroll-area-viewport"]',
  ).getElement();

  await dispatchContextMenu(trigger, 4);
  await $('[role="menu"][aria-label="Folder context actions"]').waitForDisplayed();
};

const chooseMenuItem = async (label: string) => {
  if (label === "Rename" || label === "Delete" || label === "Duplicate") {
    await (await findMenuItem((text) => text.startsWith(label))).click();
    return;
  }
  await (await findMenuItem((text) => text === label)).click();
};

const publishClipboardFiles = async (paths: string[], effect: number) =>
  runPowerShell(`
      Add-Type -AssemblyName System.Windows.Forms
      $data = [Windows.Forms.DataObject]::new()
      $data.SetData('FileDrop', [string[]]@(${paths.map(quotePowerShell).join(",")}))
      $data.SetData('Preferred DropEffect', [IO.MemoryStream]::new([BitConverter]::GetBytes([int]${effect})))
      [Windows.Forms.Clipboard]::SetDataObject($data, $true)
    `);
const checkClipboard = async (paths: string[], effect: number) => {
  const output = await runPowerShell(`
        Add-Type -AssemblyName System.Windows.Forms
        $files = [Windows.Forms.Clipboard]::GetFileDropList()
        $effect = [Windows.Forms.Clipboard]::GetData('Preferred DropEffect')
        [BitConverter]::ToUInt32($effect.ToArray(), 0)
        $files
      `);
  expect(output.split(/\r?\n/u)).toEqual([String(effect), ...paths]);
};
const pasteAtRoot = async () => {
  await openRootMenu();
  const paste = $("aria/Paste");
  await browser.waitUntil(
    async () =>
      (await paste.getAttribute("aria-disabled")) !== "true" && (await paste.isDisplayed()),
  );
  await paste.click();
};

const selectArchiveDestination = async () => {
  const search = $('input[aria-label="Search folders"]');
  await search.waitForDisplayed();
  await browser.waitUntil(() => search.isFocused());
  await search.setValue("archive");
  await $('[role="dialog"] [role="radio"]').click();
};

const waitForNameEditor = async (inputLabel: string) => {
  const input = $(`input[aria-label="${inputLabel}"]`);

  await input.waitForDisplayed();
  await browser.waitUntil(async () => input.isFocused(), {
    timeoutMsg: `${inputLabel} did not take focus.`,
  });

  return input;
};

const typeName = async (inputLabel: string, name: string) => {
  await waitForNameEditor(inputLabel);
  await browser.keys(name);
};

const replaceName = async (inputLabel: string, selectedText: string, name: string) => {
  const input = await waitForNameEditor(inputLabel);
  const selection = await input.execute((element) => {
    const field = element as HTMLInputElement;

    return field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);
  });

  expect(selection).toBe(selectedText);
  await browser.keys(name);
};

const treeItemNames = async () => {
  const names: string[] = [];

  for (const item of await $$('[role="treeitem"]').getElements()) {
    names.push(await item.getText());
  }

  return names;
};

const waitForActiveText = (text: string) =>
  browser.waitUntil(
    () =>
      browser.execute(
        (selector, expected) =>
          document.querySelector(selector)?.textContent?.includes(expected) ?? false,
        ACTIVE_EDITOR,
        text,
      ),
    { timeoutMsg: `Expected the active document to contain ${text}` },
  );

const dragActiveArticleTo = async (folder: string, copy: boolean) => {
  const target = await findTreeItem(folder);
  await target.scrollIntoView({ block: "center" });
  const point = await target.execute((row, ctrlKey) => {
    const source = document.querySelector('[role="treeitem"][aria-current="page"]')!;
    const origin = source.getBoundingClientRect();
    const destination = row.getBoundingClientRect();
    const options = { bubbles: true, cancelable: true, button: 0, ctrlKey };
    source.dispatchEvent(
      new MouseEvent("mousedown", {
        ...options,
        buttons: 1,
        clientX: origin.left + 20,
        clientY: origin.top + 16,
      }),
    );
    const end = { ...options, clientX: destination.left + 30, clientY: destination.top + 16 };
    row.dispatchEvent(new MouseEvent("mousemove", { ...end, buttons: 1 }));
    return end;
  }, copy);
  await expect(target).toHaveElementClass("outline-primary");
  expect(await target.execute((row) => getComputedStyle(row).outlineStyle)).toBe("solid");
  if (copy) await expect(target).toHaveAttribute("aria-expanded", "true");
  await target.execute((row, options) => {
    row.dispatchEvent(new MouseEvent("mouseup", options));
  }, point);
};

describe("desktop article navigator actions", () => {
  it("creates, renames, and trashes entries through the native filesystem", async () => {
    const { folderActions } = await getDesktopE2ERunContext();
    const folder = folderActions.path;
    const notesPath = path.join(folder, "notes");
    const planPath = path.join(folder, "plan.md");
    const roadmapPath = path.join(folder, "roadmap.md");
    const incoming = path.join(folder, "notes", "links.md");
    await writeFile(incoming, "[Plan](../plan.md#start)\r\n");

    await openRecentPath(folder);
    await expect($('[data-testid=active-document-host] [contenteditable="true"]')).toHaveText(
      expect.stringContaining("Actions fixture marker."),
    );

    const notesRow = await findTreeItem("notes");
    await notesRow.click();
    // The WebDriver keyboard sends F10 without the held Shift, so the chord is raised on the row.
    await notesRow.execute((row) => {
      row.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: "F10",
          shiftKey: true,
        }),
      );
    });
    await $('[role="menu"][aria-label="Folder actions"]').waitForDisplayed();
    await browser.keys("Escape");
    await browser.waitUntil(async () => (await activeElementText()) === "notes", {
      timeoutMsg: "Focus did not return to the row the menu was opened on.",
    });

    await openRootMenu();
    await chooseMenuItem("New file");
    await typeName("File name", "plan");
    await browser.keys("Enter");

    await waitForPath(planPath, true);
    expect(await readFile(planPath, "utf8")).toBe("");
    await expect(await findTreeItem("plan.md")).toHaveAttribute("aria-current", "page");

    await openRowMenu("plan.md");
    await chooseMenuItem("Rename");
    await replaceName("File name", "plan", "roadmap");
    await browser.keys("Enter");
    const linkReview = titledDialog("Update links for this rename?");
    const review = linkReview.$("button=Review changes…");
    await expect(review).toHaveAttribute("aria-expanded", "false");
    await review.click();
    await expect(review).toHaveAttribute("aria-expanded", "true");
    await expect(linkReview.$("pre")).toHaveText(expect.stringContaining("../roadmap.md#start"));
    expect(await exists(planPath)).toBe(true);
    await linkReview.$("button=Update links").click();
    await browser.waitUntil(
      async () => (await readFile(incoming, "utf8")) === "[Plan](../roadmap.md#start)\r\n",
    );

    await waitForPath(roadmapPath, true);
    await waitForPath(planPath, false);
    await expect(await findTreeItem("roadmap.md")).toHaveAttribute("aria-current", "page");
    await browser.waitUntil(async () => (await activeElementText()) === "roadmap.md", {
      timeoutMsg: "Focus did not move to the renamed row.",
    });
    await browser.pause(WATCHER_SETTLE_MS);
    expect(await $$('[data-slot="toast"][data-type="warning"]').length).toBe(0);

    await openRowMenu("roadmap.md");
    await chooseMenuItem("Rename");
    await replaceName("File name", "roadmap", "discarded");
    await browser.keys("Escape");
    await expect($('input[aria-label="File name"]')).not.toExist();
    expect(await exists(path.join(folder, "discarded.md"))).toBe(false);
    expect(await exists(roadmapPath)).toBe(true);

    await openRowMenu("notes");
    await chooseMenuItem("New folder");
    await typeName("Folder name", "archive");
    await browser.keys("Enter");

    await waitForPath(path.join(notesPath, "archive"), true);
    expect((await stat(path.join(notesPath, "archive"))).isDirectory()).toBe(true);
    await browser.waitUntil(async () => (await activeElementText()) === "archive", {
      timeoutMsg: "Focus did not move to the created folder row.",
    });

    const archive = await findTreeItem("archive");
    await openRowMenu("archive");
    await chooseMenuItem("Select");
    await browser.waitUntil(() => archive.isFocused());
    const roadmap = await findTreeItem("roadmap.md");
    await roadmap.execute((row) =>
      row.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })),
    );
    await openRowMenu("roadmap.md");
    await $('[role="menu"][aria-label="Selection actions"]').waitForDisplayed();
    await chooseMenuItem("Delete");
    await $("aria/Cancel").click();
    expect(await exists(roadmapPath)).toBe(true);
    expect(await exists(path.join(notesPath, "archive"))).toBe(true);
    await browser.waitUntil(() => roadmap.isFocused());
    await browser.keys("Delete");
    await $("aria/Move to Recycle Bin").click();

    await waitForPath(roadmapPath, false);
    await waitForPath(path.join(notesPath, "archive"), false);
    // The trashed file's tab closes, leaving the folder's index file open in its own tab.
    await browser.waitUntil(async () => (await countDocumentTabs()) === 1, {
      timeoutMsg: "Trashing the open file did not close its tab.",
    });
    await expect($('[data-testid=active-document-host] [contenteditable="true"]')).toHaveText(
      expect.stringContaining("Actions fixture marker."),
    );

    await browser.pause(WATCHER_SETTLE_MS);
    expect(await treeItemNames()).toEqual(["notes", "idea.md", "links.md", "readme.md"]);
    expect(await restoreFromRecycleBin(path.join(notesPath, "archive"))).toBe("restored");
    await waitForPath(path.join(notesPath, "archive"), true);

    expect(await restoreFromRecycleBin(roadmapPath)).toBe("restored");
    await waitForPath(roadmapPath, true);

    await Promise.all(
      Array.from({ length: 120 }, (_, index) =>
        writeFile(path.join(folder, `zz-${100 + index}.md`), "Read later.\n"),
      ),
    );
    const viewport = $('[data-testid="article-navigator-host"] [data-slot="scroll-area-viewport"]');
    const header = $('[data-testid="article-navigator-host"] [data-slot="card-title"] button');
    const rootMenuSelector = '[role="menu"][aria-label="Folder context actions"]';
    await browser.waitUntil(() =>
      viewport.execute((element) => element.scrollHeight > element.clientHeight * 3),
    );
    await viewport.execute((element) => {
      element.scrollTop = 0;
    });
    await dispatchContextMenu(await header.getElement());
    await $(rootMenuSelector).waitForDisplayed();
    await browser.keys("Escape");
    await browser.waitUntil(() => header.isFocused());
    await header.click();
    await $('[role="dialog"][aria-label="Bookmarks"]').waitForDisplayed();
    await browser.keys("Escape");
    await $('[role="dialog"][aria-label="Bookmarks"]').waitForDisplayed({ reverse: true });

    await openRowMenu("idea.md");
    await chooseMenuItem("Copy to…");
    await selectArchiveDestination();
    await $("aria/Copy").click();
    const archived = path.join(notesPath, "archive", "idea.md");
    await waitForPath(archived, true);
    expect(await readFile(archived)).toEqual(await readFile(path.join(notesPath, "idea.md")));
    await browser.waitUntil(async () => (await findTreeItem("idea.md")).isFocused());
    await expect(await findTreeItem("readme.md")).toHaveAttribute("aria-current", "page");
    expect(await countDocumentTabs()).toBe(1);

    await openRowMenu("idea.md");
    await chooseMenuItem("Duplicate");
    await replaceName("File name", "idea - Copy", "unused");
    await browser.keys("Escape");
    const copy = await findTreeItem("idea - Copy.md");
    await expect(copy).toHaveAttribute("aria-selected", "true");
    await expect(await findTreeItem("readme.md")).toHaveAttribute("aria-current", "page");
    expect(await countDocumentTabs()).toBe(1);
    expect(await readFile(path.join(notesPath, "idea - Copy.md"))).toEqual(
      await readFile(path.join(notesPath, "idea.md")),
    );
    await browser.keys("Escape");

    await openRowMenu("idea - Copy.md");
    await chooseMenuItem("Move to…");
    await selectArchiveDestination();
    await $("aria/Move").click();
    await waitForPath(path.join(notesPath, "archive", "idea - Copy.md"), true);
    await waitForPath(path.join(notesPath, "idea - Copy.md"), false);
    await browser.waitUntil(async () => (await findTreeItem("idea - Copy.md")).isFocused());
    await expect(await findTreeItem("idea - Copy.md")).toHaveAttribute("aria-selected", "true");
    await expect(await findTreeItem("readme.md")).toHaveAttribute("aria-current", "page");
    await browser.keys("Escape");

    await (await findTreeItem("archive")).click();
    const idea = await findTreeItem("idea.md");
    await idea.execute((element) => {
      element.focus();
      element.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true, cancelable: true }),
      );
    });
    await $('[role="menu"][aria-label="File actions"]').waitForDisplayed();
    await browser.keys("Escape");
    await browser.waitUntil(() => idea.isFocused());
    await expect(idea).toHaveAttribute("aria-selected", "false");
    await expect(idea).not.toHaveAttribute("aria-current");
    expect(await treeItemNames()).not.toContain("zz-219.md");
    await browser.keys([Key.Ctrl, "a", Key.NULL]);
    await expect(idea).toHaveAttribute("aria-selected", "true");
    expect(await countDocumentTabs()).toBe(1);

    await browser.waitUntil(() =>
      viewport.execute((element) => {
        element.scrollTop = element.scrollHeight;
        return [...element.querySelectorAll('[role="treeitem"]')].some(
          (row) => row.textContent?.trim() === "zz-219.md",
        );
      }),
    );
    await expect(await findTreeItem("zz-219.md")).toHaveAttribute("aria-selected", "true");
    const gap = await browser.execute(() => {
      const element = document
        .querySelector('[role="tree"]')!
        .closest('[data-slot="scroll-area-viewport"]')!;
      const rows = [...element.querySelectorAll('[role="treeitem"]')];
      const last = rows.find((row) => row.textContent?.trim() === "zz-219.md")!;
      const rect = element.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.bottom - 48;
      const target = document.elementFromPoint(x, y);
      if (!target || !element.contains(target) || target.closest('[role="treeitem"]'))
        throw new Error("No reachable blank space below the last row.");
      target.dispatchEvent(
        new MouseEvent("contextmenu", {
          button: 2,
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
        }),
      );
      return {
        height: Math.round(rect.bottom - last.getBoundingClientRect().bottom),
        mounted: rows.length,
      };
    });
    expect(gap.height).toBeGreaterThanOrEqual(94);
    expect(gap.height).toBeLessThanOrEqual(98);
    expect(gap.mounted).toBeLessThan(120);
    await $(rootMenuSelector).waitForDisplayed();
    await browser.keys("Escape");
    await $(rootMenuSelector).waitForDisplayed({ reverse: true });
    const viewportSize = await viewport.getSize();
    await viewport.click({ x: 0, y: Math.floor(viewportSize.height / 2) - 48 });
    await expect(await findTreeItem("zz-219.md")).toHaveAttribute("aria-selected", "false");

    const editor = $('[data-testid="active-document-host"] [contenteditable="true"]');
    await editor.$("p").click();
    await editor.execute((element) => {
      const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode();
      if (!text) throw new Error("The active document has no text.");
      window.getSelection()?.collapse(text, 1);
    });
    await viewport.execute((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const last = await findTreeItem("zz-219.md");
    const before = await readPosition();
    expect(before.focused).toBe(true);
    expect(before.caret).toBe(1);
    expect(before.text).toContain("Actions fixture marker.");
    expect(before.scroll).toBeGreaterThan(0);
    const prevented = await last.execute((row) => {
      const options = { bubbles: true, cancelable: true, button: 1 };
      const down = new MouseEvent("mousedown", options);
      row.dispatchEvent(down);
      row.dispatchEvent(new MouseEvent("mouseup", options));
      row.dispatchEvent(new MouseEvent("auxclick", options));
      return down.defaultPrevented;
    });
    expect(prevented).toBe(true);
    await $('[data-testid="inactive-document-host"] [contenteditable="true"]').waitForExist();
    expect(await countDocumentTabs()).toBe(2);
    await expect($('[data-testid="document-tab"][aria-selected="true"]')).toHaveText(
      expect.stringContaining("readme.md"),
    );
    expect(await readPosition()).toEqual(before);

    await last.execute((row) => row.focus());
    await browser.keys("Escape");
    await expect(last).toHaveAttribute("aria-selected", "false");
  });

  it("opens a nested folder by mouse, focuses its owner by keyboard, and keeps both drafts", async () => {
    const { folderActions } = await getDesktopE2ERunContext();
    const source = await browser.getWindowHandle();
    const draft = "Parent folder draft";
    const nestedDraft = "Nested folder draft";
    await openRecentPath(folderActions.path);
    await selectFileMenuItem("New");
    await appendToNamedDraft(draft);

    const openNotes = async () => {
      await openRowMenu("notes");
      await chooseMenuItem("Open in new window");
    };
    const findNewWindow = async () => {
      await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 2);
      const child = (await browser.getWindowHandles()).find((handle) => handle !== source)!;
      await browser.switchToWindow(child);
      return child;
    };

    await openNotes();
    const child = await findNewWindow();
    await expect(await findTreeItem("idea.md")).toBeDisplayed();
    await openNamedFolders();
    await expect($(NAMED_FOLDERS_DIALOG).$("aria/Bookmark folder")).toBeDisplayed();
    await closeNamedFolders();
    await selectFileMenuItem("New");
    await appendToNamedDraft(nestedDraft);

    await browser.switchToWindow(source);
    await expect($(ACTIVE_EDITOR)).toHaveText(expect.stringContaining(draft));
    await openRowMenu("notes");
    await chooseMenuItem("Bookmark folder");

    await browser.switchToWindow(child);
    await openNamedFolders();
    const current = $(NAMED_FOLDERS_DIALOG).$('button[aria-current="true"]');
    await current.moveTo();
    await $(NAMED_FOLDERS_DIALOG).$("aria/Actions for notes").click();
    const removeBookmark = $('[role="menuitem"]=Remove bookmark');
    await expect(removeBookmark).toBeDisplayed();
    await browser.keys("Escape");
    await expect(removeBookmark).not.toBeDisplayed();
    const bookmarks = $(NAMED_FOLDERS_DIALOG);
    if (await bookmarks.isDisplayed()) await closeNamedFolders();
    await expect(bookmarks).not.toBeDisplayed();

    await browser.switchToWindow(source);
    await openRowMenu("notes");
    await chooseMenuItem("Remove bookmark");
    await browser.tauri.execute(
      ({ core }, label) => core.invoke("plugin:window|set_focus", { label }),
      source,
    );
    await browser.waitUntil(() => browser.execute(() => document.hasFocus()), {
      timeoutMsg: "The source window did not receive keyboard focus.",
    });
    const notes = await findTreeItem("notes");
    await notes.execute((row) => {
      row.focus();
      row.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F10",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    const openItem = await findMenuItem((text) => text === "Open in new window");
    for (const key of ["Home", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown"]) {
      await pressMenuKey(key);
    }
    await expect(openItem).toBeFocused();
    await pressMenuKey("Enter");
    await browser.waitUntil(
      async () => {
        const windows = await browser.tauri.execute(({ core }) =>
          core.invoke<{ label: string; is_focused: boolean }[]>("plugin:wdio|get_window_states"),
        );
        return windows.some((window) => window.label === child && window.is_focused);
      },
      {
        timeoutMsg: "The folder's owner did not receive native focus.",
      },
    );
    expect(new Set(await browser.getWindowHandles())).toEqual(new Set([source, child]));

    await browser.switchToWindow(child);
    await expect($(ACTIVE_EDITOR)).toHaveText(expect.stringContaining(nestedDraft));
    await openNamedFolders();
    await expect($(NAMED_FOLDERS_DIALOG).$("aria/Bookmark folder")).toBeDisplayed();
    await closeNamedFolders();
    await selectFileMenuItem("Close window");
    await browser.switchToWindow(source);
    await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 1);
    await expect($(ACTIVE_EDITOR)).toHaveText(expect.stringContaining(draft));

    await openNotes();
    const restored = await findNewWindow();
    await expect($(ACTIVE_EDITOR)).toHaveText(expect.stringContaining(nestedDraft));
    expect(restored).not.toBe(child);
    await selectFileMenuItem("Close window");
    await browser.switchToWindow(source);
    await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 1);
  });

  it("drops a navigator link at the indicated text position and follows it from a draft", async () => {
    const { folderActions } = await getDesktopE2ERunContext();
    await openRecentPath(folderActions.path);
    await selectFileMenuItem("New");
    const draft = "Left right " + "W".repeat(160);
    await appendToNamedDraft(draft);
    const tabs = await countDocumentTabs();
    const row = await findTreeItem("readme.md");
    await row.scrollIntoView();
    const drag = async (cancel: boolean) => {
      const previewY = await row.execute(
        (source, selector, cancelDrag) => {
          const paragraph = document.querySelector(selector + " p")!;
          const range = document.createRange();
          if (cancelDrag) {
            range.selectNodeContents(paragraph.firstChild!);
          } else {
            range.setStart(paragraph.firstChild!, 5);
            range.collapse(true);
          }
          const lines = range.getClientRects();
          const point = cancelDrag ? lines[lines.length - 2] : range.getBoundingClientRect();
          if (!point) throw new Error("Expected a soft wrap in the draft");
          const clientX = cancelDrag ? point.right - 1 : point.left;
          const clientY = point.top + point.height / 2;
          const origin = source.getBoundingClientRect();
          const target = document.elementFromPoint(clientX, clientY)!;
          const options = { bubbles: true, cancelable: true, button: 0 };
          source.dispatchEvent(
            new MouseEvent("mousedown", {
              ...options,
              buttons: 1,
              clientX: origin.left + 10,
              clientY: origin.top + 10,
            }),
          );
          const end = { ...options, clientX, clientY };
          target.dispatchEvent(new MouseEvent("mousemove", { ...end, buttons: 1 }));
          if (cancelDrag) return clientY;
          target.dispatchEvent(new MouseEvent("mouseup", end));
          return null;
        },
        ACTIVE_EDITOR,
        cancel,
      );
      if (previewY !== null) {
        const caret = $('//div[text()="Insert link"]/preceding-sibling::div[1]');
        await caret.waitForDisplayed();
        const { top, bottom } = await caret.execute((element) => {
          const rect = element.getBoundingClientRect();
          return { top: rect.top, bottom: rect.bottom };
        });
        await browser.keys(Key.Escape);
        expect(previewY).toBeGreaterThan(top);
        expect(previewY).toBeLessThan(bottom);
      }
    };
    await drag(true);
    await expect($(ACTIVE_EDITOR)).toHaveText(draft);
    await drag(false);
    await expect($(ACTIVE_EDITOR)).toHaveText(draft.replace("Left ", "Left readme.md"));
    expect(await countDocumentTabs()).toBe(tabs);
    await $("aria/Edit").click();
    await (await findMenuItem((text) => text.startsWith("Undo"))).click();
    await expect($(ACTIVE_EDITOR)).toHaveText(draft);
    await drag(false);
    const link = $(ACTIVE_EDITOR + " a");
    await link.waitForDisplayed();
    await ctrlClickElement(await link.getElement());
    await browser.waitUntil(
      async () => (await $(ACTIVE_EDITOR).getText()).includes("Actions fixture marker."),
      { timeoutMsg: "The active editor did not open readme.md after Ctrl-click." },
    );
    expect(await readFile(path.join(folderActions.path, "readme.md"), "utf8")).toBe(
      "Actions fixture marker.\n",
    );
  });

  it("exchanges Windows file lists and preserves incomplete cuts", async () => {
    const { folderActions, temporaryRoot } = await getDesktopE2ERunContext();
    const source = path.join(temporaryRoot, "clipboard-source");
    await mkdir(source);
    const note = path.join(source, "clipboard.md");
    const scene = note + ".drawing.json";
    const asset = path.join(source, "clipboard.txt");
    await writeFile(note, "# Clipboard");
    await writeFile(
      scene,
      JSON.stringify({
        format: "leafdown-drawing",
        version: 1,
        owner: "clipboard.md",
        id: "original",
        objects: [],
        assets: [],
        frames: [],
      }),
    );
    await writeFile(asset, "Hidden asset");
    await openRecentPath(folderActions.path);
    await publishClipboardFiles([note, scene, asset], 5);
    await pasteAtRoot();
    const target = path.join(folderActions.path, "clipboard.md");
    await waitForPath(path.join(folderActions.path, "clipboard.txt"), true);
    expect(await readFile(target, "utf8")).toBe("# Clipboard");
    expect(await readFile(note, "utf8")).toBe("# Clipboard");
    const copied = JSON.parse(await readFile(target + ".drawing.json", "utf8")) as { id: string };
    expect(copied.id).not.toBe("original");
    await openRowMenu("clipboard.md");
    await $("aria/Copy").click();
    await browser.waitUntil(async () =>
      (
        await runPowerShell(
          "Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.Clipboard]::GetFileDropList()",
        )
      ).startsWith(target),
    );
    await checkClipboard([target, target + ".drawing.json"], 1);
    const row = await findTreeItem("clipboard.md");
    await row.execute((element) => element.focus());
    await browser.keys([Key.Ctrl, "x", Key.NULL]);
    await browser.waitUntil(
      async () => (await row.getAttribute("aria-description"))?.includes("Paste to move") === true,
    );
    await checkClipboard([target, target + ".drawing.json"], 2);
    await browser.keys("Escape");
    await browser.waitUntil(async () => !(await row.getAttribute("aria-description")));
    expect(await exists(target)).toBe(true);

    const missing = path.join(source, "missing.md");
    await publishClipboardFiles([asset, missing], 2);
    const folder = await findTreeItem("notes");
    await folder.execute((element) => element.focus());
    await browser.keys([Key.Ctrl, "v", Key.NULL]);
    await waitForPath(path.join(folderActions.path, "notes", "clipboard.txt"), true);
    await titledDialog("Move results").waitForDisplayed();
    expect(await exists(asset)).toBe(false);
    await checkClipboard([missing], 2);
    await browser.keys("Escape");
  });

  it("highlights the folder under a desktop drop and imports a mixed batch there", async () => {
    const { folderActions, temporaryRoot } = await getDesktopE2ERunContext();
    const source = path.join(temporaryRoot, "drop-source");
    const collection = path.join(source, "collection");
    const asset = path.join(source, "dropped-asset.txt");
    await mkdir(collection, { recursive: true });
    await writeFile(path.join(collection, "entry.md"), "# Dropped note\n");
    await writeFile(asset, "Dropped asset");
    await openRecentPath(folderActions.path);
    await expect($(ACTIVE_EDITOR)).toHaveText(expect.stringContaining("Actions fixture marker."));
    const tabs = await countDocumentTabs();
    const target = await findTreeItem("notes");
    await target.scrollIntoView();
    // Start at the Tauri event boundary to test hit-testing against the rendered row.
    const sendDragEvent = (phase: "enter" | "drop") =>
      target.execute(
        async (row, type, paths) => {
          const rect = row.getBoundingClientRect();
          const position = {
            x: (rect.left + rect.width / 2) * window.devicePixelRatio,
            y: (rect.top + rect.height / 2) * window.devicePixelRatio,
          };
          const { event } = Reflect.get(window, "__TAURI__") as {
            event: { emit: (name: string, payload: unknown) => Promise<void> };
          };
          await event.emit(`tauri://drag-${type}`, { paths, position });
        },
        phase,
        [asset, collection],
      );

    await sendDragEvent("enter");
    await expect($('div[role="status"]*=Import 2 items')).toBeDisplayed();
    await expect(target).toHaveElementClass("outline-primary");
    expect(await target.execute((row) => getComputedStyle(row).outlineStyle)).toBe("solid");
    await sendDragEvent("drop");

    const imported = path.join(folderActions.path, "notes");
    await waitForPath(path.join(imported, "collection", "entry.md"), true);
    expect(await readFile(path.join(imported, "dropped-asset.txt"), "utf8")).toBe("Dropped asset");
    expect(await readFile(asset, "utf8")).toBe("Dropped asset");
    expect(await readFile(path.join(collection, "entry.md"), "utf8")).toBe("# Dropped note\n");
    await expect($(ACTIVE_EDITOR)).toHaveText(expect.stringContaining("Actions fixture marker."));
    expect(await countDocumentTabs()).toBe(tabs);
  });

  it("copies saved contents and moves the open draft by dragging inside the navigator", async () => {
    const { folderActions } = await getDesktopE2ERunContext();
    const project = path.join(folderActions.path, "drag-project");
    const archive = path.join(project, "archive-drag");
    const nested = path.join(archive, "nested-drag");
    const source = path.join(project, "draft-drag.md");
    const saved = "Saved text.\n";
    const draft = "Unsaved addition.";
    await mkdir(nested, { recursive: true });
    await writeFile(source, saved);
    await openRecentPath(folderActions.path);
    await (await findTreeItem("drag-project")).click();
    await (await findTreeItem("draft-drag.md")).click();
    await waitForActiveText(saved.trim());
    await appendToNamedDraft(draft);
    const tabs = await countDocumentTabs();

    await dragActiveArticleTo("archive-drag", true);
    await $("aria/Copy saved contents").click();
    const copied = path.join(archive, "draft-drag.md");
    await waitForPath(copied, true);
    expect(await readFile(copied, "utf8")).toBe(saved);
    await browser.waitUntil(() => $('[role="treeitem"][aria-current="page"]').isFocused());
    await dragActiveArticleTo("nested-drag", false);
    const moved = path.join(nested, "draft-drag.md");
    await waitForPath(moved, true);
    await waitForPath(source, false);
    await $('[role="treeitem"][aria-current="page"][aria-selected="true"]').waitForDisplayed();
    await waitForActiveText(draft);
    expect(await countDocumentTabs()).toBe(tabs);
    await selectFileMenuItem("Save");
    await browser.waitUntil(async () => (await readFile(moved, "utf8")).includes(draft));
    expect(await readFile(copied, "utf8")).toBe(saved);
  });
});
