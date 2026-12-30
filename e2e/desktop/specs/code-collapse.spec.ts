import { $, browser, expect } from "@wdio/globals";

import { getDesktopE2ERunContext } from "../support/runContext.js";
import { openRecentPath } from "../support/ui.js";

const control = (name: string) => `pre .leafdown-code-control[aria-label="${name}"]`;

const block = () => $("[data-testid=active-document-host] .ProseMirror pre");

const centerOf = async (selector: string) =>
  await $(selector).execute((node) => {
    const rect = node.getBoundingClientRect();
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
  });

const click = async (point: { x: number; y: number }) => {
  await browser
    .action("pointer")
    .move({ duration: 0, origin: "viewport", ...point })
    .down({ button: 0 })
    .up({ button: 0 })
    .perform();
};

// The caret's line within the code, counted from the code's start to the native selection.
const caretLine = () =>
  browser.execute(() => {
    const code = document.querySelector(
      "[data-testid=active-document-host] .ProseMirror pre code",
    )!;
    const selection = window.getSelection()!;
    const range = document.createRange();
    range.setStart(code, 0);
    range.setEnd(selection.focusNode!, selection.focusOffset);
    return range.toString().split("\n").length;
  });

describe("desktop code block collapse", () => {
  it("opens code at a readable width with room around the dialog", async () => {
    const { codeCollapse: fixture } = await getDesktopE2ERunContext();
    await openRecentPath(fixture.path);
    await $(control("Full screen")).click();

    const dialog = $('[data-slot="dialog-content"]');
    await expect(dialog.$("code")).toHaveText(/row 12/u);
    const layout = await dialog.execute((node) => {
      const { width, height } = node.getBoundingClientRect();
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      return { width, height, rem, viewportWidth: innerWidth, viewportHeight: innerHeight };
    });
    expect(layout.width).toBeLessThanOrEqual(52 * layout.rem);
    expect(layout.width).toBeLessThan(layout.viewportWidth);
    expect(layout.height).toBeLessThan(layout.viewportHeight - 4 * layout.rem);
    await dialog.$('[data-slot="dialog-close"]').click();
  });

  it("shows eight lines, expands under the arrow keys, and collapses from the shared toggle", async () => {
    const { codeCollapse: fixture } = await getDesktopE2ERunContext();
    await openRecentPath(fixture.path);
    await expect(block()).toHaveAttribute("data-leafdown-code-collapse", "collapsed");

    const shownLines = await block().execute((pre) => {
      const code = pre.querySelector("code")!;
      return (
        code.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(code).lineHeight)
      );
    });
    expect(Math.round(shownLines)).toBe(8);
    await expect($("pre .leafdown-code-expand")).toBeDisplayed();
    await expect($("pre .leafdown-code-collapse")).not.toExist();

    await browser.execute(() => {
      const code = document.querySelector<HTMLElement>(
        "[data-testid=active-document-host] .ProseMirror pre code",
      )!;
      const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      let text = walker.nextNode();
      while (text && !text.textContent!.includes("08")) text = walker.nextNode();
      code.closest<HTMLElement>(".ProseMirror")!.focus();
      window.getSelection()!.collapse(text, 0);
      document.dispatchEvent(new Event("selectionchange"));
    });
    await browser.waitUntil(async () => (await caretLine()) === 8, {
      timeoutMsg: "The caret did not reach the last shown line.",
    });

    await browser.keys("ArrowDown");

    await expect(block()).toHaveAttribute("data-leafdown-code-collapse", "expanded");
    await browser.waitUntil(async () => (await caretLine()) === 9, {
      timeoutMsg: "ArrowDown did not land on the first revealed line.",
    });

    await click(await centerOf(control("Code block options")));
    await click(await centerOf(control("Collapse all code blocks")));

    await expect(block()).toHaveAttribute("data-leafdown-code-collapse", "collapsed");
    await browser.waitUntil(async () => (await caretLine()) === 8, {
      timeoutMsg: "Collapsing did not move the caret to the last shown line.",
    });

    await click(await centerOf("pre .leafdown-code-expand"));

    await expect(block()).toHaveAttribute("data-leafdown-code-collapse", "expanded");
    expect(await caretLine()).toBe(8);
  });

  it("keeps copy and options above the code and applies settings from the menu", async () => {
    const more = control("Code block options");
    const lineNumbers = control("Display line numbers for code blocks");
    const placement = (await block().execute((pre) => {
      const code = pre.querySelector("code")!.getBoundingClientRect();
      return [...pre.querySelectorAll(".leafdown-code-copy, .leafdown-code-more")].map((button) => {
        const box = button.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return { aboveCode: box.bottom <= code.top, reachable: button.contains(hit) };
      });
    })) as { aboveCode: boolean; reachable: boolean }[];
    expect(placement).toEqual(
      Array.from({ length: 2 }, () => ({ aboveCode: true, reachable: true })),
    );

    await click(await centerOf(more));
    await click(await centerOf(lineNumbers));

    await expect(block()).toHaveElementClass("leafdown-code-block--numbered");
    await expect($(lineNumbers)).toHaveAttribute("aria-pressed", "true");

    await click(await centerOf(more));
    await click(await centerOf(lineNumbers));

    await expect(block()).not.toHaveElementClass("leafdown-code-block--numbered");
    await click(await centerOf(more));
    await click(await centerOf(control("Collapse all code blocks")));

    await expect(block()).toHaveAttribute("data-leafdown-code-collapse", "collapsed");
    await expect($(control("Expand all code blocks"))).toExist();
    expect(await caretLine()).toBe(8);
  });
});
