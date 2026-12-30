import { create } from "zustand";

import {
  getActiveDocumentKey,
  isSameEncoding,
  matchesActiveDocumentKey,
  type ActiveDocumentState,
  type DocumentEncoding,
  type ExternalFileChange,
  type FileMetadataSnapshot,
  type LineEnding,
} from "@/features/document";
import type { EditorViewState } from "@/features/editor";
import type { FolderContextState } from "@/features/folder-context";
import { isSamePath } from "@/lib/path";

/** One open document in the window, with the editor state that outlives switching away from it. */
export interface DocumentTab {
  id: string;
  document: ActiveDocumentState;
  /** Changes whenever the document is replaced, so a decision about an older version is dropped. */
  generation: number;
  /** Changes when the document's text is replaced from disk without its key changing. */
  loadId: number;
  /** The caret and focus the editor restores when a reload remounts it. */
  viewState: EditorViewState | null;
  /** Held only to look at: the next preview open replaces it until an edit or a keep gesture keeps it. */
  preview: boolean;
}

export interface SessionState {
  folderContext: FolderContextState | null;
  /** The folder a file open made the folder context while its scan has not finished. */
  folderContextLoad: FolderContextLoad | null;
  /** Open documents in tab order. */
  tabs: DocumentTab[];
  activeTabId: string | null;
  /** The active tab's document, kept beside the tabs for readers that only need it. */
  activeDocument: ActiveDocumentState | null;
}

export interface FolderContextLoad {
  id: number;
  path: string;
}

interface ClosedTab {
  path: string;
  index: number;
}

export type SessionMode = "document" | "folder-only" | "welcome";

export interface DocumentReplaceOptions {
  reload?: boolean;
  viewState?: EditorViewState | null;
  /** Keeps a preview tab, as saving does. */
  keep?: boolean;
}

export interface TabOpenOptions {
  activate?: boolean;
  folderContext?: FolderContextState;
  index?: number;
  /** Opens the document in the window's preview tab, replacing the document there. */
  preview?: boolean;
}

export interface RestoredTab {
  document: ActiveDocumentState;
  preview: boolean;
  viewState: EditorViewState | null;
}

export interface DocumentFileState {
  metadata: FileMetadataSnapshot;
  externalChange: ExternalFileChange | null;
}

export interface NavigationLocation {
  tabId: string;
  path: string | null;
  view: EditorViewState;
}

interface NavigationHistory {
  back: readonly NavigationLocation[];
  forward: readonly NavigationLocation[];
}

export interface SessionStore extends SessionState {
  navigation: NavigationHistory;
  backgroundTabIds: readonly string[];
  closedTabs: readonly ClosedTab[];
  setFolderContext: (folderContext: FolderContextState | null) => void;
  /**
   * Adds a tab and activates it by default at the requested index or after the active tab. An existing preview
   * takes precedence for preview opens. The caller can also replace the folder context.
   */
  openTab: (document: ActiveDocumentState, options?: TabOpenOptions) => DocumentTab;
  openTabWithFolderContextLoad: (
    folderPath: string,
    document: ActiveDocumentState,
    options?: Pick<TabOpenOptions, "activate" | "index" | "preview">,
  ) => { tab: DocumentTab; folderContextLoad: FolderContextLoad };
  activateTab: (tabId: string) => void;
  /** Turns a preview tab into an ordinary one. */
  keepTab: (tabId: string) => void;
  moveTab: (tabId: string, targetId: string, side: "before" | "after") => void;
  /** Closes the tabs, activating the nearest remaining tab when the active one closes. */
  closeTabs: (tabIds: readonly string[], options?: { remember?: boolean }) => void;
  forgetClosedTab: (tab: ClosedTab) => void;
  replaceTabDocument: (
    tabId: string,
    document: ActiveDocumentState,
    options?: DocumentReplaceOptions & { folderContext?: FolderContextState },
  ) => void;
  setDocumentContent: (documentKey: string, content: string) => void;
  setDocumentLineEnding: (documentKey: string, lineEnding: LineEnding) => void;
  setDocumentEncoding: (documentKey: string, encoding: DocumentEncoding) => void;
  setDrawing: (documentKey: string, scene: import("@/features/document").DrawingScene) => void;
  markDocumentDirty: (documentKey: string) => void;
  /** Records what the file on disk holds without replacing the document or invalidating its decisions. */
  setDocumentFileState: (documentKey: string, fileState: DocumentFileState) => void;
  /** Applies a finished scan unless another folder context or load has replaced it. */
  finishFolderContextLoad: (loadId: number, folderContext: FolderContextState) => boolean;
  abandonFolderContextLoad: (loadId: number) => boolean;
  /**
   * Adds the tabs a kept session restores after any open ones, activating the one at
   * `activeIndex`, and starts loading the folder they were kept with when the window has none. A
   * document a tab already holds is not added again, and its `tabs` entry is `null`.
   */
  restoreTabs: (
    tabs: readonly RestoredTab[],
    activeIndex: number | null,
    folderPath: string | null,
  ) => { tabs: (DocumentTab | null)[]; folderContextLoad: FolderContextLoad | null };
  clearWorkspace: () => void;
  reset: () => void;
}

