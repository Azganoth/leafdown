import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  MarkdownFileState,
  OpenedMarkdownDocument,
  SavedMarkdownDocument,
} from "@/features/document";
import { useRecentItemsStore } from "@/features/preferences";
import { CancellationToken } from "@/lib/cancellation";
import { requestConfirmation } from "@/lib/confirmation";
import { toastManager } from "@/lib/toast";
import {
  createFileMetadata,
  createOpenedMarkdownDocument,
  createSavedDocument,
  createSavedMarkdownDocumentResult,
  createUntitledDocument,
  TEST_FILE_FINGERPRINT,
} from "@/test/factories/document";
import { createMilkdownEditorBridge } from "@/test/factories/editor";
import { createFolderContext } from "@/test/factories/folderContext";
import { TEST_MARKDOWN_FILE_PATH, TEST_NOTES_FOLDER_PATH } from "@/test/fixtures/paths";
import {
  replaceActiveDocument,
  setDefaultRecentItems,
  setDefaultSession,
} from "@/test/utils/appStores";
import { countTauriApiCalls, getLastTauriApiArgs, mockTauriApi } from "@/test/utils/tauriApi";

import { getActiveTab, useSessionStore } from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import { saveActiveMarkdownDocument } from "./documentWorkflows";
import {
  checkDocumentFile,
  discardDocumentTabChanges,
  getDocumentText,
  reloadExternalDocument,
} from "./externalChanges";
import { renameFolderEntry } from "./folderEntryWorkflows";

vi.mock("@/lib/confirmation", () => ({ requestConfirmation: vi.fn(async () => false) }));

const CHANGED_METADATA = createFileMetadata({ modifiedAtUnixMs: 1_800_000_000_000, sizeBytes: 9 });
const LATER_METADATA = createFileMetadata({ modifiedAtUnixMs: 1_800_000_060_000, sizeBytes: 9 });
const CHANGED_FINGERPRINT = "fedcba9876543210";
const OTHER_FINGERPRINT = "0f0f0f0f0f0f0f0f";
const OTHER_MARKDOWN_PATH = `${TEST_NOTES_FOLDER_PATH}/other.md`;

const folderContext = createFolderContext();

const contentChanged = (
  overrides: Partial<Extract<MarkdownFileState, { kind: "contentChanged" }>> = {},
): MarkdownFileState => ({
  kind: "contentChanged",
  metadata: CHANGED_METADATA,
  fingerprint: CHANGED_FINGERPRINT,
  ...overrides,
});

const createReloadedDocument = (content = "# After\n") =>
  createOpenedMarkdownDocument({
    content,
    metadata: CHANGED_METADATA,
    fingerprint: CHANGED_FINGERPRINT,
  });

const getActiveTabVersion = () => {
  const tab = getActiveTab(useSessionStore.getState());

  if (!tab) {
    throw new Error("Expected an active tab.");
  }

  return { generation: tab.generation, loadId: tab.loadId, viewState: tab.viewState };
};

const reloadObservedDocument = () => {
  const tab = getActiveTab(useSessionStore.getState())!;
  return reloadExternalDocument(tab, getDocumentText(tab));
};

