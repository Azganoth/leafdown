import type { AppCommandContext } from "@/commands";
import { useSettingsStore } from "@/features/preferences";

import { createEditorCommandState } from "./editor";

type AppCommandContextFactoryOptions = Partial<
  Omit<AppCommandContext, "recentItems" | "settings" | "ui">
> & {
  recentItems?: Partial<AppCommandContext["recentItems"]>;
  settings?: Partial<AppCommandContext["settings"]>;
  ui?: Partial<AppCommandContext["ui"]>;
};

const createAppCommandSettingsContext = () => {
  const {
    fullWidth,
    alwaysOnTop,
    articleSortOrder,
    insertFinalNewline,
    showAllFiles,
    sidebarVisible,
    statusBarVisible,
    theme,
  } = useSettingsStore.getState();

  return {
    fullWidth,
    alwaysOnTop,
    articleSortOrder,
    insertFinalNewline,
    showAllFiles,
    sidebarVisible,
    statusBarVisible,
    theme,
  };
};

export const createAppCommandContext = (
  overrides: AppCommandContextFactoryOptions = {},
): AppCommandContext => {
  const { recentItems, settings, ui, ...contextOverrides } = overrides;

  return {
    activeDocument: null,
    tabs: {
      count: overrides.activeDocument ? 1 : 0,
      activeIndex: overrides.activeDocument ? 0 : -1,
      activePreview: false,
    },
    editor: createEditorCommandState(),
    hasClosedTabs: false,
    canGoBack: false,
    canGoForward: false,
    folderContext: null,
    folderContextLoading: false,
    retainedFolderOpen: false,
    recentItems: { recentFiles: [], recentFolders: [], ...recentItems },
    settings: { ...createAppCommandSettingsContext(), ...settings },
    ui: {
      fullscreen: false,
      pendingSortOrder: null,
      zoom: 1,
      ...ui,
    },
    ...contextOverrides,
  };
};
