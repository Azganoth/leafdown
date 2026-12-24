import { create } from "zustand";

import { isSameOrParentPath, isSamePath, PathSet, rebasePath } from "@/lib/path";

export interface ArticleNavigatorState {
  expandedDirectoryPaths: string[];
  lastMove: { fromPath: string; toPath: string } | null;
  focusPath: string | null;
  focusRequestId: number;
  revealPath: string | null;
  revealRequestId: number;
}

export interface ArticleNavigatorStore extends ArticleNavigatorState {
  collapseAll: () => void;
  expandDirectories: (paths: string[]) => void;
  moveDirectoryPaths: (fromPath: string, toPath: string, root?: string) => void;
  requestFocus: (path: string) => void;
  requestReveal: (path: string, ancestorDirectoryPaths: string[]) => void;
  reset: () => void;
  setDirectoryExpanded: (path: string, expanded: boolean) => void;
  toggleDirectory: (path: string) => void;
}

const INITIAL_ARTICLE_NAVIGATOR_STATE: ArticleNavigatorState = {
  expandedDirectoryPaths: [],
  lastMove: null,
  focusPath: null,
  focusRequestId: 0,
  revealPath: null,
  revealRequestId: 0,
};

const addUniquePaths = (currentPaths: string[], paths: string[]) => {
  const nextPaths = [...currentPaths];
  const pathSet = new PathSet(currentPaths);

  for (const path of paths) {
    if (!pathSet.has(path)) {
      pathSet.add(path);
      nextPaths.push(path);
    }
  }

  return nextPaths;
};

const hasPath = (paths: string[], path: string) =>
  paths.some((currentPath) => isSamePath(currentPath, path));

const removePath = (paths: string[], path: string) =>
  paths.filter((currentPath) => !isSamePath(currentPath, path));

export const useArticleNavigatorStore = create<ArticleNavigatorStore>()((set) => ({
  ...INITIAL_ARTICLE_NAVIGATOR_STATE,

  collapseAll: () => set({ expandedDirectoryPaths: [] }),
  expandDirectories: (paths) =>
    set((state) => ({
      expandedDirectoryPaths: addUniquePaths(state.expandedDirectoryPaths, paths),
    })),
  requestReveal: (path, ancestorDirectoryPaths) =>
    set((state) => ({
      expandedDirectoryPaths: addUniquePaths(state.expandedDirectoryPaths, ancestorDirectoryPaths),
      revealPath: path,
      revealRequestId: state.revealRequestId + 1,
    })),
  moveDirectoryPaths: (fromPath, toPath, root) =>
    set((state) => ({
      lastMove: { fromPath, toPath },
      expandedDirectoryPaths: [
        ...new PathSet(
          state.expandedDirectoryPaths
            .map((path) => rebasePath(path, fromPath, toPath) ?? path)
            .filter((path) => !root || isSameOrParentPath(root, path)),
        ),
      ],
    })),
  requestFocus: (path) =>
    set((state) => ({ focusPath: path, focusRequestId: state.focusRequestId + 1 })),
  reset: () => set(INITIAL_ARTICLE_NAVIGATOR_STATE),
  setDirectoryExpanded: (path, expanded) =>
    set((state) => {
      const isExpanded = hasPath(state.expandedDirectoryPaths, path);

      if (expanded === isExpanded) {
        return state;
      }

      const expandedDirectoryPaths = removePath(state.expandedDirectoryPaths, path);

      if (expanded) {
        expandedDirectoryPaths.push(path);
      }

      return { expandedDirectoryPaths };
    }),
  toggleDirectory: (path) =>
    set((state) => ({
      expandedDirectoryPaths: hasPath(state.expandedDirectoryPaths, path)
        ? removePath(state.expandedDirectoryPaths, path)
        : addUniquePaths(state.expandedDirectoryPaths, [path]),
    })),
}));
