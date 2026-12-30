import { $, $$, browser, expect } from "@wdio/globals";
import { readFile } from "node:fs/promises";
import { Key } from "webdriverio";

import { getDesktopE2ERunContext } from "../support/runContext.js";
import { closeAllDocuments, openRecentPath, selectFileMenuItem } from "../support/ui.js";

const math = (value: string) =>
  $(`[data-type="math"][data-value="${value.replaceAll("\\", "\\\\")}"]`);
const preview = () => $(".leafdown-math-preview");

type MathTimingWindow = Window & {
  mathFontTiming: { observer: PerformanceObserver; requests: string[] };
};

// Projected math source is split into pieces by its marker and command styling, so its text, the
// caret's offset in it, and its bounds are read across every piece.
const readProjection = () =>
  browser.execute(() => {
    const pieces = [...document.querySelectorAll('[data-leafdown-source~="math"]')];
    const selection = window.getSelection();
    const focus = selection?.focusNode;
    let caret: number | null = null;
    if (pieces[0] && selection?.isCollapsed && focus && pieces[0].closest("p")?.contains(focus)) {
      const range = document.createRange();
      range.setStart(pieces[0], 0);
      range.setEnd(focus, selection.focusOffset);
      caret = Math.min(
        range.toString().length,
        pieces.map((piece) => piece.textContent).join("").length,
      );
    }
    const rects = pieces.map((piece) => piece.getBoundingClientRect());
    return {
      bottom: Math.max(...rects.map((rect) => rect.bottom)),
      caret,
      right: Math.max(...rects.map((rect) => rect.right)),
      text: pieces.map((piece) => piece.textContent).join(""),
      top: Math.min(...rects.map((rect) => rect.top)),
    };
  });

const waitForProjection = (text: string) =>
  browser.waitUntil(async () => (await readProjection()).text === text, {
    timeoutMsg: `Projected math source did not become ${text}.`,
  });

const readPreviewRect = () =>
  browser.execute(() => {
    const { bottom, left, top } = document
      .querySelector(".leafdown-math-preview")!
      .getBoundingClientRect();
    return { bottom, left, top };
  });

const pressMath = (element: ReturnType<typeof math>) =>
  element.execute((node) =>
    node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, cancelable: true })),
  );

