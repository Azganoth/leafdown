import { prepareMarkdownFileLink, formatWikiFileLinks } from "@/features/editor";
import {
  getFolderEntryErrorMessage,
  hasNavigatorAssetsAtPaths,
  isFolderEntryError,
  openFolderContextAsset,
  type ArticleNavigatorEntryActionResult,
  type ArticleNavigatorEntryActions,
  type NavigatorEntry,
  type DuplicateControl,
  type CopyDestination,
  type ArticleNavigatorEntryKind,
} from "@/features/folder-context";
import { useSettingsStore } from "@/features/preferences";
import {
  createFileInFolder,
  createDirectoryInFolder,
  deleteFolderEntries,
  duplicateFolderEntries,
  copyFolderEntries,
  confirmClipboardCopy,
  openFolderSearchInDirectory,
  prepareNavigatorLinkDrop,
  renameFolderEntry,
  useSessionStore,
} from "@/features/session";
import { requestConfirmation } from "@/lib/confirmation";
import { handleUnexpectedError, notifyOperationFailure } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { isWindowsPlatform } from "@/lib/platform";
import { notifyError, notifySuccess } from "@/lib/toast";

import { revealPathInFileManager } from "./file";

const notifyFolderEntryFailure = (title: string, error: unknown, operation: string) => {
  if (isFolderEntryError(error)) {
    notifyError(getFolderEntryErrorMessage(error, { title }));
    return;
  }

  notifyOperationFailure(title, error, operation);
};

const toActionResult = (path: string | null): ArticleNavigatorEntryActionResult =>
  path ? { outcome: "applied", path } : { outcome: "cancelled" };

export const createNavigatorEntry = async (
  parentPath: string,
  entryKind: ArticleNavigatorEntryKind,
  name: string,
): Promise<ArticleNavigatorEntryActionResult> => {
  try {
    return toActionResult(
      entryKind === "file"
        ? await createFileInFolder(parentPath, name)
        : await createDirectoryInFolder(parentPath, name),
    );
  } catch (error) {
    notifyFolderEntryFailure(
      t("commands.navigator.createEntryFailed", { entryKind }),
      error,
      "createNavigatorEntry",
    );

    return { outcome: "failed" };
  }
};

export const renameNavigatorEntry = async (
  path: string,
  name: string,
  kind: ArticleNavigatorEntryKind = "file",
): Promise<ArticleNavigatorEntryActionResult> => {
  try {
    return toActionResult(await renameFolderEntry(path, name, kind));
  } catch (error) {
    notifyFolderEntryFailure(t("commands.navigator.renameFailed"), error, "renameNavigatorEntry");

    return { outcome: "failed" };
  }
};

const deleteNavigatorEntries = async (entries: NavigatorEntry[]) => {
  try {
    const { removed, failures, skipped, cancelled } = await deleteFolderEntries(entries);
    if (!cancelled && (failures.length || skipped.length)) {
      const details = failures.map(({ entry, error }) => {
        const title = t("commands.navigator.deleteEntryFailed", { entryKind: entry.kind });
        if (!isFolderEntryError(error)) handleUnexpectedError(error, "deleteNavigatorEntries");
        const message = getFolderEntryErrorMessage(error, { title });
        return [
          entry.path,
          message.title,
          message.description === entry.path ? null : message.description,
        ]
          .filter(Boolean)
          .join("\n");
      });
      await requestConfirmation({
        title: t("commands.navigator.deleteFailures"),
        message: t("commands.navigator.deleteFailureCount", {
          count: failures.length + skipped.length,
        }),
        detail: [
          ...removed.map((path) => t("commands.navigator.removedItem", { path })),
          ...skipped.map((path) => [path, t("commands.navigator.deleteChanged")].join("\n")),
          ...details,
        ].join("\n\n"),
        confirmLabel: t("ui.dialog.close"),
      });
    }
    return removed;
  } catch (error) {
    notifyOperationFailure(t("commands.navigator.deleteFailures"), error, "deleteNavigatorEntries");
    return [];
  }
};

const duplicateNavigatorEntries = async (entries: NavigatorEntry[], control: DuplicateControl) => {
  const title = t("commands.navigator.duplicateFailed");
  try {
    const { copied, failures, skipped, cancelled, hasResults } = await duplicateFolderEntries(
      entries,
      control,
    );
    if (hasResults && (failures.length || skipped.length)) {
      const details = failures.map(({ entry, error }) => {
        if (!isFolderEntryError(error)) handleUnexpectedError(error, "duplicateNavigatorEntries");
        const message = getFolderEntryErrorMessage(error, { title });
        const path = isFolderEntryError(error) && "path" in error ? error.path : entry.path;
        return [path, message.title, message.description === path ? null : message.description]
          .filter(Boolean)
          .join("\n");
      });
      await requestConfirmation({
        title: cancelled && !failures.length ? t("commands.navigator.copyStopped") : title,
        message: t("commands.navigator.copySummary", {
          copied: copied.length,
          skipped: skipped.length,
          failed: failures.length,
        }),
        detail: [
          ...copied.map((path) => t("commands.navigator.completedItem", { path })),
          ...skipped.map((path) => t("commands.navigator.skippedItem", { path })),
          ...details,
        ].join("\n\n"),
        confirmLabel: t("ui.dialog.close"),
      });
    }
    return copied;
  } catch (error) {
    notifyFolderEntryFailure(title, error, "duplicateNavigatorEntries");
    return [];
  }
};

