import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";

import {
  getArticleDirectoryPaths,
  getScanFolderContextErrorMessage,
  useArticleNavigatorStore,
  type ArticleSortOrder,
} from "@/features/folder-context";
import { setAlwaysOnTop, useSettingsStore } from "@/features/preferences";
import {
  activateAdjacentTab,
  activateTabAt,
  changeArticleSortOrder,
  keepActiveDocumentTab,
} from "@/features/session";
import { notifyOperationFailure } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { notifyError } from "@/lib/toast";

import type { AppCommandContext } from "../context";
import { checked, disabled, enabled } from "../statePrimitives";
import { useCommandUIStore } from "../stores/commandUi";

const ZOOM_STEP = 0.1;
const MINIMUM_ZOOM = 0.5;
const MAXIMUM_ZOOM = 2;
const DEFAULT_ZOOM = 1;
const ZOOM_EPSILON = 0.001;

const updateZoom = async (zoom: number, setZoom: (zoom: number) => void) => {
  try {
    await getCurrentWebview().setZoom(zoom);
    setZoom(zoom);
  } catch (error) {
    notifyOperationFailure(t("commands.view.updateZoomFailed"), error, "updateZoom");
  }
};

const changeSortOrder = async (sortOrder: ArticleSortOrder) => {
  const { pendingSortOrder, setPendingSortOrder } = useCommandUIStore.getState();
  if (pendingSortOrder) {
    return;
  }

  setPendingSortOrder(sortOrder);
  try {
    await changeArticleSortOrder(sortOrder);
  } catch (error) {
    notifyError(getScanFolderContextErrorMessage(error));
  } finally {
    setPendingSortOrder(null);
  }
};

const getSortCommandState = (
  sortOrder: ArticleSortOrder,
  { folderContext, settings, ui }: AppCommandContext,
) => {
  const isChecked = settings.articleSortOrder === sortOrder;

  if (!folderContext) {
    return disabled("No folder context is open.");
  }

  return ui.pendingSortOrder
    ? disabled("The article navigator is refreshing.")
    : checked(isChecked);
};

const isZoomAt = (zoom: number, targetZoom: number) => Math.abs(zoom - targetZoom) < ZOOM_EPSILON;

export const toggleSidebar = () => {
  const settings = useSettingsStore.getState();
  settings.updateSetting("sidebarVisible", !settings.sidebarVisible);
};

export const openCommandPalette = () => {
  useCommandUIStore.getState().setCommandPaletteOpen(true);
};

export const toggleStatusBar = () => {
  const settings = useSettingsStore.getState();
  settings.updateSetting("statusBarVisible", !settings.statusBarVisible);
};

export const zoomIn = () => {
  const { zoom, setZoom } = useCommandUIStore.getState();
  void updateZoom(Math.min(MAXIMUM_ZOOM, zoom + ZOOM_STEP), setZoom);
};

export const zoomOut = () => {
  const { zoom, setZoom } = useCommandUIStore.getState();
  void updateZoom(Math.max(MINIMUM_ZOOM, zoom - ZOOM_STEP), setZoom);
};

export const resetZoom = () => {
  const { setZoom } = useCommandUIStore.getState();
  void updateZoom(DEFAULT_ZOOM, setZoom);
};

export const toggleFullscreen = async () => {
  const { fullscreen, setFullscreen } = useCommandUIStore.getState();
  const nextFullscreen = !fullscreen;
  try {
    await getCurrentWindow().setFullscreen(nextFullscreen);
    setFullscreen(nextFullscreen);
  } catch (error) {
    notifyOperationFailure(t("commands.view.updateFullscreenFailed"), error, "toggleFullscreen");
  }
};

export const toggleFullWidth = () => {
  const settings = useSettingsStore.getState();
  settings.updateSetting("fullWidth", !settings.fullWidth);
};

export const getFullWidthState = (context: AppCommandContext) =>
  checked(context.settings.fullWidth);

export const toggleAlwaysOnTop = async () => {
  try {
    await setAlwaysOnTop(!useSettingsStore.getState().alwaysOnTop);
  } catch (error) {
    notifyOperationFailure(t("commands.view.updateAlwaysOnTopFailed"), error, "toggleAlwaysOnTop");
  }
};

