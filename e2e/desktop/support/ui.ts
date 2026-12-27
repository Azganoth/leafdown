import { $, $$, browser } from "@wdio/globals";
import { Key } from "webdriverio";

// The WebDriver pointer raises no contextmenu event for the right button, so the event the
// right-click would produce is dispatched at the same point.
export const dispatchContextMenu = (element: WebdriverIO.Element, offsetFromBottom?: number) =>
  element.execute((target, bottomOffset) => {
    const { bottom, height, left, width } = target.getBoundingClientRect();

    return !target.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        button: 2,
        cancelable: true,
        clientX: left + width / 2,
        clientY: bottomOffset === undefined ? bottom - height / 2 : bottom - bottomOffset,
      }),
    );
  }, offsetFromBottom);

export const titledDialog = (title: string) =>
  $(`//*[@role="dialog"][.//*[@data-slot="dialog-title" and normalize-space(.)="${title}"]]`);

const MENU_ITEM_SELECTOR = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';

const findByText = async (
  selector: string,
  predicate: (text: string) => boolean,
  timeoutMsg: string,
  onMiss?: () => Promise<unknown>,
) => {
  const result: { item?: WebdriverIO.Element } = {};

  await browser.waitUntil(
    async () => {
      for (const item of await $$(selector).getElements()) {
        if (predicate((await item.getText()).trim())) {
          result.item = item;
          return true;
        }
      }

      await onMiss?.();
      return false;
    },
    { timeoutMsg },
  );

  return result.item!;
};

export const menuTrigger = (label: string) =>
  findByText(
    '[data-slot="menubar-trigger"]',
    (text) => text === label,
    `Missing ${label} menu trigger.`,
  );

export const openMenu = async (label: string) => {
  await (await menuTrigger(label)).click();
};

export const findMenuItem = (predicate: (text: string) => boolean) =>
  findByText(MENU_ITEM_SELECTOR, predicate, "Expected menu item did not appear.");

// Trees render only the rows near their viewport, so a row further down appears only once the
// tree scrolls to it. Each miss moves half a viewport, returning to the top after the end.
const scrollTreesForward = () =>
  browser.execute(() => {
    for (const tree of document.querySelectorAll('[role="tree"]')) {
      const viewport = tree.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');

      if (viewport) {
        const isAtEnd = viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 1;
        viewport.scrollTop = isAtEnd ? 0 : viewport.scrollTop + viewport.clientHeight / 2;
      }
    }
  });

export const findTreeItem = (label: string) =>
  findByText(
    '[role="treeitem"]',
    (text) => text === label,
    `Tree item ${label} did not appear.`,
    scrollTreesForward,
  );

export const openSubmenu = async (label: string) => {
  const trigger = await findMenuItem((text) => text === label);
  await trigger.moveTo();
  await browser.waitUntil(async () => (await trigger.getAttribute("aria-expanded")) === "true", {
    timeoutMsg: `${label} submenu did not expand.`,
  });
};

export const replaceEditorText = async (text: string) => {
  const editor = $("[data-testid=active-document-host] .ProseMirror");
  await editor.execute((node) => node.focus());
  await browser.keys([Key.Ctrl, "a", Key.NULL]);
  await browser.waitUntil(
    () =>
      editor.execute((node) => {
        const selection = window.getSelection();
        return (
          !!selection &&
          !selection.isCollapsed &&
          node.contains(selection.anchorNode) &&
          node.contains(selection.focusNode)
        );
      }),
    { timeoutMsg: "Select all did not select the editor contents." },
  );
  await browser.keys(Key.Backspace);
  await browser.waitUntil(async () => !(await editor.getText()).trim(), {
    timeoutMsg: "Deleting the selection did not clear the editor.",
  });
  await browser.keys(text);
};

export const openRecentMenu = async () => {
  await openMenu("File");
  await openSubmenu("Open recent");
};

export const openRecentPath = async (path: string) => {
  await openRecentMenu();
  await (await findMenuItem((text) => text === path)).click();
};

const DOCUMENT_TAB_SELECTOR = '[data-testid="document-tab"]';