const EMPTY_WORKSPACE: SessionState & Pick<SessionStore, "backgroundTabIds" | "navigation"> = {
  navigation: { back: [], forward: [] },
  backgroundTabIds: [],
  folderContext: null,
  folderContextLoad: null,
  tabs: [],
  activeTabId: null,
  activeDocument: null,
};

export const getSessionMode = (
  state: Pick<SessionState, "activeDocument" | "folderContext">,
): SessionMode =>
  state.activeDocument ? "document" : state.folderContext ? "folder-only" : "welcome";

export const getSessionFolderPath = (
  state: Pick<SessionState, "folderContext" | "folderContextLoad">,
) => state.folderContext?.path ?? state.folderContextLoad?.path ?? null;

export const getActiveTab = (state: Pick<SessionState, "tabs" | "activeTabId">) =>
  state.tabs.find((tab) => tab.id === state.activeTabId) ?? null;

export const findTab = (state: Pick<SessionState, "tabs">, tabId: string) =>
  state.tabs.find((tab) => tab.id === tabId) ?? null;

export const findTabByDocumentKey = (state: Pick<SessionState, "tabs">, documentKey: string) =>
  state.tabs.find((tab) => matchesActiveDocumentKey(tab.document, documentKey)) ?? null;

export const findTabByPath = (state: Pick<SessionState, "tabs">, path: string) =>
  state.tabs.find(
    (tab) => tab.document.status === "saved" && isSamePath(tab.document.path, path),
  ) ?? null;

/** Returns the tab only while it still holds the document version a decision was made about. */
export const findCurrentTab = (
  state: Pick<SessionState, "tabs">,
  tabId: string,
  generation: number,
) => {
  const tab = findTab(state, tabId);

  return tab?.generation === generation ? tab : null;
};

export const getTabDocumentKey = (tab: DocumentTab) => getActiveDocumentKey(tab.document);

export const findPreviewTab = (state: Pick<SessionState, "tabs">) =>
  state.tabs.find((tab) => tab.preview) ?? null;

let nextTabId = 0;
let nextGeneration = 0;
let nextFolderContextLoadId = 0;

const createTab = (document: ActiveDocumentState, preview = false): DocumentTab => {
  nextTabId += 1;
  nextGeneration += 1;

  return {
    id: `tab:${nextTabId}`,
    document,
    generation: nextGeneration,
    loadId: 0,
    viewState: null,
    preview: preview && document.status === "saved" && !document.isDirty,
  };
};

const withTabs = (
  tabs: DocumentTab[],
  activeTabId: string | null,
): Pick<SessionState, "tabs" | "activeTabId" | "activeDocument"> => ({
  tabs,
  activeTabId,
  activeDocument: tabs.find((tab) => tab.id === activeTabId)?.document ?? null,
});

/**
 * Replaces a clean preview in place. Otherwise inserts at the requested position or after the
 * active tab, keeping consecutive background opens in request order.
 */
const placeTab = (
  state: SessionStore,
  tab: DocumentTab,
  { index, activate = true }: TabOpenOptions = {},
) => {
  const previewIndex = tab.preview
    ? state.tabs.findIndex((candidate) => candidate.preview && !candidate.document.isDirty)
    : -1;

  if (previewIndex !== -1) {
    return { ...withTabs(state.tabs.with(previewIndex, tab), tab.id), backgroundTabIds: [] };
  }

  const background = !activate && state.activeTabId !== null;
  const anchor = background
    ? (state.backgroundTabIds.at(-1) ?? state.activeTabId)
    : state.activeTabId;
  const anchorIndex = state.tabs.findIndex((candidate) => candidate.id === anchor);
  const insertionIndex = index ?? (anchorIndex === -1 ? state.tabs.length : anchorIndex + 1);
  return {
    ...withTabs(
      state.tabs.toSpliced(insertionIndex, 0, tab),
      background ? state.activeTabId : tab.id,
    ),
    backgroundTabIds: background ? [...state.backgroundTabIds, tab.id] : [],
  };
};

