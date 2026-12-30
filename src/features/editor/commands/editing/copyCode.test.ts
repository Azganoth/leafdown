// @vitest-environment happy-dom
import { undo } from "@milkdown/kit/prose/history";
import { describe, expect, it } from "vitest";

import { setupClipboardMock } from "@/test/mocks/clipboard";
import { setupMilkdownEditorMount } from "@/test/utils/milkdown";
import { getEditorTextPosition, setTextSelection } from "@/test/utils/prosemirror";

import { canCopyCode, copySelectedCode } from "./copyCode";

const mount = setupMilkdownEditorMount();
const { clipboard } = setupClipboardMock();

describe("copy code", () => {
  it("copies hidden source verbatim or includes the authored fence, without moving the caret", async () => {
    const source = "  #abc  \n\n3\n4\n5\n6\n7\n8\n9\n10";
    const fenced = "~~~~css title=example\n" + source + "\n~~~~\n";
    const mounted = await mount("Intro\n\n" + fenced);
    const { view } = mounted;
    const before = mounted.getMarkdown();
    const selection = view.state.selection;
    const block = view.dom.querySelector("pre")!;
    expect(block).toHaveAttribute("data-leafdown-code-collapse", "collapsed");
    expect(canCopyCode(view.state)).toBe(false);
    expect(await copySelectedCode(view)).toBe(false);
    block.querySelector<HTMLButtonElement>('[aria-label="Copy code"]')!.click();
    expect(clipboard.writeText).toHaveBeenLastCalledWith(source);
    block.querySelector<HTMLButtonElement>('[aria-label="Copy with Markdown fences"]')!.click();
    expect(clipboard.writeText).toHaveBeenLastCalledWith(fenced);
    expect(view.state.selection.eq(selection)).toBe(true);
    expect(mounted.getMarkdown()).toBe(before);
    expect(undo(view.state, view.dispatch)).toBe(false);
  });
  it("copies the selected indented block without presenting a fence action", async () => {
    const mounted = await mount("Intro\n\n    indented\n");
    const { view } = mounted;
    setTextSelection(view, getEditorTextPosition(mounted, "indented"));
    expect(canCopyCode(view.state)).toBe(true);
    expect(await copySelectedCode(view)).toBe(true);
    expect(clipboard.writeText).toHaveBeenLastCalledWith("indented");
    expect(view.dom.querySelector('[aria-label="Copy with Markdown fences"]')).toHaveAttribute(
      "hidden",
    );
    expect(view.dom.querySelector(".leafdown-code-copy")).toHaveAccessibleName("Copied");
  });
});
