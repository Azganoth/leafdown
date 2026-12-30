import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";

import { localizer, t } from "@/lib/i18n";
import type { Disposable } from "@/lib/lifecycle";

import {
  canMoveTableColumnsTo,
  canMoveTableRowsTo,
  insertTableColumnAt,
  insertTableRowAt,
  moveTableColumnsTo,
  moveTableRowsTo,
} from "../commands/formatting/tables";
import {
  cancelSurfaceUpdate,
  type EditorSurface,
  isEditorHidden,
  measureEditorSurface,
  scheduleSurfaceUpdate,
  getEditorSurfaceElementAt,
  isEditorSurfaceElement,
  markEditorOverlay,
} from "../utils/editorSurface";
import { bindOverlayScroll } from "../utils/scrollingAncestor";
import {
  getSelectedTableAxis,
  setTableAxisSelection,
  type TableAxis,
  type TableAxisRange,
} from "../utils/tables";
import { getBlockMarqueePreview } from "./blockMarqueeState";
import { finalizeSourceProjection } from "./sourceProjection";

export const leafdownTableControlsPluginKey = new PluginKey("leafdownTableControls");

export const TABLE_GRIP_SELECTOR = "[data-leafdown-table-grip]";
export const TABLE_DRAGGING_ATTRIBUTE = "data-leafdown-table-dragging";

const TABLE_DRAG_THRESHOLD = 5;
const GRIP_HALF_WIDTH = 10;
const COLUMN_GRIP_HALF_LENGTH = 26;
const INSERT_DISTANCE = 9;
const INSERT_RADIUS = 11;
const INSERT_SETTLE_MS = 110;
// Lets a control centered on the table's last border survive rounding against the scroll edge.
const VISIBLE_EDGE_TOLERANCE = 1;
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

interface HoveredCell {
  table: HTMLTableElement;
  row: number;
  col: number;
}

interface TableGeometry {
  table: DOMRect;
  rows: DOMRect[];
  columns: DOMRect[];
  visibleLeft: number;
  visibleRight: number;
  rowControlsX: number;
  columnControlsY: number;
}

interface Point {
  x: number;
  y: number;
}

interface Insertion extends Point {
  axis: TableAxis;
  boundary: number;
  movedAt: number;
}

interface GripPress {
  axis: TableAxis;
  table: HTMLTableElement;
  range: TableAxisRange;
  collapseTo: number | null;
  x: number;
  y: number;
}

const getRowElements = (table: HTMLTableElement) =>
  Array.from(table.querySelector("tbody")?.children ?? []).filter(
    (element): element is HTMLTableRowElement => element.tagName === "TR",
  );

const getCellElements = (row: Element) =>
  Array.from(row.children).filter(
    (element): element is HTMLTableCellElement =>
      element.tagName === "TH" || element.tagName === "TD",
  );

const getRowBoundaryY = ({ rows }: TableGeometry, boundary: number) =>
  boundary < rows.length ? rows[boundary].top : rows[rows.length - 1].bottom;

const getColumnBoundaryX = ({ columns }: TableGeometry, boundary: number) =>
  boundary < columns.length ? columns[boundary].left : columns[columns.length - 1].right;

const findNearestBoundary = (
  first: number,
  last: number,
  distance: (boundary: number) => number,
) => {
  let nearest: number | null = null;
  let nearestDistance = Infinity;

  for (let boundary = first; boundary <= last; boundary += 1) {
    const boundaryDistance = distance(boundary);

    if (boundaryDistance < nearestDistance) {
      nearest = boundary;
      nearestDistance = boundaryDistance;
    }
  }

  return nearest;
};

const createIcon = (doc: Document, draw: (svg: SVGSVGElement) => void) => {
  const svg = doc.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  draw(svg);
  return svg;
};

const drawPlus = (svg: SVGSVGElement) => {
  const path = svg.ownerDocument.createElementNS(SVG_NAMESPACE, "path");
  path.setAttribute("d", "M12 5v14m-7-7h14");
  svg.append(path);
};

const createControl = (doc: Document, className: string, axis: TableAxis) => {
  const control = doc.createElement("button");
  control.className = className;
  control.type = "button";
  control.tabIndex = -1;
  control.hidden = true;
  control.dataset.axis = axis;
  return control;
};

const getOverlayOwner = (view: EditorView) =>
  view.dom.closest('[data-slot="dialog-content"]') ??
  (view.root.nodeType === Node.DOCUMENT_NODE ? (view.root as Document).body : view.root);

