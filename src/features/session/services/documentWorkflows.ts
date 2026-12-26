import {
  drawingChange,
  hasDrawingFrame,
  ensureMarkdownExtension,
  formatEncodingName,
  formatMarkdownForSave,
  formatUnrepresentableCharacters,
  getActiveDocumentKey,
  isSaveMarkdownFileError,
  isUnrepresentableCharactersError,
  NEW_DOCUMENT_ENCODING,
  saveMarkdownDocument,
  selectMarkdownSavePath,
  toSavedDocument,
  toUntitledDocument,
  UTF8_ENCODING,
  type ActiveDocumentState,
  type DocumentEncoding,
  type LineEnding,
  type SavedDocumentState,
  type SaveMarkdownFileError,
  type UnrepresentableCharactersError,
} from "@/features/document";
import { scanFolderContext } from "@/features/folder-context";
import { useSettingsStore } from "@/features/preferences";
import { documentProvider, filePlatform } from "@/features/storage";

import { saveTaskQueue } from "./sessionTasks";
export { runAfterPendingSaves } from "./sessionTasks";
import { requestConfirmation } from "@/lib/confirmation";
import { t } from "@/lib/i18n";
import { getPathParts, isSameOrParentPath, isSamePath } from "@/lib/path";
import { notifyError, notifySuccess } from "@/lib/toast";

import {
  findCurrentTab,
  findTab,
  findTabByDocumentKey,
  findTabByPath,
  getActiveTab,
  getSessionFolderPath,
  useSessionStore,
  type DocumentTab,
} from "../stores/session";
import {
  getDocumentName,
  getNextUntitledNumber,
  toUntitledDocumentId,
} from "../utils/documentNames";
import { documentEditorBridge } from "./documentEditorBridge";
import { getSessionFolderScanOptions } from "./folderContextOptions";
import { confirmDiscardTabChanges } from "./unsavedChanges";
import { claimDocumentForWindow } from "./windowDocumentClaims";

interface SerializedDocumentForSave {
  content: string;
  lineEnding: LineEnding;
  encoding: DocumentEncoding;
}

/** A tab together with the version of its document a workflow started from. */
interface TabVersion {
  tabId: string;
  generation: number;
}

const toTabVersion = ({ generation, id }: DocumentTab): TabVersion => ({
  tabId: id,
  generation,
});

const getCurrentDocument = ({ generation, tabId }: TabVersion) =>
  findCurrentTab(useSessionStore.getState(), tabId, generation)?.document ?? null;

export const createNewMarkdownDocument = async () => {
  const { defaultNewDocumentLineEnding } = useSettingsStore.getState();
  const { tabs } = useSessionStore.getState();
  const number = getNextUntitledNumber(tabs.map((tab) => tab.document));

  const tab = useSessionStore.getState().openTab(
    toUntitledDocument({
      id: toUntitledDocumentId(number),
      content: "",
      lineEnding: defaultNewDocumentLineEnding,
      encoding: NEW_DOCUMENT_ENCODING,
    }),
  );
  documentEditorBridge.focusWhenShown(getActiveDocumentKey(tab.document));

  return true;
};

export const closeDocumentTabs = async (tabIds: readonly string[], { remember = false } = {}) => {
  const requested = new Set(tabIds);
  const closing = useSessionStore.getState().tabs.filter((tab) => requested.has(tab.id));
  const closingIds = closing.map((tab) => tab.id);
  if (!closing.length || !(await confirmDiscardTabChanges(closingIds))) {
    return false;
  }

  const session = useSessionStore.getState();
  // A confirmation only covers the documents and unsaved edits present when it opened.
  if (
    closing.some((tab) => {
      const current = findTab(session, tab.id);
      return (
        current &&
        (current.generation !== tab.generation ||
          (current.document.isDirty && current.document !== tab.document))
      );
    })
  ) {
    return false;
  }

  const activeTabCloses = session.activeTabId !== null && requested.has(session.activeTabId);
  session.closeTabs(closingIds, { remember });

  const nextActiveTab = getActiveTab(useSessionStore.getState());

  if (activeTabCloses && nextActiveTab) {
    documentEditorBridge.focusWhenShown(getActiveDocumentKey(nextActiveTab.document));
  }

  return true;
};

