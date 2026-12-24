import { MARKDOWN_FILE_EXTENSIONS } from "@/features/document";
import {
  createFolderContextFile,
  createFolderDirectory,
  getScanFolderContextErrorMessage,
  getTrashKind,
  isFolderEntryError,
  type NavigatorEntry,
  renameFolderContextEntry,
  trashFolderContextEntry,
  useArticleNavigatorStore,
} from "@/features/folder-context";
import { useRecentItemsStore, useSettingsStore } from "@/features/preferences";
import { requestConfirmation } from "@/lib/confirmation";
import { handleUnexpectedError } from "@/lib/errors";
import { t } from "@/lib/i18n";
import {
  getPathParts,
  isSameOrParentPath,
  isSameNullablePath,
  PathSet,
  rebasePath,
} from "@/lib/path";
import { notifyError } from "@/lib/toast";

import { useSessionStore, type DocumentTab } from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import { runAfterPendingSaves } from "./documentWorkflows";
import { checkDocumentFile } from "./externalChanges";
import { refreshFolderContext } from "./folderContextWorkflows";
import { notifyOpenMarkdownFileError, openMarkdownFileAtPath } from "./openSession";
import { confirmDiscardTabChanges } from "./unsavedChanges";
import { notifyDocumentsMoved, notifyDocumentsRemoved } from "./windowDocumentsApi";

interface DeleteFailure {
  entry: NavigatorEntry;
  error: unknown;
}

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
  kind: NavigatorEntry["kind"] = "file",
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

const confirmDelete = (entries: NavigatorEntry[]) => {
  const trash = getTrashKind();
  const { kind, path } = entries[0];
  const { name } = getPathParts(path);
  const multiple = entries.length > 1;
  return requestConfirmation({
    title: multiple
      ? t("session.deleteEntry.batchTitle")
      : t("session.deleteEntry.title", { kind }),
    message: multiple
      ? t("session.deleteEntry.batchMessage", { count: entries.length, trash })
      : t(
          kind === "directory"
            ? "session.deleteEntry.folderMessage"
            : "session.deleteEntry.fileMessage",
          { name, trash },
        ),
    detail: multiple
      ? entries.map((entry) => entry.path).join("\n")
      : kind === "file" && isArticle(path)
        ? t("drawing.trash", { path })
        : path,
    confirmLabel: t("session.deleteEntry.confirm", { trash }),
    cancelLabel: t("session.deleteEntry.cancel"),
  });
};

export const deleteFolderEntries = async (entries: NavigatorEntry[]) => {
  const folderPath = getFolderContextPath();
  const removed: string[] = [];
  const failures: DeleteFailure[] = [];
  const result = { removed, failures };
  if (!folderPath || !entries.length || !(await confirmDelete(entries))) return result;

  const affected = entries.flatMap(({ path }) => getTabsInside(path));
  const approved = new Map(affected.map((tab) => [tab.id, tab.document]));
  const edited = new PathSet();
  const subscription = documentEditorBridge.onDidChangeContent((path) => edited.add(path));
  try {
    if (!(await confirmDiscardTabChanges(affected.map((tab) => tab.id)))) return result;

    const retained: string[] = [];
    const canClose = ({ document, id }: DocumentTab) =>
      document.status === "saved" &&
      !edited.has(document.path) &&
      (!document.isDirty || approved.get(id) === document);
    await runAfterPendingSaves(async () => {
      for (const entry of entries) {
        const { path } = entry;
        if (
          !isSameNullablePath(folderPath, getFolderContextPath()) ||
          !getTabsInside(path).every(canClose)
        ) {
          failures.push({ entry, error: null });
          continue;
        }
        try {
          await trashFolderContextEntry({
            directory: entry.kind === "directory",
            folderPath,
            path,
          });
        } catch (error) {
          failures.push({ entry, error });
          if (!isFolderEntryError(error) || error.kind !== "partialTrash") continue;
        }
        removed.push(path);
        const closing: string[] = [];
        for (const tab of getTabsInside(path)) {
          if (canClose(tab)) closing.push(tab.id);
          else if (tab.document.status === "saved") retained.push(tab.document.path);
        }
        useSessionStore.getState().closeTabs(closing);
        await notifyDocumentsRemoved(path).catch((error) =>
          handleUnexpectedError(error, "notifyDocumentsRemoved"),
        );
      }

      if (removed.length) await refreshAfterFolderEntryChange();
    });
    await Promise.all(
      retained.map((path) =>
        checkDocumentFile(path).catch((error) =>
          handleUnexpectedError(error, "checkTrashedDocument"),
        ),
      ),
    );
    return result;
  } finally {
    subscription.dispose();
  }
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

const getTabsInside = (path: string) =>
  useSessionStore
    .getState()
    .tabs.filter(
      ({ document }) => document.status === "saved" && isSameOrParentPath(path, document.path),
    );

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