const getTablePos = (view: EditorView, table: HTMLTableElement) => {
  const cell = table.querySelector("th, td");

  if (!cell || !view.dom.contains(cell)) {
    return null;
  }

  const $pos = view.state.doc.resolve(view.posAtDOM(cell, 0));

  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).type.spec.tableRole === "table") {
      return $pos.before(depth);
    }
  }

  return null;
};

const getCellCoordinates = (cell: HTMLTableCellElement, table: HTMLTableElement) => {
  const row = cell.parentElement;
  const rowIndex = row ? getRowElements(table).indexOf(row as HTMLTableRowElement) : -1;
  const colIndex = row ? getCellElements(row).indexOf(cell) : -1;

  return rowIndex < 0 || colIndex < 0 ? null : { row: rowIndex, col: colIndex };
};

class TableControlsView {
  private readonly layer: HTMLDivElement;
  private readonly rowGrip: HTMLButtonElement;
  private readonly columnGrip: HTMLButtonElement;
  private readonly rowInsert: HTMLButtonElement;
  private readonly columnInsert: HTMLButtonElement;
  private readonly indicator: HTMLDivElement;
  private readonly unbindScroll: () => void;
  private readonly localizationChange: Disposable;
  private readonly resizeObserver: ResizeObserver | null;
  private hovered: HoveredCell | null = null;
  private insertion: Insertion | null = null;
  private press: GripPress | null = null;
  private dragging = false;
  private dropBoundary: number | null = null;
  private pointer: Point | null = null;
  private surface: DOMRect | null = null;

  constructor(private view: EditorView) {
    const doc = view.dom.ownerDocument;
    this.layer = doc.createElement("div");
    this.layer.className = "leafdown-table-controls-layer";
    markEditorOverlay(view, this.layer);
    this.unbindScroll = bindOverlayScroll(this.layer, view.dom);

    this.indicator = doc.createElement("div");
    this.indicator.className = "leafdown-table-indicator";
    this.indicator.hidden = true;

    this.rowGrip = createControl(doc, "leafdown-table-grip", "row");
    this.columnGrip = createControl(doc, "leafdown-table-grip", "column");
    this.rowInsert = createControl(doc, "leafdown-table-insert-button", "row");
    this.columnInsert = createControl(doc, "leafdown-table-insert-button", "column");

    for (const grip of [this.rowGrip, this.columnGrip]) {
      grip.dataset.leafdownTableGrip = "";
      grip.addEventListener("mousedown", this.handleGripMouseDown);
      grip.addEventListener("mouseup", this.handleGripMouseUp);
    }

    for (const button of [this.rowInsert, this.columnInsert]) {
      button.dataset.leafdownTableInsert = "";
      button.append(createIcon(doc, drawPlus));
      button.addEventListener("mousedown", this.preventMouseDown);
      button.addEventListener("click", this.handleInsertClick);
    }

    this.label();
    this.layer.append(
      this.indicator,
      this.rowInsert,
      this.columnInsert,
      this.rowGrip,
      this.columnGrip,
    );
    getOverlayOwner(view).append(this.layer);

    doc.addEventListener("mousemove", this.handlePointerMove);
    doc.addEventListener("mouseup", this.handleDocumentMouseUp);
    doc.addEventListener("mouseleave", this.handlePointerLeave);
    doc.defaultView?.addEventListener("blur", this.handlePointerLeave);
    doc.defaultView?.addEventListener("resize", this.scheduleRefresh);
    view.root.addEventListener("scroll", this.scheduleRefresh, true);
    this.localizationChange = localizer.onDidChange(this.label);
    this.resizeObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(this.scheduleRefresh);
    this.resizeObserver?.observe(view.dom);
  }

  update(view: EditorView, previousState: EditorView["state"]) {
    this.view = view;

    if (getBlockMarqueePreview(view.state)) {
      this.clear();
      return;
    }
    if (view.state.doc !== previousState.doc || !view.state.selection.eq(previousState.selection)) {
      this.scheduleRefresh();
    }
  }

  destroy() {
    const doc = this.view.dom.ownerDocument;
    this.unbindScroll();
    this.localizationChange.dispose();
    doc.removeEventListener("mousemove", this.handlePointerMove);
    doc.removeEventListener("mouseup", this.handleDocumentMouseUp);
    doc.removeEventListener("mouseleave", this.handlePointerLeave);
    doc.defaultView?.removeEventListener("blur", this.handlePointerLeave);
    doc.defaultView?.removeEventListener("resize", this.scheduleRefresh);
    this.view.root.removeEventListener("scroll", this.scheduleRefresh, true);

    this.resizeObserver?.disconnect();
    cancelSurfaceUpdate(this.view, this.refresh);

    this.endPress();
    this.layer.remove();
  }

