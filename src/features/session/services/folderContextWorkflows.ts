import { scanFolderContext, type ArticleSortOrder } from "@/features/folder-context";
import { useSettingsStore } from "@/features/preferences";
import { sessionPlatform } from "@/features/storage";
import { isSamePath } from "@/lib/path";

import { useNamedFoldersStore } from "../stores/namedFolders";
import { getSessionFolderPath, useSessionStore } from "../stores/session";
import { getSessionFolderScanOptions } from "./folderContextOptions";
import { flushContextSession } from "./keptSession";
import { activateNamedFolder } from "./namedFolderWorkflows";
import { cancelOpenSessionTransitions, runAfterPendingSaves } from "./sessionTasks";

export const closeFolderContext = async () => {
  const { activeId, transitioning } = useNamedFoldersStore.getState();
  if (transitioning) return false;
  const session = useSessionStore.getState();
  if (!activeId) {
    if (!getSessionFolderPath(session)) return false;
    cancelOpenSessionTransitions();
    session.setFolderContext(null);
    return true;
  }

  useNamedFoldersStore.setState({ transitioning: true });
  cancelOpenSessionTransitions();
  try {
    return await runAfterPendingSaves(async () => {
      if (!(await flushContextSession())) return false;
      await sessionPlatform.detachRetainedFolder(activeId);
      useSessionStore.getState().setFolderContext(null);
      useNamedFoldersStore.setState({ activeId: null });
      return true;
    });
  } finally {
    useNamedFoldersStore.setState({ transitioning: false });
  }
};

export const parkFolderSession = () =>
  useNamedFoldersStore.getState().activeId ? activateNamedFolder(null) : Promise.resolve(false);

export const changeArticleSortOrder = async (sortOrder: ArticleSortOrder) => {
  const folderContext = useSessionStore.getState().folderContext;
  const settings = useSettingsStore.getState();

  if (!folderContext || settings.articleSortOrder === sortOrder) {
    return false;
  }

  const previousSortOrder = settings.articleSortOrder;
  const folderPath = folderContext.path;
  settings.updateSetting("articleSortOrder", sortOrder);

  try {
    const nextFolderContext = await scanFolderContext(folderPath, getSessionFolderScanOptions());

    const activeFolderPath = useSessionStore.getState().folderContext?.path;

    if (activeFolderPath && isSamePath(activeFolderPath, folderPath)) {
      useSessionStore.getState().setFolderContext(nextFolderContext);
    }

    return true;
  } catch (error) {
    const latestSettings = useSettingsStore.getState();

    if (latestSettings.articleSortOrder === sortOrder) {
      latestSettings.updateSetting("articleSortOrder", previousSortOrder);
    }

    throw error;
  }
};

export const refreshFolderContext = async () => {
  const folderPath = useSessionStore.getState().folderContext?.path;

  if (!folderPath) {
    return;
  }

  const nextFolderContext = await scanFolderContext(folderPath, getSessionFolderScanOptions());
  const activeFolderPath = useSessionStore.getState().folderContext?.path;

  if (activeFolderPath && isSamePath(activeFolderPath, folderPath)) {
    useSessionStore.getState().setFolderContext(nextFolderContext);
  }
};

export { getSessionFolderScanOptions, getSessionFolderOpenOptions } from "./folderContextOptions";
