import { prepareMarkdownFileLink, formatWikiFileLinks } from "@/features/editor";
import {
  getFolderEntryErrorMessage,
  isFolderEntryError,
  openFolderContextAsset,
  type ArticleNavigatorEntryActionResult,
  type ArticleNavigatorEntryActions,
  type NavigatorEntry,
  type ArticleNavigatorEntryKind,
} from "@/features/folder-context";
import {
  createFileInFolder,
  createDirectoryInFolder,
  deleteFolderEntries,
  openFolderSearchInDirectory,
  prepareNavigatorLinkDrop,
  renameFolderEntry,
} from "@/features/session";
import { requestConfirmation } from "@/lib/confirmation";
import { handleUnexpectedError, notifyOperationFailure } from "@/lib/errors";
import { t } from "@/lib/i18n";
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
    const { removed, failures } = await deleteFolderEntries(entries);
    if (failures.length) {
      const details = failures.map(({ entry, error }) => {
        const title = t("commands.navigator.deleteEntryFailed", { entryKind: entry.kind });
        if (error === null) return [entry.path, t("commands.navigator.deleteChanged")].join("\n");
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
        message: t("commands.navigator.deleteFailureCount", { count: failures.length }),
        detail: details.join("\n\n"),
        confirmLabel: t("ui.dialog.close"),
      });
    }
    return removed;
  } catch (error) {
    notifyOperationFailure(t("commands.navigator.deleteFailures"), error, "deleteNavigatorEntries");
    return [];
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
  copyPath: (path) => void copyFilePath(path),
  copyText: (text) => void copyNavigatorText(text, "text"),
  createEntry: createNavigatorEntry,
  deleteEntries: deleteNavigatorEntries,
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
