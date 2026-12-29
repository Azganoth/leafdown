// @vitest-environment happy-dom

import { CellSelection } from "@milkdown/kit/prose/tables";
import { StrictMode, useState } from "react";
import { assert, describe, expect, it, vi, type Mock } from "vitest";

import { createActiveEditorCommandState, createEditorCommandState } from "@/test/factories/editor";
import { EXTENDED_TABLE_MARKDOWN } from "@/test/fixtures/editorMarkdown";
import { dispatchDOMEvent } from "@/test/utils/events";
import { setupMilkdownEditorMount } from "@/test/utils/milkdown";
import {
  runKeyDownHandlers,
  selectTableCellRange,
  setSelectionInTableCell,
} from "@/test/utils/prosemirror";
import { act, render, renderWithUser, screen, waitFor, within } from "@/test/utils/react";

import { getEditorCommandState, type EditorCommandId, type EditorCommandState } from "../commands";
import type { CalloutTypeChoice, CalloutTypeChoices } from "../commands/formatting/callouts";
import type { ContextPopupRequest } from "../plugins/contextPopup";
import type { ContextPopupAnchorMode } from "../utils/contextPopupAnchor";
import { EditorContextPopup } from "./editor-context-popup";

const noop = () => {};

const createAnchorRect = (top = 60): DOMRect => {
  const rect = { bottom: top + 20, height: 20, left: 40, right: 41, top, width: 1, x: 40, y: top };

  return { ...rect, toJSON: () => rect };
};

const positioner = () => document.querySelector<HTMLElement>("[data-slot='popover-positioner']");

const expectRepositioning = (expected: boolean) => {
  if (expected) {
    expect(positioner()).toHaveAttribute("data-leafdown-context-popup-repositioning", "");
  } else {
    expect(positioner()).not.toHaveAttribute("data-leafdown-context-popup-repositioning");
  }
};

// The positioner is parked until Floating UI has placed it, so a pixel offset is also the signal
// that a placement has happened.
const wrapperTranslateY = () => {
  const transform = positioner()?.style.transform ?? "";
  const placed = /translate\([^,]+,\s*(-?[\d.]+)px\)/u.exec(transform);

  if (!placed) {
    throw new Error(`Expected a placed positioner, got: ${transform || "no transform"}`);
  }

  return Number(placed[1]);
};

const flushPlacement = () =>
  act(
    () =>
      new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      }),
  );

const ANCHOR = { contextElement: document.body, getRect: () => createAnchorRect() };
const POINTER_REQUEST: ContextPopupRequest = {
  anchor: ANCHOR,
  container: null,
  selectionKind: "text",
  source: "pointer",
};
const KEYBOARD_REQUEST: ContextPopupRequest = {
  anchor: ANCHOR,
  container: null,
  selectionKind: "text",
  source: "keyboard",
};

interface ClosingPopupHostProps {
  onReturnFocus?: () => void;
}

// A mock `onClose` leaves the popup mounted, so close paths asserted against one pass either way.
function ClosingPopupHost({ onReturnFocus = noop }: ClosingPopupHostProps) {
  const [request, setRequest] = useState<ContextPopupRequest | null>(KEYBOARD_REQUEST);

  return (
    <>
      <button type="button">Outside</button>
      <EditorContextPopup
        request={request}
        commandState={enabledPopupCommandState}
        onClose={() => setRequest(null)}
        onExecute={noop}
        onReturnFocus={onReturnFocus}
      />
    </>
  );
}

const enabledPopupCommandState = createActiveEditorCommandState({
  enabledCommandIds: [
    "edit.cut",
    "edit.copy",
    "edit.paste",
    "edit.delete",
    "format.strong",
    "format.emphasis",
    "format.inlineCode",
    "insert.link",
    "format.blockquote",
    "format.orderedList",
    "format.unorderedList",
    "format.taskList",
    "format.paragraph",
    "format.heading1",
    "insert.paragraph",
  ],
});

const withEnabledCommands = (...commandIds: EditorCommandId[]) => ({
  ...enabledPopupCommandState,
  enabledCommands: {
    ...enabledPopupCommandState.enabledCommands,
    ...Object.fromEntries(commandIds.map((commandId) => [commandId, true])),
  },
});

const QUICK_ACTION_LABELS = ["Cut", "Copy", "Paste", "Delete"];
const INLINE_ACTION_LABELS = ["Strong", "Emphasis", "Inline code", "Link"];
const LINK_ACTION_LABELS = ["Go to link", "Copy destination", "Remove link", "Choose file..."];
const TABLE_ROW_LABELS = [
  "Add row above",
  "Add row below",
  "Move row up",
  "Move row down",
  "Delete row",
];
const TABLE_COLUMN_LABELS = [
  "Add column before",
  "Add column after",
  "Move column left",
  "Move column right",
  "Align left",
  "Align center",
  "Align right",
  "Delete column",
];
const TABLE_LABELS = [...TABLE_ROW_LABELS, ...TABLE_COLUMN_LABELS, "Delete table"];
const TABLE_BAR_LABELS = ["Row 1", "Column 1", ...TABLE_ROW_LABELS];

const mountEditor = setupMilkdownEditorMount();

const controlLabels = () =>
  screen
    .getAllByRole("button")
    .map((control) => control.getAttribute("aria-label") ?? control.textContent);

