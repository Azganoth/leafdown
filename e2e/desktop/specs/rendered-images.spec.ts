import { $, $$, expect } from "@wdio/globals";

import { getDesktopE2ERunContext } from "../support/runContext.js";
import { openRecentPath } from "../support/ui.js";

interface ElementBox {
  height: number;
  width: number;
}

interface ElementRect extends ElementBox {
  x: number;
  y: number;
}

const getBox = async (element: ReturnType<typeof $>): Promise<ElementBox> => {
  const result = await element.execute((node) => {
    const { height, width } = node.getBoundingClientRect();

    return { height, width };
  });

  return result;
};

const getRect = async (element: ReturnType<typeof $>): Promise<ElementRect> => {
  const result = await element.execute((node) => {
    const { height, width, x, y } = node.getBoundingClientRect();

    return { height, width, x, y };
  });

  return result;
};

const getTrailingImageLayout = (element: ReturnType<typeof $>) =>
  element.execute((node) => {
    const view = node.closest(".leafdown-image-view");
    const paragraph = node.closest("p");
    if (!view || !paragraph) throw new Error("Image paragraph was not found.");
    return {
      insideGap: paragraph.getBoundingClientRect().bottom - view.getBoundingClientRect().bottom,
      marginBottom: getComputedStyle(paragraph).marginBottom,
    };
  }) as Promise<{ insideGap: number; marginBottom: string }>;

