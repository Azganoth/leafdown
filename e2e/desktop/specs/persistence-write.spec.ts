import { $, browser, expect } from "@wdio/globals";
import { readFile } from "node:fs/promises";

import { getDesktopE2ERunContext } from "../support/runContext.js";
import {
  titledDialog,
  findMenuItem,
  openMenu,
  openRecentPath,
  selectFileMenuItem,
} from "../support/ui.js";

describe("desktop persistence before restart", () => {
  it("keeps preference choices in view when changing sections in a narrow window", async () => {
    const originalSize = await browser.getWindowSize();
    try {
      await selectFileMenuItem("Preferences");
      await expect(titledDialog("Preferences")).toBeDisplayed();
      await browser.setWindowSize(480, 450);
      const preferences = $('[data-slot="dialog-content"][data-open]');
      await preferences.$("button=Files").click();
      await preferences.$("button=Clear all history").scrollIntoView();
      await preferences.$("button=Appearance").click();
      await expect(preferences.$('[aria-label="Accent color"]')).toBeDisplayed();
      const layout = await preferences.execute((dialog) => {
        const viewport = dialog.querySelector(
          '[role="tabpanel"]:not([inert]) [data-slot="scroll-area-viewport"]',
        );
        if (!viewport) throw new Error("Preferences viewport is missing.");
        return {
          startsAtTop: viewport.scrollTop === 0,
          fitsWidth: viewport.scrollWidth <= viewport.clientWidth + 1,
          scrollsVertically: viewport.scrollHeight > viewport.clientHeight,
        };
      });
      expect(layout).toEqual({ startsAtTop: true, fitsWidth: true, scrollsVertically: true });
      await preferences.$("button=Relaxed").scrollIntoView();
      await expect(preferences.$("button=Relaxed")).toBeClickable();
      await browser.keys("Escape");
      await expect(preferences).not.toExist();
    } finally {
      await browser.setWindowSize(originalSize.width, originalSize.height);
    }
  });

  it("changes the sidebar setting through the assembled menu and persists it", async () => {
    const { folder, settingsPath } = await getDesktopE2ERunContext();

    await openRecentPath(folder.path);
    await expect($("aria/Article navigator")).toExist();

    const originalSize = await browser.getWindowSize();
    try {
      await browser.setWindowSize(480, 600);
      await browser.waitUntil(
        () =>
          browser.execute(() => {
            const navigator = document
              .querySelector('[data-testid="article-navigator-host"]')
              ?.getBoundingClientRect();
            const editor = document
              .querySelector('[data-testid="active-document-host"]')
              ?.getBoundingClientRect();
            const menus = document.querySelector('[role="menubar"]')?.getBoundingClientRect();
            const drag = document
              .querySelector("#leafdown-titlebar [data-tauri-drag-region]")
              ?.getBoundingClientRect();
            return Boolean(
              navigator &&
              editor &&
              menus &&
              drag &&
              drag.width > 0 &&
              drag.bottom <= menus.top &&
              menus.right <= window.innerWidth &&
              navigator.bottom <= editor.top &&
              editor.width > window.innerWidth * 0.9,
            );
          }),
        { timeoutMsg: "A narrow window did not separate the menus, article navigator and editor." },
      );
    } finally {
      await browser.setWindowSize(originalSize.width, originalSize.height);
    }

    await openMenu("View");
    const sidebarItem = await findMenuItem((text) => text.startsWith("Toggle sidebar"));
    await expect(sidebarItem).toHaveAttribute("aria-checked", "true");
    await sidebarItem.click();

    await expect($("aria/Article navigator")).not.toExist();

    await browser.waitUntil(
      async () => {
        try {
          const persisted = JSON.parse(await readFile(settingsPath, "utf8")) as Record<
            string,
            unknown
          >;
          return persisted.sidebarVisible === false;
        } catch {
          return false;
        }
      },
      { timeoutMsg: "The sidebar setting was not persisted before restart." },
    );
  });

  it("hides the status bar through the assembled menu and persists it", async () => {
    const { settingsPath } = await getDesktopE2ERunContext();

    await expect($("aria/Status bar")).toExist();

    await openMenu("View");
    const statusBarItem = await findMenuItem((text) => text.startsWith("Toggle status bar"));
    await expect(statusBarItem).toHaveAttribute("aria-checked", "true");
    await statusBarItem.click();

    await expect($("aria/Status bar")).not.toExist();

    await browser.waitUntil(
      async () => {
        try {
          const persisted = JSON.parse(await readFile(settingsPath, "utf8")) as Record<
            string,
            unknown
          >;
          return persisted.statusBarVisible === false;
        } catch {
          return false;
        }
      },
      { timeoutMsg: "The status bar setting was not persisted before restart." },
    );
  });

  it("turns always on top on through the assembled menu and persists it", async () => {
    const { settingsPath } = await getDesktopE2ERunContext();

    await openMenu("View");
    const alwaysOnTopItem = await findMenuItem((text) => text.startsWith("Always on top"));
    await expect(alwaysOnTopItem).toHaveAttribute("aria-checked", "false");
    await alwaysOnTopItem.click();

    await browser.waitUntil(
      async () => {
        try {
          const persisted = JSON.parse(await readFile(settingsPath, "utf8")) as Record<
            string,
            unknown
          >;
          return persisted.alwaysOnTop === true;
        } catch {
          return false;
        }
      },
      { timeoutMsg: "The always on top setting was not persisted before restart." },
    );
  });
});
