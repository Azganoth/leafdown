import { containsDestination, type NavigatorEntry } from "./articleNavigatorSelection";

const EDGE_SIZE = 32;
const SCROLL_SPEED = 640;
const MAX_FRAME_MS = 50;

export const scrollNavigator = (viewport: HTMLElement, y: number, elapsed: number) => {
  const { top, bottom, height } = viewport.getBoundingClientRect();
  const edge = Math.min(EDGE_SIZE, height / 2);
  if (!edge) return;
  const direction = Math.max(0, edge - (bottom - y)) - Math.max(0, edge - (y - top));
  if (direction) {
    viewport.scrollTop +=
      ((direction / edge) * SCROLL_SPEED * Math.min(elapsed, MAX_FRAME_MS)) / 1000;
  }
};

export const navigatorDropAt = (
  element: Element,
  viewport: HTMLElement | null,
  root: string,
  entries: NavigatorEntry[],
  y: number,
) => {
  if (!entries.length) return null;
  if (element.closest('[data-slot="card-header"]')) return { parent: root, collapsed: false };
  if (!viewport?.contains(element)) return null;

  const row = element.closest('[role="treeitem"]');
  if (row) {
    const path = row.getAttribute("data-navigator-directory");
    if (!path || containsDestination(entries, path)) return null;
    return { parent: path, collapsed: row.getAttribute("aria-expanded") === "false" };
  }

  // Only the space below the virtual list is a destination. A gap between
  // mounted rows during scrolling must never turn into a drop on the root.
  const tree = viewport.querySelector<HTMLElement>('[role="tree"]');
  if (!tree) return null;
  const padding = parseFloat(getComputedStyle(tree).paddingBottom) || 0;
  const rowsBottom = tree.getBoundingClientRect().bottom - padding;
  return y >= rowsBottom ? { parent: root, collapsed: false } : null;
};