describe("desktop rendered math", () => {
  before(async () => {
    await browser.execute(() => {
      const requests: string[] = [];
      const observer = new PerformanceObserver((entries) => {
        requests.push(
          ...entries
            .getEntries()
            .map(({ name }) => name)
            .filter((name) => name.includes("KaTeX_")),
        );
      });
      observer.observe({ type: "resource", buffered: true });
      (window as unknown as MathTimingWindow).mathFontTiming = { observer, requests };
    });
  });

  it("edits and writes the math corpus byte for byte", async () => {
    const { mathCorpus } = await getDesktopE2ERunContext();
    const original = await readFile(mathCorpus.path, "utf8");
    await openRecentPath(mathCorpus.path);

    await expect(math("$E = mc^2$")).toHaveAttribute("data-math-rendered", "true");
    await expect($$('[data-type="math"][data-math-flow="block"]')[0]).toHaveAttribute(
      "data-math-rendered",
      "true",
    );
    await expect($$('pre[data-language="math"]')[0]).toHaveAttribute(
      "data-math-code-rendered",
      "true",
    );

    await pressMath(math("$E = mc^2$"));
    await waitForProjection("$E = mc^2$");
    await $("[data-testid=active-document-host] .ProseMirror").addValue("z");
    await waitForProjection("$zE = mc^2$");
    await browser.keys([Key.Ctrl, "s", Key.NULL]);
    const edited = original.replace("$E = mc^2$", "$zE = mc^2$");
    await browser.waitUntil(async () => (await readFile(mathCorpus.path, "utf8")) === edited, {
      timeoutMsg: "The edited math corpus was not saved with its other source unchanged.",
    });

    await pressMath(math("$zE = mc^2$"));
    await waitForProjection("$zE = mc^2$");
    await browser.keys(Key.Delete);
    await waitForProjection("$E = mc^2$");
    await browser.keys([Key.Ctrl, "s", Key.NULL]);
    await browser.waitUntil(async () => (await readFile(mathCorpus.path, "utf8")) === original, {
      timeoutMsg: "The math corpus was not written back byte for byte.",
    });

    await selectFileMenuItem("Close document");
    await openRecentPath(mathCorpus.path);
    await expect(math("$E = mc^2$")).toHaveAttribute("data-math-rendered", "true");
    await expect($$('pre[data-language="math"]')[0]).toHaveAttribute(
      "data-math-code-rendered",
      "true",
    );
    expect(await readFile(mathCorpus.path, "utf8")).toBe(original);
  });

  it("renders math under the app's CSP, previews source edits, and saves the source", async () => {
    const { math: fixture } = await getDesktopE2ERunContext();
    const original = await readFile(fixture.path, "utf8");
    await browser.execute(() => {
      const violations: string[] = [];
      (window as unknown as { mathCspViolations: string[] }).mathCspViolations = violations;
      document.addEventListener("securitypolicyviolation", (event) => {
        violations.push(`${event.violatedDirective} ${event.blockedURI}`);
      });
    });
    await closeAllDocuments();
    await openRecentPath(fixture.path);

    const inline = math("$x^2$");
    await expect(inline).toHaveAttribute("data-math-rendered", "true");
    expect(
      await inline.execute((node) => ({
        label: node.querySelector("math")?.getAttribute("aria-label"),
        tex: node.querySelector("annotation")?.textContent,
        visualHidden: node.querySelector(".katex-html")?.getAttribute("aria-hidden"),
      })),
    ).toEqual({ label: "x^2", tex: "x^2", visualHidden: "true" });

    const display = $$('[data-type="math"][data-math-flow="block"]')[0];
    await expect(display).toHaveAttribute("data-math-rendered", "true");
    expect(
      await display.execute((node) => {
        const katex = node.querySelector<HTMLElement>(".katex-display > .katex")!;
        const paragraph = node.parentElement!;
        const trailingBreak = paragraph.querySelector<HTMLElement>(
          ":scope > br.ProseMirror-trailingBreak",
        );
        const separator = paragraph.querySelector<HTMLElement>(
          ":scope > img.ProseMirror-separator",
        );
        return {
          display: getComputedStyle(node).display,
          bottomSpace:
            paragraph.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom,
          separatorPosition: separator ? getComputedStyle(separator).position : null,
          textAlign: getComputedStyle(katex).textAlign,
          topSpace: node.getBoundingClientRect().top - paragraph.getBoundingClientRect().top,
          trailingBreakDisplay: trailingBreak ? getComputedStyle(trailingBreak).display : null,
        };
      }),
    ).toEqual({
      display: "block",
      bottomSpace: 8,
      separatorPosition: "absolute",
      textAlign: "center",
      topSpace: 8,
      trailingBreakDisplay: "none",
    });

    expect(
      await browser.execute(async () => {
        await document.fonts.ready;
        const variable = document.querySelector<HTMLElement>('[data-type="math"] .mathnormal')!;
        const { observer, requests } = (window as unknown as MathTimingWindow).mathFontTiming;
        return {
          family: getComputedStyle(variable).fontFamily,
          loaded: [...document.fonts].some(
            (font) => font.family.includes("KaTeX_Math") && font.status === "loaded",
          ),
          requests: [...requests, ...observer.takeRecords().map(({ name }) => name)]
            .filter((name) => name.includes("KaTeX_"))
            .map((name) => ({
              sameOrigin: name.startsWith(location.origin),
              woff2: name.endsWith(".woff2"),
            })),
        };
      }),
    ).toEqual({
      family: expect.stringContaining("KaTeX_Math"),
      loaded: true,
      requests: expect.arrayContaining([{ sameOrigin: true, woff2: true }]),
    });

    expect(
      await browser.execute(() => {
        const rendered = [...document.querySelectorAll('[data-type="math"]')];
        return {
          urls: rendered.flatMap((node) => [...node.querySelectorAll("[href], [src], [id]")])
            .length,
          probes: rendered
            .flatMap((node) => [...node.querySelectorAll("[class], [style]")])
            .filter((node) =>
              `${node.getAttribute("class")} ${node.getAttribute("style")}`.includes(
                "leafdown-probe",
              ),
            ).length,
          inert: rendered
            .filter((node) => (node as HTMLElement).dataset.value?.startsWith("$\\h"))
            .map((node) => node.querySelector(".katex-html")?.textContent),
        };
      }),
    ).toEqual({
      urls: 0,
      probes: 0,
      inert: [expect.stringContaining("\\href"), expect.stringContaining("\\htmlClass")],
    });

    const broken = math("$\\frac{a$");
    await expect(broken).toHaveAttribute("data-math-rendered", "false");
    await expect(broken).toHaveText("$\\frac{a$");
    await expect(broken).toHaveAttribute("aria-description", /^Math error: /u);
    expect(
      await math("$x\\|y$").execute((node) => node.querySelector("annotation")?.textContent),
    ).toBe("x|y");

    await pressMath(inline);
    await waitForProjection("$x^2$");
    const inlineSource = await readProjection();
    expect(inlineSource.caret).toBe(1);
    const inlinePreview = await readPreviewRect();
    expect(inlinePreview.left).toBeGreaterThanOrEqual(inlineSource.right - 1);
    expect(inlinePreview.top).toBeLessThan(inlineSource.bottom);
    expect(inlinePreview.bottom).toBeGreaterThan(inlineSource.top);
    expect(await preview().execute((node) => node.querySelector("annotation")?.textContent)).toBe(
      "x^2",
    );

    expect(
      await browser.execute(() => document.activeElement?.classList.contains("ProseMirror")),
    ).toBe(true);
    await $("[data-testid=active-document-host] .ProseMirror").addValue("z");
    expect((await readProjection()).text).toBe("$zx^2$");
    expect(await preview().execute((node) => node.querySelector("annotation")?.textContent)).toBe(
      "zx^2",
    );
    await browser.keys([Key.Ctrl, "s", Key.NULL]);
    const edited = original.replace("$x^2$", "$zx^2$");
    await browser.waitUntil(async () => (await readFile(fixture.path, "utf8")) === edited);
    await expect(math("$zx^2$")).toHaveAttribute("data-math-rendered", "true");

    const fenced = $$('pre[data-language="math"]')[0];
    await expect(fenced).toHaveAttribute("data-math-code-rendered", "true");
    expect(
      await fenced.execute((node) => ({
        codeDisplay: getComputedStyle(node.querySelector("code")!).display,
        display: node.querySelector(".leafdown-code-math-preview .katex-display") !== null,
        tex: node.querySelector("annotation")?.textContent,
      })),
    ).toEqual({ codeDisplay: "none", display: true, tex: "x^2 + y^2" });

    const titled = $$('pre[data-math-code-rendered="true"]')[1];
    await expect(titled).toHaveAttribute("data-math-code-rendered", "true");
    expect(await titled.execute((node) => node.querySelector("annotation")?.textContent)).toBe(
      "\\frac{a}{b}",
    );
    const capital = $('pre[data-language="Math"]');
    await expect(capital).not.toHaveAttribute("data-math-code-rendered");
    const invalid = $('pre[data-math-code-rendered="false"]');
    await expect(invalid).toHaveAttribute("aria-description", /^Math error: /u);
    await expect(invalid.$("code")).toHaveText("\\frac{a");

    await fenced
      .$(".leafdown-code-math-preview")
      .execute((node) =>
        node.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, button: 0, cancelable: true }),
        ),
      );
    await expect(fenced).toHaveAttribute("class", /\bleafdown-code-block--active\b/u);
    expect(await fenced.$("code").execute((node) => getComputedStyle(node).display)).toBe("block");
    await $("[data-testid=active-document-host] .ProseMirror").addValue("z");
    expect(await fenced.$("code").getText()).toBe("zx^2 + y^2");
    expect(await fenced.execute((node) => node.querySelector("annotation")?.textContent)).toBe(
      "zx^2 + y^2",
    );
    await browser.keys([Key.Ctrl, "s", Key.NULL]);
    await browser.waitUntil(
      async () =>
        (await readFile(fixture.path, "utf8")) === edited.replace("x^2 + y^2", "zx^2 + y^2"),
    );

    await pressMath(display);
    await waitForProjection("$$\n  a\n    b\n$$");
    await expect(preview()).toHaveAttribute("class", /\bleafdown-math-preview--block\b/u);
    const blockSource = await readProjection();
    const blockPreview = await readPreviewRect();
    const wide = await browser.execute(() => {
      const page = document.querySelector<HTMLElement>(".leafdown-editor")!;
      const style = getComputedStyle(page);
      return (
        page.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) >=
        44 * parseFloat(getComputedStyle(document.documentElement).fontSize)
      );
    });
    if (wide) {
      expect(blockPreview.left).toBeGreaterThanOrEqual(blockSource.right - 1);
      expect(blockPreview.top).toBeLessThan(blockSource.bottom);
    } else expect(blockPreview.top).toBeGreaterThanOrEqual(blockSource.bottom - 1);
    await preview().execute((node) => {
      const rect = node.getBoundingClientRect();
      const clientX = rect.left + rect.width / 2;
      const clientY = rect.top + rect.height / 2;
      const target = document.elementFromPoint(clientX, clientY);
      if (!target || !node.contains(target)) {
        throw new Error(`Math preview obscured by ${target?.outerHTML.slice(0, 160)}`);
      }
      target.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, clientX, clientY }));
    });
    await $('[data-block-tools="math"] button').click();
    await expect($('[role="dialog"] .katex')).toBeDisplayed();
    await browser.keys(Key.Escape);
    await expect($('[role="dialog"]')).not.toExist();

    await pressMath(math("$50\\%$"));
    await waitForProjection("$50\\%$");
    expect(
      await browser.execute(() => {
        const pieces = [...document.querySelectorAll('[data-leafdown-source~="math"]')];
        const colorOf = (text: string) =>
          getComputedStyle(pieces.find((piece) => piece.textContent === text)!).color;
        const [delimiter, content, command] = [colorOf("$"), colorOf("50"), colorOf("\\%")];
        return {
          commandStandsApart: command !== delimiter && command !== content,
          contentIsNotMuted: content !== delimiter,
        };
      }),
    ).toEqual({ commandStandsApart: true, contentIsNotMuted: true });

    expect(
      await browser.execute(
        () => (window as unknown as { mathCspViolations: string[] }).mathCspViolations,
      ),
    ).toEqual([]);

    await browser.execute(() => {
      const node = document.querySelector<HTMLElement>('[data-type="math"][data-value="$zx^2$"]')!;
      const before = node.previousSibling!;
      const range = document.createRange();
      range.setStart(before, before.textContent!.length);
      range.collapse(true);
      node.closest<HTMLElement>("[data-testid=active-document-host] .ProseMirror")!.focus();
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    });
    await waitForProjection("$zx^2$");
    expect((await readProjection()).caret).toBe(0);
    await browser.keys(Key.ArrowRight);
    expect((await readProjection()).caret).toBe(1);
  });
});
