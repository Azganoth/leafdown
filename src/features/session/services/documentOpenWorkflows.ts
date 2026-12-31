import {
  ENCODING_CHOICES,
  getOpenMarkdownFileErrorMessage,
  isEncodingOpenError,
  matchesActiveDocumentKey,
  openMarkdownDocument,
  toSavedDocument,
  type ActiveDocumentState,
  type TextEncodingName,
} from "@/features/document";
import { useRecentItemsStore, useSettingsStore } from "@/features/preferences";
import {
  type CancellationToken,
  isCancellationError,
  runWithCancellation,
  throwIfCancelled,
} from "@/lib/cancellation";
import { t } from "@/lib/i18n";
import type { MessageData } from "@/lib/messages";
import { getPathParts, isSameOrParentPath } from "@/lib/path";
import { notifyError, notifyErrorWithActionMenu, notifyWarning } from "@/lib/toast";

import {
  findTab,
  findTabByPath,
  getSessionFolderPath,
  useSessionStore,
  type DocumentTab,
  type TabOpenOptions,
} from "../stores/session";
import { openTransitionRunner, runBackgroundOpen } from "./sessionTasks";
import { confirmDiscardTabChanges } from "./unsavedChanges";
import { claimDocumentForWindow } from "./windowDocumentClaims";

interface OpenMarkdownFileOptions extends Pick<TabOpenOptions, "index" | "preview"> {
  /** Reads the file again into the tab already holding it, instead of only activating that tab. */
  reload?: boolean;
  /** False opens a regular tab in the background, or reloads in place. */
  activate?: boolean;
  /** Skips asking about the open tab's unsaved changes, which the caller has already settled. */
  discardConfirmed?: boolean;
  encoding?: TextEncodingName;
  recordRecent?: boolean;
  prepareReplacement?: PrepareTabReplacement;
}

export type PrepareTabReplacement = () => Promise<DocumentTab | null | false>;

export const placeOpenedDocument = (
  document: ActiveDocumentState,
  options: TabOpenOptions,
  replacement: DocumentTab | null,
) => {
  const session = useSessionStore.getState();
  const existing = replacement && findTab(session, replacement.id);
  if (
    !replacement ||
    !existing ||
    existing.generation !== replacement.generation ||
    existing.document.isDirty ||
    session.activeTabId !== existing.id
  ) {
    return session.openTab(document, options).id;
  }
  session.replaceTabDocument(existing.id, document, {
    keep: true,
    reload: true,
    viewState: options.viewState,
  });
  return existing.id;
};

/**
 * Opens a file at the requested index or after the active tab, or activates its existing tab. Only a
 * preview replaces another document, and only the clean one in the window's preview tab. Any
 * other ordinary open of the file in the preview tab keeps that tab. Breadcrumb navigation can
 * explicitly request replacement of a clean ordinary tab.
 */
export const openMarkdownFileAtPath = (
  path: string,
  {
    activate = true,
    discardConfirmed = false,
    encoding,
    index,
    preview = false,
    prepareReplacement,
    recordRecent = true,
    reload = false,
  }: OpenMarkdownFileOptions = {},
) =>
  runOpenTransition(activate || reload ? "foreground" : "background", async (cancellationToken) => {
    const session = useSessionStore.getState();
    const folderPath = getSessionFolderPath(session);
    const openTab = findTabByPath(session, path);
    const recordOpenedFile = (openedPath: string) => {
      if (recordRecent) recordRecentFile(openedPath, folderPath);
    };

    if (openTab && !reload) {
      reuseTab(openTab, activate, preview);
      recordOpenedFile(openTab.document.status === "saved" ? openTab.document.path : path);

      return true;
    }

    if (openTab) {
      return reloadTab(openTab, { activate, discardConfirmed, encoding }, cancellationToken);
    }

    const claim = await claimDocumentForWindow(path, { activate });

    if (!claim) {
      throwIfCancelled(cancellationToken);
      if (!activate) {
        notifyWarning(t("session.backgroundOpenElsewhere", { name: getPathParts(path).name }));
        return false;
      }
      recordOpenedFile(path);

      return true;
    }

    try {
      const openedPath = await openClaimedMarkdownFile(
        path,
        { activate, encoding, index, preview: activate && preview, prepareReplacement },
        cancellationToken,
      );
      if (!openedPath) return false;
      recordOpenedFile(openedPath);
      return true;
    } finally {
      claim.dispose();
    }
  });

const reuseTab = (tab: DocumentTab, activate: boolean, preview: boolean) => {
  const session = useSessionStore.getState();

  if (activate) session.activateTab(tab.id);

  if (!preview || !activate) {
    session.keepTab(tab.id);
  }
};