export const closeDocumentTab = (tabId: string) => closeDocumentTabs([tabId], { remember: true });

export const closeActiveMarkdownDocument = async () => {
  const { activeTabId } = useSessionStore.getState();

  return activeTabId ? closeDocumentTab(activeTabId) : false;
};

export const saveDocumentTab = (tabId: string) =>
  saveTaskQueue.run(async () => {
    const tab = findTab(useSessionStore.getState(), tabId);

    return tab ? saveDocumentNow(toTabVersion(tab)) : false;
  });

// The tab is taken when the command is given, since another tab may be active by the time a
// queued save runs. Saving a clean preview keeps its tab and has nothing to write.
export const saveActiveMarkdownDocument = () => {
  const session = useSessionStore.getState();
  const activeTab = getActiveTab(session);

  if (activeTab?.preview && activeTab.document.status === "saved" && !activeTab.document.isDirty) {
    session.keepTab(activeTab.id);

    return Promise.resolve(false);
  }

  return activeTab ? saveDocumentTab(activeTab.id) : Promise.resolve(false);
};

export const saveDocumentTabAs = (tabId: string) =>
  saveTaskQueue.run(async () => {
    const tab = findTab(useSessionStore.getState(), tabId);
    return tab ? saveDocumentAsNow(toTabVersion(tab)) : false;
  });

export const saveActiveMarkdownDocumentAs = () => {
  const { activeTabId } = useSessionStore.getState();
  return activeTabId ? saveDocumentTabAs(activeTabId) : Promise.resolve(false);
};

export const saveMarkdownCopy = (tabId = useSessionStore.getState().activeTabId) => {
  const tab = tabId && findTab(useSessionStore.getState(), tabId);
  if (!tab) return Promise.resolve(false);
  const version = toTabVersion(tab);
  return saveTaskQueue.run(() => saveDocumentAsNow(version, "copy"));
};

const saveDocumentNow = async (version: TabVersion) => {
  const document = getCurrentDocument(version);

  if (!document) {
    return false;
  }

  if (document.status === "untitled") {
    return saveDocumentAsNow(version);
  }

  return saveExistingMarkdownDocument(document, serializeDocumentForSave(document), version);
};

const saveDocumentAsNow = async (version: TabVersion, mode: "as" | "copy" | "recover" = "as") => {
  const document = getCurrentDocument(version);

  if (!document) {
    return false;
  }

  const defaultPath = await getSaveAsDefaultPath(document, mode === "copy" ? "copy" : "as");
  const selectedPath = await selectMarkdownSavePath(defaultPath, mode === "copy");

  if (!selectedPath) {
    return false;
  }

  const { defaultNewDocumentExtension } = useSettingsStore.getState();
  const path = await ensureMarkdownExtension(selectedPath, defaultNewDocumentExtension);
  const otherTab = findTabByPath(useSessionStore.getState(), path);

  if (mode === "copy") {
    if (otherTab) {
      notifyError({ title: t("document.saveError.copyTargetInUse"), description: path });
      return false;
    }
    return writeDocumentCopy(version, path);
  }

  // Two tabs holding one file would each save over the other's changes.
  if (otherTab && otherTab.id !== version.tabId) {
    notifyError({
      title: t("session.saveAsOpenInTab.title"),
      description: t("session.saveAsOpenInTab.description", {
        name: getDocumentName(otherTab.document, t),
      }),
    });

    return false;
  }

  const claim = await claimDocumentForWindow(path, { activate: false });

  if (!claim) {
    notifyError({
      title: t("session.saveAsOpenInWindow.title"),
      description: t("session.saveAsOpenInWindow.description", {
        name: getPathParts(path).name,
      }),
    });

    return false;
  }

  try {
    const missing =
      mode === "recover" ||
      (document.status === "saved" && document.externalChange?.kind === "missing");
    return await saveDocumentToNewPath(version, path, missing);
  } finally {
    claim.dispose();
  }
};

