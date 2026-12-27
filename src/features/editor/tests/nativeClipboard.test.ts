// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";

import { TEXT_HTML_MIME_TYPE, TEXT_PLAIN_MIME_TYPE } from "@/lib/mime";
import { BOLD_PLAIN_MARKDOWN } from "@/test/fixtures/editorMarkdown";
import { createClipboardData, dispatchClipboardEvent, dispatchKeyDown } from "@/test/utils/events";
import { setupMilkdownEditorMount } from "@/test/utils/milkdown";
import {
  getEditorDomElement,
  getEditorTextContent,
  getEditorTextPosition,
  setSelectionAtDocumentEnd,
  setSelectionAtElementTextEnd,
  setTextSelection,
} from "@/test/utils/prosemirror";

const mountEditor = setupMilkdownEditorMount();

describe("native editor clipboard events", () => {
  it("parses Markdown from a native plain-text paste", async () => {
    const mounted = await mountEditor("");

    const { event } = dispatchClipboardEvent(mounted.view.dom, "paste", {
      [TEXT_PLAIN_MIME_TYPE]: "**Bold**",
    });

    expect(event.defaultPrevented).toBe(true);
    expect(getEditorTextContent(mounted)).toBe("**Bold**");
    expect(mounted.getMarkdown()).toBe("**Bold**\n");
    expect(mounted.view.dom.querySelector("strong")).toHaveTextContent("Bold");
  });

  it("preserves semantic HTML from a native rich-text paste", async () => {
    const mounted = await mountEditor("");

    const { event } = dispatchClipboardEvent(mounted.view.dom, "paste", {
      [TEXT_HTML_MIME_TYPE]: "<p><strong>Rich</strong> text</p>",
      [TEXT_PLAIN_MIME_TYPE]: "Rich text",
    });

    expect(event.defaultPrevented).toBe(true);
    expect(mounted.view.dom.querySelector("strong")).toHaveTextContent("Rich");
    expect(mounted.getMarkdown()).toBe("**Rich** text\n");
  });

  it.each([
    { name: "bare", source: "https://example.com" },
    { name: "angle-bracket", source: "<https://example.com>" },
  ])("carries the $name autolink form through a copy and a paste", async ({ source }) => {
    const copied = await mountEditor(source);
    const clipboardData = createClipboardData();

    setTextSelection(copied.view, 1, copied.view.state.doc.content.size - 1);
    dispatchClipboardEvent(copied.view.dom, "copy", clipboardData);

    const pasted = await mountEditor("");

    dispatchClipboardEvent(pasted.view.dom, "paste", {
      [TEXT_HTML_MIME_TYPE]: clipboardData.getData(TEXT_HTML_MIME_TYPE),
    });

    expect(pasted.getMarkdown()).toBe(`${source}\n`);
  });

  it.each(["---", "_ _ _"])(
    "carries the thematic break %j through a copy and a paste",
    async (source) => {
      const copied = await mountEditor(source);
      const clipboardData = createClipboardData();

      setTextSelection(copied.view, 0, copied.view.state.doc.content.size);
      dispatchClipboardEvent(copied.view.dom, "copy", clipboardData);

      const pasted = await mountEditor("");

      dispatchClipboardEvent(pasted.view.dom, "paste", {
        [TEXT_HTML_MIME_TYPE]: clipboardData.getData(TEXT_HTML_MIME_TYPE),
      });

      expect(pasted.getMarkdown()).toBe(`${source}\n`);
    },
  );

  it("preserves semantic HTML-only content outside source projection", async () => {
    const mounted = await mountEditor("");

    const { event } = dispatchClipboardEvent(mounted.view.dom, "paste", {
      [TEXT_HTML_MIME_TYPE]: "<p><strong>Rich</strong> text</p>",
    });

    expect(event.defaultPrevented).toBe(true);
    expect(mounted.view.dom.querySelector("strong")).toHaveTextContent("Rich");
    expect(mounted.getMarkdown()).toBe("**Rich** text\n");
  });

  it("uses the native paste-as-plain-text gesture without parsing rich content", async () => {
    const mounted = await mountEditor("");

    const shortcut = dispatchKeyDown(mounted.view.dom, "v", {
      ctrl: true,
      keyCode: 86,
      shift: true,
    });
    const { event } = dispatchClipboardEvent(mounted.view.dom, "paste", {
      [TEXT_HTML_MIME_TYPE]: "<p><strong>Bold</strong></p>",
      [TEXT_PLAIN_MIME_TYPE]: "**Bold**",
    });

    expect(shortcut.defaultPrevented).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(mounted.view.dom.querySelector("strong")).not.toBeInTheDocument();
    expect(getEditorTextContent(mounted)).toBe("**Bold**");
  });

  it("pastes literal plain text inside an active source projection", async () => {
    const mounted = await mountEditor(BOLD_PLAIN_MARKDOWN);

    setSelectionAtElementTextEnd(mounted.view, getEditorDomElement(mounted, "strong"));

    const sourceStart = getEditorTextPosition(mounted, "**Bold**");

    setTextSelection(mounted.view, sourceStart + 2, sourceStart + "**Bold".length);

    const { event } = dispatchClipboardEvent(mounted.view.dom, "paste", {
      [TEXT_HTML_MIME_TYPE]: "<p><em>Paste</em></p>",
      [TEXT_PLAIN_MIME_TYPE]: "*Paste*",
    });

    expect(event.defaultPrevented).toBe(true);
    expect(getEditorTextContent(mounted)).toBe("***Paste*** plain");
  });

  it("consumes HTML-only content inside an active source projection", async () => {
    const mounted = await mountEditor(BOLD_PLAIN_MARKDOWN);

    setSelectionAtElementTextEnd(mounted.view, getEditorDomElement(mounted, "strong"));

    const sourceStart = getEditorTextPosition(mounted, "**Bold**");

    setTextSelection(mounted.view, sourceStart + 2, sourceStart + "**Bold".length);

    const { event } = dispatchClipboardEvent(mounted.view.dom, "paste", {
      [TEXT_HTML_MIME_TYPE]: "<p><em>Paste</em></p>",
    });

    expect(event.defaultPrevented).toBe(true);
    expect(getEditorTextContent(mounted)).toBe(BOLD_PLAIN_MARKDOWN);
  });

  describe("pasting a code span whose source escapes a pipe", () => {
    const CODE = "`";
    const createTableMarkdown = (cell: string) => `| h | i |\n| - | - |\n| ${cell} | x |\n\nend\n`;
    const createParagraphMarkdown = (text: string) => `${text}\n\nend\n`;

    const pasteAfterQ = async (
      markdown: string,
      source: string,
      extra: Readonly<Record<string, string>> = {},
    ) => {
      const mounted = await mountEditor(markdown);

      setTextSelection(mounted.view, getEditorTextPosition(mounted, "q") + 1);
      dispatchClipboardEvent(mounted.view.dom, "paste", {
        [TEXT_PLAIN_MIME_TYPE]: source,
        ...extra,
      });
      setSelectionAtDocumentEnd(mounted.view);

      return mounted;
    };

    const openDocument = async (markdown: string) => {
      const mounted = await mountEditor(markdown);

      setSelectionAtDocumentEnd(mounted.view);

      return mounted.view.state.doc;
    };

    const sources = [
      { name: "a code span", source: String.raw`${CODE}b \| c${CODE}` },
      {
        name: "a code span holding a backslash pair",
        source: String.raw`${CODE}b \\\| c${CODE}`,
      },
      {
        name: "a link label holding a code span",
        source: String.raw`[y ${CODE}b \| c${CODE}](./doc.md)`,
      },
    ];

    it.each(["markdown", "plaintext"])(
      "reads a VS Code %s paste into a cell as prose despite syntax highlighting",
      async (mode) => {
        const { source } = sources[0];
        const mounted = await pasteAfterQ(createTableMarkdown("a q d"), source, {
          "vscode-editor-data": JSON.stringify({ mode }),
          [TEXT_HTML_MIME_TYPE]: "<span>highlighted</span>",
        });
        const opened = await openDocument(createTableMarkdown(`a q${source} d`));

        expect(mounted.view.state.doc.toJSON()).toEqual(opened.toJSON());
        expect((await openDocument(mounted.getMarkdown())).toJSON()).toEqual(opened.toJSON());
      },
    );

    it.each(["invalid", "null", '{"mode":42}'])(
      "keeps rich HTML when VS Code metadata is unusable (%s)",
      async (metadata) => {
        const mounted = await pasteAfterQ(createTableMarkdown("a q d"), sources[0].source, {
          "vscode-editor-data": metadata,
          [TEXT_HTML_MIME_TYPE]: "<strong>Rich</strong>",
        });

        expect(mounted.getMarkdown()).toContain("a q**Rich** d");
      },
    );

    it.each(sources)(
      "reads $name pasted into a table cell as the cell reads it",
      async ({ source }) => {
        const mounted = await pasteAfterQ(createTableMarkdown("a q d"), source);
        const opened = await openDocument(createTableMarkdown(`a q${source} d`));

        expect(mounted.view.state.doc.toJSON()).toEqual(opened.toJSON());
        expect((await openDocument(mounted.getMarkdown())).toJSON()).toEqual(opened.toJSON());
      },
    );

    it.each(sources)("keeps $name pasted outside a table as it reads there", async ({ source }) => {
      const mounted = await pasteAfterQ(createParagraphMarkdown("a q d"), source);
      const opened = await openDocument(createParagraphMarkdown(`a q${source} d`));

      expect(mounted.view.state.doc.toJSON()).toEqual(opened.toJSON());
    });
  });
});
