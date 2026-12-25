import { isSameOrParentPath, PathSet, type PathMap } from "@/lib/path";

import type { ArticleNavigatorEntryKind, ArticleNavigatorRow } from "./articleNavigatorRows";

export interface NavigatorEntry {
  kind: ArticleNavigatorEntryKind;
  path: string;
}

export const containsDestination = (entries: NavigatorEntry[], path: string) =>
  entries.some((entry) => entry.kind === "directory" && isSameOrParentPath(entry.path, path));

export interface NavigatorSelection {
  anchor: string | null;
  paths: PathSet;
  multiple: boolean;
}

export const singleSelection = (path: string | null): NavigatorSelection => ({
  anchor: path,
  paths: new PathSet(path ? [path] : []),
  multiple: false,
});

export const filterSelection = (selection: NavigatorSelection, keep: (path: string) => boolean) => {
  const { anchor, paths } = selection;
  if ((!anchor || keep(anchor)) && [...paths].every(keep)) return selection;
  const visible = new PathSet([...paths].filter(keep));
  return {
    anchor: anchor && keep(anchor) ? anchor : null,
    paths: visible,
    multiple: visible.size > 1,
  };
};

export const toggleSelection = (
  selection: NavigatorSelection,
  path: string,
): NavigatorSelection => {
  const paths = new PathSet(selection.paths);
  if (!paths.delete(path)) paths.add(path);
  return { anchor: path, paths, multiple: paths.size > 0 };
};

export const rangeSelection = (
  selection: NavigatorSelection,
  rows: ArticleNavigatorRow[],
  indexes: PathMap<number>,
  focusedIndex: number,
  index: number,
  additive: boolean,
): NavigatorSelection => {
  const start = (selection.anchor ? indexes.get(selection.anchor) : undefined) ?? focusedIndex;
  const paths = new PathSet(additive ? selection.paths : undefined);
  for (let i = Math.min(start, index); i <= Math.max(start, index); i++) {
    if (rows[i].kind !== "draft") paths.add(rows[i].path);
  }
  return { anchor: rows[start].path, paths, multiple: true };
};

export const getLinkTargets = (
  rows: ArticleNavigatorRow[],
  selection: NavigatorSelection,
  source: string,
) => {
  const remaining = new PathSet(selection.paths.has(source) ? selection.paths : [source]);
  const targets: NavigatorEntry[] = [];
  for (const row of rows) {
    if (row.kind !== "draft" && remaining.delete(row.path)) {
      targets.push({ kind: row.kind === "directory" ? "directory" : "file", path: row.path });
    }
  }
  return targets;
};

// The flattened tree is in preorder. A selected folder covers every deeper row until its next sibling.
export const getEntryTargets = (rows: ArticleNavigatorRow[], paths: PathSet): NavigatorEntry[] => {
  const targets: NavigatorEntry[] = [];
  let coveredDepth = Infinity;
  for (const row of rows) {
    if (row.depth > coveredDepth) continue;
    coveredDepth = Infinity;
    if (!paths.has(row.path) || row.kind === "draft") continue;
    if (row.kind === "unsupportedFile" && row.restriction === "possibleDrawing") return [];
    targets.push({ kind: row.kind === "directory" ? "directory" : "file", path: row.path });
    if (row.kind === "directory") coveredDepth = row.depth;
  }
  return targets;
};