const hasFrameReferences = (document: ActiveDocumentState, settled?: string) => {
  const key = getActiveDocumentKey(document);
  const snapshot = documentEditorBridge.getHtmlExportSnapshot(key);
  if (!snapshot)
    return hasDrawingFrame(
      settled ??
        documentEditorBridge.getSettledMarkdown(key) ??
        documentEditorBridge.getMarkdown(key) ??
        document.content,
    );
  let linked = false;
  snapshot.doc.descendants((node) => {
    if (node.type.name === "drawing_frame") linked = true;
    return !linked;
  });
  return linked;
};

const confirmMarkdownOnly = () =>
  requestConfirmation({
    title: t("drawing.unavailable"),
    message: t("drawing.onlyMarkdown"),
    confirmLabel: t("drawing.copyProse"),
    cancelLabel: t("drawing.cancel"),
  });

const writeDocumentCopy = async (version: TabVersion, path: string) => {
  const document = getCurrentDocument(version);
  if (!document) return false;

  const snapshot = serializeDocumentForSave(document, "copy");
  const drawing = drawingChange(document.drawing);
  if (
    !drawing &&
    (document.drawing?.unavailable || hasFrameReferences(document, snapshot.content)) &&
    !(await confirmMarkdownOnly())
  )
    return false;

  const sourcePath = document.status === "saved" ? document.path : null;
  let encoding = snapshot.encoding;
  let confirmation: { path: string; fingerprint: string } | undefined;

  while (getCurrentDocument(version)) {
    try {
      const result = await saveMarkdownDocument(path, snapshot.content, encoding, {
        drawing,
        copy: { sourcePath, confirmation },
      });
      notifySuccess(t("session.copy.saved"), result.path);
      return true;
    } catch (error) {
      if (!isSaveMarkdownFileError(error)) throw error;
      if (error.kind === "unrepresentableCharacters" && encoding !== UTF8_ENCODING) {
        if (
          !(await requestConfirmation({
            title: t("session.unrepresentableCharacters.title"),
            message: t("session.copy.convert", { encoding: formatEncodingName(error.encoding) }),
            detail: formatUnrepresentableCharacters(error.characters),
            confirmLabel: t("session.copy.convertConfirm"),
            cancelLabel: t("session.unrepresentableCharacters.cancel"),
          }))
        )
          return false;
        encoding = UTF8_ENCODING;
      } else if (
        error.kind === "externalModification" &&
        error.currentFingerprint &&
        !confirmation
      ) {
        if (
          !(await requestConfirmation({
            title: t("session.copy.replace"),
            message: error.path,
            confirmLabel: t("session.copy.replaceConfirm"),
            cancelLabel: t("session.externalModification.cancel"),
          }))
        )
          return false;
        confirmation = { path: error.path, fingerprint: error.currentFingerprint };
      } else if (drawing && (error.kind === "writeFailed" || error.kind === "permissionDenied")) {
        notifyError({ title: t("session.copy.failed"), description: error.path });
        return false;
      } else {
        throw error;
      }
    }
  }
  return false;
};