describe("desktop rendered images", () => {
  it("fits viewBox-only SVGs in the full-screen preview", async () => {
    const { images } = await getDesktopE2ERunContext();
    await openRecentPath(images.path);

    const dialog = $('[data-slot="dialog-content"]');
    for (const alt of ["Visible SVG", "Linked SVG"]) {
      const image = $(`.leafdown-markdown-image[alt="${alt}"]`);
      await expect(image).toBeDisplayed();
      await image.moveTo();
      await $('[data-block-tools="image"] button[aria-label="Full screen"]').click();

      const preview = dialog.$(`img[alt="${alt}"]`);
      await expect(preview).toBeDisplayed();
      const box = await getBox(preview);
      expect(box.width).toBeGreaterThan(0);
      expect(box.height).toBeGreaterThan(0);
      expect(box.width).toBeCloseTo(box.height);

      await dialog.$('[data-slot="dialog-close"]').click();
      await expect(dialog).not.toBeDisplayed();
    }
  });

  it("keeps decoded SVGs visible and tiny images on an editor surface", async () => {
    const { images } = await getDesktopE2ERunContext();

    await openRecentPath(images.path);

    const visibleImage = $('img[alt="Visible SVG"]');
    const linkedImage = $('img[alt="Linked SVG"]');
    const tinyImage = $('img[alt="Tiny transparent SVG"]');

    await expect(visibleImage).toBeDisplayed();
    await expect(linkedImage).toBeDisplayed();
    await expect(tinyImage).toBeDisplayed();

    const missingPlaceholder = $(".leafdown-image-placeholder");

    await expect(missingPlaceholder).toBeDisplayed();

    for (const element of [visibleImage, linkedImage, tinyImage, missingPlaceholder]) {
      const layout = await getTrailingImageLayout(element);
      expect(Math.abs(layout.insideGap)).toBeLessThan(0.5);
      expect(layout.marginBottom).toBe("20px");
    }
    const adjacentImageGap = await missingPlaceholder.execute((node) => {
      const first = node.closest(".leafdown-image-view");
      const next = node.closest("p")?.nextElementSibling?.querySelector(".leafdown-image-view");
      if (!first || !next) throw new Error("Adjacent image paragraphs were not found.");
      return next.getBoundingClientRect().top - first.getBoundingClientRect().bottom;
    });
    expect(Math.abs(adjacentImageGap - 20)).toBeLessThan(0.5);

    const [visibleBox, linkedBox, tinyBox] = await Promise.all([
      getBox(visibleImage),
      getBox(linkedImage),
      getBox(tinyImage),
    ]);

    expect(visibleBox.width).toBeGreaterThan(0);
    expect(visibleBox.height).toBeGreaterThan(0);
    expect(linkedBox.width).toBeGreaterThan(0);
    expect(linkedBox.height).toBeGreaterThan(0);
    expect(tinyBox.width).toBeGreaterThan(0);
    expect(tinyBox.height).toBeGreaterThan(0);
    expect(tinyBox.width).toBeLessThanOrEqual(3);
    expect(tinyBox.height).toBeLessThanOrEqual(3);

    const tinyImageView = tinyImage.$("..");
    await expect(tinyImageView).toHaveElementClass("leafdown-image-view");
    const [selectionSurface, placeholderBox] = await Promise.all([
      getBox(tinyImageView),
      getBox(missingPlaceholder),
    ]);

    expect(selectionSurface.width).toBeGreaterThanOrEqual(32);
    expect(selectionSurface.height).toBe(28);
    expect(placeholderBox.height).toBe(28);

    expect(await missingPlaceholder.getText()).toBe("Image not found.");

    const linkedBefore = await getRect(linkedImage);

    await visibleImage.execute((node) => {
      (window as Window & { leafdownRetainedImage?: Element }).leafdownRetainedImage = node;
    });
    await visibleImage.execute((node) => {
      node.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          cancelable: true,
        }),
      );
    });

    const projection = $$('.leafdown-source-projection[data-leafdown-source~="image"]')[0];
    const projectedImage = $('img[alt="Visible SVG"]');

    await expect(projection).toBeDisplayed();
    await expect(projectedImage).toBeDisplayed();
    const [sourceLine, projectionRect, projectedRect, linkedAfter, retainedImage] =
      await Promise.all([
        projection.execute((node) =>
          Array.from(
            node.parentElement!.querySelectorAll(
              '.leafdown-source-projection[data-leafdown-source~="image"]',
            ),
            (fragment) => ({
              display: getComputedStyle(fragment).display,
              text: fragment.textContent,
              top: fragment.getBoundingClientRect().top,
            }),
          ),
        ) as Promise<{ display: string; text: string | null; top: number }[]>,
        getRect(projection),
        getRect(projectedImage),
        getRect(linkedImage),
        projectedImage.execute(
          (node) =>
            (window as Window & { leafdownRetainedImage?: Element }).leafdownRetainedImage === node,
        ),
      ]);

    expect(sourceLine.map(({ text }) => text).join("")).toBe("![Visible SVG](./leaf.svg)");
    expect(sourceLine.every(({ display }) => display === "inline")).toBe(true);
    expect(new Set(sourceLine.map(({ top }) => Math.round(top))).size).toBe(1);
    expect(projectionRect.y).toBeLessThan(projectedRect.y);
    expect(linkedAfter.y).toBeGreaterThan(linkedBefore.y);
    expect(retainedImage).toBe(true);
    expect(Math.abs((await getTrailingImageLayout(projectedImage)).insideGap)).toBeLessThan(0.5);
  });

  it("puts a projected unavailable image's source line in its placeholder's place", async () => {
    const { images } = await getDesktopE2ERunContext();

    await openRecentPath(images.path);

    const missingPlaceholder = $(".leafdown-image-placeholder");
    const visibleImage = $('img[alt="Visible SVG"]');
    const tinyImage = $('img[alt="Tiny transparent SVG"]');

    await expect(missingPlaceholder).toBeDisplayed();
    await expect(visibleImage).toBeDisplayed();

    // Reopening the document keeps an earlier projection, so it is moved below the measured rows.
    await tinyImage.execute((node) => {
      node.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0, cancelable: true }),
      );
    });
    await expect(
      $("p:has(> [data-leafdown-source~='image']) img[alt='Tiny transparent SVG']"),
    ).toBeDisplayed();

    const getRows = () =>
      missingPlaceholder.execute((node) => {
        const paragraph = node.closest("p")!;
        const editorTop = node
          .closest("[data-testid=active-document-host] .ProseMirror")!
          .getBoundingClientRect().top;
        const next = paragraph.nextElementSibling!.querySelector(".leafdown-image-view")!;
        const { height, top } = paragraph.getBoundingClientRect();

        return {
          height,
          nextTop: next.getBoundingClientRect().top - editorTop,
          top: top - editorTop,
        };
      }) as Promise<{ height: number; nextTop: number; top: number }>;
    const before = await getRows();

    await missingPlaceholder.execute((node) => {
      node.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0, cancelable: true }),
      );
    });

    const projection = $$('.leafdown-source-projection[data-leafdown-source~="image"]')[0];

    await expect(projection).toBeDisplayed();
    await expect(missingPlaceholder).not.toBeDisplayed();

    const after = await getRows();

    expect(
      await projection.execute((node) =>
        Array.from(
          node.parentElement!.querySelectorAll(
            '.leafdown-source-projection[data-leafdown-source~="image"]',
          ),
          (fragment) => fragment.textContent,
        ).join(""),
      ),
    ).toBe("![Missing SVG](./missing.svg)");
    expect(Math.abs(after.top - before.top)).toBeLessThan(0.5);
    expect(Math.abs(after.height - before.height)).toBeLessThan(0.5);
    expect(Math.abs(after.nextTop - before.nextTop)).toBeLessThan(0.5);
  });

  it("keeps a long projected image source on one scrollable line", async () => {
    const { images } = await getDesktopE2ERunContext();

    await openRecentPath(images.path);

    const longImage = $('img[alt^="Long description for a projected image source"]');
    await longImage.execute((node) => {
      node.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0, cancelable: true }),
      );
    });

    const fragments = $$('[data-leafdown-source~="image"]');
    await expect(fragments[0]).toBeDisplayed();
    const line = await fragments[0].execute((node) => ({
      source: Array.from(
        node.parentElement!.querySelectorAll('[data-leafdown-source~="image"]'),
        (fragment) => fragment.textContent,
      ).join(""),
      fragmentTops: Array.from(
        node.parentElement!.querySelectorAll('[data-leafdown-source~="image"]'),
        (fragment) => fragment.getBoundingClientRect().top,
      ),
      overflowX: getComputedStyle(node.parentElement!).overflowX,
      scrollWidth: node.parentElement!.scrollWidth,
      visibleWidth: node.parentElement!.clientWidth,
    }));

    expect(line.source).toContain("Long description for a projected image source");
    expect(new Set(line.fragmentTops.map(Math.round)).size).toBe(1);
    expect(line.overflowX).toBe("auto");
    expect(line.scrollWidth).toBeGreaterThan(line.visibleWidth);
  });

  it("keeps paragraph text beside a projected image wrappable", async () => {
    const { images } = await getDesktopE2ERunContext();

    await openRecentPath(images.path);

    const mixedImage = $('img[alt="Mixed SVG"]');
    await mixedImage.execute((node) => {
      node.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0, cancelable: true }),
      );
    });

    const source = $$('[data-leafdown-source~="image"]')[0];
    await expect(source).toBeDisplayed();
    const paragraphTextLines = await source.execute((node) => {
      const paragraph = node.parentElement!;
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      let trailingText = walker.nextNode();
      while (trailingText && !trailingText.textContent?.includes("surrounding paragraph")) {
        trailingText = walker.nextNode();
      }
      if (!trailingText) throw new Error("Expected prose after the image.");
      const range = document.createRange();
      range.selectNodeContents(trailingText);
      return range.getClientRects().length;
    });

    expect(paragraphTextLines).toBeGreaterThan(1);
  });
});
