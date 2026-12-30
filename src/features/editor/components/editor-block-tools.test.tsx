// @vitest-environment happy-dom
import { undo } from "@milkdown/kit/prose/history";
import { describe, it, expect, vi } from "vitest";

import { createMarkdownReferenceContext } from "@/test/factories/editor";
import { setupMilkdownEditorMount } from "@/test/utils/milkdown";
import { setTextSelection, getEditorTextPosition } from "@/test/utils/prosemirror";
import { act, renderWithUser, screen, within, waitFor } from "@/test/utils/react";
import { countTauriApiCalls, mockTauriApiCommand } from "@/test/utils/tauriApi";
import { hoverTooltip } from "@/test/utils/tooltip";

import { getActiveSourceProjectionAdapterId } from "../plugins/sourceProjection";
import { mountFullscreenEditor } from "../utils/fullscreenEditor";
import { EditorBlockTools } from "./editor-block-tools";

const mount = setupMilkdownEditorMount(createMarkdownReferenceContext());
const start = async (markdown: string) => {
  const mounted = await mount("Intro\n\n" + markdown + "\n\nEnd");
  const openLink = vi.fn();
  const { user } = renderWithUser(
    <EditorBlockTools editor={mounted.editor} openLink={openLink} hidden={false} />,
  );
  return { ...mounted, user, openLink };
};
const button = (name: string) => screen.getByRole("button", { name });
const popup = async () => within(await screen.findByRole("dialog"));
describe("rich block tools", () => {
  it("opens only resolved images, scales the preview and edits the original description", async () => {
    mockTauriApiCommand("resolveMarkdownImageTarget", () => ({
      kind: "renderable",
      path: "C:/Notes/landscape.png",
    }));
    const { user, view, getMarkdown } = await start("![Lake](landscape.png)");
    const image = await within(view.dom).findByRole("img", { name: "Lake" });
    const before = getMarkdown();
    await user.hover(image);
    await user.click(button("Fit"));
    expect(image.style.width).toBe("50%");
    await user.click(button("Full screen"));
    const dialog = await popup();
    expect(dialog.getByRole("img")).toHaveAttribute("src", image.getAttribute("src"));
    await user.click(button("Zoom out"));
    await user.click(button("Close"));
    expect(countTauriApiCalls("resolveMarkdownImageTarget")).toBe(1);
    expect(getMarkdown()).toBe(before);
    await user.hover(image);
    await user.click(button("Edit alt text"));
    expect(getActiveSourceProjectionAdapterId(view.state)).toBe("image");
  });
  it("keeps blocked diagrams as source with the same guard in fullscreen", async () => {
    const { user, view } = await start("~~~mermaid\n%%{init: {}}%%\ngraph LR\nA-->B\n~~~");
    const message = view.dom.querySelector(".leafdown-code-mermaid-error")!.textContent;
    expect(message).not.toBe("");
    await user.click(button("Full screen"));
    const dialog = await popup();
    expect(dialog.getByText(message)).toBeVisible();
    await user.click(button("Source"));
    expect(screen.getByRole("dialog").querySelector("code")).toHaveTextContent("graph LR");
  });
  it("opens and edits a rendered destination through the existing link actions", async () => {
    const { view, user, openLink } = await start("[Example](notes.md)");
    await user.hover(view.dom.querySelector("a")!);
    const open = button("Open link");
    expect(open).not.toHaveAttribute("title");
    expect(await hoverTooltip(user, open)).toHaveTextContent("Open link");
    await user.click(open);
    expect(openLink).toHaveBeenCalledWith("notes.md");
    await user.click(button("Edit link"));
    expect(view.dom).toHaveTextContent("[Example](notes.md)");
  });
  it("acts on the selected cells in the page and in the dialog", async () => {
    const mounted = await start("| Key | Value |\n| --- | --- |\n| Alpha | One |\n| Beta | Two |");
    const { view, user } = mounted;
    act(() => setTextSelection(view, getEditorTextPosition(mounted, "One") + 1));
    await user.click(button("Copy table as Markdown"));
    const text = await navigator.clipboard.readText();
    expect(text).toContain("Alpha");
    expect(text).not.toContain("Intro");
    await user.click(button("Align right"));
    expect(mounted.getMarkdown()).toContain("---:");
    await user.click(button("Full screen"));
    const dialog = await popup();
    expect(dialog.getByText("One")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Align center" }));
    expect(mounted.getMarkdown()).toMatch(/:-+:/u);
    await user.click(dialog.getByRole("button", { name: "Row" }));
    const add = await screen.findByRole("menuitem", { name: "Add row below" });
    expect(add.querySelector("svg")).not.toBeNull();
    expect(screen.getByRole("menuitem", { name: "Delete row" })).toHaveAttribute(
      "data-variant",
      "destructive",
    );
    expect(screen.getByRole("separator")).toBeVisible();
    await user.click(add);
    expect(view.dom.querySelectorAll("tr")).toHaveLength(4);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(view.dom.querySelectorAll("tr")).toHaveLength(4);
  });
  it("keeps source controls local while showing highlighted code", async () => {
    const { view, user, getMarkdown } = await start("~~~js\nconst a = 1;\n~~~");
    const before = getMarkdown();
    await user.click(button("Full screen"));
    const dialog = await popup();
    expect(dialog.getByRole("heading")).toHaveTextContent("js");
    expect(screen.getByRole("dialog").querySelector("code")).toHaveTextContent("const a = 1;");
    await user.click(button("Line numbers"));
    await user.click(button("Wrap lines"));
    expect(button("Line numbers")).toHaveAttribute("aria-pressed", "true");
    expect(button("Wrap lines")).toHaveAttribute("aria-pressed", "true");
    expect(view.dom.querySelector(".leafdown-code-block--numbered")).toBeNull();
    await user.click(button("Close"));
    expect(getMarkdown()).toBe(before);
  });
  it("writes only the expanded block back to the document with undo", async () => {
    const { view, getMarkdown } = await mount("Before\n\n~~~js\nhello\n~~~\n\nAfter");
    const before = getMarkdown();
    const position = view.state.doc.firstChild!.nodeSize;
    const inner = mountFullscreenEditor(
      document.createElement("div"),
      view,
      { kind: "block", node: view.state.doc.nodeAt(position)!, position },
      vi.fn(),
    );
    try {
      inner.dispatch(inner.state.tr.insertText("new ", 1));
      expect(getMarkdown()).toBe(before.replace("hello", "new hello"));
    } finally {
      inner.destroy();
    }
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(getMarkdown()).toBe(before);
  });
  it("zooms a display equation and updates its existing Markdown projection", async () => {
    const { user, view, getMarkdown } = await start("$$x^2$$");
    await user.hover(view.dom.querySelector("[data-math-flow=block]")!);
    await user.click(button("Full screen"));
    const dialog = await popup();
    await user.click(button("Zoom in"));
    await user.click(button("Fit"));
    expect(getActiveSourceProjectionAdapterId(view.state)).toBeNull();
    await user.click(button("Source"));
    const source = dialog.getByRole("textbox");
    expect(source).toHaveValue("$$x^2$$");
    await user.type(source, "z", { initialSelectionStart: 2, initialSelectionEnd: 2 });
    expect(getActiveSourceProjectionAdapterId(view.state)).toBe("math");
    await user.click(button("Close"));
    expect(getMarkdown()).toContain("$$zx^2$$");
  });
});
