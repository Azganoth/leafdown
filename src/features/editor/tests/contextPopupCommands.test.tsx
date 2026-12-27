// @vitest-environment happy-dom

import { EditorView } from "@milkdown/kit/prose/view";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { MilkdownEditor, type MilkdownEditorBridge } from "@/features/editor";
import { EXTENDED_TABLE_MARKDOWN } from "@/test/fixtures/editorMarkdown";
import { act, renderWithUser, screen, waitFor } from "@/test/utils/react";

const renderEditor = async (markdown: string, anchor: number, head = anchor) => {
  vi.spyOn(EditorView.prototype, "coordsAtPos").mockReturnValue({
    top: 60,
    bottom: 80,
    left: 40,
    right: 50,
  });
  const ref = createRef<MilkdownEditorBridge>();
  const { user } = renderWithUser(
    <MilkdownEditor
      ref={ref}
      initialMarkdown={markdown}
      initialViewState={{ anchor, head, focused: true }}
    />,
  );
  await waitFor(() =>
    expect(ref.current?.getViewState?.()).toMatchObject({ anchor, head, focused: true }),
  );
  await user.keyboard("{Shift>}{F10}{/Shift}");
  await screen.findByTestId("editor-context-popup");
  return { user, ref };
};

describe("context popup commands", () => {
  it("combines inline formats, keeps keyboard focus and undoes each adjustment separately", async () => {
    const { user, ref } = await renderEditor("Trip schedule", 6, 14);
    const strong = screen.getByLabelText("Strong");
    const emphasis = screen.getByLabelText("Emphasis");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(strong).toHaveFocus();
    expect(strong).toHaveAttribute("aria-pressed", "true");
    await user.keyboard("{ArrowRight} ");
    expect(emphasis).toHaveFocus();
    expect(emphasis).toHaveAttribute("aria-pressed", "true");
    expect(strong).toHaveAttribute("aria-pressed", "true");
    await act(async () => {
      await ref.current?.runCommand?.("edit.undo");
    });
    expect(strong).toHaveAttribute("aria-pressed", "true");
    expect(emphasis).toHaveAttribute("aria-pressed", "false");
    await act(async () => {
      await ref.current?.runCommand?.("edit.undo");
    });
    expect(ref.current?.getViewState?.()).toMatchObject({ anchor: 6, head: 14 });
    expect(ref.current?.getMarkdown()?.trim()).toBe("Trip schedule");
    await user.click(screen.getByLabelText("Delete"));
    expect(screen.queryByTestId("editor-context-popup")).not.toBeInTheDocument();
    expect(ref.current?.getMarkdown()?.trim()).toBe("Trip");
  });

  it("closes just the formatting submenu at a caret", async () => {
    const { user, ref } = await renderEditor("Field notes", 2);
    const trigger = screen.getByRole("button", { name: "Block type" });
    await user.click(trigger);
    await user.click(screen.getByRole("menuitem", { name: "Heading 2" }));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(ref.current?.getMarkdown()?.trim()).toBe("## Field notes");
    expect(trigger).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("editor-context-popup")).not.toBeInTheDocument();
  });

  it("replays both formats over the whole word after dismissal", async () => {
    const { user, ref } = await renderEditor("Trip schedule", 6, 14);
    await user.keyboard("{ArrowDown}{Enter}{ArrowRight}{Enter}{Escape}");
    await waitFor(() => expect(ref.current?.getViewState?.()?.focused).toBe(true));
    const formatted = ref.current?.getMarkdown();
    for (const command of ["edit.undo", "edit.undo", "edit.redo", "edit.redo"] as const) {
      await act(async () => {
        await ref.current?.runCommand?.(command);
      });
      expect(ref.current?.getViewState?.()).toMatchObject({ anchor: 6, head: 14 });
    }
    expect(ref.current?.getMarkdown()).toBe(formatted);
  });

  it("keeps the column selected through alignment and moves focus at the table edge", async () => {
    const { user } = await renderEditor(EXTENDED_TABLE_MARKDOWN, 16);
    await user.keyboard("{ArrowRight}{Enter}");
    const right = screen.getByLabelText("Align right");
    await user.click(right);
    expect(right).toHaveAttribute("aria-pressed", "true");
    await user.click(right);
    expect(right).toHaveAttribute("aria-pressed", "false");
    const moveRight = screen.getByLabelText("Move column right");
    act(() => moveRight.focus());
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Column 2" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByLabelText("Move column left")).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Column 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(moveRight).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Row 1" }));
    await user.click(screen.getByLabelText("Move row down"));
    expect(screen.getByRole("button", { name: "Row 2" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByLabelText("Add row below"));
    expect(screen.queryByTestId("editor-context-popup")).not.toBeInTheDocument();
  });
});
