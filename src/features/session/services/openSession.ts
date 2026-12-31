import { selectMarkdownFilePath, toSavedDocument } from "@/features/document";
import {
  getOpenFolderContextErrorMessage,
  openFolderContext,
  selectFolderContextPath,
} from "@/features/folder-context";
import { documentProvider, sessionPlatform, type Bookmark } from "@/features/storage";
import { throwIfCancelled } from "@/lib/cancellation";
import { notifyOperationFailure } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { isSameOrParentPath, isSamePath } from "@/lib/path";
import { isTaggedPayload } from "@/lib/taggedPayload";
import { notifyError } from "@/lib/toast";

import { useNamedFoldersStore } from "../stores/namedFolders";
import { findTabByPath, getSessionFolderPath, useSessionStore } from "../stores/session";
import { getBookmarkError } from "./bookmarkErrors";
import {
  notifyOpenMarkdownFileError,
  notifyFolderIndexOpenFailure,
  recordRecentFile,
  recordRecentFolderSession,
  runLatestOpenTransition,
  openMarkdownFileAtPath as openDocument,
} from "./documentOpenWorkflows";
import { getSessionFolderOpenOptions } from "./folderContextOptions";
import { openParkedDocument } from "./keptSession";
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
      try {
        const folder = getSessionFolderPath(useSessionStore.getState());
        const opened = await openParkedDocument(error.contextId, error.path, args[1]?.index);
        if (opened && args[1]?.recordRecent !== false) recordRecentFile(error.path, folder);
        return opened;
      } catch (transferError) {
        notifyError({ title: getBookmarkError(transferError).message });
        return false;
      }
    }
    throw error;
  }
};
/**
 * Serialize initial and routed launches after session restoration, since a newer open
 * cancels one still in progress.
 */
export const openLaunchDocuments = () => {
  const opened = launchDocumentsOpened.then(async () => {
    let openedAny = false;

    for (const launch of await sessionPlatform.takeLaunchDocumentPaths()) {
      const standalone = typeof launch === "string";
      openedAny =
        (await openLaunchPath(standalone ? launch : launch.path, standalone)) || openedAny;
    }

    return openedAny;
  });

  launchDocumentsOpened = opened.catch(() => undefined);

  return opened;
};

const openLaunchPath = async (path: string, recordRecent: boolean) => {
  if (findTabByPath(useSessionStore.getState(), path))
    return openLaunchDocument(path, recordRecent);

  try {
    if ((await documentProvider.inspectEntry(path)) === "file") {
      return openLaunchDocument(path, recordRecent);
    }
  } catch (error) {
    // A missing file may still have a draft in a retained folder session.
    if (isTaggedPayload(error, ["missingPath"])) return openLaunchDocument(path, recordRecent);

    const title = t("session.inspectLaunchPathFailed", { path });
    if (isTaggedPayload(error, ["invalidPath", "permissionDenied", "metadataFailed"])) {
      notifyError({
        title,
        description: typeof error.message === "string" ? error.message : undefined,
      });
    } else {
      notifyOperationFailure(title, error, "inspectLaunchPath");
    }
    return false;
  }

  try {
    return await openFolderContextAtPath(path);
  } catch (error) {
    notifyError(getOpenFolderContextErrorMessage(error));
    return false;
  }
};

const openLaunchDocument = async (path: string, recordRecent = true) => {
  try {
    return await openMarkdownFileAtPath(path, { recordRecent });
  } catch (error) {
    notifyOpenMarkdownFileError(error);
    return false;
  }
};

export const openFileInNewWindow = async (path: string) => {
  const session = useSessionStore.getState();
  if (!findTabByPath(session, path)) {
    const folder = getSessionFolderPath(session);
    await sessionPlatform.openFileInNewWindow(path, !folder || !isSameOrParentPath(folder, path));
    return true;
  }
  return openLaunchDocument(path);
};

export const openBookmark = async (bookmark: Bookmark, newWindow = false) => {
  if (!bookmark.isFile)
    return newWindow
      ? activateNamedFolder(bookmark.contextId, true)
      : activateNamedFolder(bookmark.contextId);
  return newWindow ? openFileInNewWindow(bookmark.path) : openLaunchDocument(bookmark.path);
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
