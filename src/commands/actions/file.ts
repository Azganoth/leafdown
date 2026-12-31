import {
  getOpenMarkdownFileErrorMessage,
  getSaveMarkdownFileErrorMessage,
  getWriteHtmlExportErrorMessage,
  isWriteHtmlExportError,
} from "@/features/document";
import type { HtmlExportWarning } from "@/features/editor";
import {
  getOpenFolderContextErrorMessage,
  useArticleNavigatorStore,
} from "@/features/folder-context";
import { useFolderSearchStore } from "@/features/folder-search";
import { useRecentItemsStore, useSettingsStore } from "@/features/preferences";
import {
  closeActiveMarkdownDocument,
  closeFolderContext as closeFolderContextWorkflow,
  createNewMarkdownDocument,
  exportActiveMarkdownDocumentAsHtml,
  notifyOpenMarkdownFileError,
  openFolderContextAtPath,
  openMarkdownFileAtPath,
  parkFolderSession as parkFolderSessionWorkflow,
  pickAndOpenFolderContext,
  pickAndOpenMarkdownFile,
  reopenClosedMarkdownTab,
  saveActiveMarkdownDocument,
  saveActiveMarkdownDocumentAs,
  saveDocumentTab,
  saveDocumentTabAs,
  saveMarkdownCopy,
  showNamedFolders,
} from "@/features/session";
import { sessionPlatform, filePlatform } from "@/features/storage";

export const openNamedFolders = () => {
  showNamedFolders();
};
import { notifyOperationFailure } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { notifyError, notifyExport } from "@/lib/toast";

import {
  getActiveArticleAncestorPaths,
  getActiveSavedFilePath,
  type AppCommandContext,
} from "../context";
import { disabled, enabled } from "../statePrimitives";
import { useCommandUIStore } from "../stores/commandUi";

const saveWithFeedback = async (saveFn: () => Promise<boolean>) => {
  try {
    await saveFn();
  } catch (error) {
    notifyError(getSaveMarkdownFileErrorMessage(error));
  }
};

const runBooleanCommand = async (
  operation: () => Promise<boolean>,
  handleError: (error: unknown) => void,
) => {
  try {
    await operation();
  } catch (error) {
    handleError(error);
  }
};

const documentOnly = (activeDocument: AppCommandContext["activeDocument"]) =>
  activeDocument ? enabled() : disabled("No document is open.");

export const openRecentMarkdownFile = async (path: string) => {
  await runBooleanCommand(
    () => openMarkdownFileAtPath(path),
    (error) =>
      notifyOpenMarkdownFileError(
        error,
        getOpenMarkdownFileErrorMessage(error, {
          title: t("commands.file.openRecentFileFailed"),
        }),
      ),
  );
};

export const openRecentFolderContext = async (path: string) => {
  await runBooleanCommand(
    () => openFolderContextAtPath(path),
    (error) =>
      notifyError(
        getOpenFolderContextErrorMessage(error, {
          title: t("commands.file.openRecentFolderFailed"),
        }),
      ),
  );
};

export const createUntitledDocument = async () => {
  await runBooleanCommand(createNewMarkdownDocument, (error) =>
    notifyOperationFailure(
      t("commands.file.createDocumentFailed"),
      error,
      "createUntitledDocument",
    ),
  );
};

export const openMarkdownFile = async () => {
  await runBooleanCommand(pickAndOpenMarkdownFile, (error) => notifyOpenMarkdownFileError(error));
};

export const openFolderContext = async () => {
  await runBooleanCommand(pickAndOpenFolderContext, (error) =>
    notifyError(getOpenFolderContextErrorMessage(error)),
  );
};

export const clearRecentItems = () => {
  useRecentItemsStore.getState().clearRecentItems();
};

export const saveDocument = async () => {
  await saveWithFeedback(saveActiveMarkdownDocument);
};

export const saveDocumentAs = async () => {
  await saveWithFeedback(saveActiveMarkdownDocumentAs);
};

export const saveDocumentCopy = () => saveWithFeedback(() => saveMarkdownCopy());

const tabSaveActions = { save: saveDocumentTab, as: saveDocumentTabAs, copy: saveMarkdownCopy };

export const saveTabDocument = (tabId: string, action: keyof typeof tabSaveActions = "save") =>
  saveWithFeedback(() => tabSaveActions[action](tabId));

const LISTED_EXPORT_WARNING_COUNT = 3;

const describeHtmlExportWarning = (warning: HtmlExportWarning) => {
  switch (warning.kind) {
    case "image":
      return t(`commands.file.exportWarning.image.${warning.reason}`, { target: warning.target });
    case "diagram":
      return t("commands.file.exportWarning.diagram");
    case "mathFonts":
      return t("commands.file.exportWarning.mathFonts");
  }
};