  private readonly label = () => {
    this.rowGrip.setAttribute(
      "aria-label",
      t(
        this.hovered?.row === 0
          ? "editor.tableControls.headerGrip"
          : "editor.tableControls.rowGrip",
      ),
    );
    this.columnGrip.setAttribute("aria-label", t("editor.tableControls.columnGrip"));
    this.rowInsert.setAttribute("aria-label", t("editor.tableControls.insertRow"));
    this.columnInsert.setAttribute("aria-label", t("editor.tableControls.insertColumn"));
  };

  private readonly scheduleRefresh = () => {
    if (this.pointer && !this.press) scheduleSurfaceUpdate(this.view, this.refresh);
  };

  private readonly refresh = (surface: EditorSurface | null) => {
    if (this.press || !this.pointer) return;
    if (!surface) return this.handlePointerLeave();
    const { x, y } = this.pointer;
    this.insertion = null;
    this.resolveHover(x, y, null, surface);
  };

  private clear() {
    this.hovered = null;
    this.insertion = null;

    for (const element of [
      this.rowGrip,
      this.columnGrip,
      this.rowInsert,
      this.columnInsert,
      this.indicator,
    ]) {
      element.hidden = true;
    }
  }

  private measureSurface(surface = measureEditorSurface(this.view)) {
    this.surface = surface.rect;

    if (!this.surface) {
      this.layer.style.removeProperty("clip-path");
      return;
    }

    const layer = this.layer.getBoundingClientRect();
    const insets = [
      this.surface.top - layer.top,
      layer.right - this.surface.right,
      layer.bottom - this.surface.bottom,
      this.surface.left - layer.left,
    ];
    this.layer.style.clipPath = `inset(${insets.map((inset) => `${String(Math.max(inset, 0))}px`).join(" ")})`;
  }

  private isInSurface(x: number, y: number) {
    const { surface } = this;
    return (
      !surface ||
      (x >= surface.left && x <= surface.right && y >= surface.top && y <= surface.bottom)
    );
  }

  private measure(table: HTMLTableElement): TableGeometry | null {
    const rowElements = getRowElements(table);
    const headerCells = rowElements[0] ? getCellElements(rowElements[0]) : [];

    if (rowElements.length === 0 || headerCells.length === 0) {
      return null;
    }

    const tableRect = table.getBoundingClientRect();
    const scroller = table.parentElement?.getBoundingClientRect() ?? tableRect;
    const visibleLeft = Math.max(scroller.left, this.surface?.left ?? -Infinity);
    const visibleRight = Math.min(scroller.right, this.surface?.right ?? Infinity);

    return {
      table: tableRect,
      rows: rowElements.map((row) => row.getBoundingClientRect()),
      columns: headerCells.map((cell) => cell.getBoundingClientRect()),
      visibleLeft,
      visibleRight,
      rowControlsX: Math.max(tableRect.left, visibleLeft),
      columnControlsY: Math.min(
        Math.max(tableRect.top, this.surface?.top ?? -Infinity),
        tableRect.bottom,
      ),
    };
  }

  private isColumnVisible(geometry: TableGeometry, x: number) {
    return (
      x >= geometry.visibleLeft - VISIBLE_EDGE_TOLERANCE &&
      x <= geometry.visibleRight + VISIBLE_EDGE_TOLERANCE
    );
  }

  private findRowBoundary(geometry: TableGeometry, y: number) {
    return findNearestBoundary(1, geometry.rows.length, (boundary) =>
      Math.abs(getRowBoundaryY(geometry, boundary) - y),
    );
  }

  private findColumnBoundary(geometry: TableGeometry, x: number) {
    return findNearestBoundary(0, geometry.columns.length, (boundary) => {
      const boundaryX = getColumnBoundaryX(geometry, boundary);
      return this.isColumnVisible(geometry, boundaryX) ? Math.abs(boundaryX - x) : Infinity;
    });
  }

