// @vitest-environment happy-dom

import { DOMParser } from "@milkdown/kit/prose/model";
import { describe, expect, it } from "vitest";

import { TEXT_PLAIN_MIME_TYPE } from "@/lib/mime";
import { createMarkdownReferenceContext } from "@/test/factories/editor";
import { dispatchClipboardEvent } from "@/test/utils/events";
import { setupMilkdownEditorMount } from "@/test/utils/milkdown";
import { setSelectionAtDocumentEnd, setTextSelection } from "@/test/utils/prosemirror";
import { waitFor, within } from "@/test/utils/react";
import { mockTauriApiCommand } from "@/test/utils/tauriApi";

import { prepareMarkdownFileLink, formatWikiFileLinks } from "./fileLinkMarkdown";
import { getRenderedLinkAtTarget } from "./renderedLinks";

const mountEditor = setupMilkdownEditorMount();
const formatWikiFileLink = (path: string, documentPath: string | null) =>
  formatWikiFileLinks([path], documentPath);

describe("file link Markdown", () => {
  it.each([
    {
      label: "Plan [final] (draft).md",
      path: "C:/Project/notes/Plan [final] (draft).md",
      document: "C:/Project/chapters/intro.md",
      expected: String.raw`[Plan \[final\] (draft).md](<../notes/Plan \[final] (draft).md>)`,
      destination: "../notes/Plan [final] (draft).md",
    },
    {
      label: "assets",
      path: "/project/assets",
      document: "/project/intro.md",
      expected: "[assets](assets)",
      destination: "assets",
    },
    {
      label: "manual.pdf",
      path: "D:\\Project\\manual.pdf",
      document: "C:/Elsewhere/intro.md",
      expected: "[manual.pdf](D:/Project/manual.pdf)",
      destination: "D:/Project/manual.pdf",
    },
    {
      label: "plan.md",
      path: "/project/plan.md",
      document: null,
      expected: "[plan.md](/project/plan.md)",
      destination: "/project/plan.md",
    },
    {
      label: "Plan #2 (%).md",
      path: "C:/Project/Plan #2 (%).md",
      document: "C:/Project/intro.md",
      expected: "[Plan #2 (%).md](file:///C:/Project/Plan%20%232%20(%25).md)",
      destination: "file:///C:/Project/Plan%20%232%20(%25).md",
    },
    {
      label: "a:b.md",
      path: "/project/a:b.md",
      document: "/project/intro.md",
      expected: "[a:b.md](./a:b.md)",
      destination: "./a:b.md",
    },
    {
      label: "a\u200bb:c.md",
      path: "/project/a\u200bb:c.md",
      document: "/project/intro.md",
      expected: "[a\u200bb:c.md](./a\u200bb:c.md)",
      destination: "./a\u200bb:c.md",
    },
    {
      label: String.raw`a\b.md`,
      path: String.raw`/project/a\b.md`,
      document: "/project/intro.md",
      expected: String.raw`[a\b.md](file:///project/a%5Cb.md)`,
      destination: "file:///project/a%5Cb.md",
    },
  ])("writes $label as a single link with the original label and destination", async (test) => {
    const source = prepareMarkdownFileLink(test.label, test.path, test.document)?.();
    expect(source).toBe(test.expected);
    const { view } = await mountEditor(test.expected);
    const link = view.dom.querySelector("a");
    expect(link).toHaveTextContent(test.label);
    expect(getRenderedLinkAtTarget(view, link)?.target).toBe(test.destination);
  });

  it("keeps unsafe browser hrefs empty and exposes only local targets to editor navigation", async () => {
    const { view } = await mountEditor(
      "[local](file:///C:/Project/plan.md) [script](javascript:alert(1))",
    );
    const [local, script] = view.dom.querySelectorAll("a");
    expect(local).toHaveAttribute("href", "");
    expect(script).toHaveAttribute("href", "");
    expect(getRenderedLinkAtTarget(view, local)?.target).toBe("file:///C:/Project/plan.md");
    expect(getRenderedLinkAtTarget(view, script)).toBeNull();
  });

  it("reads a local destination with authored surrounding spaces", async () => {
    const { view } = await mountEditor("[Guide](< file:///C:/Notes/guide.md >)");
    expect(getRenderedLinkAtTarget(view, view.dom.querySelector("a"))?.target).toBe(
      "file:///C:/Notes/guide.md",
    );
  });

  it("reads a local destination from a rendered image-only label", async () => {
    mockTauriApiCommand("resolveMarkdownImageTarget", () => ({
      kind: "renderable",
      path: "C:/Notes/badge.png",
    }));
    const { view } = await mountEditor(
      "See [![Badge](badge.png)](file:///C:/Notes/guide.md)",
      createMarkdownReferenceContext(),
    );
    const image = await waitFor(() => within(view.dom).getByRole("img", { name: "Badge" }));
    expect(image.closest("a")).toHaveTextContent("");
    expect(getRenderedLinkAtTarget(view, image)?.target).toBe("file:///C:/Notes/guide.md");
  });

  it("preserves an escaped file destination through plain-text paste and editor navigation", async () => {
    const source = prepareMarkdownFileLink(
      "Plan #2.md",
      "C:/Project/Plan #2.md",
      "C:/Project/intro.md",
    )?.();
    expect(source).toBeDefined();
    const { view } = await mountEditor("Paste link here ");
    setSelectionAtDocumentEnd(view);
    dispatchClipboardEvent(view.dom, "paste", { [TEXT_PLAIN_MIME_TYPE]: source ?? "" });
    setTextSelection(view, 1);

    const link = view.dom.querySelector("a");
    expect(link).toHaveTextContent("Plan #2.md");
    expect(link).toHaveAttribute("href", "");
    expect(getRenderedLinkAtTarget(view, link)?.target).toBe("file:///C:/Project/Plan%20%232.md");
  });

  it.each(["Price $a$.md", "~plan~.md"])("renders the complete literal label %s", async (label) => {
    const source = prepareMarkdownFileLink(label, `/project/${label}`, "/project/intro.md")?.();
    expect(source).toBeDefined();
    const { view } = await mountEditor(source ?? "");
    const link = view.dom.querySelector("a");
    expect(link).toHaveTextContent(label);
    expect(link?.children).toHaveLength(0);
    expect(getRenderedLinkAtTarget(view, link)?.target).toBe(label);
  });

  it("keeps the original destination when rich clipboard HTML has a normal href", async () => {
    const { view } = await mountEditor("");
    const container = document.createElement("div");
    container.innerHTML = [
      '<a href="https://example.com" data-leafdown-local-link-target="file:///project/note.md">web</a>',
      '<a href="" data-leafdown-local-link-target="file:///project/note.md">local</a>',
    ].join(" ");
    const parsed = DOMParser.fromSchema(view.state.schema).parse(container);
    const targets: string[] = [];
    parsed.descendants((node) => {
      const mark = view.state.schema.marks.link.isInSet(node.marks);
      if (mark) targets.push(mark.attrs.href as string);
    });
    expect(targets).toEqual(["https://example.com", "file:///project/note.md"]);
  });

  it("retains exact directory and extension spellings in wiki targets", async () => {
    const document = "C:/Project/chapters/intro.md";
    const targets = [
      "../one/Plan (draft).md",
      "../two/Plan (draft).md",
      "../one/Plan (draft).markdown",
    ];
    const links = targets.map((target) =>
      formatWikiFileLink(`C:/Project/${target.slice(3)}`, document),
    );
    expect(links).toEqual(targets.map((target) => `[[${target}]]`));
    const { view } = await mountEditor(links.join("\n\n"));
    expect(
      [...view.dom.querySelectorAll("[data-type=wiki-link]")].map((link) =>
        link.getAttribute("data-source"),
      ),
    ).toEqual(links);
  });

  it("keeps a caret-prefixed filename distinct from an existing footnote reference", async () => {
    const source = formatWikiFileLink("C:/Project/^plan.md", "C:/Project/intro.md");
    expect(source).toBe("[[./^plan.md]]");
    const { view } = await mountEditor(`${source}\n\n[^plan.md]: Footnote text`);
    expect(view.dom.querySelector("[data-type=wiki-link]")).toHaveAttribute("data-source", source);
  });

  it("omits a selected set when Markdown syntax spans otherwise valid wiki targets", () => {
    const document = "C:/Project/intro.md";
    const paths = ["C:/Project/A `start.md", "C:/Project/B end`.md"];
    expect(paths.map((path) => formatWikiFileLink(path, document))).toEqual([
      "[[A `start.md]]",
      "[[B end`.md]]",
    ]);
    expect(formatWikiFileLinks(paths, document)).toBeNull();
  });

  it.each([
    ["C:/Project/plan.md", null],
    ["D:/Project/plan.md", "C:/Project/intro.md"],
    ["C:/Project/Plan #2.md", "C:/Project/intro.md"],
    ["C:/Project/Plan [final].md", "C:/Project/intro.md"],
    ["C:/Project/Path &amp;.md", "C:/Project/intro.md"],
    ["C:/Project/www.example.md", "C:/Project/intro.md"],
    ["C:/Project/Price $a$.md", "C:/Project/intro.md"],
    [String.raw`/project/a\b.md`, "/project/intro.md"],
  ])("omits a Wiki link for %s based on %s when it cannot round-trip", (path, document) => {
    expect(formatWikiFileLink(path, document)).toBeNull();
  });
});
