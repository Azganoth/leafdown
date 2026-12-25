import { $, browser, expect } from "@wdio/globals";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Key } from "webdriverio";

import { getDesktopE2ERunContext } from "../support/runContext.js";
import {
  closeAllDocuments,
  findMenuItem,
  getSaveMenuItem,
  openMenu,
  openRecentPath,
  selectFileMenuItem,
} from "../support/ui.js";

const block = () => $("[data-testid=active-document-host] .leafdown-frontmatter");

describe("desktop frontmatter", () => {
  it("edits inline properties and source, saves and reopens metadata, and inserts all three formats", async () => {
    const { frontmatter } = await getDesktopE2ERunContext();
    await openRecentPath(frontmatter.yamlPath);

    await expect(block()).toHaveAttribute("data-format", "yaml");
    await expect(block()).toHaveAttribute("data-validation", "valid");
    const before = await readFile(frontmatter.yamlPath, "utf8");
    await expect(block()).toHaveAttribute("data-presentation", "properties");
    const properties = block().$("button=Properties");
    await properties.click();
    await expect(properties).toHaveAttribute("aria-expanded", "false");
    await properties.click();
    await expect(await getSaveMenuItem()).toHaveAttribute("data-disabled");
    await browser.keys(Key.Escape);
    const titleValue = block().$("button=Garden report");
    await titleValue.click();
    const title = block().$('textarea[aria-label="title"]');
    await expect(title).toBeFocused();
    await browser.keys([Key.Ctrl, "a"]);
    await browser.keys(Key.Backspace);
    await expect(title).toHaveValue("");
    await title.addValue("Revised garden report");
    await expect(title).toHaveValue("Revised garden report");
    await browser.keys(Key.Enter);
    await expect(block().$("button=Revised garden report")).toBeFocused();
    await expect(await getSaveMenuItem()).not.toHaveAttribute("data-disabled");
    await browser.keys(Key.Escape);
    await block().$("button=Edit source").click();
    await expect(block().$(".leafdown-frontmatter-delimiter")).toHaveText("---");
    await expect(block().$("code")).toHaveText(
      expect.stringContaining("title: Revised garden report"),
    );
    await browser.keys([Key.Ctrl, "s", Key.NULL]);
    await browser.waitUntil(
      async () =>
        (await readFile(frontmatter.yamlPath, "utf8")) ===
        before.replace("title: Garden report", "title: Revised garden report"),
    );
    await closeAllDocuments();
    await openRecentPath(frontmatter.yamlPath);
    await expect(block().$("button=Revised garden report")).toBeDisplayed();

    await openMenu("Insert");
    await expect(await findMenuItem((text) => text === "Frontmatter")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await browser.keys(Key.Escape);

    const originalWindowSize = await browser.getWindowSize();
    await browser.setWindowSize(640, 720);
    const geometry = (await block().execute((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, viewport: document.documentElement.clientWidth };
    })) as { left: number; right: number; viewport: number };
    expect(geometry.left).toBeGreaterThanOrEqual(0);
    expect(geometry.right).toBeLessThanOrEqual(geometry.viewport + 1);
    const titleGeometry = () =>
      block().execute((element) => {
        const scalar = element.querySelector(".leafdown-frontmatter-scalar")!;
        const value = scalar.querySelector("button, textarea")!;
        const { x, y, width, height } = value.getBoundingClientRect();
        const nextRow = scalar.closest(".leafdown-frontmatter-row")!.nextElementSibling!;
        return { x, y, width, height, nextRowTop: nextRow.getBoundingClientRect().top };
      });
    const restingTitle = await titleGeometry();
    await block().$("button=Revised garden report").click();
    await expect(block().$('textarea[aria-label="title"]')).toBeFocused();
    expect(await titleGeometry()).toEqual(restingTitle);
    await browser.keys(Key.Escape);
    const screenshotPath = path.resolve(
      "e2e",
      "desktop",
      "artifacts",
      process.env.LEAFDOWN_E2E_ARTIFACT_RUN ?? "manual",
      process.env.LEAFDOWN_E2E_WORKER ?? "worker-1",
      "frontmatter-narrow.png",
    );
    await browser.saveScreenshot(screenshotPath);
    await browser.setWindowSize(originalWindowSize.width, originalWindowSize.height);

    await block().$("button=Edit source").click();
    await browser.execute(() => {
      document
        .querySelector<HTMLElement>("[data-testid=active-document-host] .ProseMirror")!
        .focus();
      const code = document.querySelector(
        "[data-testid=active-document-host] .leafdown-frontmatter code",
      )!;
      const range = document.createRange();
      range.selectNodeContents(code);
      range.collapse(false);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await browser.keys(Key.Enter);
    await $("[data-testid=active-document-host] .leafdown-frontmatter code").addValue("broken: [");
    await expect($("[data-testid=active-document-host] .leafdown-frontmatter code")).toHaveText(
      expect.stringContaining("broken: ["),
    );
    await expect(block()).toHaveAttribute("data-validation", "invalid");
    await expect(
      $("[data-testid=active-document-host] .leafdown-frontmatter-status"),
    ).toBeDisplayed();
    await browser.keys([Key.Ctrl, "s", Key.NULL]);
    await browser.waitUntil(async () =>
      (await readFile(frontmatter.yamlPath, "utf8")).includes("broken: ["),
    );

    await openRecentPath(frontmatter.tomlPath);
    await expect(block()).toHaveAttribute("data-format", "toml");
    await block().$("button=Edit source").click();
    await expect($("[data-testid=active-document-host] .leafdown-frontmatter code")).toHaveText(
      expect.stringContaining("tags ="),
    );
    await openRecentPath(frontmatter.jsonPath);
    await expect(block()).toHaveAttribute("data-format", "json");
    await block().$("button=Edit source").click();
    await expect($("[data-testid=active-document-host] .leafdown-frontmatter code")).toHaveText(
      expect.stringContaining('"title"'),
    );

    await openRecentPath(frontmatter.yamlPath);
    await expect(block()).toHaveAttribute("data-validation", "invalid");
    await expect($("[data-testid=active-document-host] .leafdown-frontmatter code")).toHaveText(
      expect.stringContaining("broken: ["),
    );

    await selectFileMenuItem("New");
    await openMenu("Insert");
    await (await findMenuItem((text) => text === "Frontmatter")).click();
    await (await findMenuItem((text) => text === "JSON")).click();
    await expect(block()).toHaveAttribute("data-format", "json");
    expect(
      await browser.execute(() => {
        const code = document.querySelector(
          "[data-testid=active-document-host] .leafdown-frontmatter code",
        )!;
        return code.contains(window.getSelection()?.anchorNode ?? null);
      }),
    ).toBe(true);
    await openMenu("Edit");
    await (await findMenuItem((text) => text.startsWith("Undo"))).click();
    await expect(block()).not.toExist();

    await $("[data-testid=active-document-host] .ProseMirror").addValue(
      "+++\ntitle = 'Typed'\n+++",
    );
    await expect(block()).toHaveAttribute("data-format", "toml");

    await selectFileMenuItem("New");
    await $("[data-testid=active-document-host] .ProseMirror").addValue("---\ntitle: Typed\n---");
    await expect(block()).toHaveAttribute("data-format", "yaml");

    await selectFileMenuItem("New");
    await $("[data-testid=active-document-host] .ProseMirror").addValue(
      ';;;\n{"title":"Typed"}\n;;;',
    );
    await expect(block()).toHaveAttribute("data-format", "json");
  });
});
