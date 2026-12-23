import { selectMarkdownFilePath, toSavedDocument } from "@/features/document";
import { openFolderContext, selectFolderContextPath } from "@/features/folder-context";
import { throwIfCancelled } from "@/lib/cancellation";
import { isSamePath } from "@/lib/path";

import { useNamedFoldersStore } from "../stores/namedFolders";
import { findTabByPath, useSessionStore } from "../stores/session";
import {
  notifyOpenMarkdownFileError,
  notifyFolderIndexOpenFailure,
  recordRecentFolderSession,
  runLatestOpenTransition,
  openMarkdownFileAtPath as openDocument,
} from "./documentOpenWorkflows";
import { getSessionFolderOpenOptions } from "./folderContextOptions";
import { openFileInNewWindow, takeLaunchDocumentPaths } from "./launchDocumentApi";
import type { Bookmark } from "./namedFoldersApi";
import { activateNamedFolder } from "./namedFolderWorkflows";
import { claimDocumentForWindow, DocumentOwnedByContext } from "./windowDocumentClaims";
export {
  notifyOpenMarkdownFileError,
  reopenMarkdownFileWithChosenEncoding,
} from "./documentOpenWorkflows";
let launchDocumentsOpened: Promise<unknown> = Promise.resolve();
let reopeningClosedTab = false;
export const openMarkdownFileAtPath = async (...args: Parameters<typeof openDocument>) => {
  if (useNamedFoldersStore.getState().transitioning) {
    return false;
  }
  try {
    return await openDocument(...args);
  } catch (error) {
    if (error instanceof DocumentOwnedByContext) {
      return activateNamedFolder(error.contextId, false, error.path, true);
    }
    throw error;
  }
};
/**
 * Opens the files launches asked this window to open, once persisted stores are ready: the file
 * the process started with, then those later launches route here. Each waits for the one before
 * it, since a newer open cancels one still in progress.
 */
export const openLaunchDocuments = () => {
  const opened = launchDocumentsOpened.then(async () => {
    let openedAny = false;

    for (const path of await takeLaunchDocumentPaths()) {
      openedAny = (await openLaunchDocument(path)) || openedAny;
    }

    return openedAny;
  });

  launchDocumentsOpened = opened.catch(() => undefined);

  return opened;
};

const openLaunchDocument = async (path: string) => {
  try {
    return await openMarkdownFileAtPath(path);
  } catch (error) {
    notifyOpenMarkdownFileError(error);
    return false;
  }
};

export const openBookmark = async (bookmark: Bookmark, newWindow = false) => {
  if (!bookmark.isFile)
    return newWindow
      ? activateNamedFolder(bookmark.contextId, true)
      : activateNamedFolder(bookmark.contextId);
  if (newWindow && !findTabByPath(useSessionStore.getState(), bookmark.path)) {
    await openFileInNewWindow(bookmark.path);
    return true;
  }
  return openLaunchDocument(bookmark.path);
};

export const pickAndOpenMarkdownFile = async () => {
  const selectedPath = await selectMarkdownFilePath();

  if (!selectedPath) {
    return false;
  }

  return openMarkdownFileAtPath(selectedPath);
};

export const reopenClosedMarkdownTab = async () => {
  const [tab] = useSessionStore.getState().closedTabs;
  if (!tab || reopeningClosedTab) return false;

  reopeningClosedTab = true;
  try {
    const opened = await openMarkdownFileAtPath(tab.path, { index: tab.index });
    if (opened) useSessionStore.getState().forgetClosedTab(tab);
    return opened;
  } catch (error) {
    useSessionStore.getState().forgetClosedTab(tab);
    throw error;
  } finally {
    reopeningClosedTab = false;
  }
};

/**
 * Replaces the folder context and keeps the open tabs, opening the folder's index file in the
 * preview tab. An index file open in another window stays there, and the folder opens here
 * without it.
 */
export const openFolderContextAtPath = async (path: string) => {
  if (useNamedFoldersStore.getState().transitioning) {
    return false;
  }
  const retained = useNamedFoldersStore
    .getState()
    .sessions.find((session) => isSamePath(session.path, path));
  if (retained) return activateNamedFolder(retained.id);
  let prepared: Awaited<ReturnType<typeof openFolderContext>> | undefined;
  const activeId = useNamedFoldersStore.getState().activeId;
  if (activeId) {
    if (
      !(await runLatestOpenTransition(async (token) => {
        prepared = await openFolderContext(path, getSessionFolderOpenOptions(), token);
        throwIfCancelled(token);
        return true;
      }))
    )
      return false;
    if (useNamedFoldersStore.getState().activeId !== activeId || !(await activateNamedFolder(null)))
      return false;
  }
  return runLatestOpenTransition(async (cancellationToken) => {
    const { folderContext, indexDocument, indexError } =
      prepared ?? (await openFolderContext(path, getSessionFolderOpenOptions(), cancellationToken));
    const indexClaim =
      indexDocument && !findTabByPath(useSessionStore.getState(), indexDocument.path)
        ? await claimDocumentForWindow(indexDocument.path, { activate: false })
        : null;

    try {
      throwIfCancelled(cancellationToken);

      const session = useSessionStore.getState();
      const indexTab = indexDocument && findTabByPath(session, indexDocument.path);

      if (indexTab) {
        session.setFolderContext(folderContext);
        session.activateTab(indexTab.id);
      } else if (indexDocument && indexClaim) {
        session.openTab(toSavedDocument(indexDocument), { folderContext, preview: true });
      } else {
        session.setFolderContext(folderContext);
      }
    } finally {
      indexClaim?.dispose();
    }

    recordRecentFolderSession(folderContext.path);
    notifyFolderIndexOpenFailure(indexError);

    return true;
  });
};

export const pickAndOpenFolderContext = async () => {
  const selectedPath = await selectFolderContextPath();

  if (!selectedPath) {
    return false;
  }

  return openFolderContextAtPath(selectedPath);
};