const copyNavigatorEntries = async (
  entries: NavigatorEntry[] | { droppedPaths: string[] },
  control: DuplicateControl,
  destination: CopyDestination,
) => {
  const moving = destination.move;
  const title = t(moving ? "commands.navigator.moveFailed" : "commands.navigator.copyFailed");
  try {
    const { copied, skipped, failures, cancelled, warnings, hasResults } = await copyFolderEntries(
      entries,
      control,
      destination,
    );
    const tree = useSessionStore.getState().folderContext?.tree;
    const hiddenAssets =
      "droppedPaths" in entries &&
      copied.length > 0 &&
      tree &&
      !useSettingsStore.getState().showAllFiles &&
      hasNavigatorAssetsAtPaths(tree, copied)
        ? t("articleNavigator.import.hiddenAssets")
        : null;
    if (!failures.length && !skipped.length && !cancelled && !warnings.length) {
      if (!copied.length) return;
      notifySuccess(
        t(moving ? "commands.navigator.moved" : "commands.navigator.copied", {
          count: copied.length,
          path: destination.parent,
        }),
        hiddenAssets ?? undefined,
      );
      return copied;
    }
    if (!hasResults) return;
    const details = [
      ...warnings,
      ...copied.map((path) =>
        t(moving ? "commands.navigator.movedItem" : "commands.navigator.completedItem", { path }),
      ),
      ...skipped.map((path) => t("commands.navigator.skippedItem", { path })),
      ...failures.map(({ entry, error }) => {
        if (!isFolderEntryError(error)) handleUnexpectedError(error, "copyNavigatorEntries");
        const message = getFolderEntryErrorMessage(error, { title });
        const failedPath = isFolderEntryError(error) && "path" in error ? error.path : entry.path;
        return [
          t(moving ? "commands.navigator.moveFailedItem" : "commands.navigator.failedItem", {
            path: entry.path,
          }),
          failedPath !== entry.path && failedPath !== message.description ? failedPath : null,
          message.title,
          message.description,
        ]
          .filter(Boolean)
          .join("\n");
      }),
    ];
    await requestConfirmation({
      title: t(
        moving
          ? cancelled
            ? "commands.navigator.moveStopped"
            : "commands.navigator.moveReport"
          : cancelled
            ? "commands.navigator.copyStopped"
            : "commands.navigator.copyReport",
      ),
      message: t(moving ? "commands.navigator.moveSummary" : "commands.navigator.copySummary", {
        copied: copied.length,
        skipped: skipped.length,
        failed: failures.length,
      }),
      detail: [...details, ...(hiddenAssets ? [hiddenAssets] : [])].join("\n\n"),
      confirmLabel: t("ui.dialog.close"),
    });
    return copied;
  } catch (error) {
    notifyFolderEntryFailure(title, error, "copyNavigatorEntries");
  }
};

export const copyFilePath = (path: string) => copyNavigatorText(path, "path");

const copyNavigatorText = async (text: string, format: "path" | "text") => {
  try {
    const clipboard = navigator.clipboard;

    if (!clipboard?.writeText) {
      throw new Error("Clipboard is unavailable.");
    }

    await clipboard.writeText(text);
    notifySuccess(
      t(format === "path" ? "commands.navigator.pathCopied" : "commands.navigator.textCopied"),
    );
  } catch (error) {
    notifyOperationFailure(
      t(
        format === "path"
          ? "commands.navigator.copyPathFailed"
          : "commands.navigator.copyTextFailed",
      ),
      error,
      "copyNavigatorText",
    );
  }
};

export const ARTICLE_NAVIGATOR_ENTRY_ACTIONS: ArticleNavigatorEntryActions = {
  prepareLinkDrop: prepareNavigatorLinkDrop,
  confirmClipboardCopy: isWindowsPlatform() ? confirmClipboardCopy : undefined,
  copyPath: (path) => void copyFilePath(path),
  copyText: (text) => void copyNavigatorText(text, "text"),
  createEntry: createNavigatorEntry,
  deleteEntries: deleteNavigatorEntries,
  duplicateEntries: duplicateNavigatorEntries,
  copyEntries: copyNavigatorEntries,
  importEntries: (droppedPaths, control, destination) =>
    copyNavigatorEntries({ droppedPaths }, control, destination),
  prepareMarkdownLink: prepareMarkdownFileLink,
  formatWikiLinks: formatWikiFileLinks,
  openExternally: (folderPath, path) => {
    void openFolderContextAsset(folderPath, path).catch((error) =>
      notifyFolderEntryFailure(t("folderContext.entryError.openFailed"), error, "openFolderAsset"),
    );
  },
  renameEntry: renameNavigatorEntry,
  searchFolder: openFolderSearchInDirectory,
  revealEntry: (path) =>
    void revealPathInFileManager(
      path,
      t("commands.navigator.openLocationFailed"),
      "revealNavigatorEntry",
    ),
};
