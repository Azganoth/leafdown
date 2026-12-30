// @vitest-environment happy-dom

import {
  BugIcon,
  CircleCheckIcon,
  CircleQuestionMarkIcon,
  CircleXIcon,
  ClipboardListIcon,
  FlaskConicalIcon,
  InfoIcon,
  LightbulbIcon,
  ListCollapseIcon,
  MessageSquareWarningIcon,
  OctagonAlertIcon,
  PencilIcon,
  QuoteIcon,
  TriangleAlertIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EDITOR_TEST_ROOT_CLASS_NAME } from "@/test/factories/editor";
import { setupMilkdownEditorMount } from "@/test/utils/milkdown";
import { getEditorDomElement, setTextSelection } from "@/test/utils/prosemirror";
import { waitFor } from "@/test/utils/react";

import { changeSearchQuery, openSearch } from "../commands/editing/search";
import {
  applyCodeBlockLanguage,
  editCodeBlockLanguage,
} from "../commands/formatting/codeBlockLanguage";
import { CALLOUT_TYPES } from "../plugins/callout";
import type { CodeBlockLanguageRequest } from "../plugins/codeBlockLanguage";
import { CURRENT_SEARCH_MATCH_CLASS } from "../plugins/search";

const mountStyledEditor = setupMilkdownEditorMount({
  rootClassName: EDITOR_TEST_ROOT_CLASS_NAME,
});
// A token the editor reuses can keep an emptied `style`, so a colour is what marks one highlighted.
const HIGHLIGHTED_TOKEN_SELECTOR = ".shiki[style*='--shiki-light']";
const editorCssPath = resolve(process.cwd(), "src/features/editor/components/milkdown-editor.css");
const CALLOUT_TOKENS = [
  ...new Set(Object.values(CALLOUT_TYPES).flatMap((types) => types.map((t) => t.toLowerCase()))),
];

function describeSvgShapes(markup: string) {
  const host = document.createElement("div");
  host.innerHTML = markup;
  const svg = host.querySelector("svg")!;
  return [...svg.children].map((shape) => ({
    tag: shape.tagName.toLowerCase(),
    attributes: Object.fromEntries(
      [...shape.attributes].map((attribute) => [attribute.name, attribute.value]),
    ),
  }));
}