export const useSessionStore = create<SessionStore>()((set, get) => ({
  ...EMPTY_WORKSPACE,
  closedTabs: [],

  setFolderContext: (folderContext) => set({ folderContext, folderContextLoad: null }),
  openTab: (document, options) => {
    const tab = createTab(document, options?.preview);

    set((state) => ({
      ...placeTab(state, tab, options),
      ...(options?.folderContext && {
        folderContext: options.folderContext,
        folderContextLoad: null,
      }),
    }));

    return tab;
  },
  openTabWithFolderContextLoad: (folderPath, document, options) => {
    const tab = createTab(document, options?.preview);

    nextFolderContextLoadId += 1;
    const folderContextLoad = { id: nextFolderContextLoadId, path: folderPath };

    set((state) => ({
      ...placeTab(state, tab, options),
      folderContext: null,
      folderContextLoad,
    }));

    return { tab, folderContextLoad };
  },
  activateTab: (tabId) =>
    set((state) =>
      state.activeTabId === tabId || !findTab(state, tabId)
        ? state
        : { ...withTabs(state.tabs, tabId), backgroundTabIds: [] },
    ),
  keepTab: (tabId) =>
    set((state) =>
      findTab(state, tabId)?.preview
        ? withTabs(
            state.tabs.map((tab) => (tab.id === tabId ? { ...tab, preview: false } : tab)),
            state.activeTabId,
          )
        : state,
    ),
  moveTab: (tabId, targetId, side) =>
    set((state) => {
      const from = state.tabs.findIndex((tab) => tab.id === tabId);
      const target = state.tabs.findIndex((tab) => tab.id === targetId);
      if (from < 0 || target < 0 || from === target) return state;

      const to = target + Number(side === "after") - Number(from < target);
      if (from === to) return state;

      return {
        tabs: state.tabs.toSpliced(from, 1).toSpliced(to, 0, state.tabs[from]),
        backgroundTabIds: [],
      };
    }),
  closeTabs: (tabIds, { remember = false } = {}) =>
    set((state) => {
      const closing = new Set(tabIds);
      const tabs = state.tabs.filter((tab) => !closing.has(tab.id));

      if (tabs.length === state.tabs.length) {
        return state;
      }

      const recorded = remember
        ? state.tabs.flatMap(({ id, document }, index) =>
            closing.has(id) && document.status === "saved" ? [{ path: document.path, index }] : [],
          )
        : [];
      const closedTabs = recorded.length
        ? [
            ...recorded,
            ...state.closedTabs.filter(
              (entry) => !recorded.some((tab) => isSamePath(entry.path, tab.path)),
            ),
          ]
        : state.closedTabs;

      if (!state.activeTabId || !closing.has(state.activeTabId)) {
        return {
          ...withTabs(tabs, state.activeTabId),
          closedTabs,
          backgroundTabIds: state.backgroundTabIds.filter((id) => !closing.has(id)),
        };
      }

      const activeIndex = state.tabs.findIndex((tab) => tab.id === state.activeTabId);
      const nextActive =
        state.tabs.slice(activeIndex + 1).find((tab) => !closing.has(tab.id)) ??
        state.tabs.slice(0, activeIndex).findLast((tab) => !closing.has(tab.id));

      return { ...withTabs(tabs, nextActive?.id ?? null), closedTabs, backgroundTabIds: [] };
    }),
  forgetClosedTab: (tab) =>
    set((state) =>
      state.closedTabs.includes(tab)
        ? { closedTabs: state.closedTabs.filter((entry) => entry !== tab) }
        : state,
    ),
  replaceTabDocument: (
    tabId,
    document,
    { folderContext, keep = false, reload = false, viewState = null } = {},
  ) =>
    set((state) => {
      if (!findTab(state, tabId)) {
        return state;
      }

      nextGeneration += 1;
      const tabs = state.tabs.map((tab) =>
        tab.id === tabId
          ? {
              ...tab,
              document,
              generation: nextGeneration,
              loadId: tab.loadId + (reload ? 1 : 0),
              viewState: reload ? viewState : null,
              preview: tab.preview && !keep && !document.isDirty,
            }
          : tab,
      );

      return {
        ...withTabs(tabs, state.activeTabId),
        ...(folderContext && { folderContext, folderContextLoad: null }),
      };
    }),
  setDocumentContent: (documentKey, content) =>
    set((state) =>
      updateDocumentByKey(state, documentKey, (document) => ({
        ...document,
        content,
      })),
    ),
  setDocumentLineEnding: (documentKey, lineEnding) =>
    set((state) =>
      updateDocumentByKey(state, documentKey, (document) =>
        document.lineEnding === lineEnding
          ? document
          : {
              ...document,
              isDirty: true,
              ...(document.drawing && { drawing: { ...document.drawing, inkOnly: false } }),
              lineEnding,
            },
      ),
    ),
  setDocumentEncoding: (documentKey, encoding) =>
    set((state) =>
      updateDocumentByKey(state, documentKey, (document) =>
        isSameEncoding(document.encoding, encoding)
          ? document
          : {
              ...document,
              isDirty: true,
              ...(document.drawing && { drawing: { ...document.drawing, inkOnly: false } }),
              encoding,
            },
      ),
    ),
  setDrawing: (key, scene) =>
    set((state) =>
      updateDocumentByKey(state, key, (doc) => ({
        ...doc,
        isDirty: true,
        drawing: {
          scene,
          dirty: true,
          inkOnly: doc.drawing?.inkOnly ?? !doc.isDirty,
          unavailable: false,
          fingerprint: doc.drawing?.fingerprint ?? null,
        },
      })),
    ),
  markDocumentDirty: (documentKey) =>
    set((state) =>
      updateDocumentByKey(state, documentKey, (document) =>
        document.drawing?.inkOnly
          ? { ...document, drawing: { ...document.drawing, inkOnly: false } }
          : document.isDirty
            ? document
            : { ...document, isDirty: true },
      ),
    ),
  setDocumentFileState: (documentKey, { externalChange, metadata }) =>
    set((state) =>
      updateDocumentByKey(state, documentKey, (document) =>
        document.status !== "saved" ||
        (document.metadata === metadata && document.externalChange === externalChange)
          ? document
          : { ...document, externalChange, metadata },
      ),
    ),
  finishFolderContextLoad: (loadId, folderContext) => {
    if (get().folderContextLoad?.id !== loadId) {
      return false;
    }

    set({ folderContext, folderContextLoad: null });

    return true;
  },
  abandonFolderContextLoad: (loadId) => {
    if (get().folderContextLoad?.id !== loadId) {
      return false;
    }

    set({ folderContextLoad: null });

    return true;
  },
  restoreTabs: (restoredTabs, activeIndex, folderPath) => {
    const tabs: (DocumentTab | null)[] = [];
    let folderContextLoad: FolderContextLoad | null = null;

    set((state) => {
      if (folderPath && !getSessionFolderPath(state)) {
        nextFolderContextLoadId += 1;
        folderContextLoad = { id: nextFolderContextLoadId, path: folderPath };
      }

      const nextTabs = [...state.tabs];
      let activeTab: DocumentTab | null = null;

      for (const [index, { document, preview, viewState }] of restoredTabs.entries()) {
        const holder = findTabByDocumentKey({ tabs: nextTabs }, getActiveDocumentKey(document));
        const tab = holder ? null : { ...createTab(document, preview), viewState };

        if (tab) {
          nextTabs.push(tab);
        }

        tabs.push(tab);

        if (index === activeIndex) {
          activeTab = holder ?? tab;
        }
      }

      activeTab ??= tabs.find((tab) => tab !== null) ?? null;

      return {
        ...withTabs(nextTabs, activeTab?.id ?? state.activeTabId),
        backgroundTabIds: [],
        ...(folderContextLoad && { folderContext: null, folderContextLoad }),
      };
    });

    return { tabs, folderContextLoad };
  },
  clearWorkspace: () => set(EMPTY_WORKSPACE),
  reset: () => set({ ...EMPTY_WORKSPACE, closedTabs: [] }),
}));

const updateDocumentByKey = (
  state: SessionStore,
  documentKey: string,
  update: (document: ActiveDocumentState) => ActiveDocumentState,
) => {
  const target = findTabByDocumentKey(state, documentKey);

  if (!target) {
    return state;
  }

  const document = update(target.document);

  if (document === target.document) {
    return state;
  }

  // An edit keeps a preview tab, so a document with unsaved changes is never replaced.
  return withTabs(
    state.tabs.map((tab) =>
      tab === target ? { ...tab, document, preview: tab.preview && !document.isDirty } : tab,
    ),
    state.activeTabId,
  );
};