const openClaimedMarkdownFile = async (
  path: string,
  {
    encoding,
    prepareReplacement,
    ...tabOptions
  }: Pick<OpenMarkdownFileOptions, "encoding" | "index" | "prepareReplacement"> & {
    activate: boolean;
    preview: boolean;
  },
  cancellationToken: CancellationToken,
) => {
  const openedDocument = await openMarkdownDocument(path, cancellationToken, encoding);
  const { parentFolderPath: _parentFolderPath, ...documentFields } = openedDocument;
  const replacement = prepareReplacement ? await prepareReplacement() : null;
  throwIfCancelled(cancellationToken);
  if (replacement === false) return null;
  const session = useSessionStore.getState();
  const tabOpenedMeanwhile = findTabByPath(session, documentFields.path);

  if (tabOpenedMeanwhile) {
    reuseTab(tabOpenedMeanwhile, tabOptions.activate, tabOptions.preview);
    return documentFields.path;
  }

  placeOpenedDocument(toSavedDocument(documentFields), tabOptions, replacement);

  return documentFields.path;
};

/**
 * The editor keeps its state across a same-path update, so a reload must say when the text
 * changed. The tab's text predates any edits, so an edited document is replaced: its edits were
 * already discarded to reload it.
 */
const reloadTab = async (
  tab: DocumentTab,
  {
    activate,
    discardConfirmed,
    encoding,
  }: Pick<OpenMarkdownFileOptions, "activate" | "discardConfirmed" | "encoding">,
  cancellationToken: CancellationToken,
) => {
  if (
    !discardConfirmed &&
    !(await runWithCancellation(cancellationToken, () => confirmDiscardTabChanges([tab.id])))
  ) {
    return false;
  }

  const path = tab.document.status === "saved" ? tab.document.path : null;

  if (!path) {
    return false;
  }

  const openedDocument = await openMarkdownDocument(path, cancellationToken, encoding);
  const { parentFolderPath: _parentFolderPath, ...documentFields } = openedDocument;
  const savedDocument = toSavedDocument(documentFields);
  const session = useSessionStore.getState();
  const latestTab = findTab(session, tab.id);

  if (!latestTab || !matchesActiveDocumentKey(latestTab.document, path)) {
    return false;
  }

  session.replaceTabDocument(tab.id, savedDocument, {
    reload: latestTab.document.isDirty || latestTab.document.content !== savedDocument.content,
  });

  if (activate) {
    session.activateTab(tab.id);
  }

  return true;
};

export const notifyOpenMarkdownFileError = (
  error: unknown,
  message: MessageData = getOpenMarkdownFileErrorMessage(error),
) => {
  if (!isEncodingOpenError(error)) {
    notifyError(message);
    return;
  }

  notifyErrorWithActionMenu(message, {
    label: t("session.reopenWithEncoding"),
    items: ENCODING_CHOICES.map((choice) => ({
      label: t(choice.labelId),
      run: () => void reopenMarkdownFileWithChosenEncoding(error.path, choice.name),
    })),
  });
};

export const reopenMarkdownFileWithChosenEncoding = async (
  path: string,
  encoding: TextEncodingName,
) => {
  try {
    const opened = await openMarkdownFileAtPath(path, { encoding, reload: true });

    return opened;
  } catch (error) {
    notifyOpenMarkdownFileError(error);
    return false;
  }
};

export const runLatestOpenTransition = async (
  transition: (cancellationToken: CancellationToken) => Promise<boolean>,
) => runOpenTransition("foreground", transition);

const runOpenTransition = async (
  mode: "foreground" | "background",
  transition: (cancellationToken: CancellationToken) => Promise<boolean>,
) => {
  try {
    return mode === "background"
      ? await runBackgroundOpen(transition)
      : await openTransitionRunner.run(transition);
  } catch (error) {
    if (isCancellationError(error)) {
      return false;
    }

    throw error;
  }
};

export const recordRecentFolderSession = (folderPath: string) => {
  if (!useSettingsStore.getState().recordRecentItems) {
    return;
  }

  recordRecentFolder(folderPath);
};

export const recordRecentFile = (filePath: string, folderPath: string | null) => {
  if (
    !useSettingsStore.getState().recordRecentItems ||
    (folderPath && isSameOrParentPath(folderPath, filePath))
  ) {
    return;
  }

  useRecentItemsStore.getState().recordRecentFile(filePath);
};

const recordRecentFolder = (folderPath: string) => {
  useRecentItemsStore.getState().recordRecentFolder(folderPath);
};

export const notifyFolderIndexOpenFailure = (error: unknown) => {
  if (!error) {
    return;
  }

  const indexError = getOpenMarkdownFileErrorMessage(error);

  notifyOpenMarkdownFileError(error, {
    title: t("session.openFolderIndexFailed"),
    description: indexError.description ?? indexError.title,
  });
};
