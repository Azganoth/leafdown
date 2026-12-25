import { scanFolderContext, selectFolderContextPath } from "@/features/folder-context";
import { sessionPlatform, type Bookmark } from "@/features/storage";
import { SequentialTaskQueue } from "@/lib/async";
import { getPathParts, isSamePath } from "@/lib/path";
import { notifyError } from "@/lib/toast";

import { useNamedFoldersStore } from "../stores/namedFolders";
import { findTabByPath, getSessionFolderPath, useSessionStore } from "../stores/session";
import { getBookmarkError } from "./bookmarkErrors";
import { documentEditorBridge } from "./documentEditorBridge";
import { getSessionFolderScanOptions } from "./folderContextOptions";
import { flushContextSession, forgetContextSnapshots, restoreContextSession } from "./keptSession";
import { cancelOpenSessionTransitions, runAfterPendingSaves } from "./sessionTasks";
import { confirmDiscardAllDocumentChanges } from "./unsavedChanges";

const transitions = new SequentialTaskQueue();

export const refreshNamedFolders = async () => {
  useNamedFoldersStore.getState().applySnapshot(await sessionPlatform.listNamedFolders());
};

export const showNamedFolders = () => useNamedFoldersStore.setState({ dialogOpen: true });

export const runNamedFolderAction = async (action: () => Promise<unknown>) => {
  try {
    await action();
  } catch (error) {
    const failure = getBookmarkError(error);
    notifyError({ title: failure.message });
  }
};

export const createBookmark = (name: string, path: string) =>
  transitions.run(async () => {
    if (!name.trim() || !path.trim()) return false;
    useNamedFoldersStore.setState({ transitioning: true });
    cancelOpenSessionTransitions();
    try {
      return await runAfterPendingSaves(async () => {
        const currentPath = getSessionFolderPath(useSessionStore.getState());
        if (currentPath && isSamePath(currentPath, path.trim()) && !(await flushContextSession()))
          return false;
        const contextId = await sessionPlatform.createNamedFolder(
          crypto.randomUUID(),
          name.trim(),
          path.trim(),
        );
        useNamedFoldersStore.setState({ activeId: contextId });
        await refreshNamedFolders();
        return true;
      });
    } finally {
      useNamedFoldersStore.setState({ transitioning: false });
    }
  });

export const createFileBookmark = async (name: string, path: string) => {
  if (!name.trim() || !path.trim()) return false;
  await sessionPlatform.createNamedFolder(crypto.randomUUID(), name.trim(), path.trim(), {
    isFile: true,
  });
  await refreshNamedFolders();
  return true;
};

export const toggleFileBookmark = (path: string, bookmark?: Bookmark) =>
  runNamedFolderAction(() =>
    bookmark ? removeNamedFolder(bookmark) : createFileBookmark(getPathParts(path).name, path),
  );

export const toggleFolderBookmark = (path: string, bookmark?: Bookmark) =>
  runNamedFolderAction(async () => {
    if (bookmark) return removeNamedFolder(bookmark);
    await sessionPlatform.createNamedFolder(crypto.randomUUID(), getPathParts(path).name, path, {
      adoptCurrent: false,
    });
    await refreshNamedFolders();
  });

export const openFolderInNewWindow = (path: string) =>
  runNamedFolderAction(() => sessionPlatform.openFolderSessionInNewWindow(path));

export const keepNamedFolder = (name: string) => {
  const path = getSessionFolderPath(useSessionStore.getState());
  return path ? createBookmark(name, path) : Promise.resolve(false);
};

export const activateNamedFolder = (
  id: string | null,
  newWindow = false,
  documentPath?: string,
  recoverDrafts = false,
): Promise<boolean> =>
  transitions.run(async () => {
    const state = useNamedFoldersStore.getState();
    const target =
      state.sessions.find((folder) => folder.id === id) ??
      state.folders.find((folder) => !folder.isFile && folder.contextId === id);
    if (id === state.activeId && !newWindow) {
      activateOwnedTab(documentPath);
      return true;
    }
    const checkByPath = !documentPath && !recoverDrafts;
    if (target && checkByPath && (await sessionPlatform.focusFolderSession(target.path))) {
      return true;
    }
    const elsewhere =
      !checkByPath && target?.windowLabel && target.windowLabel !== sessionPlatform.windowLabel();
    if (
      !newWindow &&
      !elsewhere &&
      !state.activeId &&
      !(await confirmDiscardAllDocumentChanges())
    ) {
      return false;
    }
    useNamedFoldersStore.setState({ transitioning: true });
    cancelOpenSessionTransitions();
    try {
      return await runAfterPendingSaves(async () => {
        const preparedFolder =
          target && !elsewhere && !recoverDrafts
            ? await scanFolderContext(target.path, getSessionFolderScanOptions())
            : undefined;
        if (!newWindow && !elsewhere && !(await flushContextSession())) {
          return false;
        }
        const selected = await sessionPlatform.selectNamedFolder(
          id,
          newWindow,
          documentPath,
          recoverDrafts,
        );
        if (selected.kind === "focused" || newWindow) {
          return true;
        }
        documentEditorBridge.clear();
        useNamedFoldersStore.setState({ activeId: id });
        useSessionStore.getState().clearWorkspace();
        if (selected.session) {
          await restoreContextSession(selected.session, preparedFolder, documentPath);
        }
        forgetContextSnapshots();
        activateOwnedTab(documentPath);
        await refreshNamedFolders();
        return true;
      });
    } finally {
      useNamedFoldersStore.setState({ transitioning: false });
    }
  });

const activateOwnedTab = (path?: string) => {
  if (!path) {
    return;
  }
  const tab = findTabByPath(useSessionStore.getState(), path);
  if (tab) {
    useSessionStore.getState().activateTab(tab.id);
    useSessionStore.getState().keepTab(tab.id);
  }
};

export const renameNamedFolder = async (id: string, name: string) => {
  await sessionPlatform.editNamedFolder(id, { name });
  await refreshNamedFolders();
};

export const locateNamedFolder = async (id: string) => {
  const path = await selectFolderContextPath();
  if (!path) {
    return;
  }
  await sessionPlatform.editNamedFolder(id, { path });
  await refreshNamedFolders();
};

export const removeNamedFolder = async (folder: Bookmark) => {
  await sessionPlatform.editNamedFolder(folder.id, {
    remove: true,
  });
  await refreshNamedFolders();
};