export const countDocumentTabs = async () => $$(DOCUMENT_TAB_SELECTOR).length;

/**
 * Closes every open document, discarding unsaved changes, so a scenario that moves to another
 * fixture has only that fixture's editor in the window.
 */
export const closeAllDocuments = async () => {
  for (let count = await countDocumentTabs(); count > 0; count = await countDocumentTabs()) {
    await selectFileMenuItem("Close document");
    await browser.waitUntil(
      async () =>
        (await countDocumentTabs()) < count || (await $("aria/Discard changes").isExisting()),
      { timeoutMsg: "Close document neither closed the tab nor asked about its changes." },
    );

    if (await $("aria/Discard changes").isExisting()) {
      await $("aria/Discard changes").click();
      await browser.waitUntil(async () => (await countDocumentTabs()) < count, {
        timeoutMsg: "Discarding did not close the tab.",
      });
    }
  }
};

export const findDocumentTab = (name: string) =>
  findByText(
    DOCUMENT_TAB_SELECTOR,
    (text) => text === name,
    `Document tab ${name} did not appear.`,
  );

export const dismissToasts = async () => {
  for (const close of await $$('[data-slot="toast-close"]').getElements()) {
    await close.click();
  }

  await browser.waitUntil(async () => (await $$('[data-slot="toast"]').length) === 0, {
    timeoutMsg: "Toasts were not dismissed.",
  });
};

export const confirmExternalReload = async () => {
  const dialog = $('[data-slot="dialog-content"][data-open]');
  await dialog.waitForDisplayed();
  await dialog.$("button=Reload from disk").click();
  await dialog.waitForExist({ reverse: true });
};

export const getSaveMenuItem = async () => {
  await openMenu("File");
  return findMenuItem((text) => text.startsWith("Save") && !text.startsWith("Save a"));
};

export const selectFileMenuItem = async (label: string) => {
  await openMenu("File");
  await (await findMenuItem((text) => text.startsWith(label))).click();
};

interface ModifierClickWindow extends Window {
  leafdownModifierClickTarget?: Element;
}

// The embedded driver omits modifiers from pointer actions, and its synthetic mousedown has no
// default action. Dispatch the rendered hit target's mouse sequence with Ctrl, and move the caret
// where a real press would unless mousedown is cancelled. The editor reads that selection before
// mouseup, and, as in Chromium, no click follows once the pressed element has left the document.
export const ctrlClickAt = async (point: { x: number; y: number }) => {
  await browser.execute(({ x, y }) => {
    const target = document.elementFromPoint(x, y);
    if (!target) throw new Error("Modifier-click target was not found.");
    const pressed = target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons: 1,
        ctrlKey: true,
        clientX: x,
        clientY: y,
      }),
    );
    if (pressed) {
      const caret = document.caretPositionFromPoint(x, y);
      target.closest<HTMLElement>('[contenteditable="true"]')?.focus({ preventScroll: true });
      if (caret) window.getSelection()?.collapse(caret.offsetNode, caret.offset);
    }
    (window as ModifierClickWindow).leafdownModifierClickTarget = target;
  }, point);
  await browser.pause(100);
  await browser.execute(({ x, y }) => {
    const pressed = (window as ModifierClickWindow).leafdownModifierClickTarget;
    const released = document.elementFromPoint(x, y) ?? document.body;
    const init = {
      bubbles: true,
      cancelable: true,
      button: 0,
      buttons: 0,
      ctrlKey: true,
      clientX: x,
      clientY: y,
    };
    released.dispatchEvent(new MouseEvent("mouseup", init));
    if (!pressed?.isConnected) return;
    let common: Element | null = pressed;
    while (common && !common.contains(released)) common = common.parentElement;
    common?.dispatchEvent(new MouseEvent("click", init));
  }, point);
};

export const ctrlClickElement = async (element: WebdriverIO.Element) => {
  await element.scrollIntoView();
  const point = await element.execute((node) => {
    const rect = node.getBoundingClientRect();
    return {
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
    };
  });

  await ctrlClickAt(point);
};
