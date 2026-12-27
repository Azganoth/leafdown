import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
} from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";

import type { EditorCommandId } from "../commands";
import { getInlineFormattingState } from "../commands/formatting/inline";
import {
  canMeasureSelection,
  createContextPopupAnchor,
  type ContextPopupAnchor,
} from "../utils/contextPopupAnchor";
import {
  getSelectedTableAxis,
  getSelectedTableRect,
  getTablePosition,
  setTableAxisSelection,
  type TableAxis,
  type TableAxisRange,
} from "../utils/tables";
import { getBlockMarqueePreview, leafdownBlockSelectionPluginKey } from "./blockMarqueeState";
import { isStructuralBlockSelection } from "./blockSelectionKeyboard";
import { SOURCE_PROJECTION_ENTRY_SUPPRESSION_META } from "./sourceProjection";
import { TABLE_DRAGGING_ATTRIBUTE, TABLE_GRIP_SELECTOR } from "./tableControls";

export const leafdownContextPopupPluginKey = new PluginKey("leafdownContextPopup");

const POPUP_ADJUSTMENTS = new Set<EditorCommandId>([
  "format.strong",
  "format.emphasis",
  "format.inlineCode",
  "format.paragraph",
  "format.heading1",
  "format.heading2",
  "format.heading3",
  "format.heading4",
  "format.heading5",
  "format.heading6",
  "format.blockquote",
  "format.orderedList",
  "format.unorderedList",
  "format.taskList",
  "format.table.columnAlignment.default",
  "format.table.columnAlignment.left",
  "format.table.columnAlignment.center",
  "format.table.columnAlignment.right",
]);

const POPUP_MOVES = new Set<EditorCommandId>([
  "format.table.moveRowUp",
  "format.table.moveRowDown",
  "format.table.moveColumnLeft",
  "format.table.moveColumnRight",
  "edit.moveBlockUp",
  "edit.moveBlockDown",
]);

export const isContextPopupMove = (id: EditorCommandId) => POPUP_MOVES.has(id);
export const isContextPopupAdjustment = (id: EditorCommandId) =>
  POPUP_ADJUSTMENTS.has(id) || isContextPopupMove(id);

export type ContextPopupSource = "keyboard" | "pointer";

export type ContextPopupSelectionKind = "block" | "caret" | "text";

export type ContextPopupContainer = "code" | "table";

export interface ContextPopupTable {
  axis: TableAxis;
  row: TableAxisRange;
  column: TableAxisRange;
  rowCount: number;
  columnCount: number;
  selectAxis: (axis: TableAxis) => void;
}

export interface ContextPopupRequest {
  anchor: ContextPopupAnchor;
  inlineFormatting?: Partial<Record<EditorCommandId, boolean>>;
  container: ContextPopupContainer | null;
  selectionKind: ContextPopupSelectionKind;
  source: ContextPopupSource;
  table?: ContextPopupTable;
}

export interface LeafdownContextPopupPluginOptions {
  isAdjusting?: () => boolean;
  isOpen?: () => boolean;
  onClose?: () => void;
  onRequest?: (request: ContextPopupRequest) => void;
}

const closePopup = ({ isOpen, onClose }: LeafdownContextPopupPluginOptions) => {
  if (!isOpen?.()) {
    return false;
  }

  onClose?.();

  return true;
};

const isEditablePopupTarget = (event: MouseEvent) =>
  event.target instanceof HTMLElement && event.target.closest("input, textarea, select") !== null;

const isContextMenuKey = (event: KeyboardEvent) =>
  event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);

const targetTableCell = (view: EditorView, event: MouseEvent) => {
  const cell = event.target instanceof Element ? event.target.closest("th, td") : null;
  if (!cell || !view.dom.contains(cell)) return;

  const { doc, selection, tr } = view.state;
  const start = view.posAtDOM(cell, 0);
  const end = view.posAtDOM(cell, cell.childNodes.length);
  const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
  // A click in cell padding can resolve to a neighboring cell or the table itself.
  const pos = hit && hit.pos > start && hit.pos < end ? hit.pos : start + 1;
  if (
    !selection.empty &&
    selection.ranges.some(({ $from, $to }) => pos >= $from.pos && pos <= $to.pos)
  )
    return;

  const caret = TextSelection.near(doc.resolve(pos));
  if (!caret.eq(selection)) view.dispatch(tr.setSelection(caret));
};

const getSelectionKind = (state: EditorState): ContextPopupSelectionKind => {
  if (isStructuralBlockSelection(state)) {
    return "block";
  }

  return state.selection.empty ? "caret" : "text";
};

const getContainer = ({ selection }: EditorState): ContextPopupContainer | null => {
  const { $from, to } = selection;

  for (let depth = $from.sharedDepth(to); depth > 0; depth -= 1) {
    const { spec } = $from.node(depth).type;

    if (spec.code) {
      return "code";
    }

    if (spec.tableRole === "table") {
      return "table";
    }
  }

  return null;
};