describe("Editor presentation", () => {
  it("renders supported editor blocks with styleable ProseMirror structure", async () => {
    const mounted = await mountStyledEditor(`# Heading

Paragraph with \`inline code\`.

> Quote

- [x] Done

---

\`\`\`typescript
const value = 1;
\`\`\`

| Name | Role |
| - | - |
| Leafdown | Editor |
`);
    const { dom } = mounted.view;
    const editorCss = readFileSync(editorCssPath, "utf8");

    expect(mounted.root).toHaveClass(EDITOR_TEST_ROOT_CLASS_NAME);
    expect(dom.querySelector("h1")).toHaveTextContent("Heading");
    expect(dom.querySelector("p")).toHaveTextContent("Paragraph");
    expect(dom.querySelector("blockquote")).toHaveTextContent("Quote");
    expect(dom.querySelector("li[data-checked='true']")).toHaveTextContent("Done");
    expect(dom.querySelector("hr")).toBeInTheDocument();
    expect(dom.querySelector("pre[data-language='typescript']")).toHaveTextContent(
      "const value = 1;",
    );
    expect(dom.querySelector(".tableWrapper > table")).toHaveTextContent("Leafdown");

    expect(editorCss).toContain(".leafdown-editor {");
    expect(editorCss).toContain(".ProseMirror {");
    expect(editorCss).toMatch(/\.tableWrapper\s*\{[^}]*overflow-x-auto/su);
    expect(editorCss).toContain("overflow-x-auto");
    expect(editorCss).toContain('&[data-code-block-soft-wrap="true"]');
    expect(editorCss).toContain("whitespace-pre-wrap");
    expect(editorCss).toContain(".tableWrapper {");
    expect(editorCss).toContain("&[data-checked] {");
  });

  it("fits the writing area to the document viewport and keeps space for gutter controls", () => {
    const editorCss = readFileSync(editorCssPath, "utf8");
    const page = editorCss.match(/^  \.ProseMirror\s*\{(?<body>[^}]*)/mu)?.groups?.body;

    expect(editorCss).toContain("py-(--leafdown-page-padding)");
    expect(page).toContain("max-width: calc(var(--leafdown-measure) + 2 * var(--leafdown-gutter))");
    expect(editorCss).toMatch(/&\[data-full-width\] \.ProseMirror\s*\{\s*@apply max-w-none;/u);
    expect(page).toContain("min-height: calc(100cqh - 2 * var(--leafdown-page-padding))");
    expect(page).toContain("padding-inline-start: var(--leafdown-gutter)");
    expect(page).toMatch(/padding-inline-end: clamp\([^;]+var\(--leafdown-gutter\)\)/u);
  });

  it("draws quotes as an accent rail with no fill", () => {
    const editorCss = readFileSync(editorCssPath, "utf8");
    const quoteRule = editorCss.match(/\n {4}blockquote \{\n(?<body>[^\n]*)/su)?.groups?.body;

    expect(quoteRule).toContain("border-l-3 border-primary/60");
    expect(quoteRule).toContain("text-foreground/80");
    expect(quoteRule).not.toMatch(/\bbg-/u);
  });

  it("gives every callout type a hue group and an icon of its own", async () => {
    const tones = {
      note: "note",
      abstract: "info",
      info: "info",
      tip: "tip",
      success: "success",
      question: "success",
      warning: "warning",
      failure: "danger",
      danger: "danger",
      bug: "bug",
      example: "important",
      quote: "neutral",
      important: "important",
      caution: "danger",
      details: "neutral",
    };
    const mounted = await mountStyledEditor(
      [
        ...CALLOUT_TYPES.mkdocs.map((token) => `!!! ${token}\n    Body`),
        "> [!IMPORTANT]\n> Body",
        "> [!CAUTION]\n> Body",
        "::: details\nBody\n:::",
      ].join("\n\n"),
    );
    const rendered = Object.fromEntries(
      [...mounted.view.dom.querySelectorAll<HTMLElement>(".leafdown-callout")].map((callout) => [
        callout.dataset.token!.toLowerCase(),
        callout.dataset.tone,
      ]),
    );
    const editorCss = readFileSync(editorCssPath, "utf8");

    expect(Object.keys(tones).toSorted()).toEqual(CALLOUT_TOKENS.toSorted());
    expect(rendered).toEqual(tones);
    expect(editorCss).toContain('--leafdown-callout-icon: url("/callout-note.svg");');
    for (const token of CALLOUT_TOKENS.filter((candidate) => candidate !== "note")) {
      expect(editorCss).toMatch(
        new RegExp(
          `&\\[data-token="${token}" i\\] \\{\\s*--leafdown-callout-icon: url\\("/callout-${token}\\.svg"\\);`,
          "u",
        ),
      );
    }
    for (const tone of new Set(Object.values(tones).filter((group) => group !== "note"))) {
      expect(editorCss).toContain(`&[data-tone="${tone}"] {`);
    }
  });

  it("draws every callout type icon as its complete Lucide source icon", () => {
    const sourceIcons: Record<string, LucideIcon> = {
      note: PencilIcon,
      abstract: ClipboardListIcon,
      info: InfoIcon,
      tip: LightbulbIcon,
      success: CircleCheckIcon,
      question: CircleQuestionMarkIcon,
      warning: TriangleAlertIcon,
      failure: CircleXIcon,
      danger: ZapIcon,
      bug: BugIcon,
      example: FlaskConicalIcon,
      quote: QuoteIcon,
      important: MessageSquareWarningIcon,
      caution: OctagonAlertIcon,
      details: ListCollapseIcon,
    };

    expect(Object.keys(sourceIcons).toSorted()).toEqual(CALLOUT_TOKENS.toSorted());
    for (const [token, SourceIcon] of Object.entries(sourceIcons)) {
      const file = readFileSync(resolve(process.cwd(), `public/callout-${token}.svg`), "utf8");
      const drawn = describeSvgShapes(file);

      expect(drawn, token).not.toHaveLength(0);
      expect(drawn, token).toEqual(
        describeSvgShapes(renderToStaticMarkup(createElement(SourceIcon))),
      );
    }
  });

  it("leaves the editor's scrolling blocks to the app's shared scrollbar", () => {
    const editorCss = readFileSync(editorCssPath, "utf8");
    const appCss = readFileSync(resolve(process.cwd(), "src/app.css"), "utf8");

    expect(appCss).toMatch(/::-webkit-scrollbar-thumb \{[^}]*bg-foreground\/20/u);
    expect(appCss).toMatch(/::-webkit-scrollbar-thumb:hover \{[^}]*bg-foreground\/30/u);
    expect(editorCss).not.toContain("::-webkit-scrollbar-thumb");
    // Chromium ignores `::-webkit-scrollbar` styling on an element that sets either standard property.
    expect(editorCss).not.toMatch(/scrollbar-(?:color|width):(?!\s*none;)/u);
  });

  it("draws unsupported raw HTML as layout-neutral muted text", async () => {
    const mounted = await mountStyledEditor('<div class="note">Block</div>');
    const htmlNode = getEditorDomElement(mounted, '[data-type="html"]');
    const editorCss = readFileSync(editorCssPath, "utf8");
    const htmlFallbackRule = editorCss.match(
      /& \[data-type="html"\]\[data-html-rendered="false"\] \{(?<body>[^}]*)\}/su,
    )?.groups?.body;

    expect(mounted.getMarkdown()).toBe('<div class="note">Block</div>\n');
    expect(htmlNode).toHaveAttribute("data-html-rendered", "false");
    expect(htmlNode.closest(".leafdown-editor")).toBe(mounted.root);
    expect(htmlFallbackRule).toContain("text-muted-foreground");
    expect(htmlFallbackRule).not.toMatch(/bg-|font-mono|p[xy]-|text-\[/u);
  });

  it("uses ordinary HTML whitespace and block flow for rendered block roots", async () => {
    const mounted = await mountStyledEditor(`<section>
Multiline safe HTML.
</section>`);
    const htmlNode = getEditorDomElement(mounted, '[data-type="html"]');
    const editorCss = readFileSync(editorCssPath, "utf8");

    expect(htmlNode).toHaveAttribute("data-html-rendered", "true");
    expect(htmlNode).toHaveAttribute("data-html-flow", "block");
    expect(htmlNode.querySelector("section")).toHaveTextContent("Multiline safe HTML.");
    expect(editorCss).toMatch(/\[data-html-rendered="true"\]\s*\{[^}]*white-space: normal/su);
    expect(editorCss).toMatch(/\[data-html-flow="block"\]\s*\{[^}]*display: block/su);
  });

  it("paints a neutral padded wash without changing selectable-block geometry", () => {
    const editorCss = readFileSync(editorCssPath, "utf8");
    const selectedBlockRule = editorCss.match(
      /\.leafdown-selected-block,\s*hr\.ProseMirror-selectednode\s*\{(?<body>[^}]*)\}/su,
    )?.groups?.body;

    expect(editorCss).not.toMatch(/\.leafdown-selectable-block\s*\{/u);
    expect(selectedBlockRule).toContain("rounded-sm");
    expect(selectedBlockRule).toContain("var(--foreground) 5%");
    expect(selectedBlockRule).toContain("background-image: linear-gradient");
    expect(selectedBlockRule).toContain("box-shadow: 0 0 0 0.25rem");
    expect(selectedBlockRule).not.toMatch(/padding|margin|border|outline|primary/u);
    expect(editorCss).toMatch(/hr\.ProseMirror-selectednode\s*\{[^}]*outline-none/su);
  });

  it("renders a footnote definition's label beside its marker runs", async () => {
    const mounted = await mountStyledEditor("Note[^a]\n\n[^a]: Detail");
    const definition = getEditorDomElement(mounted, "dl[data-type='footnote_definition']");
    const label = getEditorDomElement(mounted, "dl[data-type='footnote_definition'] > dt");
    const editorCss = readFileSync(editorCssPath, "utf8");

    expect(label).toHaveTextContent(/^a$/u);
    expect(definition).not.toHaveAttribute("data-leafdown-marker");
    expect(definition.querySelector("p")).toHaveTextContent("Detail");
    expect(editorCss).toMatch(/dl\[data-type="footnote_definition"\]\s*\{[^}]*grid items-start/su);
    expect(editorCss).toMatch(/& > dt\s*\{[^}]*leading-\(--leafdown-line-spacing\)/su);
    expect(editorCss).toMatch(
      /dl\[data-type="footnote_definition"\]\s*>\s*dt\s*\{.*?content:\s*"\[\^";.*?content:\s*"\]:";/su,
    );
  });

  it("draws the character a projected reference names beside its source", async () => {
    const mounted = await mountStyledEditor("A &copy; b");
    const editorCss = readFileSync(editorCssPath, "utf8");

    setTextSelection(mounted.view, 3);

    const preview = getEditorDomElement(mounted, "[data-leafdown-preview]");

    expect(preview).toHaveAttribute("data-leafdown-preview", "©");
    expect(preview).toHaveTextContent("");
    expect(preview.nextSibling).toHaveTextContent("&copy;");
    expect(editorCss).toContain(".leafdown-source-projection__preview::before {");
    expect(editorCss).toMatch(
      /\.leafdown-source-projection__preview::before\s*\{[^}]*content: attr\(data-leafdown-preview\)/su,
    );
  });

  it("keeps both Shiki palettes while letting search highlights take precedence", async () => {
    const mounted = await mountStyledEditor(`\`\`\`ts
const value: number = 1;
\`\`\``);

    await waitFor(
      () => {
        expect(getEditorDomElement(mounted, ".shiki")).toBeInTheDocument();
      },
      { timeout: 10_000 },
    );

    const shikiToken = getEditorDomElement<HTMLElement>(mounted, ".shiki");
    const editorCss = readFileSync(editorCssPath, "utf8");

    expect(mounted.view.dom.querySelector("pre[data-language='ts']")).toHaveTextContent(
      "const value",
    );
    expect(shikiToken.getAttribute("style")).toContain("--shiki-light:");
    expect(shikiToken.getAttribute("style")).toContain("--shiki-dark:");
    expect(shikiToken.getAttribute("style")).not.toMatch(/(?:^|;)\s*color:/u);
    expect(editorCss).toMatch(/:where\(\.shiki\)\s*\{[^}]*color: var\(--shiki-light\)/u);
    expect(editorCss).toMatch(/&:where\(\.dark \*\)\s*\{[^}]*color: var\(--shiki-dark\)/u);

    openSearch(mounted.view, "find");
    changeSearchQuery(mounted.view, { query: "const" });

    expect(getEditorDomElement(mounted, ".shiki." + CURRENT_SEARCH_MATCH_CLASS)).toHaveTextContent(
      "const",
    );
    expect(editorCss).toMatch(
      /\.leafdown-search-match\s*\{[^}]*text-foreground[^}]*background-color:/u,
    );
    expect(editorCss).toMatch(/\.leafdown-search-match--current,[^{]*\{[^}]*background-color:/u);
  });

  it("highlights a block once its language is set to one Leafdown bundles, and not before", async () => {
    let request: CodeBlockLanguageRequest | undefined;
    const mounted = await mountStyledEditor("```\nconst value: number = 1;\n```\n\nOutro", {
      onCodeBlockLanguageRequested: (next) => {
        request = next;
      },
    });

    setTextSelection(mounted.view, 2);
    editCodeBlockLanguage(mounted.view);
    applyCodeBlockLanguage(mounted.view, request!, "leafdown-unknown");

    // An unknown language is still run through the highlighter, which wraps it in one plain token.
    await waitFor(
      () => {
        expect(
          getEditorDomElement(mounted, "pre[data-language='leafdown-unknown'] .shiki"),
        ).toBeInTheDocument();
      },
      { timeout: 10_000 },
    );
    expect(mounted.view.dom.querySelector(HIGHLIGHTED_TOKEN_SELECTOR)).toBeNull();

    editCodeBlockLanguage(mounted.view);
    applyCodeBlockLanguage(mounted.view, request!, "ts");

    await waitFor(
      () => {
        expect(
          getEditorDomElement(mounted, `pre[data-language='ts'] ${HIGHLIGHTED_TOKEN_SELECTOR}`),
        ).toBeInTheDocument();
      },
      { timeout: 10_000 },
    );
  });

  it("keeps unknown code block languages editable without requiring remote assets", async () => {
    const mounted = await mountStyledEditor(`\`\`\`leafdown-unknown
value
\`\`\``);

    expect(
      mounted.view.dom.querySelector("pre[data-language='leafdown-unknown']"),
    ).toHaveTextContent("value");
    expect(mounted.getMarkdown()).toBe("```leafdown-unknown\nvalue\n```\n");
  });

  it("keeps code-block soft wrap as CSS-only presentation", async () => {
    const mounted = await mountStyledEditor(`\`\`\`ts
const value = 1;
\`\`\``);
    const markdown = mounted.getMarkdown();

    mounted.root.dataset.codeBlockSoftWrap = "true";

    expect(mounted.root).toHaveAttribute("data-code-block-soft-wrap", "true");
    expect(mounted.getMarkdown()).toBe(markdown);
  });
});