const saveDocumentToNewPath = async (
  version: TabVersion,
  path: string,
  missing: boolean,
  confirmedFingerprint?: string,
): Promise<boolean> => {
  const latestDocument = getCurrentDocument(version);

  if (!latestDocument) {
    return false;
  }

  if (
    (latestDocument.drawing?.unavailable ||
      (!latestDocument.drawing?.scene && hasFrameReferences(latestDocument))) &&
    (latestDocument.status !== "saved" || !isSamePath(latestDocument.path, path))
  ) {
    const accepted = await confirmMarkdownOnly();
    if (!accepted || getCurrentDocument(version) !== latestDocument) return false;
  }
  const serializedDocument = serializeDocumentForSave(
    latestDocument,
    latestDocument.status !== "saved" || !isSamePath(latestDocument.path, path) ? "as" : "save",
  );
  const edits = watchEditsDuringSave(getActiveDocumentKey(latestDocument));
  const source =
    !missing && latestDocument.status === "saved" && isSamePath(latestDocument.path, path)
      ? latestDocument
      : undefined;
  let result;
  let nextFolderContext;

  try {
    try {
      result = await saveMarkdownDocument(
        path,
        serializedDocument.content,
        serializedDocument.encoding,
        {
          ...(latestDocument.drawing?.scene && {
            drawing: drawingChange(
              latestDocument.drawing,
              source ? (confirmedFingerprint ?? source.fingerprint) : undefined,
              !!confirmedFingerprint,
            ),
          }),
          newLineage: !source?.drawing?.scene,
          expectedFingerprint: confirmedFingerprint ?? source?.fingerprint,
          originalEncoding: source?.fileEncoding,
          originalFingerprint: source?.fingerprint,
        },
      );
    } catch (error) {
      if (
        isSaveMarkdownFileError(error) &&
        error.kind === "externalModification" &&
        error.currentFingerprint
      ) {
        if (!getCurrentDocument(version) || !(await confirmOverwrite())) return false;
        return saveDocumentToNewPath(version, path, missing, error.currentFingerprint);
      }
      if (!isUnrepresentableCharactersError(error)) {
        throw error;
      }

      return handleUnrepresentableCharacters(error, version, () =>
        saveDocumentToNewPath(version, path, missing, confirmedFingerprint),
      );
    }

    const { folderContext: existingFolderContext, folderContextLoad } = useSessionStore.getState();
    nextFolderContext = folderContextLoad
      ? null
      : await getFolderContextAfterSaveAs(
          result.path,
          result.parentFolderPath,
          existingFolderContext,
        );
  } finally {
    edits.dispose();
  }

  if (!getCurrentDocument(version)) {
    return false;
  }

  const savedDocument = edits.settle(
    toSavedDocument({
      path: result.path,
      content: serializedDocument.content,
      lineEnding: serializedDocument.lineEnding,
      encoding: serializedDocument.encoding,
      metadata: result.metadata,
      fingerprint: result.fingerprint,
      ...(result.drawing && { drawing: result.drawing }),
    }),
  );

  useSessionStore
    .getState()
    .replaceTabDocument(
      version.tabId,
      savedDocument,
      nextFolderContext ? { folderContext: nextFolderContext, keep: true } : { keep: true },
    );

  return true;
};

const serializeDocumentForSave = (
  document: ActiveDocumentState,
  mode: "save" | "as" | "copy" = "save",
): SerializedDocumentForSave => {
  const { defaultNewDocumentLineEnding, insertFinalNewline } = useSettingsStore.getState();
  const lineEnding = document.lineEnding ?? defaultNewDocumentLineEnding;
  if (mode === "save" && document.status === "saved" && document.drawing?.inkOnly)
    return { content: document.content, lineEnding, encoding: document.encoding };
  const documentKey = getActiveDocumentKey(document);
  const markdown =
    (mode === "copy"
      ? documentEditorBridge.getSettledMarkdown(documentKey)
      : documentEditorBridge.getMarkdown(documentKey)) ?? document.content;

  return {
    content: formatMarkdownForSave(markdown, lineEnding, insertFinalNewline),
    lineEnding,
    encoding: document.encoding,
  };
};

/**
 * Watches a document's editor while its text is written. An edit made meanwhile reaches a document
 * that is already dirty, so nothing records it, and the saved document that then replaces it would
 * take the edit for saved. Settling the saved document keeps it unsaved instead, carrying the
 * editor's text for an editor that a new document key remounts.
 */
