// These match the `--outline-*` lengths and the panel's padding in `heading-outline.css`.
export const OUTLINE_ROW_HEIGHT = 32;
export const OUTLINE_HEADER_HEIGHT = 36;
const PANEL_INSET = 9;
const EDGE_MARGIN = 12;

export interface OutlinePanelLayout {
  top: number;
  scrollTop: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

const measure = (index: number, count: number, height: number) => {
  const contentHeight = 2 * PANEL_INSET + OUTLINE_HEADER_HEIGHT + count * OUTLINE_ROW_HEIGHT;
  return {
    contentHeight,
    panelHeight: Math.min(contentHeight, height - 2 * EDGE_MARGIN),
    rowCenter: PANEL_INSET + OUTLINE_HEADER_HEIGHT + (index + 0.5) * OUTLINE_ROW_HEIGHT,
  };
};

// Keeps the open panel's top where it is, moving it only as far as it must to stay on the
// surface, and scrolls the row at `index` to the middle of a list too long to fit.
export const getAnchoredOutlinePanelLayout = (
  top: number,
  index: number,
  count: number,
  height: number,
): OutlinePanelLayout => {
  const { contentHeight, panelHeight, rowCenter } = measure(index, count, height);
  return {
    top: clamp(top, EDGE_MARGIN, Math.max(EDGE_MARGIN, height - EDGE_MARGIN - panelHeight)),
    scrollTop: clamp(rowCenter - panelHeight / 2, 0, Math.max(0, contentHeight - panelHeight)),
  };
};

// Places the open panel and its scroll so the row at `index` sits level with the pointer, as far
// as the panel can move inside a surface of the given height.
export const getOutlinePanelLayout = (
  index: number,
  count: number,
  pointerY: number,
  height: number,
): OutlinePanelLayout => {
  const { contentHeight, panelHeight, rowCenter } = measure(index, count, height);
  const unclampedTop = pointerY - rowCenter;
  const top = clamp(
    unclampedTop,
    EDGE_MARGIN,
    Math.max(EDGE_MARGIN, height - EDGE_MARGIN - panelHeight),
  );
  return {
    top,
    scrollTop: clamp(top - unclampedTop, 0, Math.max(0, contentHeight - panelHeight)),
  };
};
