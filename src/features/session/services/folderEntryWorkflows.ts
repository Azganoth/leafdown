import { MARKDOWN_FILE_EXTENSIONS } from "@/features/document";
import {
  createFolderContextFile,
  createFolderDirectory,
  getScanFolderContextErrorMessage,
  getTrashKind,
  renameFolderContextEntry,
  trashFolderContextEntry,
  useArticleNavigatorStore,
} from "@/features/folder-context";
import { useRecentItemsStore, useSettingsStore } from "@/features/preferences";
import { requestConfirmation } from "@/lib/confirmation";
import { handleUnexpectedError } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { getPathParts, isSameOrParentPath, rebasePath } from "@/lib/path";
import { notifyError } from "@/lib/toast";

import { useSessionStore } from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import { runAfterPendingSaves } from "./documentWorkflows";
import { refreshFolderContext } from "./folderContextWorkflows";
import { notifyOpenMarkdownFileError, openMarkdownFileAtPath } from "./openSession";
import { confirmDiscardTabChanges } from "./unsavedChanges";
import { notifyDocumentsMoved, notifyDocumentsRemoved } from "./windowDocumentsApi";

export type FolderEntryKind = "directory" | "file";

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

const isArticle = (path: string) =>
  MARKDOWN_FILE_EXTENSIONS.includes(extensionOf(getPathParts(path).name));

export const createFileInFolder = async (parentPath: string, name: string) => {
  const folderPath = getFolderContextPath();

  if (!folderPath) {
    return null;
  }

  const path = await createFolderContextFile({
    defaultExtension: useSettingsStore.getState().defaultNewDocumentExtension,
    showAllFiles: useSettingsStore.getState().showAllFiles,
    folderPath,
    name,
    parentPath,
  });

  await refreshAfterFolderEntryChange();

  if (!isArticle(path)) return path;

  try {
    await openMarkdownFileAtPath(path);
  } catch (error) {
    notifyOpenMarkdownFileError(error);
  }

  return path;
};

export const createDirectoryInFolder = async (parentPath: string, name: string) => {
  const folderPath = getFolderContextPath();

  if (!folderPath) {
    return null;
  }

  const path = await createFolderDirectory({ folderPath, name, parentPath });

  await refreshAfterFolderEntryChange();

  return path;
};

export const renameFolderEntry = async (
  path: string,
  name: string,
  kind: FolderEntryKind = "file",
) => {
  const previous = getPathParts(path).name;
  if (kind === "file" && !isArticle(path) && extensionOf(previous) !== extensionOf(name)) {
    const confirmed = await requestConfirmation({
      title: t("session.renameAsset.title"),
      message: t("session.renameAsset.message", { previous, name }),
      detail: t("session.renameAsset.detail"),
      confirmLabel: t("articleNavigator.menu.rename"),
      cancelLabel: t("session.deleteEntry.cancel"),
    });
    if (!confirmed) return null;
  }
  return runAfterPendingSaves(async () => {
    const folderPath = getFolderContextPath();

    if (!folderPath) {
      return null;
    }

    const { path: nextPath, drawingVersions } = await renameFolderContextEntry({
      directory: kind === "directory",
      folderPath,
      name,
      path,
    });

    if (nextPath !== path) {
      moveOpenDocuments(path, nextPath, drawingVersions);
      useRecentItemsStore.getState().moveRecentPaths(path, nextPath);
      useArticleNavigatorStore.getState().moveDirectoryPaths(path, nextPath);
      await notifyDocumentsMoved(path, nextPath, drawingVersions).catch((error) =>
        handleUnexpectedError(error, "notifyDocumentsMoved"),
      );
      await refreshAfterFolderEntryChange();
    }

    return nextPath;
  });
};

export const deleteFolderEntry = async (path: string, kind: FolderEntryKind) => {
  const folderPath = getFolderContextPath();

  if (!folderPath) {
    return false;
  }

  const trash = getTrashKind();
  const { name } = getPathParts(path);
  const confirmed = await requestConfirmation({
    title: t("session.deleteEntry.title", { kind }),
    message: t(
      kind === "directory"
        ? "session.deleteEntry.folderMessage"
        : "session.deleteEntry.fileMessage",
      { name, trash },
    ),
    detail: kind === "file" && isArticle(path) ? t("drawing.trash", { path }) : path,
    confirmLabel: t("session.deleteEntry.confirm", { trash }),
    cancelLabel: t("session.deleteEntry.cancel"),
  });

  if (!confirmed || !(await confirmDiscardTabChanges(getTabIdsInside(path)))) {
    return false;
  }

  return runAfterPendingSaves(async () => {
    await trashFolderContextEntry({ directory: kind === "directory", folderPath, path });

    useSessionStore.getState().closeTabs(getTabIdsInside(path));

    await notifyDocumentsRemoved(path).catch((error) =>
      handleUnexpectedError(error, "notifyDocumentsRemoved"),
    );
    await refreshAfterFolderEntryChange();

    return true;
  });
};

// The change already happened, so a failed rescan is reported without undoing it; the folder
// watcher converges on the same tree once its next scan succeeds.
const refreshAfterFolderEntryChange = async () => {
  try {
    await refreshFolderContext();
  } catch (error) {
    notifyError(getScanFolderContextErrorMessage(error));
  }
};

const getFolderContextPath = () => useSessionStore.getState().folderContext?.path ?? null;

const getTabIdsInside = (path: string) =>
  useSessionStore
    .getState()
    .tabs.filter(
      ({ document }) => document.status === "saved" && isSameOrParentPath(path, document.path),
    )
    .map((tab) => tab.id);

// The editor is keyed by the document path, so a moved document remounts from the Markdown its
// editor holds now rather than from content that may predate the latest edit.
export const moveOpenDocuments = (
  fromPath: string,
  toPath: string,
  drawingVersions?: [string, string],
) => {
  const session = useSessionStore.getState();

  for (const { document, id } of session.tabs) {
    if (document.status !== "saved") {
      continue;
    }

    const nextPath = rebasePath(document.path, fromPath, toPath);

    if (nextPath !== null) {
      const current = document.drawing;
      session.replaceTabDocument(id, {
        ...document,
        ...(drawingVersions &&
          current?.fingerprint === drawingVersions[0] && {
            drawing: { ...current, fingerprint: drawingVersions[1] },
          }),
        content: documentEditorBridge.getMarkdown(document.path) ?? document.content,
        path: nextPath,
      });
    }
  }
};