export const exportDocumentAsHtml = async () => {
  try {
    const outcome = await exportActiveMarkdownDocumentAsHtml();

    if (outcome.status !== "exported") {
      return;
    }

    const reveal = {
      label: t("commands.file.showExport"),
      run: () => void openFileLocation(outcome.path),
    };
    if (outcome.warnings.length === 0) {
      notifyExport(
        "success",
        { title: t("commands.file.exported"), description: outcome.path },
        reveal,
      );
      return;
    }

    const listed = outcome.warnings
      .slice(0, LISTED_EXPORT_WARNING_COUNT)
      .map(describeHtmlExportWarning);
    const unlisted = outcome.warnings.length - listed.length;

    notifyExport(
      "warning",
      {
        title: t("commands.file.exportedWithWarnings", { count: outcome.warnings.length }),
        description: [
          ...listed,
          ...(unlisted > 0 ? [t("commands.file.exportWarning.more", { count: unlisted })] : []),
        ].join(" "),
      },
      reveal,
    );
  } catch (error) {
    if (isWriteHtmlExportError(error)) {
      notifyExport("error", getWriteHtmlExportErrorMessage(error), {
        label: t("commands.file.retryExport"),
        run: () => void exportDocumentAsHtml(),
      });
      return;
    }

    notifyOperationFailure(t("document.exportError.fallback"), error, "exportDocumentAsHtml");
  }
};

export const revealPathInFileManager = async (
  path: string,
  failureTitle: string,
  operation: string,
) => {
  try {
    await filePlatform.revealItemInDir(path);
  } catch (error) {
    notifyOperationFailure(failureTitle, error, operation);
  }
};

export const openLocation = async (context: AppCommandContext) => {
  const activeFilePath = getActiveSavedFilePath(context);
  if (activeFilePath) {
    await openFileLocation(activeFilePath);
  }
};

export const openFileLocation = (path: string) =>
  revealPathInFileManager(path, t("commands.file.openLocationFailed"), "openLocation");

export const revealFileInSidebar = (path: string, ancestorPaths: string[]) => {
  useFolderSearchStore.getState().closeFolderSearch();
  useSettingsStore.getState().updateSetting("sidebarVisible", true);
  useArticleNavigatorStore.getState().requestReveal(path, ancestorPaths);
};

export const revealInSidebar = (context: AppCommandContext) => {
  const activeFilePath = getActiveSavedFilePath(context);
  const activeArticleAncestorPaths = getActiveArticleAncestorPaths(context);

  if (activeFilePath && activeArticleAncestorPaths) {
    revealFileInSidebar(activeFilePath, activeArticleAncestorPaths);
  }
};

export const openPreferences = () => {
  useCommandUIStore.getState().setPreferencesOpen(true);
};

export const closeDocument = async () => {
  await runBooleanCommand(closeActiveMarkdownDocument, (error) =>
    notifyOperationFailure(t("commands.file.closeDocumentFailed"), error, "closeDocument"),
  );
};

export const reopenClosedTab = async () => {
  await runBooleanCommand(reopenClosedMarkdownTab, (error) => notifyOpenMarkdownFileError(error));
};

export const getReopenClosedTabState = (context: AppCommandContext) =>
  context.hasClosedTabs ? enabled() : disabled(t("commands.file.noClosedTab"));

export const closeFolderContext = async () => {
  await runBooleanCommand(closeFolderContextWorkflow, (error) =>
    notifyOperationFailure(t("commands.file.closeFolderFailed"), error, "closeFolderContext"),
  );
};

export const parkFolderSession = async () => {
  await runBooleanCommand(parkFolderSessionWorkflow, (error) =>
    notifyOperationFailure(t("commands.file.parkFolderFailed"), error, "parkFolderSession"),
  );
};

export const closeWindow = async () => {
  try {
    await sessionPlatform.closeWindow();
  } catch (error) {
    notifyOperationFailure(t("commands.file.closeWindowFailed"), error, "closeWindow");
  }
};

export const openNewWindow = async () => {
  try {
    await sessionPlatform.openNewWindow();
  } catch (error) {
    notifyOperationFailure(t("commands.file.newWindowFailed"), error, "openNewWindow");
  }
};

/** Closes every window in turn, each asking about its own unsaved documents. */
export const quit = async () => {
  try {
    await sessionPlatform.quitApplication();
  } catch (error) {
    notifyOperationFailure(t("commands.file.quitFailed"), error, "quit");
  }
};

export const getClearRecentItemsState = (context: AppCommandContext) =>
  context.recentItems.recentFiles.length > 0 || context.recentItems.recentFolders.length > 0
    ? enabled()
    : disabled("No recent items are available.");

export const getSaveDocumentState = (context: AppCommandContext) =>
  !context.activeDocument
    ? disabled("No document is open.")
    : context.activeDocument.status === "saved" &&
        !context.activeDocument.isDirty &&
        !context.tabs.activePreview
      ? disabled("The saved document is clean.")
      : enabled();

export const getSaveDocumentAsState = (context: AppCommandContext) =>
  documentOnly(context.activeDocument);

export const getExportDocumentAsHtmlState = (context: AppCommandContext) =>
  documentOnly(context.activeDocument);

export const getOpenLocationState = (context: AppCommandContext) =>
  context.activeDocument?.status === "saved"
    ? enabled()
    : disabled("The active document has no file path.");

export const getRevealInSidebarState = (context: AppCommandContext) =>
  getActiveArticleAncestorPaths(context)
    ? enabled()
    : disabled("The active file is not available in the current sidebar.");

export const getCloseDocumentState = (context: AppCommandContext) =>
  documentOnly(context.activeDocument);

export const getCloseFolderState = (context: AppCommandContext) =>
  context.folderContext || context.folderContextLoading || context.retainedFolderOpen
    ? enabled()
    : disabled("No folder context is open.");

export const getParkFolderState = (context: AppCommandContext) =>
  context.retainedFolderOpen ? enabled() : disabled("No retained folder session is open.");