const watchEditsDuringSave = (documentKey: string) => {
  const drawing = findTabByDocumentKey(useSessionStore.getState(), documentKey)?.document.drawing;
  let isEdited = false;
  const subscription = documentEditorBridge.onDidChangeContent((editedKey) => {
    if (isSamePath(editedKey, documentKey)) {
      isEdited = true;
    }
  });

  return {
    dispose: () => subscription.dispose(),
    settle: (saved: SavedDocumentState): SavedDocumentState => {
      const latest = findTabByDocumentKey(useSessionStore.getState(), documentKey)?.document
        .drawing;
      const settled =
        latest?.dirty && latest.scene !== drawing?.scene
          ? {
              ...saved,
              isDirty: true,
              drawing: {
                ...latest,
                fingerprint: saved.drawing?.fingerprint ?? null,
                inkOnly: !isEdited,
              },
            }
          : saved;
      return isEdited
        ? {
            ...settled,
            content: documentEditorBridge.getMarkdown(documentKey) ?? saved.content,
            isDirty: true,
          }
        : settled;
    },
  };
};

/**
 * The session holds a document's text only as it was opened or saved, and reads edits from its
 * editor. An editor that lets go of an edited document that stays open hands its text over, so
 * Save, or the next editor, does not fall back to the text from before the edits.
 */
export const retainEditorMarkdown = (documentKey: string) => {
  const session = useSessionStore.getState();

  if (!findTabByDocumentKey(session, documentKey)?.document.isDirty) {
    return;
  }

  const markdown = documentEditorBridge.getMarkdown(documentKey);

  if (markdown !== null) {
    session.setDocumentContent(documentKey, markdown);
  }
};

const saveExistingMarkdownDocument = async (
  document: SavedDocumentState,
  serializedDocument: SerializedDocumentForSave,
  version: TabVersion,
  overwrite = false,
  confirmedFingerprint?: string,
): Promise<boolean> => {
  const edits = watchEditsDuringSave(getActiveDocumentKey(document));

  try {
    const result = await saveMarkdownDocument(
      document.path,
      serializedDocument.content,
      serializedDocument.encoding,
      {
        ...(document.drawing?.scene && {
          drawing: drawingChange(
            document.drawing,
            confirmedFingerprint ?? document.fingerprint,
            !!confirmedFingerprint,
          ),
        }),
        expectedMetadata: document.metadata,
        expectedFingerprint: confirmedFingerprint ?? document.fingerprint,
        overwrite,
        originalEncoding: document.fileEncoding,
        originalFingerprint: overwrite ? document.fingerprint : undefined,
      },
    ).finally(edits.dispose);

    if (!getCurrentDocument(version)) {
      return false;
    }

    useSessionStore.getState().replaceTabDocument(
      version.tabId,
      edits.settle(
        toSavedDocument({
          path: result.path,
          content: serializedDocument.content,
          lineEnding: serializedDocument.lineEnding,
          encoding: serializedDocument.encoding,
          metadata: result.metadata,
          fingerprint: result.fingerprint,
          ...(result.drawing && { drawing: result.drawing }),
        }),
      ),
      { keep: true },
    );

    return true;
  } catch (error) {
    if (isMissingFileSaveError(error)) {
      if (!getCurrentDocument(version)) {
        return false;
      }

      return handleMissingSavedFile(version);
    }

    if (isSaveMarkdownFileError(error) && error.kind === "externalModification") {
      if (!getCurrentDocument(version)) {
        return false;
      }

      return handleExternalModification(version, error.currentFingerprint);
    }

    if (isUnrepresentableCharactersError(error)) {
      return handleUnrepresentableCharacters(error, version, () => {
        const latestDocument = getCurrentDocument(version);

        if (latestDocument?.status !== "saved") {
          return Promise.resolve(false);
        }

        return saveExistingMarkdownDocument(
          latestDocument,
          serializeDocumentForSave(latestDocument),
          version,
          overwrite,
          confirmedFingerprint,
        );
      });
    }

    throw error;
  }
};

