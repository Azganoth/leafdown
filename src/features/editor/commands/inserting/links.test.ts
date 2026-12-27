// @vitest-environment happy-dom

import { describe, expect, it, vi } from "vitest";

import { getMarkdownLinkTarget } from "@/lib/path";
import { setupMilkdownEditorMount } from "@/test/utils/milkdown";
import { getEditorTextContent, setTextSelection } from "@/test/utils/prosemirror";
import { enterProjection } from "@/test/utils/sourceProjection";

import { getRenderedLinkAtTarget } from "../../utils/renderedLinks";
import { undo, redo } from "../editing/history";
import {
  prepareLinkDrop,
  EMPTY_LINK_MARKER,
  insertLink,
  insertLinkTarget,
  LINK_DESTINATION_MARKER,
} from "./links";

const mountEditor = setupMilkdownEditorMount();

describe("editor link insertion commands", () => {
  it("keeps the drop caret on the pointer's side of a soft wrap", async () => {
    const { view } = await mountEditor("a wrapped line");
    vi.spyOn(document, "elementFromPoint").mockReturnValue(view.dom);
    const lineEnd = { left: 300, right: 300, top: 20, bottom: 40 };
    const lineStart = { left: 10, right: 10, top: 40, bottom: 60 };
    vi.spyOn(view, "posAtCoords").mockImplementation(({ top }) => ({
      pos: 11,
      inside: 0,
      affinity: top < 40 ? -1 : 1,
    }));
    vi.spyOn(view, "coordsAtPos").mockImplementation((_pos, side) =>
      side === -1 ? lineEnd : lineStart,
    );

    expect(prepareLinkDrop(view, 300, 30)?.caret).toEqual(lineEnd);
    expect(prepareLinkDrop(view, 10, 50)?.caret).toEqual(lineStart);
  });

  it("inserts a mixed group at the pointer, round-trips punctuation and undoes only the drop", async () => {
    const { view, getMarkdown } = await mountEditor("Start end");
    view.dispatch(view.state.tr.insertText("!", 10));
    setTextSelection(view, 1, 6);
    vi.spyOn(document, "elementFromPoint").mockReturnValue(view.dom);
    vi.spyOn(view, "posAtCoords").mockReturnValue({ pos: 7, inside: 0, affinity: 0 });
    vi.spyOn(view, "coordsAtPos").mockReturnValue({ left: 20, right: 20, top: 40, bottom: 60 });
    const drop = prepareLinkDrop(view, 20, 50);
    expect(view.posAtCoords).toHaveBeenCalledWith({ left: 20, top: 50 });
    const links = ["Plans #1", "Plans #1/Notes [x] (%23).md", "50%.pdf"].map((path) => ({
      label: path.split("/").at(-1)!,
      target: getMarkdownLinkTarget("C:/docs/readme.md", "C:/docs/" + path),
    }));
    expect(links.map((link) => link.target)).toEqual([
      "file:///C:/docs/Plans%20%231",
      "file:///C:/docs/Plans%20%231/Notes%20%5Bx%5D%20(%2523).md",
      "50%.pdf",
    ]);
    expect(drop?.insert(links)).toBe(true);
    expect(view.state.doc.textContent).toBe("Start Plans #1 Notes [x] (%23).md 50%.pdfend!");
    const source = getMarkdown();
    const reopened = await mountEditor(source);
    expect(
      [...reopened.view.dom.querySelectorAll("a")].map((a) => ({
        label: a.textContent,
        target: getRenderedLinkAtTarget(reopened.view, a)?.target,
      })),
    ).toEqual(links);
    expect(undo(view)).toBe(true);
    expect(view.state.doc.textContent).toBe("Start end!");
    expect(redo(view)).toBe(true);
    expect(getMarkdown()).toBe(source);
  });

  it("keeps subsequent typing outside the link and undoes it separately", async () => {
    const { view, getMarkdown } = await mountEditor("");
    vi.spyOn(document, "elementFromPoint").mockReturnValue(view.dom);
    vi.spyOn(view, "posAtCoords").mockReturnValue({ pos: 1, inside: 0, affinity: 0 });
    vi.spyOn(view, "coordsAtPos").mockReturnValue({ left: 1, top: 1, right: 1, bottom: 12 });
    expect(prepareLinkDrop(view, 1, 4)?.insert([{ label: "Plan", target: "plan.md" }])).toBe(true);
    view.dispatch(view.state.tr.insertText("X"));
    expect(getMarkdown()).toBe("[Plan](plan.md)X\n");
    expect(undo(view)).toBe(true);
    expect(getMarkdown()).toBe("[Plan](plan.md)\n");
    expect(undo(view)).toBe(true);
    expect(view.state.doc.textContent).toBe("");
    expect(redo(view)).toBe(true);
    view.dispatch(view.state.tr.insertText("Y"));
    expect(getMarkdown()).toBe("[Plan](plan.md)Y\n");
    expect(undo(view)).toBe(true);
    view.dispatch(view.state.tr.insertText("Z"));
    expect(getMarkdown()).toBe("[Plan](plan.md)Z\n");
  });

  it("rejects non-editor hits, code, stale positions and projected source", async () => {
    const editor = await mountEditor("See [link](page.md) below.\n\n~~~\ncode\n~~~");
    const { view } = editor;
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(document.body);
    const point = vi.spyOn(view, "posAtCoords").mockReturnValue({ pos: 2, inside: 0, affinity: 0 });
    vi.spyOn(view, "coordsAtPos").mockReturnValue({ left: 1, top: 1, right: 1, bottom: 8 });
    expect(prepareLinkDrop(view, 1, 2)).toBeNull();
    hit.mockReturnValue(view.dom);
    const stale = prepareLinkDrop(view, 1, 2);
    point.mockReturnValue({ pos: view.state.doc.content.size - 2, inside: 0, affinity: 0 });
    expect(prepareLinkDrop(view, 1, 2)).toBeNull();
    const links = [{ label: "Plan", target: "Plan.md" }];
    expect(stale?.insert(links)).toBe(false);
    enterProjection(editor, "a");
    point.mockReturnValue({ pos: 7, inside: 0, affinity: 0 });
    expect(prepareLinkDrop(view, 1, 2)).toBeNull();
    expect(stale?.insert(links)).toBe(false);
    point.mockReturnValue({ pos: view.state.doc.firstChild!.nodeSize - 1, inside: 0, affinity: 0 });
    expect(prepareLinkDrop(view, 1, 2)?.insert(links)).toBe(true);
    expect(editor.getMarkdown()).toContain("See [link](page.md) below.[Plan](Plan.md)");
    expect(undo(view)).toBe(true);
    expect(editor.getMarkdown()).toContain("See [link](page.md) below.\n");
  });

  it("inserts raw link markers around selections and at collapsed carets", async () => {
    const selectedLinkEditor = await mountEditor("Hello");

    setTextSelection(selectedLinkEditor.view, 1, 6);

    expect(insertLink(selectedLinkEditor.view)).toBe(true);
    expect(getEditorTextContent(selectedLinkEditor)).toBe(`[Hello]${LINK_DESTINATION_MARKER}`);
    expect(selectedLinkEditor.view.dom.querySelector("a")).not.toBeInTheDocument();
    expect(selectedLinkEditor.view.state.selection.from).toBe(9);

    const wordLinkEditor = await mountEditor("Hello");

    setTextSelection(wordLinkEditor.view, 3);

    expect(insertLink(wordLinkEditor.view)).toBe(true);
    expect(getEditorTextContent(wordLinkEditor)).toBe(`He${EMPTY_LINK_MARKER}llo`);
    expect(wordLinkEditor.view.state.selection.from).toBe(4);

    const emptyLinkEditor = await mountEditor("");

    setTextSelection(emptyLinkEditor.view, 1);

    expect(insertLink(emptyLinkEditor.view)).toBe(true);
    expect(getEditorTextContent(emptyLinkEditor)).toBe(EMPTY_LINK_MARKER);
    expect(emptyLinkEditor.view.state.selection.from).toBe(2);
  });

  it("inserts a ready link target at the current selection", async () => {
    const editor = await mountEditor("Read this");

    setTextSelection(editor.view, 6, 10);

    expect(insertLinkTarget(editor.view, { label: "guide.md", target: "docs/guide.md" })).toBe(
      true,
    );
    expect(getEditorTextContent(editor)).toBe("Read [this](docs/guide.md)");

    const emptyEditor = await mountEditor("");

    expect(
      insertLinkTarget(emptyEditor.view, { label: "guide.md", target: "C:/Notes/guide.md" }),
    ).toBe(true);
    expect(getEditorTextContent(emptyEditor)).toBe("[guide.md](C:/Notes/guide.md)");
  });
});