  private resolveHover(x: number, y: number, target: EventTarget | null, surface?: EditorSurface) {
    if (getBlockMarqueePreview(this.view.state)) return this.clear();
    this.measureSurface(surface);
    if (!this.isInSurface(x, y)) return this.clear();
    const hit =
      target instanceof Element ? target : this.view.dom.ownerDocument.elementFromPoint?.(x, y);
    const element = getEditorSurfaceElementAt(this.view, x, y, hit);
    if (!isEditorSurfaceElement(this.view, element)) {
      return this.clear();
    }

    const onControl = !!hit && this.layer.contains(hit);
    let cell = element?.closest<HTMLTableCellElement>("th, td");
    // The outer half of a grip lies beyond its cell. Probe inward so the pointer can
    // enter from the gutter and travel along the edge without crossing the text.
    if (
      !cell &&
      element &&
      this.view.dom.contains(element) &&
      !element.closest("p, pre, h1, h2, h3, h4, h5, h6")
    ) {
      cell =
        getEditorSurfaceElementAt(this.view, x + GRIP_HALF_WIDTH, y)?.closest<HTMLTableCellElement>(
          "th, td",
        ) ??
        getEditorSurfaceElementAt(this.view, x, y + GRIP_HALF_WIDTH)?.closest<HTMLTableCellElement>(
          "th, td",
        );
    }
    const table = cell?.closest("table");
    if (!cell || !table || !this.view.dom.contains(table)) {
      if (onControl && this.hovered?.table.isConnected) return this.render({ x, y });
      return this.clear();
    }

    const coordinates = getCellCoordinates(cell, table);
    if (!coordinates) return this.clear();
    if (this.hovered?.table !== table) this.insertion = null;
    this.hovered = { table, ...coordinates };
    this.render({ x, y });
  }

  private findInsertion(geometry: TableGeometry, { x, y }: Point): Insertion | null {
    const { rowControlsX: left, columnControlsY: top, visibleRight } = geometry;
    const row = this.findRowBoundary(geometry, y);
    const column = this.findColumnBoundary(geometry, x);
    const rowY = row === null ? NaN : getRowBoundaryY(geometry, row);
    const columnX = column === null ? NaN : getColumnBoundaryX(geometry, column);
    const previous = this.insertion;
    const now = performance.now();
    const withinButton = previous && Math.hypot(x - previous.x, y - previous.y) <= INSERT_RADIUS;

    // Leave the left edge to the row grip. The corner inserts before the first column.
    const corner =
      column === 0 &&
      Math.abs(x - columnX) <= INSERT_RADIUS &&
      Math.abs(y - top) <= INSERT_RADIUS &&
      top === geometry.table.top;
    const nearRow =
      x >= left + INSERT_RADIUS &&
      x <= visibleRight - INSERT_RADIUS &&
      Math.abs(rowY - y) <= INSERT_DISTANCE;
    const nearColumn =
      corner || (columnX > left + GRIP_HALF_WIDTH && Math.abs(columnX - x) <= INSERT_DISTANCE);

    if (withinButton && (now - previous.movedAt >= INSERT_SETTLE_MS || (!nearRow && !nearColumn))) {
      return previous;
    }

    // Keep the current direction while crossing an intersection.
    if (
      row !== null &&
      nearRow &&
      (!nearColumn ||
        (previous ? previous.axis === "row" : Math.abs(rowY - y) <= Math.abs(columnX - x)))
    ) {
      return { axis: "row", boundary: row, x, y: rowY, movedAt: now };
    }
    if (column !== null && nearColumn) {
      return {
        axis: "column",
        boundary: column,
        x: columnX,
        y: corner ? top : Math.max(top, Math.min(y, geometry.table.bottom)),
        movedAt: now,
      };
    }
    return null;
  }