export type UnpromptedSaveResult =
  | { kind: "saved" }
  | { kind: "closed" }
  | { kind: "failed"; error: SaveMarkdownFileError };

/**
 * Saves an open saved document as Save does, but reports a missing file, a newer version on disk,
 * or text its encoding cannot hold instead of asking about it.
 */
export const saveDocumentWithoutPrompts = (documentKey: string) =>
  saveTaskQueue.run(async (): Promise<UnpromptedSaveResult> => {
    const tab = findTabByDocumentKey(useSessionStore.getState(), documentKey);

    if (tab?.document.status !== "saved") {
      return { kind: "closed" };
    }

    const { document } = tab;
    const serializedDocument = serializeDocumentForSave(document);
    const edits = watchEditsDuringSave(documentKey);
    let result;

    try {
      result = await saveMarkdownDocument(
        document.path,
        serializedDocument.content,
        serializedDocument.encoding,
        {
          ...(document.drawing?.scene && {
            drawing: drawingChange(document.drawing, document.fingerprint),
          }),
          expectedMetadata: document.metadata,
          expectedFingerprint: document.fingerprint,
          originalEncoding: document.fileEncoding,
        },
      ).finally(edits.dispose);
    } catch (error) {
      if (isSaveMarkdownFileError(error)) {
        return { kind: "failed", error };
      }

      throw error;
    }

    if (getCurrentDocument(toTabVersion(tab))) {
      useSessionStore.getState().replaceTabDocument(
        tab.id,
        edits.settle(
          toSavedDocument({
            path: result.path,
            content: serializedDocument.content,
            lineEnding: serializedDocument.lineEnding,
            encoding: serializedDocument.encoding,
            metadata: result.metadata,
            fingerprint: result.fingerprint,
            ...(result.drawing && { drawing: result.drawing }),
          }),
        ),
        { keep: true },
      );
    }

    return { kind: "saved" };
  });

const handleUnrepresentableCharacters = async (
  error: UnrepresentableCharactersError,
  version: TabVersion,
  saveAgain: () => Promise<boolean>,
) => {
  if (!getCurrentDocument(version)) {
    return false;
  }

  const shouldConvert = await requestConfirmation({
    title: t("session.unrepresentableCharacters.title"),
    message: t("session.unrepresentableCharacters.message", {
      encoding: formatEncodingName(error.encoding),
    }),
    detail: formatUnrepresentableCharacters(error.characters),
    confirmLabel: t("session.unrepresentableCharacters.confirm"),
    cancelLabel: t("session.unrepresentableCharacters.cancel"),
  });
  const document = shouldConvert ? getCurrentDocument(version) : null;

  if (!document) {
    return false;
  }

  useSessionStore.getState().setDocumentEncoding(getActiveDocumentKey(document), UTF8_ENCODING);

  return saveAgain();
};

const handleMissingSavedFile = async (version: TabVersion) => {
  const shouldSaveAs = await requestConfirmation({
    title: t("session.missingSavedFile.title"),
    message: t("session.missingSavedFile.message"),
    confirmLabel: t("session.missingSavedFile.confirm"),
    cancelLabel: t("session.missingSavedFile.cancel"),
  });

  if (!shouldSaveAs || !getCurrentDocument(version)) {
    return false;
  }

  return saveDocumentAsNow(version, "recover");
};

const confirmOverwrite = () =>
  requestConfirmation({
    title: t("session.externalModification.title"),
    message: t("session.externalModification.message"),
    confirmLabel: t("session.externalModification.confirm"),
    cancelLabel: t("session.externalModification.cancel"),
  });

const handleExternalModification = async (version: TabVersion, currentFingerprint?: string) => {
  if (!(await confirmOverwrite())) {
    return false;
  }

  const latestDocument = getCurrentDocument(version);

  if (latestDocument?.status !== "saved") {
    return false;
  }

  return saveExistingMarkdownDocument(
    latestDocument,
    serializeDocumentForSave(latestDocument),
    version,
    true,
    currentFingerprint,
  );
};

