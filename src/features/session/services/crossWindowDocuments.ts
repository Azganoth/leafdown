import { useArticleNavigatorStore, scanFolderContext } from "@/features/folder-context";
import { CancellationToken } from "@/lib/cancellation";
import { isSameOrParentPath, isSamePath, rebasePath } from "@/lib/path";

import { findTabByPath, useSessionStore } from "../stores/session";
import { runAfterPendingSaves } from "./documentWorkflows";
import { checkDocumentFile } from "./externalChanges";
import { getSessionFolderScanOptions } from "./folderContextOptions";
import { moveOpenDocuments } from "./folderEntryWorkflows";
import { activateDocumentTab } from "./tabWorkflows";

/** Shows a document this window holds when another window was asked to open it. */
export const showDocumentOpenedElsewhere = (path: string) => {
  const tab = findTabByPath(useSessionStore.getState(), path);

  if (!tab) return false;
  useSessionStore.getState().keepTab(tab.id);
  return activateDocumentTab(tab.id);
};

/**
 * Follows a rename made in another window, moving the tabs under the old path with their unsaved
 * changes, as the window that renamed moves its own.
 */
export const followDocumentsMovedElsewhere = (
  fromPath: string,
  toPath: string,
  drawingVersions?: [string, string],
) =>
  runAfterPendingSaves(async () => {
    moveOpenDocuments(fromPath, toPath, drawingVersions);
    const root = useSessionStore.getState().folderContext?.path;
    if (!root) return;
    const next = rebasePath(root, fromPath, toPath);
    if (!next && !isSameOrParentPath(root, fromPath) && !isSameOrParentPath(root, toPath)) return;
    const context = await scanFolderContext(next ?? root, getSessionFolderScanOptions());
    const current = useSessionStore.getState().folderContext;
    if (current && isSamePath(current.path, root)) {
      useSessionStore.getState().setFolderContext(context);
      useArticleNavigatorStore.getState().moveDirectoryPaths(fromPath, toPath, context.path);
    }
  });

/** Checks the documents under a path another window deleted, so their tabs show the file missing. */
export const checkDocumentsRemovedElsewhere = async (path: string) => {
  const removedPaths = useSessionStore
    .getState()
    .tabs.flatMap(({ document }) =>
      document.status === "saved" && isSameOrParentPath(path, document.path) ? [document.path] : [],
    );

  await Promise.all(
    removedPaths.map((removedPath) => checkDocumentFile(removedPath, CancellationToken.None)),
  );
};