  private render(pointer: Point | null) {
    const hovered = this.hovered;
    const geometry = hovered ? this.measure(hovered.table) : null;

    if (!hovered || !geometry) return this.clear();
    const insertion = pointer ? this.findInsertion(geometry, pointer) : null;
    this.insertion = insertion;
    if (insertion) {
      const { axis, x, y } = insertion;
      this.rowGrip.hidden = true;
      this.columnGrip.hidden = true;
      this.place(this.rowInsert, x, y, axis === "row");
      this.place(this.columnInsert, x, y, axis === "column");
      this.placeIndicator(geometry, axis, axis === "row" ? y : x, false);
      return;
    }
    this.rowInsert.hidden = true;
    this.columnInsert.hidden = true;

    const row = geometry.rows.at(hovered.row);
    const column = geometry.columns.at(hovered.col);
    const columnCenter = column ? column.left + column.width / 2 : NaN;
    const tablePos = getTablePos(this.view, hovered.table);
    for (const [axis, grip, index] of [
      ["row", this.rowGrip, hovered.row],
      ["column", this.columnGrip, hovered.col],
    ] as const) {
      const range =
        tablePos === null ? null : getSelectedTableAxis(this.view.state, tablePos, axis);
      const isSelected = range !== null && index >= range.from && index < range.to;
      grip.toggleAttribute("data-selected", isSelected);
      if (axis === "row") {
        grip.toggleAttribute("data-fixed", index === 0 || (isSelected && range.from === 0));
        grip.setAttribute(
          "aria-label",
          t(index === 0 ? "editor.tableControls.headerGrip" : "editor.tableControls.rowGrip"),
        );
      }
    }

    const overRow = pointer && Math.abs(pointer.x - geometry.rowControlsX) <= GRIP_HALF_WIDTH;
    const overColumn =
      pointer &&
      Math.abs(pointer.y - geometry.columnControlsY) <= GRIP_HALF_WIDTH &&
      Math.abs(pointer.x - columnCenter) <= COLUMN_GRIP_HALF_LENGTH;
    if (row) this.rowGrip.style.height = `${String(row.height)}px`;
    this.place(
      this.rowGrip,
      geometry.rowControlsX,
      row ? row.top + row.height / 2 : NaN,
      row !== undefined && !overColumn,
    );
    this.place(
      this.columnGrip,
      columnCenter,
      geometry.columnControlsY,
      column !== undefined && !overRow && this.isColumnVisible(geometry, columnCenter),
    );

    if (this.dragging) return this.renderDropIndicator(geometry);
    this.indicator.hidden = true;
  }

  private place(control: HTMLElement, x: number, y: number, visible: boolean) {
    control.hidden = !visible || !Number.isFinite(x) || !Number.isFinite(y);

    if (!control.hidden) {
      control.style.left = `${String(x)}px`;
      control.style.top = `${String(y)}px`;
    }
  }

  private placeIndicator(geometry: TableGeometry, axis: TableAxis, at: number, drop: boolean) {
    const { style } = this.indicator;
    this.indicator.hidden = false;
    this.indicator.dataset.axis = axis;
    this.indicator.toggleAttribute("data-drop", drop);

    if (axis === "row") {
      const left = Math.max(geometry.table.left, geometry.visibleLeft);
      const right = Math.min(geometry.table.right, geometry.visibleRight);
      style.left = `${String(left)}px`;
      style.top = `${String(at)}px`;
      style.width = `${String(Math.max(right - left, 0))}px`;
      style.removeProperty("height");
    } else {
      style.left = `${String(at)}px`;
      style.top = `${String(geometry.table.top)}px`;
      style.height = `${String(geometry.table.height)}px`;
      style.removeProperty("width");
    }
  }

  private renderDropIndicator(geometry: TableGeometry) {
    const press = this.press;

    if (!press || this.dropBoundary === null) {
      this.indicator.hidden = true;
      return;
    }

    this.placeIndicator(
      geometry,
      press.axis,
      press.axis === "row"
        ? getRowBoundaryY(geometry, this.dropBoundary)
        : getColumnBoundaryX(geometry, this.dropBoundary),
      true,
    );
  }

  private readonly handlePointerMove = (event: MouseEvent) => {
    if (isEditorHidden(this.view)) {
      if (this.pointer || this.press) this.handlePointerLeave();
      return;
    }
    this.pointer = { x: event.clientX, y: event.clientY };

    if (this.press) {
      return this.handleDragMove(event);
    }

    if (event.buttons) {
      if (!this.insertion) this.clear();
      return;
    }
    this.resolveHover(event.clientX, event.clientY, event.target);
  };

  private readonly handlePointerLeave = () => {
    this.pointer = null;
    this.endPress();
    this.clear();
  };

  private readonly preventMouseDown = (event: MouseEvent) => event.preventDefault();

  private runAtTable(table: HTMLTableElement, command: (tablePos: number) => boolean) {
    finalizeSourceProjection(this.view);
    const tablePos = getTablePos(this.view, table);

    return tablePos === null ? false : command(tablePos);
  }