describe("editor-context-popup", () => {
  it("scrolls the editor through the toolbar unless the toolbar itself overflows", async () => {
    const { container: pane } = render(<textarea aria-label="Document" />);
    pane.style.overflowY = "auto";
    const editor = screen.getByRole("textbox");
    vi.spyOn(pane, "clientHeight", "get").mockReturnValue(300);
    vi.spyOn(pane, "scrollHeight", "get").mockReturnValue(900);
    renderWithUser(
      <EditorContextPopup
        request={{ ...POINTER_REQUEST, anchor: { ...ANCHOR, contextElement: editor } }}
        commandState={enabledPopupCommandState}
        onClose={noop}
        onExecute={noop}
        onReturnFocus={noop}
      />,
    );
    const popup = await screen.findByTestId("editor-context-popup");
    const control = screen.getByRole("button", { name: "Copy" });
    const wheel = () =>
      control.dispatchEvent(
        new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 50 }),
      );
    expect(wheel()).toBe(false);
    expect(pane.scrollTop).toBe(50);
    popup.style.overflowY = "auto";
    vi.spyOn(popup, "clientHeight", "get").mockReturnValue(100);
    vi.spyOn(popup, "scrollHeight", "get").mockReturnValue(200);
    expect(wheel()).toBe(true);
    expect(pane.scrollTop).toBe(50);
  });

  it("opens a submenu on hover while keeping focus in the editor", async () => {
    const { user } = renderWithUser(
      <>
        <textarea aria-label="Document" />
        <EditorContextPopup
          request={{ ...POINTER_REQUEST, selectionKind: "block" }}
          commandState={enabledPopupCommandState}
          onClose={noop}
          onExecute={noop}
          onReturnFocus={noop}
        />
      </>,
    );
    const documentField = screen.getByRole("textbox", { name: "Document" });
    await user.click(documentField);
    await user.hover(screen.getByRole("button", { name: "Lists & quote" }));

    expect(await screen.findByRole("menuitem", { name: "Ordered list" })).toBeInTheDocument();
    await flushPlacement();
    expect(documentField).toHaveFocus();
  });

  it("executes list formatting through its labeled submenu", async () => {
    const onExecute = vi.fn();
    const { user } = renderWithUser(
      <EditorContextPopup
        request={{ ...KEYBOARD_REQUEST, selectionKind: "block" }}
        commandState={enabledPopupCommandState}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Lists & quote" }));
    await user.click(screen.getByRole("menuitem", { name: "Ordered list" }));
    expect(onExecute).toHaveBeenCalledWith("format.orderedList");
  });

  it("keeps all heading levels accessible in the compact Insert picker", async () => {
    const onExecute = vi.fn();
    const { user } = renderWithUser(
      <EditorContextPopup
        request={{ ...KEYBOARD_REQUEST, selectionKind: "caret" }}
        commandState={withEnabledCommands("insert.heading1", "insert.heading6")}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Insert" }));
    for (let level = 1; level <= 6; level++) {
      const item = screen.getByRole("menuitem", { name: `Heading ${level}` });
      expect(item).toHaveTextContent(`H${level}`);
      expect(item.hasAttribute("data-disabled")).toBe(level > 1 && level < 6);
    }
    await user.click(screen.getByRole("menuitem", { name: "Heading 6" }));
    expect(onExecute).toHaveBeenCalledWith("insert.heading6");
  });

  it("offers Image first among the Insert submenu's objects", async () => {
    const onExecute = vi.fn();
    const { user } = renderWithUser(
      <EditorContextPopup
        request={{ ...KEYBOARD_REQUEST, selectionKind: "caret" }}
        commandState={withEnabledCommands("insert.image")}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Insert" }));
    const objects = (await screen.findByText("Objects")).closest<HTMLElement>("[role='group']")!;

    expect(
      within(objects)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Image", "Drawing frame...", "Code block", "Table", "Horizontal rule"]);
    expect(within(objects).getByRole("menuitem", { name: "Table" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.click(within(objects).getByRole("menuitem", { name: "Image" }));
    expect(onExecute).toHaveBeenCalledWith("insert.image");
  });
  it("positions against the measured selection instead of a rendered anchor element", async () => {
    const getRect = vi.fn((_mode: ContextPopupAnchorMode) => createAnchorRect());

    render(
      <StrictMode>
        <EditorContextPopup
          request={{
            anchor: { contextElement: document.body, getRect },
            container: null,
            selectionKind: "text",
            source: "pointer",
          }}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />
      </StrictMode>,
    );

    expectRepositioning(false);
    await waitFor(() => {
      expect(getRect).toHaveBeenCalled();
    });
    expect(document.querySelector('[data-slot="popover-anchor"]')).toBeNull();
  });

  it.each<[string, Partial<ContextPopupRequest>, string[]]>([
    ["a caret", { selectionKind: "caret" }, ["Paste", "Block type", "Lists & quote", "Insert"]],
    [
      "a text selection",
      { selectionKind: "text" },
      [...QUICK_ACTION_LABELS, ...INLINE_ACTION_LABELS, "Block type"],
    ],
    [
      "a block selection",
      { selectionKind: "block" },
      [
        ...QUICK_ACTION_LABELS,
        "Move block up",
        "Move block down",
        "Block type",
        "Lists & quote",
        "Insert",
      ],
    ],
    [
      "a caret in code",
      { container: "code", selectionKind: "caret" },
      ["Paste", "Block type", "Lists & quote", "Insert"],
    ],
    [
      "a text selection in code",
      { container: "code", selectionKind: "text" },
      [...QUICK_ACTION_LABELS, "Block type"],
    ],
    [
      "a caret in a table",
      { container: "table", selectionKind: "caret" },
      [...TABLE_BAR_LABELS, "Paste", "Insert", "Delete table"],
    ],
    [
      "a text or cell selection in a table",
      { container: "table", selectionKind: "text" },
      [...TABLE_BAR_LABELS, ...QUICK_ACTION_LABELS, ...INLINE_ACTION_LABELS, "Delete table"],
    ],
  ])("offers %s its own actions", (_label, context, labels) => {
    render(
      <EditorContextPopup
        request={{ ...POINTER_REQUEST, ...context }}
        commandState={enabledPopupCommandState}
        onClose={vi.fn()}
        onExecute={vi.fn()}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(controlLabels()).toEqual(labels);
  });

  it("labels sparse rows while keeping the full command names and actions", async () => {
    const onExecute = vi.fn();
    const { rerender, user } = renderWithUser(
      <EditorContextPopup
        request={{ ...POINTER_REQUEST, selectionKind: "caret" }}
        commandState={withEnabledCommands("edit.renameFootnote", "edit.jumpToFootnoteDefinition")}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Paste" })).toHaveTextContent("Paste");
    expect(screen.getByRole("button", { name: "Rename footnote" })).toHaveTextContent("Rename");
    expect(screen.getByRole("button", { name: "Jump to footnote definition" })).toHaveTextContent(
      "Go to",
    );
    await user.click(screen.getByRole("button", { name: "Jump to footnote definition" }));
    expect(onExecute).toHaveBeenCalledWith("edit.jumpToFootnoteDefinition");

    rerender(
      <EditorContextPopup
        request={{ ...POINTER_REQUEST, selectionKind: "block" }}
        commandState={withEnabledCommands(
          "edit.moveBlockUp",
          "edit.moveBlockDown",
          "format.codeBlockLanguage",
        )}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Move block up" })).toHaveTextContent(
      "Move block up",
    );
    expect(screen.getByRole("button", { name: "Move block down" })).toHaveTextContent(
      "Move block down",
    );
    expect(screen.getByRole("button", { name: "Code block language..." })).toHaveTextContent(
      "Language...",
    );
    expect(screen.getByRole("button", { name: "Copy" }).textContent).toBe("");
    await user.click(screen.getByRole("button", { name: "Move block down" }));
    expect(onExecute).toHaveBeenCalledWith("edit.moveBlockDown");
  });

  it("labels sparse table actions and separates table deletion from the scope", () => {
    render(
      <EditorContextPopup
        request={{ ...POINTER_REQUEST, container: "table", selectionKind: "caret" }}
        commandState={withEnabledCommands("edit.renameFootnote", "edit.jumpToFootnoteDefinition")}
        onClose={vi.fn()}
        onExecute={vi.fn()}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Paste")).toHaveTextContent("Paste");
    expect(screen.getByLabelText("Rename footnote")).toHaveTextContent("Rename");
    expect(screen.getByLabelText("Jump to footnote definition")).toHaveTextContent("Go to");
    expect(screen.getByLabelText("Delete table")).toHaveTextContent("Delete table");
    expect(controlLabels().at(-1)).toBe("Delete table");
  });

  it("places an object's actions directly under the quick actions", () => {
    const { rerender } = render(
      <EditorContextPopup
        request={{ ...POINTER_REQUEST, selectionKind: "block" }}
        commandState={withEnabledCommands("format.codeBlockLanguage")}
        onClose={vi.fn()}
        onExecute={vi.fn()}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(controlLabels().slice(0, 6)).toEqual([
      ...QUICK_ACTION_LABELS,
      "Code block language...",
      "Move block up",
    ]);

    rerender(
      <EditorContextPopup
        request={{ ...POINTER_REQUEST, selectionKind: "caret" }}
        commandState={withEnabledCommands("edit.renameFootnote", "edit.jumpToFootnoteDefinition")}
        onClose={vi.fn()}
        onExecute={vi.fn()}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(controlLabels().slice(0, 4)).toEqual([
      "Paste",
      "Rename footnote",
      "Jump to footnote definition",
      "Block type",
    ]);
  });

  describe("table commands", () => {
    it("keeps keyboard focus in the live popup while changing its table selection", async () => {
      let request: ContextPopupRequest | null = null;
      let refresh = noop;
      const mounted = await mountEditor(EXTENDED_TABLE_MARKDOWN, {
        getContextPopupOpen: () => request !== null,
        onContextPopupRequested: (next) => {
          request = next;
          refresh();
        },
      });
      vi.spyOn(mounted.view, "coordsAtPos").mockReturnValue({
        top: 60,
        bottom: 80,
        left: 40,
        right: 50,
      });
      setSelectionInTableCell(mounted, 2, 1);
      runKeyDownHandlers(mounted.view, "ContextMenu");
      const popup = () => (
        <EditorContextPopup
          request={request}
          commandState={getEditorCommandState(mounted.view)}
          onClose={() => {
            request = null;
            refresh();
          }}
          onExecute={noop}
          onReturnFocus={() => mounted.view.focus()}
        />
      );
      const host = renderWithUser(popup());
      refresh = () => host.rerender(popup());
      await waitFor(() => expect(screen.getByRole("button", { name: "Row 2" })).toHaveFocus());
      await host.user.keyboard("{ArrowRight}{Enter}");
      expect(screen.getByRole("button", { name: "Column 2" })).toHaveFocus();
      assert.instanceOf(mounted.view.state.selection, CellSelection);
      expect(mounted.view.state.selection.isColSelection()).toBe(true);
      await host.user.keyboard("{ArrowLeft}{Enter}");
      expect(screen.getByRole("button", { name: "Row 2" })).toHaveFocus();
      assert.instanceOf(mounted.view.state.selection, CellSelection);
      expect(mounted.view.state.selection.isRowSelection()).toBe(true);
      await host.user.keyboard("{Escape}");
      await waitFor(() => expect(mounted.view.dom).toHaveFocus());
    });

    const renderForEditor = async (
      selectionKind: ContextPopupRequest["selectionKind"],
      select: (mounted: Awaited<ReturnType<typeof mountEditor>>) => void,
    ) => {
      const mounted = await mountEditor(EXTENDED_TABLE_MARKDOWN);
      const onExecute = vi.fn();

      select(mounted);
      render(
        <EditorContextPopup
          request={{ ...POINTER_REQUEST, container: "table", selectionKind }}
          commandState={getEditorCommandState(mounted.view)}
          onClose={vi.fn()}
          onExecute={onExecute}
          onReturnFocus={vi.fn()}
        />,
      );

      return onExecute;
    };

    const enabledTableLabels = () => {
      const enabled = (labels: string[]) =>
        labels.filter((label) => !screen.getByLabelText<HTMLButtonElement>(label).disabled);
      const rows = enabled(TABLE_ROW_LABELS);
      act(() => screen.getByRole("button", { name: "Column 1" }).click());
      const columns = enabled(TABLE_COLUMN_LABELS);
      act(() => screen.getByRole("button", { name: "Row 1" }).click());
      return [...rows, ...columns, ...enabled(["Delete table"])];
    };

    it("shows the selected axis and switches actions without adding visible command captions", async () => {
      const selectAxis = vi.fn();
      const request: ContextPopupRequest = {
        ...POINTER_REQUEST,
        container: "table",
        table: {
          axis: "column",
          rowCount: 4,
          columnCount: 3,
          row: { from: 2, to: 3 },
          column: { from: 1, to: 2 },
          selectAxis,
        },
      };
      const { user } = renderWithUser(
        <EditorContextPopup
          request={request}
          commandState={withEnabledCommands(
            "format.table.addColumnBefore",
            "format.table.addRowAbove",
          )}
          onClose={noop}
          onExecute={noop}
          onReturnFocus={noop}
        />,
      );
      expect(screen.getByRole("button", { name: "Column 2" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByLabelText("Add column before")).toHaveTextContent("");
      expect(screen.queryByLabelText("Add row above")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Row 2" }));
      expect(selectAxis).toHaveBeenCalledWith("row");
      expect(screen.getByRole("button", { name: "Row 2" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByLabelText("Add row above")).toHaveTextContent("");
      expect(screen.queryByLabelText("Add column before")).not.toBeInTheDocument();
    });

    it("toggles column alignment, returning a checked alignment to the default", async () => {
      const onExecute = vi.fn();
      const commandState = withEnabledCommands(
        "format.table.columnAlignment.default",
        "format.table.columnAlignment.left",
        "format.table.columnAlignment.center",
        "format.table.columnAlignment.right",
      );
      const { user } = renderWithUser(
        <EditorContextPopup
          request={{
            ...POINTER_REQUEST,
            container: "table",
            table: {
              axis: "column",
              rowCount: 4,
              columnCount: 3,
              row: { from: 1, to: 2 },
              column: { from: 0, to: 1 },
              selectAxis: noop,
            },
          }}
          commandState={{
            ...commandState,
            checkedCommands: {
              "format.table.columnAlignment.default": false,
              "format.table.columnAlignment.left": false,
              "format.table.columnAlignment.center": false,
              "format.table.columnAlignment.right": true,
            },
          }}
          onClose={noop}
          onExecute={onExecute}
          onReturnFocus={noop}
        />,
      );

      expect(screen.getByLabelText("Align left")).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByLabelText("Align center")).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByLabelText("Align right")).toHaveAttribute("aria-pressed", "true");

      await user.click(screen.getByLabelText("Align center"));
      expect(onExecute).toHaveBeenLastCalledWith("format.table.columnAlignment.center");

      await user.click(screen.getByLabelText("Align right"));
      expect(onExecute).toHaveBeenLastCalledWith("format.table.columnAlignment.default");
    });

    it("presses no alignment for mixed columns and offers none in row scope", async () => {
      await renderForEditor("text", (mounted) => {
        selectTableCellRange(mounted, { col: 0, row: 1 }, { col: 1, row: 1 });
      });

      expect(screen.queryByLabelText("Align left")).not.toBeInTheDocument();

      act(() => screen.getByRole("button", { name: "Column 1" }).click());

      for (const label of ["Align left", "Align center", "Align right"]) {
        expect(screen.getByLabelText(label)).toHaveAttribute("aria-pressed", "false");
      }
    });

    it.each([
      [{ from: 0, to: 1 }, { from: 0, to: 1 }, "Header row", "Column 1"],
      [{ from: 0, to: 3 }, { from: 1, to: 3 }, "Header to row 2", "Columns 2–3"],
      [{ from: 1, to: 3 }, { from: 0, to: 2 }, "Rows 1–2", "Columns 1–2"],
    ] as const)("names the table's row and column ranges", (row, column, rowLabel, columnLabel) => {
      render(
        <EditorContextPopup
          request={{
            ...POINTER_REQUEST,
            container: "table",
            table: { axis: "row", rowCount: 5, columnCount: 4, row, column, selectAxis: noop },
          }}
          commandState={enabledPopupCommandState}
          onClose={noop}
          onExecute={noop}
          onReturnFocus={noop}
        />,
      );
      expect(screen.getByRole("button", { name: rowLabel })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: columnLabel })).toBeInTheDocument();
    });

    it.each([
      ["row", 2, 2, "Delete table (last body row)"],
      ["row", 4, 2, "Delete table (all body rows)"],
      ["column", 4, 1, "Delete table (last column)"],
      ["column", 4, 3, "Delete table (all columns)"],
    ] as const)(
      "names whole-table deletion for %s scope in a %i by %i table",
      async (axis, rowCount, columnCount, label) => {
        const onExecute = vi.fn();
        const { user } = renderWithUser(
          <EditorContextPopup
            request={{
              ...POINTER_REQUEST,
              container: "table",
              selectionKind: "text",
              table: {
                axis,
                rowCount,
                columnCount,
                row: { from: 1, to: rowCount },
                column: { from: 0, to: columnCount },
                selectAxis: noop,
              },
            }}
            commandState={withEnabledCommands(
              "format.table.delete",
              "format.table.deleteColumn",
              "format.table.deleteRow",
            )}
            onClose={noop}
            onExecute={onExecute}
            onReturnFocus={noop}
          />,
        );
        expect(screen.queryByLabelText("Delete " + axis)).not.toBeInTheDocument();
        expect(screen.getByLabelText("Cut").dataset.toolbarRow).toBe(
          screen.getByLabelText("Link").dataset.toolbarRow,
        );
        await user.click(screen.getByRole("button", { name: label }));
        expect(onExecute).toHaveBeenCalledWith("format.table.delete");
      },
    );

    it("keeps the header row's protected row commands visible but disabled for a caret", async () => {
      await renderForEditor("caret", (mounted) => {
        setSelectionInTableCell(mounted, 0, 0);
      });

      expect(enabledTableLabels()).toEqual([
        "Add row below",
        ...TABLE_COLUMN_LABELS.filter((label) => label !== "Move column left"),
        "Delete table",
      ]);
    });

    it("keeps the header row's protected row commands disabled for a cell selection reaching it", async () => {
      await renderForEditor("text", (mounted) => {
        selectTableCellRange(mounted, { col: 0, row: 0 }, { col: 1, row: 1 });
      });

      expect(enabledTableLabels()).toEqual([
        "Add row below",
        "Add column before",
        "Add column after",
        "Align left",
        "Align center",
        "Align right",
        "Delete column",
        "Delete table",
      ]);
    });

    it("runs the existing command for a body row", async () => {
      const onExecute = await renderForEditor("caret", (mounted) => {
        setSelectionInTableCell(mounted, 1, 0);
      });

      expect(enabledTableLabels()).toEqual(
        TABLE_LABELS.filter((label) => label !== "Move row up" && label !== "Move column left"),
      );

      screen.getByLabelText("Move row down").click();

      expect(onExecute).toHaveBeenCalledWith("format.table.moveRowDown");
    });
  });

  it("leaves no indicator column beside submenu rows that already carry an icon", async () => {
    const { user } = renderWithUser(
      <EditorContextPopup
        request={POINTER_REQUEST}
        commandState={enabledPopupCommandState}
        onClose={vi.fn()}
        onExecute={vi.fn()}
        onReturnFocus={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Block type" }));

    const rows = await screen.findAllByRole("menuitem");

    expect(rows.length).toBeGreaterThan(0);
    rows.forEach((row) => {
      expect(row).not.toHaveAttribute("data-inset");
    });
  });

  it("routes enabled icon commands and keeps disabled commands visible", async () => {
    const onExecute = vi.fn();

    const { user } = renderWithUser(
      <EditorContextPopup
        request={POINTER_REQUEST}
        commandState={{
          ...enabledPopupCommandState,
          enabledCommands: {
            ...enabledPopupCommandState.enabledCommands,
            "edit.cut": false,
          },
        }}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Cut")).toBeDisabled();
    await user.click(screen.getByLabelText("Copy"));

    expect(onExecute).toHaveBeenCalledWith("edit.copy");
  });

  it("offers each footnote action only where the footnote context supports it", async () => {
    const onExecute = vi.fn();
    const { rerender, user } = renderWithUser(
      <EditorContextPopup
        request={POINTER_REQUEST}
        commandState={enabledPopupCommandState}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText("Rename footnote")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Jump to footnote definition")).not.toBeInTheDocument();

    rerender(
      <EditorContextPopup
        request={POINTER_REQUEST}
        commandState={withEnabledCommands("edit.renameFootnote", "edit.jumpToFootnoteDefinition")}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );

    await user.click(screen.getByLabelText("Rename footnote"));
    await user.click(screen.getByLabelText("Jump to footnote definition"));

    expect(onExecute).toHaveBeenNthCalledWith(1, "edit.renameFootnote");
    expect(onExecute).toHaveBeenNthCalledWith(2, "edit.jumpToFootnoteDefinition");

    rerender(
      <EditorContextPopup
        request={POINTER_REQUEST}
        commandState={withEnabledCommands("edit.jumpToFootnoteDefinition")}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText("Rename footnote")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Jump to footnote definition")).toBeEnabled();
  });

  it("offers the code block language only inside a fenced code block", async () => {
    const onExecute = vi.fn();
    const { rerender, user } = renderWithUser(
      <EditorContextPopup
        request={POINTER_REQUEST}
        commandState={enabledPopupCommandState}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText("Code block language...")).not.toBeInTheDocument();

    rerender(
      <EditorContextPopup
        request={POINTER_REQUEST}
        commandState={{
          ...enabledPopupCommandState,
          enabledCommands: {
            ...enabledPopupCommandState.enabledCommands,
            "format.codeBlockLanguage": true,
          },
        }}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );

    await user.click(screen.getByLabelText("Code block language..."));

    expect(onExecute).toHaveBeenCalledWith("format.codeBlockLanguage");
  });

  it("offers a callout's authored disclosure as a button, pressed while the callout opens expanded", async () => {
    const onExecute = vi.fn();
    const renderPopup = (commandState: EditorCommandState) => (
      <EditorContextPopup
        request={{ ...POINTER_REQUEST, selectionKind: "caret" }}
        commandState={commandState}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />
    );
    const { rerender, user } = renderWithUser(renderPopup(enabledPopupCommandState));

    expect(screen.queryByRole("button", { name: "Callout type" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Callout opens expanded")).not.toBeInTheDocument();

    rerender(renderPopup(withEnabledCommands("format.calloutType")));

    expect(controlLabels()).toEqual([
      "Paste",
      "Callout type",
      "Block type",
      "Lists & quote",
      "Insert",
    ]);

    rerender(
      renderPopup({
        ...withEnabledCommands("format.calloutType", "format.calloutExpanded"),
        checkedCommands: { "format.calloutExpanded": true },
      }),
    );

    expect(controlLabels().slice(0, 2)).toEqual(["Paste", "Callout opens expanded"]);
    expect(screen.getByLabelText("Callout opens expanded")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Callout opens expanded")).toHaveTextContent("Opens expanded");

    await user.click(screen.getByLabelText("Callout opens expanded"));

    expect(onExecute).toHaveBeenCalledWith("format.calloutExpanded");
  });

  describe("callout types", () => {
    const MKDOCS_CHOICES: CalloutTypeChoices = {
      current: "warning",
      options: [
        { label: "Note", token: "note" },
        { label: "Tip", token: "tip" },
        { label: "Warning", token: "warning" },
      ],
    };
    const GITHUB_CHOICES: CalloutTypeChoices = {
      current: null,
      options: [
        { label: "Note", token: "NOTE" },
        { label: "Tip", token: "TIP" },
      ],
      otherDialects: [
        { dialect: "mkdocs", options: [{ label: "Bug", token: "bug" }] },
        { dialect: "docusaurus", options: [{ label: "Danger", token: "danger" }] },
        { dialect: "vitepress", options: [{ label: "Details", token: "details" }] },
      ],
    };

    const renderCalloutPopup = (commandState: EditorCommandState) => {
      const onChooseCalloutType = vi.fn();
      const readCalloutTypes = vi.fn((choice: CalloutTypeChoice) =>
        choice === "change" ? MKDOCS_CHOICES : GITHUB_CHOICES,
      );
      const rendered = renderWithUser(
        <EditorContextPopup
          request={{ ...KEYBOARD_REQUEST, selectionKind: "caret" }}
          commandState={commandState}
          onChooseCalloutType={onChooseCalloutType}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
          readCalloutTypes={readCalloutTypes}
        />,
      );

      return { ...rendered, onChooseCalloutType, readCalloutTypes };
    };

    const iconOf = (item: HTMLElement) =>
      item.querySelector<HTMLElement>("[data-slot='callout-type-icon']");

    it("changes the callout's type from a named submenu marking its current type", async () => {
      const { onChooseCalloutType, readCalloutTypes, user } = renderCalloutPopup(
        withEnabledCommands("format.calloutType"),
      );

      expect(readCalloutTypes).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Callout type" }));

      const group = await screen.findByRole("group", { name: "Callout type" });
      const items = within(group).getAllByRole("menuitemradio");

      expect(readCalloutTypes).toHaveBeenCalledWith("change");
      expect(items.map((item) => item.textContent)).toEqual(["Note", "Tip", "Warning"]);
      expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual([
        "false",
        "false",
        "true",
      ]);
      expect(iconOf(items[0])).toHaveAttribute("aria-hidden", "true");
      expect(iconOf(items[0])?.style.maskImage).toBe('url("/callout-note.svg")');

      await user.click(items[1]);

      expect(onChooseCalloutType).toHaveBeenCalledWith("change", "tip");
    });

    it("reaches the type submenu from the keyboard", async () => {
      const { onChooseCalloutType, user } = renderCalloutPopup(
        withEnabledCommands("format.calloutType"),
      );

      await waitFor(() => {
        expect(screen.getByLabelText("Paste")).toHaveFocus();
      });

      await user.keyboard("{ArrowDown}");

      expect(screen.getByRole("button", { name: "Callout type" })).toHaveFocus();

      await user.keyboard("{Enter}");
      await waitFor(() => {
        expect(screen.getByRole("menuitemradio", { name: "Note" })).toHaveFocus();
      });

      await user.keyboard("{ArrowDown}{Enter}");

      expect(onChooseCalloutType).toHaveBeenCalledWith("change", "tip");
    });

    it("inserts a callout of a chosen type from the Insert submenu's Callout submenu", async () => {
      const { onChooseCalloutType, readCalloutTypes, user } = renderCalloutPopup(
        withEnabledCommands("insert.callout"),
      );

      await user.click(screen.getByRole("button", { name: "Insert" }));

      const trigger = await screen.findByRole("menuitem", { name: "Callout" });

      expect(trigger).toHaveAttribute("aria-haspopup", "menu");

      await user.hover(trigger);
      await user.keyboard("{ArrowRight}");

      const group = await screen.findByRole("group", { name: "Callout" });
      const items = within(group).getAllByRole("menuitem");

      expect(readCalloutTypes).toHaveBeenCalledWith("insert");
      expect(items.map((item) => item.textContent)).toEqual([
        "Note",
        "Tip",
        "MkDocs",
        "Docusaurus",
        "VitePress",
      ]);
      expect(within(group).getByRole("separator")).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "GitHub alert" })).not.toBeInTheDocument();
      expect(iconOf(items[1])?.style.maskImage).toBe('url("/callout-tip.svg")');

      await user.keyboard("{ArrowDown}{Enter}");

      expect(onChooseCalloutType).toHaveBeenCalledWith("insert", "TIP");
    });

    it.each([
      ["MkDocs", "mkdocs", "Bug", "bug"],
      ["Docusaurus", "docusaurus", "Danger", "danger"],
      ["VitePress", "vitepress", "Details", "details"],
      ["GitHub alert", "github", "Caution", "CAUTION"],
    ] as const)(
      "inserts from %s with the type's icon",
      async (label, dialect, typeLabel, token) => {
        const { onChooseCalloutType, readCalloutTypes, user } = renderCalloutPopup(
          withEnabledCommands("insert.callout"),
        );

        if (dialect === "github") {
          readCalloutTypes.mockReturnValue({
            current: null,
            options: [{ label: "Bug", token: "bug" }],
            otherDialects: [{ dialect, options: [{ label: typeLabel, token }] }],
          });
        }

        await user.click(screen.getByRole("button", { name: "Insert" }));
        await user.hover(await screen.findByRole("menuitem", { name: "Callout" }));
        await user.keyboard("{ArrowRight}");
        const trigger = await screen.findByRole("menuitem", { name: label });
        await user.keyboard(label[0]);
        await waitFor(() => expect(trigger).toHaveFocus());
        await user.keyboard("{ArrowRight}");

        const group = await screen.findByRole("group", { name: label });
        const item = within(group).getByRole("menuitem", { name: typeLabel });

        expect(iconOf(item)).toHaveAttribute("aria-hidden", "true");
        expect(iconOf(item)?.style.maskImage).toBe(`url("/callout-${token.toLowerCase()}.svg")`);
        await user.keyboard("{Enter}");

        expect(onChooseCalloutType).toHaveBeenCalledWith({ type: "insert", dialect }, token);
      },
    );

    it("disables the Insert submenu's Callout submenu where no callout can be inserted", async () => {
      const { readCalloutTypes, user } = renderCalloutPopup(enabledPopupCommandState);

      await user.click(screen.getByRole("button", { name: "Insert" }));

      expect(await screen.findByRole("menuitem", { name: "Callout" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      expect(readCalloutTypes).not.toHaveBeenCalled();
    });
  });

  it("offers image replacement only for a standalone image", async () => {
    const onExecute = vi.fn();
    const { rerender, user } = renderWithUser(
      <EditorContextPopup
        request={POINTER_REQUEST}
        commandState={enabledPopupCommandState}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText("Replace image...")).not.toBeInTheDocument();

    rerender(
      <EditorContextPopup
        request={POINTER_REQUEST}
        commandState={{
          ...enabledPopupCommandState,
          enabledCommands: {
            ...enabledPopupCommandState.enabledCommands,
            "edit.replaceImage": true,
          },
        }}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );

    await user.click(screen.getByLabelText("Replace image..."));

    expect(onExecute).toHaveBeenCalledWith("edit.replaceImage");
  });

  it("gives each link action a labelled row of its own, joined in one group", async () => {
    const onExecute = vi.fn();
    const { rerender, user } = renderWithUser(
      <EditorContextPopup
        request={{ ...POINTER_REQUEST, selectionKind: "caret" }}
        commandState={withEnabledCommands(
          "edit.goToLink",
          "edit.copyLinkDestination",
          "edit.removeLink",
          "edit.chooseLinkFile",
        )}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(controlLabels().slice(0, 6)).toEqual(["Paste", ...LINK_ACTION_LABELS, "Block type"]);

    const rows = LINK_ACTION_LABELS.map((name) => {
      const button = screen.getByRole("button", { name });

      expect(button).toHaveTextContent(name);

      return button.parentElement;
    });

    expect(rows[0]?.nextElementSibling).toBe(rows[1]);
    expect(rows[1]?.nextElementSibling).toBe(rows[2]);

    await user.click(screen.getByRole("button", { name: "Remove link" }));
    expect(onExecute).toHaveBeenCalledWith("edit.removeLink");

    rerender(
      <EditorContextPopup
        request={{ ...POINTER_REQUEST, selectionKind: "caret" }}
        commandState={withEnabledCommands("edit.copyLinkDestination")}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Copy destination" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove link" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose file..." })).not.toBeInTheDocument();
  });

  it("keeps a table's link actions on one row of icon controls", () => {
    render(
      <EditorContextPopup
        request={{ ...POINTER_REQUEST, container: "table", selectionKind: "caret" }}
        commandState={withEnabledCommands(
          "edit.goToLink",
          "edit.copyLinkDestination",
          "edit.removeLink",
          "edit.chooseLinkFile",
        )}
        onClose={vi.fn()}
        onExecute={vi.fn()}
        onReturnFocus={vi.fn()}
      />,
    );

    const buttons = LINK_ACTION_LABELS.map((name) => screen.getByRole("button", { name }));

    expect(buttons.map((button) => button.textContent)).toEqual(LINK_ACTION_LABELS.map(() => ""));
    expect(new Set(buttons.map((button) => button.parentElement)).size).toBe(1);
  });

  it("disables commands while editor command state is inactive", async () => {
    const onExecute = vi.fn();

    const { user } = renderWithUser(
      <EditorContextPopup
        request={POINTER_REQUEST}
        commandState={createEditorCommandState({
          enabledCommandIds: ["edit.copy"],
        })}
        onClose={vi.fn()}
        onExecute={onExecute}
        onReturnFocus={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Copy")).toBeDisabled();
    await user.click(screen.getByLabelText("Copy"));

    expect(onExecute).not.toHaveBeenCalled();
  });

  describe("focus ownership", () => {
    it("moves focus into the popup when the keyboard opened it", async () => {
      render(
        <EditorContextPopup
          request={KEYBOARD_REQUEST}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });
    });

    it("skips a leading unavailable command when taking focus", async () => {
      render(
        <EditorContextPopup
          request={KEYBOARD_REQUEST}
          commandState={{
            ...enabledPopupCommandState,
            enabledCommands: { ...enabledPopupCommandState.enabledCommands, "edit.cut": false },
          }}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByLabelText("Copy")).toHaveFocus();
      });
    });

    it("leaves focus in the editor when a pointer opened it", async () => {
      render(
        <EditorContextPopup
          request={POINTER_REQUEST}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByTestId("editor-context-popup")).toBeInTheDocument();
      });
      expect(screen.getByLabelText("Cut")).not.toHaveFocus();
    });

    it("takes focus when the keyboard reopens a popup a pointer had opened", async () => {
      const { rerender } = render(
        <EditorContextPopup
          request={POINTER_REQUEST}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />,
      );

      expect(screen.getByLabelText("Cut")).not.toHaveFocus();

      rerender(
        <EditorContextPopup
          request={KEYBOARD_REQUEST}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });
    });

    it("returns focus to the editor when it closes while holding focus", async () => {
      const onReturnFocus = vi.fn();
      const { rerender } = render(
        <EditorContextPopup
          request={KEYBOARD_REQUEST}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={onReturnFocus}
        />,
      );

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      rerender(
        <EditorContextPopup
          request={null}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={onReturnFocus}
        />,
      );

      await waitFor(() => {
        expect(onReturnFocus).toHaveBeenCalledTimes(1);
      });
      expect(document.body).toHaveFocus();
    });

    it("leaves focus where a click outside put it", async () => {
      const onReturnFocus = vi.fn();
      const { user } = renderWithUser(<ClosingPopupHost onReturnFocus={onReturnFocus} />);

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      const outside = screen.getByRole("button", { name: "Outside" });
      await user.click(outside);

      await waitFor(() => {
        expect(screen.queryByTestId("editor-context-popup")).not.toBeInTheDocument();
      });
      expect(onReturnFocus).not.toHaveBeenCalled();
      expect(outside).toHaveFocus();
    });

    it("returns focus to the editor when Escape closes it from the toolbar", async () => {
      const onReturnFocus = vi.fn();
      const { user } = renderWithUser(<ClosingPopupHost onReturnFocus={onReturnFocus} />);

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      await user.keyboard("{Escape}");

      await waitFor(() => {
        expect(screen.queryByTestId("editor-context-popup")).not.toBeInTheDocument();
      });
      expect(onReturnFocus).toHaveBeenCalledTimes(1);
    });

    it("leaves focus alone when it closes without ever holding it", async () => {
      const onReturnFocus = vi.fn();
      const { rerender } = render(
        <EditorContextPopup
          request={POINTER_REQUEST}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={onReturnFocus}
        />,
      );

      rerender(
        <EditorContextPopup
          request={null}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={onReturnFocus}
        />,
      );

      await waitFor(() => {
        expect(screen.queryByTestId("editor-context-popup")).not.toBeInTheDocument();
      });
      expect(onReturnFocus).not.toHaveBeenCalled();
    });
  });

  describe("toolbar semantics", () => {
    const renderToolbar = (
      request: ContextPopupRequest,
      overrides: Partial<Parameters<typeof EditorContextPopup>[0]> = {},
    ) =>
      renderWithUser(
        <EditorContextPopup
          request={request}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
          {...overrides}
        />,
      );

    it("exposes a labeled toolbar rather than an unnamed dialog", () => {
      renderToolbar(POINTER_REQUEST);

      expect(screen.getByRole("toolbar", { name: "Context actions" })).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.queryByRole("group")).not.toBeInTheDocument();
    });

    it("keeps a context's unavailable command visible but disabled", () => {
      renderToolbar(
        { ...POINTER_REQUEST, selectionKind: "block" },
        { commandState: withEnabledCommands("edit.moveBlockDown") },
      );

      expect(screen.getByLabelText("Move block up")).toBeDisabled();
      expect(screen.getByLabelText("Move block down")).toBeEnabled();
    });

    it("keeps the toolbar to a single roving tab stop", () => {
      renderToolbar(POINTER_REQUEST);

      const controls = screen.getAllByRole("button");

      expect(controls).toHaveLength(9);
      expect(controls.filter((control) => control.getAttribute("tabindex") === "0")).toHaveLength(
        1,
      );
      controls.slice(1).forEach((control) => {
        expect(control).toHaveAttribute("tabindex", "-1");
      });
    });

    it("moves along a row with the horizontal arrows", async () => {
      const { user } = renderToolbar(KEYBOARD_REQUEST);

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      await user.keyboard("{ArrowRight}");
      await waitFor(() => {
        expect(screen.getByLabelText("Copy")).toHaveFocus();
      });

      await user.keyboard("{ArrowLeft}");
      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });
    });

    it("moves between rows with the vertical arrows, keeping the column", async () => {
      const { user } = renderToolbar(KEYBOARD_REQUEST);

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      await user.keyboard("{ArrowRight}{ArrowRight}");
      await waitFor(() => {
        expect(screen.getByLabelText("Paste")).toHaveFocus();
      });

      await user.keyboard("{ArrowDown}");
      expect(screen.getByLabelText("Inline code")).toHaveFocus();

      await user.keyboard("{ArrowUp}");
      expect(screen.getByLabelText("Paste")).toHaveFocus();
    });

    it("clamps to the nearest column when the next row is shorter", async () => {
      const { user } = renderToolbar(KEYBOARD_REQUEST);

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      await user.keyboard("{ArrowRight}{ArrowDown}");
      expect(screen.getByLabelText("Emphasis")).toHaveFocus();

      await user.keyboard("{ArrowDown}");
      expect(screen.getByRole("button", { name: "Block type" })).toHaveFocus();
    });

    it("wraps from the first row back to the last", async () => {
      const { user } = renderToolbar(KEYBOARD_REQUEST);

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      await user.keyboard("{ArrowUp}");
      expect(screen.getByRole("button", { name: "Block type" })).toHaveFocus();

      await user.keyboard("{ArrowUp}");
      expect(screen.getByLabelText("Strong")).toHaveFocus();
    });

    it("walks every row of the caret layout", async () => {
      const { user } = renderToolbar({ ...KEYBOARD_REQUEST, selectionKind: "caret" });

      await waitFor(() => {
        expect(screen.getByLabelText("Paste")).toHaveFocus();
      });

      await user.keyboard("{ArrowUp}");
      expect(screen.getByRole("button", { name: "Insert" })).toHaveFocus();

      await user.keyboard("{ArrowUp}");
      expect(screen.getByRole("button", { name: "Lists & quote" })).toHaveFocus();

      await user.keyboard("{ArrowUp}");
      expect(screen.getByRole("button", { name: "Block type" })).toHaveFocus();

      await user.keyboard("{ArrowUp}");
      expect(screen.getByLabelText("Paste")).toHaveFocus();

      await user.keyboard("{ArrowDown}");
      expect(screen.getByRole("button", { name: "Block type" })).toHaveFocus();
    });

    it("reaches every table command by switching the axis from the keyboard", async () => {
      const { user } = renderToolbar(
        { ...KEYBOARD_REQUEST, container: "table", selectionKind: "caret" },
        {
          commandState: withEnabledCommands(
            "format.table.addRowAbove",
            "format.table.addRowBelow",
            "format.table.moveRowUp",
            "format.table.moveRowDown",
            "format.table.deleteRow",
            "format.table.addColumnBefore",
            "format.table.addColumnAfter",
            "format.table.moveColumnLeft",
            "format.table.moveColumnRight",
            "format.table.columnAlignment.left",
            "format.table.columnAlignment.center",
            "format.table.columnAlignment.right",
            "format.table.deleteColumn",
            "format.table.delete",
          ),
        },
      );

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Row 1" })).toHaveFocus();
      });
      await user.keyboard("{ArrowUp}");
      expect(screen.getByLabelText("Delete table")).toHaveFocus();
      await user.keyboard("{ArrowDown}");

      await user.keyboard("{ArrowDown}");
      expect(screen.getByLabelText("Add row above")).toHaveFocus();

      for (const label of TABLE_ROW_LABELS.slice(1)) {
        await user.keyboard("{ArrowRight}");
        expect(screen.getByLabelText(label)).toHaveFocus();
      }

      await user.keyboard("{ArrowUp}");
      expect(screen.getByRole("button", { name: "Column 1" })).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(screen.getByRole("button", { name: "Column 1" })).toHaveFocus();
      expect(screen.getByRole("button", { name: "Column 1" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      await user.keyboard("{ArrowLeft}{ArrowDown}");
      expect(screen.getByLabelText("Add column before")).toHaveFocus();

      for (const label of TABLE_COLUMN_LABELS.slice(1)) {
        await user.keyboard("{ArrowRight}");
        expect(screen.getByLabelText(label)).toHaveFocus();
      }
    });

    it("moves through an object's row to the selection's own rows", async () => {
      const { user } = renderToolbar(
        { ...KEYBOARD_REQUEST, selectionKind: "block" },
        { commandState: withEnabledCommands("format.codeBlockLanguage", "edit.moveBlockDown") },
      );

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      await user.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}{ArrowDown}");
      expect(screen.getByLabelText("Code block language...")).toHaveFocus();

      await user.keyboard("{ArrowDown}");
      expect(screen.getByLabelText("Move block down")).toHaveFocus();

      await user.keyboard("{ArrowDown}");
      expect(screen.getByRole("button", { name: "Block type" })).toHaveFocus();
    });

    it("steps through the link actions one row at a time", async () => {
      const { user } = renderToolbar(
        { ...KEYBOARD_REQUEST, selectionKind: "caret" },
        {
          commandState: withEnabledCommands(
            "edit.goToLink",
            "edit.copyLinkDestination",
            "edit.removeLink",
            "edit.chooseLinkFile",
          ),
        },
      );

      await waitFor(() => {
        expect(screen.getByLabelText("Paste")).toHaveFocus();
      });

      for (const label of [...LINK_ACTION_LABELS, "Block type"]) {
        await user.keyboard("{ArrowDown}");
        expect(screen.getByRole("button", { name: label })).toHaveFocus();
      }

      await user.keyboard("{ArrowUp}{ArrowUp}");
      expect(screen.getByLabelText("Remove link")).toHaveFocus();
    });

    it("opens a submenu with ArrowDown instead of leaving its row", async () => {
      const { user } = renderToolbar(KEYBOARD_REQUEST);

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      await user.keyboard("{ArrowUp}{ArrowDown}");

      await waitFor(() => {
        expect(screen.getByRole("menu")).toBeInTheDocument();
      });
      expect(screen.getByRole("menuitem", { name: "Paragraph" })).toBeInTheDocument();
    });

    it("skips a row whose commands are all unavailable", async () => {
      const { user } = renderToolbar(KEYBOARD_REQUEST, {
        commandState: {
          ...enabledPopupCommandState,
          enabledCommands: {
            ...enabledPopupCommandState.enabledCommands,
            "format.strong": false,
            "format.emphasis": false,
            "format.inlineCode": false,
            "insert.link": false,
          },
        },
      });

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      await user.keyboard("{ArrowDown}");
      expect(screen.getByRole("button", { name: "Block type" })).toHaveFocus();
    });

    it("leaves the toolbar to the editor on Tab", async () => {
      const onClose = vi.fn();
      const { user } = renderToolbar(KEYBOARD_REQUEST, { onClose });

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      await user.tab();

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText("Cut")).toHaveFocus();
    });

    it("runs a focused command with Enter", async () => {
      const onExecute = vi.fn();
      const { user } = renderToolbar(KEYBOARD_REQUEST, { onExecute });

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      await user.keyboard("{ArrowRight}{Enter}");

      expect(onExecute).toHaveBeenCalledWith("edit.copy");
    });

    it("runs a submenu command from the keyboard", async () => {
      const onExecute = vi.fn();
      const { user } = renderToolbar(KEYBOARD_REQUEST, { onExecute });

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      await user.keyboard("{ArrowUp}{Enter}");
      await waitFor(() => {
        expect(screen.getByRole("menuitem", { name: "Paragraph" })).toHaveFocus();
      });

      await user.keyboard("{Enter}");

      expect(onExecute).toHaveBeenCalledWith("format.paragraph");
    });

    it("closes on Escape from inside the toolbar", async () => {
      const onClose = vi.fn();
      const { user } = renderToolbar(KEYBOARD_REQUEST, { onClose });

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      await user.keyboard("{Escape}");

      expect(onClose).toHaveBeenCalled();
    });

    it("closes only the submenu when Escape comes from inside it", async () => {
      const { user } = renderWithUser(<ClosingPopupHost />);
      const trigger = screen.getByRole("button", { name: "Block type" });

      await user.click(trigger);
      await waitFor(() => {
        expect(screen.getByRole("menu")).toBeInTheDocument();
      });

      await user.keyboard("{Escape}");

      await waitFor(() => {
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      });
      expect(screen.getByTestId("editor-context-popup")).toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });
  });

  describe("anchor mode", () => {
    const renderWithSpiedAnchor = (
      source: ContextPopupRequest["source"],
      measure: () => DOMRect = () => createAnchorRect(),
    ) => {
      const getRect = vi.fn((_mode: ContextPopupAnchorMode) => measure());
      const request: ContextPopupRequest = {
        anchor: { contextElement: document.body, getRect },
        container: null,
        selectionKind: "text",
        source,
      };
      const view = render(
        <EditorContextPopup
          request={request}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />,
      );

      return { getRect, request, view };
    };

    const modesUsed = (getRect: Mock<(mode: ContextPopupAnchorMode) => DOMRect>) =>
      new Set(getRect.mock.calls.map(([mode]) => mode));

    it("follows the selection out of view for a popup focus is not in", async () => {
      const { getRect } = renderWithSpiedAnchor("pointer");

      await waitFor(() => {
        expect(getRect).toHaveBeenCalled();
      });
      expect(modesUsed(getRect)).toEqual(new Set(["live"]));
    });

    it("pins a keyboard popup from the moment it opens", async () => {
      const { getRect } = renderWithSpiedAnchor("keyboard");

      await waitFor(() => {
        expect(getRect).toHaveBeenCalled();
      });
      expect(modesUsed(getRect)).toEqual(new Set(["pinned"]));
    });

    it("moves onto the selection when a fresh request measures it elsewhere", async () => {
      const openedAt = 60;
      const movedTo = 400;
      let rect = createAnchorRect(openedAt);
      const request: ContextPopupRequest = {
        anchor: { contextElement: document.body, getRect: () => rect },
        container: null,
        selectionKind: "text",
        source: "pointer",
      };
      const renderPopup = () => (
        <EditorContextPopup
          request={{ ...request }}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />
      );
      const view = render(renderPopup());

      await waitFor(() => {
        expect(wrapperTranslateY()).toEqual(expect.any(Number));
      });

      const placedAt = wrapperTranslateY();

      rect = createAnchorRect(movedTo);
      view.rerender(renderPopup());
      expectRepositioning(true);

      await waitFor(() => {
        expect(wrapperTranslateY()).toBe(placedAt + movedTo - openedAt);
      });
    });

    it("holds one rect for as long as focus stays inside the popup", async () => {
      let rect = createAnchorRect(60);
      const { getRect, request, view } = renderWithSpiedAnchor("keyboard", () => rect);

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });

      const placedAt = wrapperTranslateY();

      rect = createAnchorRect(400);

      // A fresh request would otherwise re-measure; a popup being worked in must not move.
      view.rerender(
        <EditorContextPopup
          request={{ ...request, source: "pointer" }}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />,
      );
      await flushPlacement();

      expect(modesUsed(getRect)).toEqual(new Set(["pinned"]));
      expect(getRect).toHaveBeenCalledTimes(1);
      expect(wrapperTranslateY()).toBe(placedAt);
      expectRepositioning(false);
    });
  });

  describe("visibility", () => {
    it("hides while none of the selection is visible and returns when it scrolls back", async () => {
      let rect = createAnchorRect(-5000);
      const onClose = vi.fn();

      render(
        <EditorContextPopup
          request={{
            anchor: { contextElement: document.body, getRect: () => rect },
            container: null,
            selectionKind: "text",
            source: "pointer",
          }}
          commandState={enabledPopupCommandState}
          onClose={onClose}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(positioner()).toHaveAttribute("data-anchor-hidden");
      });
      expect(screen.getByTestId("editor-context-popup")).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();

      rect = createAnchorRect();
      dispatchDOMEvent(window, "resize");

      await waitFor(() => {
        expect(positioner()).not.toHaveAttribute("data-anchor-hidden");
      });
    });

    it("keeps a popup holding focus visible when its selection leaves the viewport", async () => {
      render(
        <EditorContextPopup
          request={{
            anchor: {
              contextElement: document.body,
              // Mirrors the resolver: a pinned anchor stays inside the viewport, a live one
              // follows the selection out of it.
              getRect: (mode) => createAnchorRect(mode === "pinned" ? 0 : -5000),
            },
            container: null,
            selectionKind: "text",
            source: "keyboard",
          }}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });
      expect(positioner()).not.toHaveAttribute("data-anchor-hidden");
    });
  });

  describe("scroll", () => {
    it("cancels selection easing before a scroll is positioned", async () => {
      const request: ContextPopupRequest = {
        anchor: ANCHOR,
        container: null,
        selectionKind: "text",
        source: "pointer",
      };
      const renderPopup = () => (
        <EditorContextPopup
          request={{ ...request }}
          commandState={enabledPopupCommandState}
          onClose={vi.fn()}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />
      );
      const view = render(renderPopup());

      await waitFor(() => {
        expect(wrapperTranslateY()).toEqual(expect.any(Number));
      });

      view.rerender(renderPopup());
      expectRepositioning(true);

      dispatchDOMEvent(document, "scroll");

      expectRepositioning(false);
    });

    it("stays open on a scroll while focus is still in the editor", () => {
      const onClose = vi.fn();

      render(
        <EditorContextPopup
          request={POINTER_REQUEST}
          commandState={enabledPopupCommandState}
          onClose={onClose}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />,
      );

      dispatchDOMEvent(document, "scroll");

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByTestId("editor-context-popup")).toBeInTheDocument();
    });

    it("stays open on a scroll while focus is inside it", async () => {
      const onClose = vi.fn();

      render(
        <EditorContextPopup
          request={KEYBOARD_REQUEST}
          commandState={enabledPopupCommandState}
          onClose={onClose}
          onExecute={vi.fn()}
          onReturnFocus={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByLabelText("Cut")).toHaveFocus();
      });
      dispatchDOMEvent(document, "scroll");

      expect(onClose).not.toHaveBeenCalled();
    });
  });
});