const isMissingFileSaveError = (error: unknown) =>
  isSaveMarkdownFileError(error) && error.kind === "missingFile";

const getSaveAsDefaultPath = async (document: ActiveDocumentState, mode: "as" | "copy") => {
  if (document.status === "saved") {
    if (mode === "copy") {
      const { name, parent } = getPathParts(document.path);
      const dot = name.lastIndexOf(".");
      return filePlatform.join(
        parent,
        t("session.copy.fileName", { name: name.slice(0, dot), extension: name.slice(dot) }),
      );
    }
    return document.path;
  }

  const fileName = `${t("session.untitledFileName")}${useSettingsStore.getState().defaultNewDocumentExtension}`;
  const folderPath =
    getSessionFolderPath(useSessionStore.getState()) ?? (await filePlatform.documentDir());

  return filePlatform.join(folderPath, fileName);
};

const getFolderContextAfterSaveAs = async (
  savedFilePath: string,
  savedParentFolderPath: string,
  existingFolderContext: ReturnType<typeof useSessionStore.getState>["folderContext"],
) => {
  if (!documentProvider.capabilities.directories) return null;
  if (!existingFolderContext) {
    return scanFolderContext(savedParentFolderPath, getSessionFolderScanOptions());
  }

  if (isSameOrParentPath(existingFolderContext.path, savedFilePath)) {
    return scanFolderContext(existingFolderContext.path, getSessionFolderScanOptions());
  }

  return null;
};

export const retryDocumentDrawing = (tabId: string, ids: string[], confirmed?: string) =>
  saveTaskQueue.run(async () => {
    const tab = findTab(useSessionStore.getState(), tabId);
    const doc = tab?.document;
    if (!tab || doc?.status !== "saved" || doc.drawing?.scene) throw new Error("Drawing changed");
    const recovery = await documentProvider.recoverDrawing(
      doc.path,
      doc.fingerprint,
      ids,
      confirmed,
    );
    if (findCurrentTab(useSessionStore.getState(), tab.id, tab.generation)?.document !== doc)
      throw new Error("Document changed");
    if (recovery.drawing?.scene)
      useSessionStore
        .getState()
        .replaceTabDocument(tab.id, { ...doc, drawing: recovery.drawing, externalChange: null });
    return recovery;
  });

export const removeDocumentDrawing = async (tabId: string) => {
  const tab = findTab(useSessionStore.getState(), tabId);
  if (!documentProvider.capabilities.recoverableRemoval || !tab?.document.drawing?.scene) return;
  const accepted = await requestConfirmation({
    title: t("drawing.remove"),
    message: t("drawing.confirmRemove"),
    confirmLabel: t("drawing.removeNow"),
    cancelLabel: t("drawing.cancel"),
  });
  if (!accepted || findTab(useSessionStore.getState(), tabId)?.document !== tab.document) return;
  if (tab.document.isDirty && !(await saveDocumentTab(tabId))) return;
  await saveTaskQueue.run(async () => {
    const current = findTab(useSessionStore.getState(), tabId);
    const doc = current?.document;
    if (
      !current ||
      doc?.status !== "saved" ||
      doc.isDirty ||
      !doc.drawing?.fingerprint ||
      doc.drawing.scene?.id !== tab.document.drawing?.scene?.id
    )
      return;
    if (hasFrameReferences(doc)) {
      notifyError(t("drawing.linked"));
      return;
    }
    try {
      await documentProvider.trashDrawing(doc.path, doc.fingerprint, doc.drawing.fingerprint);
      const latest = findCurrentTab(
        useSessionStore.getState(),
        tabId,
        current.generation,
      )?.document;
      if (latest === doc)
        useSessionStore
          .getState()
          .replaceTabDocument(tabId, { ...doc, drawing: undefined }, { reload: true });
    } catch {
      notifyError(t("drawing.removeFailed"));
    }
  });
};