  private readonly handleInsertClick = (event: MouseEvent) => {
    const table = this.hovered?.table;
    const axis = event.currentTarget === this.rowInsert ? "row" : "column";
    if (!table || this.insertion?.axis !== axis) return;
    const { boundary } = this.insertion;
    this.clear();

    this.runAtTable(table, (tablePos) =>
      axis === "row"
        ? insertTableRowAt(this.view, tablePos, boundary)
        : insertTableColumnAt(this.view, tablePos, boundary),
    );
  };

  private readonly handleGripMouseDown = (event: MouseEvent) => {
    const hovered = this.hovered;

    if (event.button !== 0 || !hovered) {
      return;
    }

    event.preventDefault();
    const tablePos = getTablePos(this.view, hovered.table);

    if (tablePos === null) {
      return;
    }

    const axis: TableAxis = event.currentTarget === this.rowGrip ? "row" : "column";
    const index = axis === "row" ? hovered.row : hovered.col;
    const selected = getSelectedTableAxis(this.view.state, tablePos, axis);
    let anchor = index;
    let range: TableAxisRange = { from: index, to: index + 1 };
    let collapseTo: number | null = null;

    if (event.shiftKey && selected) {
      anchor = selected.anchor;
      range = { from: Math.min(anchor, index), to: Math.max(anchor, index) + 1 };
    } else if (selected && selected.from <= index && index < selected.to) {
      range = selected;
      collapseTo = index;
    }

    if (collapseTo === null) {
      const tr = this.view.state.tr;
      const table = this.view.state.doc.nodeAt(tablePos);

      if (!table) {
        return;
      }

      setTableAxisSelection(tr, tablePos + 1, table, axis, anchor, index);
      this.view.dispatch(tr);
    }

    this.view.focus();
    this.press = {
      axis,
      table: hovered.table,
      range,
      collapseTo,
      x: event.clientX,
      y: event.clientY,
    };
  };

  private readonly handleGripMouseUp = (event: MouseEvent) => {
    const press = this.press;

    if (event.button !== 0 || !press || this.dragging || press.collapseTo === null) {
      return;
    }

    const tablePos = getTablePos(this.view, press.table);
    const table = tablePos === null ? null : this.view.state.doc.nodeAt(tablePos);

    if (tablePos === null || !table) {
      return;
    }

    const tr = this.view.state.tr;
    setTableAxisSelection(tr, tablePos + 1, table, press.axis, press.collapseTo, press.collapseTo);
    this.view.dispatch(tr);
  };

  private handleDragMove(event: MouseEvent) {
    const press = this.press;

    if (!press || (event.buttons & 1) === 0) {
      return;
    }

    if (
      !this.dragging &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) >= TABLE_DRAG_THRESHOLD
    ) {
      this.dragging = true;
      this.view.dom.setAttribute(TABLE_DRAGGING_ATTRIBUTE, "");
    }

    if (!this.dragging) {
      return;
    }

    this.measureSurface();
    const geometry = this.measure(press.table);
    const tablePos = getTablePos(this.view, press.table);
    const table = tablePos === null ? null : this.view.state.doc.nodeAt(tablePos);

    if (!geometry || !table) {
      this.dropBoundary = null;
    } else if (press.axis === "row") {
      const boundary = this.findRowBoundary(geometry, event.clientY);
      this.dropBoundary =
        boundary !== null && canMoveTableRowsTo(table, press.range, boundary) ? boundary : null;
    } else {
      const boundary = this.findColumnBoundary(geometry, event.clientX);
      this.dropBoundary =
        boundary !== null && canMoveTableColumnsTo(table, press.range, boundary) ? boundary : null;
    }

    this.render(null);
  }

  private readonly handleDocumentMouseUp = (event: MouseEvent) => {
    const press = this.press;

    if (!press || event.button !== 0) {
      return;
    }

    const boundary = this.dragging ? this.dropBoundary : null;
    this.endPress();

    if (boundary !== null) {
      this.runAtTable(press.table, (tablePos) =>
        press.axis === "row"
          ? moveTableRowsTo(this.view, tablePos, press.range, boundary)
          : moveTableColumnsTo(this.view, tablePos, press.range, boundary),
      );
    }

    this.scheduleRefresh();
  };

  private endPress() {
    this.press = null;
    this.dragging = false;
    this.dropBoundary = null;
    this.indicator.hidden = true;
    this.view.dom.removeAttribute(TABLE_DRAGGING_ATTRIBUTE);
  }
}

export const createLeafdownTableControlsPlugin = () =>
  $prose(
    () =>
      new Plugin({
        key: leafdownTableControlsPluginKey,
        view: (view) => new TableControlsView(view),
      }),
  );