export const setSystemTheme = () => {
  useSettingsStore.getState().updateSetting("theme", "system");
};

export const setLightTheme = () => {
  useSettingsStore.getState().updateSetting("theme", "light");
};

export const setDarkTheme = () => {
  useSettingsStore.getState().updateSetting("theme", "dark");
};

export const sortByName = () => {
  void changeSortOrder("name");
};

export const sortByModifiedDate = () => {
  void changeSortOrder("modifiedDate");
};

export const sortByType = () => {
  void changeSortOrder("type");
};

export const toggleShowAllFiles = () => {
  const settings = useSettingsStore.getState();
  settings.updateSetting("showAllFiles", !settings.showAllFiles);
};

const setAllFoldersExpanded = (context: AppCommandContext, expanded: boolean) => {
  if (context.folderContext) {
    useArticleNavigatorStore
      .getState()
      .setAllDirectoriesExpanded(getArticleDirectoryPaths(context.folderContext.tree), expanded);
  }
};

export const collapseAllFolders = (context: AppCommandContext) =>
  setAllFoldersExpanded(context, false);

export const expandAllFolders = (context: AppCommandContext) =>
  setAllFoldersExpanded(context, true);

export const getToggleSidebarState = (context: AppCommandContext) =>
  context.folderContext || context.folderContextLoading
    ? checked(context.settings.sidebarVisible)
    : disabled("No folder context is open.");

export const getToggleStatusBarState = (context: AppCommandContext) =>
  checked(context.settings.statusBarVisible);

export const getZoomInState = (context: AppCommandContext) =>
  context.ui.zoom >= MAXIMUM_ZOOM ? disabled("Zoom is already at maximum.") : enabled();

export const getZoomOutState = (context: AppCommandContext) =>
  context.ui.zoom <= MINIMUM_ZOOM ? disabled("Zoom is already at minimum.") : enabled();

export const getResetZoomState = (context: AppCommandContext) =>
  isZoomAt(context.ui.zoom, DEFAULT_ZOOM) ? disabled("Zoom is already reset.") : enabled();

export const getAlwaysOnTopState = (context: AppCommandContext) =>
  checked(context.settings.alwaysOnTop);

export const getFullscreenState = (context: AppCommandContext) => checked(context.ui.fullscreen);

export const getSystemThemeState = (context: AppCommandContext) =>
  checked(context.settings.theme === "system");

export const getLightThemeState = (context: AppCommandContext) =>
  checked(context.settings.theme === "light");

export const getDarkThemeState = (context: AppCommandContext) =>
  checked(context.settings.theme === "dark");

export const getSortByNameState = (context: AppCommandContext) =>
  getSortCommandState("name", context);

export const getSortByModifiedDateState = (context: AppCommandContext) =>
  getSortCommandState("modifiedDate", context);

export const getSortByTypeState = (context: AppCommandContext) =>
  getSortCommandState("type", context);

export const getShowAllFilesState = (context: AppCommandContext) =>
  context.folderContext
    ? checked(context.settings.showAllFiles)
    : disabled("No folder context is open.");

export const getCollapseAllFoldersState = (context: AppCommandContext) =>
  context.folderContext ? enabled() : disabled("No folder context is open.");

export const getExpandAllFoldersState = (context: AppCommandContext) =>
  context.folderContext ? enabled() : disabled("No folder context is open.");

export const showNextTab = () => {
  activateAdjacentTab(1);
};

export const showPreviousTab = () => {
  activateAdjacentTab(-1);
};

/** Shows the tab at a position in the strip, or the last tab for a negative position. */
export const showTabAt = (index: number) => () => {
  activateTabAt(index);
};

export const keepTab = () => {
  keepActiveDocumentTab();
};

export const getKeepTabState = (context: AppCommandContext) =>
  context.tabs.activePreview ? enabled() : disabled("The active tab is not a preview.");

export const getSwitchTabState = (context: AppCommandContext) =>
  context.tabs.count > 1 ? enabled() : disabled("No other document is open.");

export const getShowTabAtState = (index: number) => (context: AppCommandContext) =>
  (index < 0 ? context.tabs.count > 0 : context.tabs.count > index)
    ? enabled()
    : disabled("No document is open at that position.");