describe("external document changes", () => {
  beforeEach(() => {
    vi.mocked(requestConfirmation).mockReset().mockResolvedValue(false);
    documentEditorBridge.clear();
  });

  it("does not inspect an untitled document", async () => {
    setDefaultSession({ activeDocument: createUntitledDocument() });
    mockTauriApi({});

    await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

    expect(countTauriApiCalls("inspectMarkdownFile")).toBe(0);
  });

  it("compares the file with the document's metadata and fingerprint", async () => {
    const activeDocument = createSavedDocument();
    setDefaultSession({ activeDocument });
    mockTauriApi({ inspectMarkdownFile: () => ({ kind: "unchanged" }) });
    const sessionBeforeCheck = useSessionStore.getState();

    await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

    expect(getLastTauriApiArgs("inspectMarkdownFile")).toEqual({
      path: TEST_MARKDOWN_FILE_PATH,
      metadata: activeDocument.metadata,
      fingerprint: TEST_FILE_FINGERPRINT,
    });
    expect(useSessionStore.getState()).toBe(sessionBeforeCheck);
    expect(toastManager.add).not.toHaveBeenCalled();
  });

  describe("discard changes in place", () => {
    it("reloads an inactive tab with its saved encoding and leaves the active tab alone", async () => {
      const fileEncoding = { name: "windows-1252", bom: false } as const;
      const activeDocument = createUntitledDocument();
      setDefaultSession({
        folderContext,
        documents: [createSavedDocument({ isDirty: true, fileEncoding }), activeDocument],
        activeIndex: 1,
      });
      const original = useSessionStore.getState().tabs[0];
      const viewState = { anchor: 3, head: 4, focused: false };
      documentEditorBridge.set(
        TEST_MARKDOWN_FILE_PATH,
        createMilkdownEditorBridge({ getViewState: () => viewState }),
      );
      const saved = createOpenedMarkdownDocument({ content: "Saved", encoding: fileEncoding });
      mockTauriApi({ openMarkdownFile: () => saved });
      vi.mocked(requestConfirmation).mockResolvedValue(true);

      await expect(discardDocumentTabChanges(original.id)).resolves.toBe(true);

      const session = useSessionStore.getState();
      expect(session.activeDocument).toEqual(activeDocument);
      expect(session.tabs[0]).toMatchObject({
        id: original.id,
        loadId: original.loadId + 1,
        viewState,
        document: { content: saved.content, isDirty: false },
      });
      expect(getLastTauriApiArgs("openMarkdownFile")).toEqual({
        path: TEST_MARKDOWN_FILE_PATH,
        encoding: "windows-1252",
      });
    });

    it("does not discard edits made while reading the saved document", async () => {
      setDefaultSession({ activeDocument: createSavedDocument({ isDirty: true }) });
      let draft = "first";
      documentEditorBridge.set(
        TEST_MARKDOWN_FILE_PATH,
        createMilkdownEditorBridge({ getSettledMarkdown: () => draft }),
      );
      const saved = Promise.withResolvers<OpenedMarkdownDocument>();
      mockTauriApi({ openMarkdownFile: () => saved.promise });
      vi.mocked(requestConfirmation).mockResolvedValue(true);

      const discarded = discardDocumentTabChanges(getActiveTab(useSessionStore.getState())!.id);
      await vi.waitFor(() => expect(countTauriApiCalls("openMarkdownFile")).toBe(1));
      draft = "later edit";
      saved.resolve(createOpenedMarkdownDocument());

      await expect(discarded).resolves.toBe(false);
      expect(useSessionStore.getState().activeDocument?.isDirty).toBe(true);
    });

    it("keeps the draft and flags a newly changed file for review", async () => {
      setDefaultSession({ activeDocument: createSavedDocument({ isDirty: true }) });
      mockTauriApi({ openMarkdownFile: () => createReloadedDocument() });
      vi.mocked(requestConfirmation).mockResolvedValue(true);

      const tab = getActiveTab(useSessionStore.getState())!;
      await expect(discardDocumentTabChanges(tab.id)).resolves.toBe(false);
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        isDirty: true,
        externalChange: { kind: "modified", fingerprint: CHANGED_FINGERPRINT },
      });
    });
  });

  describe("clean documents", () => {
    it("keeps a changed file until reload is chosen, then installs a new clean baseline", async () => {
      setDefaultSession({
        folderContext,
        activeDocument: createSavedDocument({ content: "# Before\n", lineEnding: "lf" }),
      });
      setDefaultRecentItems();
      documentEditorBridge.set(
        TEST_MARKDOWN_FILE_PATH,
        createMilkdownEditorBridge({
          getViewState: () => ({ anchor: 4, head: 6, focused: true }),
        }),
      );
      mockTauriApi({
        inspectMarkdownFile: () => contentChanged(),
        openMarkdownFile: () =>
          createOpenedMarkdownDocument({
            content: "# After\r\n",
            lineEnding: "crlf",
            encoding: { name: "UTF-8", bom: true },
            metadata: CHANGED_METADATA,
            fingerprint: CHANGED_FINGERPRINT,
          }),
      });
      const before = getActiveTabVersion();

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

      expect(useSessionStore.getState().activeDocument).toMatchObject({
        content: "# Before\n",
        externalChange: { fingerprint: CHANGED_FINGERPRINT },
      });
      expect(countTauriApiCalls("openMarkdownFile")).toBe(0);
      await reloadObservedDocument();

      expect(getActiveTabVersion()).toMatchObject({
        loadId: before.loadId + 1,
        viewState: { anchor: 4, head: 6, focused: true },
      });
      expect(getActiveTabVersion().generation).not.toBe(before.generation);
      expect(useSessionStore.getState()).toMatchObject({
        folderContext,
        activeDocument: {
          status: "saved",
          path: TEST_MARKDOWN_FILE_PATH,
          content: "# After\r\n",
          isDirty: false,
          lineEnding: "crlf",
          encoding: { name: "UTF-8", bom: true },
          fileEncoding: { name: "UTF-8", bom: true },
          metadata: CHANGED_METADATA,
          fingerprint: CHANGED_FINGERPRINT,
          externalChange: null,
        },
      });
      expect(useRecentItemsStore.getState().recentFiles).toEqual([]);
      expect(toastManager.add).not.toHaveBeenCalled();
    });

    it("reads the reloaded file in the encoding the document was read in", async () => {
      setDefaultSession({
        activeDocument: createSavedDocument({ encoding: { name: "windows-1252", bom: false } }),
      });
      mockTauriApi({
        inspectMarkdownFile: () => contentChanged(),
        openMarkdownFile: () => createReloadedDocument(),
      });

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

      await reloadObservedDocument();

      expect(getLastTauriApiArgs("openMarkdownFile")).toEqual({
        path: TEST_MARKDOWN_FILE_PATH,
        encoding: "windows-1252",
      });
    });

    it("records a change in an inactive tab without reloading or switching to it", async () => {
      const otherDocument = createSavedDocument({ path: `${TEST_NOTES_FOLDER_PATH}/other.md` });
      setDefaultSession({
        documents: [createSavedDocument({ content: "# Before\n" }), otherDocument],
        activeIndex: 1,
      });
      mockTauriApi({
        inspectMarkdownFile: () => contentChanged(),
        openMarkdownFile: () => createReloadedDocument(),
      });

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

      expect(useSessionStore.getState().tabs.map(({ document }) => document)).toMatchObject([
        {
          path: TEST_MARKDOWN_FILE_PATH,
          content: "# Before\n",
          isDirty: false,
          externalChange: { fingerprint: CHANGED_FINGERPRINT },
        },
        otherDocument,
      ]);
      expect(useSessionStore.getState().activeDocument).toEqual(otherDocument);
      expect(countTauriApiCalls("openMarkdownFile")).toBe(0);
    });

    it("accepts a touched file's metadata without reloading or warning", async () => {
      const activeDocument = createSavedDocument();
      setDefaultSession({ activeDocument });
      mockTauriApi({
        inspectMarkdownFile: () => ({ kind: "metadataChanged", metadata: CHANGED_METADATA }),
      });
      const before = getActiveTabVersion();

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

      expect(useSessionStore.getState()).toMatchObject({
        activeDocument: { ...activeDocument, metadata: CHANGED_METADATA },
      });
      expect(getActiveTabVersion()).toEqual(before);
      expect(countTauriApiCalls("openMarkdownFile")).toBe(0);
      expect(toastManager.add).not.toHaveBeenCalled();
    });

    it("reports a file that cannot be reloaded once and keeps the document", async () => {
      const activeDocument = createSavedDocument();
      const invalidEncoding = { kind: "invalidEncoding", path: TEST_MARKDOWN_FILE_PATH };
      setDefaultSession({ activeDocument });
      mockTauriApi({
        inspectMarkdownFile: () => contentChanged(),
        openMarkdownFile: () => Promise.reject(invalidEncoding),
      });

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);
      await reloadObservedDocument();
      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

      expect(useSessionStore.getState().activeDocument).toEqual({
        ...activeDocument,
        externalChange: {
          kind: "modified",
          metadata: CHANGED_METADATA,
          fingerprint: CHANGED_FINGERPRINT,
        },
      });
      expect(countTauriApiCalls("openMarkdownFile")).toBe(1);
      expect(toastManager.add).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ title: "Invalid Markdown file encoding.", type: "error" }),
      );
    });
  });

  describe("dirty documents", () => {
    it("keeps unsaved edits and the save baseline, warning once per external version", async () => {
      const activeDocument = createSavedDocument({ content: "# Local edit\n", isDirty: true });
      setDefaultSession({ activeDocument });
      mockTauriApi({ inspectMarkdownFile: () => contentChanged() });
      const before = getActiveTabVersion();

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);
      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

      expect(useSessionStore.getState()).toMatchObject({
        activeDocument: {
          ...activeDocument,
          externalChange: {
            kind: "modified",
            metadata: CHANGED_METADATA,
            fingerprint: CHANGED_FINGERPRINT,
          },
        },
      });
      expect(getActiveTabVersion()).toEqual(before);
      expect(countTauriApiCalls("openMarkdownFile")).toBe(0);
      expect(toastManager.add).not.toHaveBeenCalled();

      mockTauriApi({ inspectMarkdownFile: () => contentChanged({ metadata: LATER_METADATA }) });

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

      expect(useSessionStore.getState().activeDocument).toMatchObject({
        metadata: activeDocument.metadata,
        externalChange: { metadata: LATER_METADATA, fingerprint: CHANGED_FINGERPRINT },
      });
      expect(toastManager.add).not.toHaveBeenCalled();

      mockTauriApi({
        inspectMarkdownFile: () => contentChanged({ fingerprint: OTHER_FINGERPRINT }),
      });

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

      expect(useSessionStore.getState().activeDocument).toMatchObject({
        content: "# Local edit\n",
        externalChange: { fingerprint: OTHER_FINGERPRINT },
      });
      expect(toastManager.add).not.toHaveBeenCalled();
    });

    it("still asks before a later save overwrites the external version", async () => {
      const activeDocument = createSavedDocument({ isDirty: true });
      setDefaultSession({ activeDocument });
      mockTauriApi({
        inspectMarkdownFile: () => contentChanged(),
        saveMarkdownFile: () =>
          Promise.reject({
            kind: "externalModification",
            path: TEST_MARKDOWN_FILE_PATH,
            currentMetadata: CHANGED_METADATA,
          }),
      });

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);
      await expect(saveActiveMarkdownDocument()).resolves.toBe(false);

      expect(getLastTauriApiArgs("saveMarkdownFile")).toMatchObject({
        expectedMetadata: activeDocument.metadata,
        overwrite: false,
      });
      expect(requestConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({ confirmLabel: "Overwrite anyway", title: "File changed" }),
      );
    });

    it("clears the conflict when the file returns to the document's version", async () => {
      setDefaultSession({
        activeDocument: createSavedDocument({
          isDirty: true,
          externalChange: {
            kind: "modified",
            metadata: CHANGED_METADATA,
            fingerprint: CHANGED_FINGERPRINT,
          },
        }),
      });
      mockTauriApi({
        inspectMarkdownFile: () => ({ kind: "metadataChanged", metadata: LATER_METADATA }),
      });

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

      expect(useSessionStore.getState().activeDocument).toMatchObject({
        metadata: LATER_METADATA,
        externalChange: null,
      });
      expect(toastManager.add).not.toHaveBeenCalled();
    });
  });

  describe("missing files", () => {
    it.each([false, true])(
      "keeps a document open when its file goes missing (dirty: %s)",
      async (isDirty) => {
        const activeDocument = createSavedDocument({ content: "# Kept\n", isDirty });
        setDefaultSession({ activeDocument });
        mockTauriApi({ inspectMarkdownFile: () => ({ kind: "missing" }) });

        await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);
        await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

        expect(useSessionStore.getState().activeDocument).toEqual({
          ...activeDocument,
          externalChange: { kind: "missing" },
        });
        expect(toastManager.add).not.toHaveBeenCalled();
      },
    );

    it("clears the missing state when the same file comes back", async () => {
      setDefaultSession({
        activeDocument: createSavedDocument({ externalChange: { kind: "missing" } }),
      });
      mockTauriApi({ inspectMarkdownFile: () => ({ kind: "unchanged" }) });

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

      expect(useSessionStore.getState().activeDocument).toMatchObject({ externalChange: null });
      expect(toastManager.add).not.toHaveBeenCalled();
    });

    it("records a change when a different file appears at a missing file's path", async () => {
      setDefaultSession({
        activeDocument: createSavedDocument({ externalChange: { kind: "missing" } }),
      });
      mockTauriApi({
        inspectMarkdownFile: () => contentChanged(),
        openMarkdownFile: () => createReloadedDocument("# Recreated\n"),
      });

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

      expect(useSessionStore.getState().activeDocument).toMatchObject({
        externalChange: { kind: "modified", fingerprint: CHANGED_FINGERPRINT },
      });
      expect(countTauriApiCalls("openMarkdownFile")).toBe(0);
    });

    it("records a file removed between inspecting and reloading it as missing", async () => {
      const activeDocument = createSavedDocument();
      setDefaultSession({ activeDocument });
      mockTauriApi({
        inspectMarkdownFile: () => contentChanged(),
        openMarkdownFile: () =>
          Promise.reject({ kind: "missingFile", path: TEST_MARKDOWN_FILE_PATH }),
      });

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);
      await reloadObservedDocument();

      expect(useSessionStore.getState().activeDocument).toEqual({
        ...activeDocument,
        externalChange: { kind: "missing" },
      });
      expect(toastManager.add).not.toHaveBeenCalled();
    });
  });

  describe("Leafdown's own changes", () => {
    it("waits for a pending save and compares with the baseline it leaves", async () => {
      setDefaultSession({ activeDocument: createSavedDocument({ isDirty: true }) });
      const save = Promise.withResolvers<SavedMarkdownDocument>();
      mockTauriApi({
        saveMarkdownFile: () => save.promise,
        inspectMarkdownFile: () => ({ kind: "unchanged" }),
      });

      const saving = saveActiveMarkdownDocument();
      const checking = checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

      await vi.waitFor(() => expect(countTauriApiCalls("saveMarkdownFile")).toBe(1));
      expect(countTauriApiCalls("inspectMarkdownFile")).toBe(0);

      save.resolve(
        createSavedMarkdownDocumentResult({
          metadata: CHANGED_METADATA,
          fingerprint: CHANGED_FINGERPRINT,
        }),
      );
      await Promise.all([saving, checking]);

      expect(getLastTauriApiArgs("inspectMarkdownFile")).toEqual({
        path: TEST_MARKDOWN_FILE_PATH,
        metadata: CHANGED_METADATA,
        fingerprint: CHANGED_FINGERPRINT,
      });
      expect(toastManager.add).not.toHaveBeenCalled();
    });

    it("waits for a pending rename, after which the document is checked at its new path", async () => {
      const renamedPath = `${TEST_NOTES_FOLDER_PATH}/intro.md`;
      setDefaultSession({ activeDocument: createSavedDocument(), folderContext });
      const rename = Promise.withResolvers<{ path: string }>();
      mockTauriApi({
        renameFolderEntry: () => rename.promise,
        readFolderSearchFiles: ({ files }) =>
          files.map(({ path }) => ({ kind: "read", ...createSavedDocument({ path }) })),
        scanMarkdownFolder: () => folderContext,
        inspectMarkdownFile: () => ({ kind: "unchanged" }),
      });

      const renaming = renameFolderEntry(TEST_MARKDOWN_FILE_PATH, "intro");
      const checking = checkDocumentFile(TEST_MARKDOWN_FILE_PATH);

      await vi.waitFor(() => expect(countTauriApiCalls("renameFolderEntry")).toBe(1));
      expect(countTauriApiCalls("inspectMarkdownFile")).toBe(0);

      rename.resolve({ path: renamedPath });
      await Promise.all([renaming, checking]);

      // The document left the path the check was queued for; its new path is watched and checked.
      expect(countTauriApiCalls("inspectMarkdownFile")).toBe(0);

      await checkDocumentFile(renamedPath);

      expect(getLastTauriApiArgs("inspectMarkdownFile")).toMatchObject({ path: renamedPath });
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        path: renamedPath,
        externalChange: null,
      });
      expect(toastManager.add).not.toHaveBeenCalled();
    });
  });

  describe("stale results", () => {
    it("records a newer disk version found during reload instead of discarding edits for it", async () => {
      const document = createSavedDocument({ content: "Local text", isDirty: true });
      setDefaultSession({ activeDocument: document });
      mockTauriApi({
        inspectMarkdownFile: () => contentChanged(),
        openMarkdownFile: () =>
          createOpenedMarkdownDocument({
            content: "Newer disk text",
            fingerprint: OTHER_FINGERPRINT,
            metadata: LATER_METADATA,
          }),
      });
      await checkDocumentFile(document.path);
      await expect(reloadObservedDocument()).resolves.toBe(false);
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        content: "Local text",
        isDirty: true,
        metadata: document.metadata,
        externalChange: { fingerprint: OTHER_FINGERPRINT, metadata: LATER_METADATA },
      });
    });

    it("preserves unsaved edits if the file returns to the baseline during reload", async () => {
      const document = createSavedDocument({ content: "Local text", isDirty: true });
      setDefaultSession({ activeDocument: document });
      mockTauriApi({
        inspectMarkdownFile: () => contentChanged(),
        openMarkdownFile: () =>
          createOpenedMarkdownDocument({
            fingerprint: document.fingerprint,
            metadata: LATER_METADATA,
          }),
      });
      await checkDocumentFile(document.path);
      await expect(reloadObservedDocument()).resolves.toBe(true);
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        content: "Local text",
        isDirty: true,
        externalChange: null,
        metadata: LATER_METADATA,
      });
    });

    it("discards a reload after the same path is replaced with a different document version", async () => {
      const document = createSavedDocument();
      setDefaultSession({ activeDocument: document });
      const read = Promise.withResolvers<OpenedMarkdownDocument>();
      mockTauriApi({
        inspectMarkdownFile: () => contentChanged(),
        openMarkdownFile: () => read.promise,
      });
      await checkDocumentFile(document.path);
      const reloading = reloadObservedDocument();
      await vi.waitFor(() => expect(countTauriApiCalls("openMarkdownFile")).toBe(1));
      const replacement = createSavedDocument({ content: "Replacement at the same path" });
      replaceActiveDocument(replacement);
      read.resolve(createReloadedDocument());
      await expect(reloading).resolves.toBe(false);
      expect(useSessionStore.getState().activeDocument).toEqual(replacement);
    });

    it("keeps further edits made while an already dirty document is reloading", async () => {
      const document = createSavedDocument({ isDirty: true });
      let text = "Unsaved text";
      documentEditorBridge.set(
        document.path,
        createMilkdownEditorBridge({ getMarkdown: () => text }),
      );
      setDefaultSession({ activeDocument: document });
      const read = Promise.withResolvers<OpenedMarkdownDocument>();
      mockTauriApi({
        inspectMarkdownFile: () => contentChanged(),
        openMarkdownFile: () => read.promise,
      });
      await checkDocumentFile(document.path);
      const reloading = reloadObservedDocument();
      await vi.waitFor(() => expect(countTauriApiCalls("openMarkdownFile")).toBe(1));
      text = "Further unsaved text";
      read.resolve(createReloadedDocument());
      await expect(reloading).resolves.toBe(false);
      expect(documentEditorBridge.getMarkdown(document.path)).toBe(text);
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        isDirty: true,
        externalChange: { fingerprint: CHANGED_FINGERPRINT },
      });
    });

    it("discards an inspection that finishes after another document opened", async () => {
      setDefaultSession({ activeDocument: createSavedDocument() });
      const inspection = Promise.withResolvers<MarkdownFileState>();
      mockTauriApi({ inspectMarkdownFile: () => inspection.promise });
      const otherDocument = createSavedDocument({ path: OTHER_MARKDOWN_PATH });

      const checking = checkDocumentFile(TEST_MARKDOWN_FILE_PATH);
      await vi.waitFor(() => expect(countTauriApiCalls("inspectMarkdownFile")).toBe(1));
      replaceActiveDocument(otherDocument);
      inspection.resolve({ kind: "missing" });
      await checking;

      expect(useSessionStore.getState().activeDocument).toEqual(otherDocument);
      expect(toastManager.add).not.toHaveBeenCalled();
    });

    it("records a conflict instead of reloading when the document is edited during the reload", async () => {
      const activeDocument = createSavedDocument({ content: "# Before\n" });
      setDefaultSession({ activeDocument });
      const reload = Promise.withResolvers<OpenedMarkdownDocument>();
      mockTauriApi({
        inspectMarkdownFile: () => contentChanged(),
        openMarkdownFile: () => reload.promise,
      });
      const { loadId } = getActiveTabVersion();

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH);
      const checking = reloadObservedDocument();
      await vi.waitFor(() => expect(countTauriApiCalls("openMarkdownFile")).toBe(1));
      useSessionStore.getState().markDocumentDirty(TEST_MARKDOWN_FILE_PATH);
      reload.resolve(createReloadedDocument());
      await checking;

      expect(getActiveTabVersion().loadId).toBe(loadId);
      expect(useSessionStore.getState()).toMatchObject({
        activeDocument: {
          content: "# Before\n",
          isDirty: true,
          metadata: activeDocument.metadata,
          externalChange: {
            kind: "modified",
            metadata: CHANGED_METADATA,
            fingerprint: CHANGED_FINGERPRINT,
          },
        },
      });
      expect(toastManager.add).not.toHaveBeenCalled();
    });

    it("stops a cancelled check before it inspects the file", async () => {
      setDefaultSession({ activeDocument: createSavedDocument() });
      mockTauriApi({});

      await checkDocumentFile(TEST_MARKDOWN_FILE_PATH, CancellationToken.Cancelled);

      expect(countTauriApiCalls("inspectMarkdownFile")).toBe(0);
    });
  });
});