export const createLeafdownContextPopupPlugin = (options: LeafdownContextPopupPluginOptions = {}) =>
  $prose(() => {
    // Held so that refreshing an open popup's anchor cannot downgrade it to a pointer open.
    let openSource: ContextPopupSource = "pointer";
    // The anchor measures the live selection, so one per editor serves every request.
    let anchor: ContextPopupAnchor | null = null;
    // `Escape` leaves the selection standing, so without this the next keystroke that extends it
    // would reopen what was just dismissed.
    let dismissed = false;
    // The pointer path opens on release, so the selection a drag builds must not open the popup.
    let pointerSelecting = false;
    let touchSelection = false;
    let suppressPointerRelease = false;
    let pressedTableAxis: TableAxis | null = null;
    let tableScope:
      | (Omit<ContextPopupTable, "selectAxis"> & {
          table: EditorState["doc"];
          position: number;
          selection: EditorState["selection"];
        })
      | null = null;

    const readTable = (view: EditorView): ContextPopupTable | undefined => {
      const rect = getSelectedTableRect(view.state);

      if (!rect) return undefined;

      const position = getTablePosition(rect);
      if (options.isAdjusting?.() && tableScope && tableScope.position === position) {
        const { axis } = tableScope;
        tableScope = {
          ...tableScope,
          [axis]:
            axis === "row"
              ? { from: rect.top, to: rect.bottom }
              : { from: rect.left, to: rect.right },
          selection: view.state.selection,
          table: rect.table,
        };
      }
      if (
        !tableScope ||
        tableScope.table !== rect.table ||
        tableScope.position !== position ||
        !tableScope.selection.eq(view.state.selection)
      ) {
        tableScope = {
          axis:
            pressedTableAxis ??
            (getSelectedTableAxis(view.state, position, "column") &&
            !getSelectedTableAxis(view.state, position, "row")
              ? "column"
              : "row"),
          row: { from: rect.top, to: rect.bottom },
          column: { from: rect.left, to: rect.right },
          rowCount: rect.map.height,
          columnCount: rect.map.width,
          position,
          selection: view.state.selection,
          table: rect.table,
        };
      }

      if (pressedTableAxis) tableScope = { ...tableScope, axis: pressedTableAxis };
      pressedTableAxis = null;
      const scope = tableScope;
      return {
        axis: scope.axis,
        row: scope.row,
        column: scope.column,
        rowCount: scope.rowCount,
        columnCount: scope.columnCount,
        selectAxis: (axis) => {
          if (view.isDestroyed) return;
          const current = getSelectedTableRect(view.state);
          if (
            !current ||
            current.table !== scope.table ||
            getTablePosition(current) !== position ||
            !scope.selection.eq(view.state.selection)
          )
            return;

          const range = scope[axis];
          const tr = view.state.tr;
          setTableAxisSelection(
            tr,
            current.tableStart,
            current.table,
            axis,
            range.from,
            range.to - 1,
          );
          const changed = !tr.selection.eq(view.state.selection);
          tableScope = { ...scope, axis, selection: tr.selection };
          view.dispatch(tr);
          if (!changed) requestSelectionPopup(view, openSource);
        },
      };
    };

    const requestSelectionPopup = (view: EditorView, source: ContextPopupSource) => {
      if (getBlockMarqueePreview(view.state)) return false;
      if (
        view.state.selection instanceof NodeSelection &&
        view.state.selection.node.type.name === "drawing_frame"
      )
        return false;
      if (!canMeasureSelection(view)) {
        return false;
      }

      anchor ??= createContextPopupAnchor(view);
      openSource = source;
      dismissed = false;
      const container = getContainer(view.state);
      const selectionKind = getSelectionKind(view.state);
      if (container !== "table") tableScope = null;
      options.onRequest?.({
        anchor,
        container,
        selectionKind,
        ...(selectionKind === "text" && container !== "code"
          ? { inlineFormatting: getInlineFormattingState(view.state) }
          : {}),
        source,
        ...(container === "table" ? { table: readTable(view) } : {}),
      });

      return true;
    };

    const syncPopupToSelection = (view: EditorView, previousState: EditorView["state"]) => {
      if (getBlockMarqueePreview(view.state)) {
        pointerSelecting = false;
        dismissed = true;
        closePopup(options);
        return;
      }
      if (getBlockMarqueePreview(previousState)) {
        if (leafdownBlockSelectionPluginKey.getState(view.state) === "released") {
          touchSelection = false;
          requestSelectionPopup(view, "pointer");
        }
        return;
      }

      const selectionChanged = !view.state.selection.eq(previousState.selection);
      const documentChanged = view.state.doc !== previousState.doc;

      if (!selectionChanged && !documentChanged) {
        return;
      }

      if (view.state.selection.empty && !options.isAdjusting?.()) {
        // The only release: an extension never collapses, and `Select all` has no gesture whose
        // end could serve instead.
        dismissed = false;

        if (options.isOpen?.()) {
          options.onClose?.();
        }

        return;
      }

      if (options.isOpen?.()) {
        if (!requestSelectionPopup(view, openSource)) {
          options.onClose?.();
        }

        return;
      }

      // A keyboard request would move focus into the popup and end the gesture that opened it,
      // so this stays a pointer one. An edit that leaves a selection standing is not one made.
      if (!documentChanged && !dismissed && !pointerSelecting && !touchSelection) {
        requestSelectionPopup(view, "pointer");
      }
    };

    const handleRootMouseDown = (event: Event) => {
      if (
        event instanceof MouseEvent &&
        event.button === 0 &&
        event.target instanceof Element &&
        event.target.closest(`[data-leafdown-block-handle], ${TABLE_GRIP_SELECTOR}`)
      ) {
        pointerSelecting = true;
        suppressPointerRelease = false;
        const axis = event.target.closest(TABLE_GRIP_SELECTOR)?.getAttribute("data-axis");
        pressedTableAxis = axis === "row" || axis === "column" ? axis : null;
      }
    };

    const handleRootDragStart = (event: Event) => {
      if (event.target instanceof Element && event.target.closest("[data-leafdown-block-handle]")) {
        suppressPointerRelease = true;
      }
    };

    const handleRootDragEnd = () => {
      pointerSelecting = false;
      dismissed = true;
    };

    return new Plugin({
      key: leafdownContextPopupPluginKey,
      filterTransaction: (tr) => {
        // Projecting delimiters between adjustments remaps the selection held by earlier undo steps.
        if (options.isAdjusting?.()) {
          tr.setMeta(SOURCE_PROJECTION_ENTRY_SUPPRESSION_META, true);
        }
        return true;
      },
      view: (editorView) => {
        const handleRootMouseUp = (event: Event) => {
          if (!(event instanceof MouseEvent) || event.button !== 0 || !pointerSelecting) {
            return;
          }

          const controlDragging =
            editorView.dom.hasAttribute("data-leafdown-block-dragging") ||
            editorView.dom.hasAttribute(TABLE_DRAGGING_ATTRIBUTE);
          window.requestAnimationFrame(() => {
            pointerSelecting = false;
            const suppressPopup = suppressPointerRelease;
            suppressPointerRelease = false;

            if (editorView.isDestroyed) {
              return;
            }

            if (suppressPopup || controlDragging || touchSelection) {
              dismissed = true;
              return;
            }

            if (editorView.state.selection.empty) {
              closePopup(options);
              return;
            }

            if (!requestSelectionPopup(editorView, "pointer")) {
              options.onClose?.();
            }
          });
        };

        const root = editorView.root;
        root.addEventListener("mousedown", handleRootMouseDown, true);
        root.addEventListener("mouseup", handleRootMouseUp);
        root.addEventListener("dragstart", handleRootDragStart);
        root.addEventListener("dragend", handleRootDragEnd);

        return {
          update: (view, previousState) => {
            syncPopupToSelection(view, previousState);
          },
          destroy: () => {
            root.removeEventListener("mousedown", handleRootMouseDown, true);
            root.removeEventListener("mouseup", handleRootMouseUp);
            root.removeEventListener("dragstart", handleRootDragStart);
            root.removeEventListener("dragend", handleRootDragEnd);
          },
        };
      },
      props: {
        handleDOMEvents: {
          pointerdown: (_view, event) => {
            touchSelection = event.pointerType === "touch";
            if (touchSelection) closePopup(options);
            return false;
          },
          contextmenu: (view, event) => {
            if (touchSelection || !(event instanceof MouseEvent) || isEditablePopupTarget(event)) {
              return false;
            }

            event.preventDefault();
            targetTableCell(view, event);
            view.focus();

            if (!requestSelectionPopup(view, "pointer")) {
              options.onClose?.();
            }

            return true;
          },
          mousedown: (_view, event) => {
            if (event instanceof MouseEvent && event.button === 0) {
              pointerSelecting = true;
              suppressPointerRelease = false;
            }

            return false;
          },
        },
        handleKeyDown: (view, event) => {
          if (!event.isComposing && event.key !== "Unidentified") touchSelection = false;
          // A keystroke means the drag is over, including one whose release the page never
          // received at all.
          pointerSelecting = false;

          if (isContextMenuKey(event)) {
            // Also suppresses the contextmenu event the key would produce, which would reopen
            // this popup through the pointer path.
            event.preventDefault();

            if (!requestSelectionPopup(view, "keyboard")) {
              options.onClose?.();
            }

            return true;
          }

          if (event.key !== "Escape") {
            return false;
          }

          if (!closePopup(options)) {
            return false;
          }

          dismissed = true;
          suppressPointerRelease = true;
          event.preventDefault();

          return true;
        },
        handleTextInput: () => {
          closePopup(options);

          return false;
        },
      },
    });
  });
