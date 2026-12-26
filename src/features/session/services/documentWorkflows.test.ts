import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { emptyDrawing } from "@/features/document";
import type { SavedMarkdownDocument } from "@/features/document";
import { DEFAULT_IGNORED_DIRECTORIES } from "@/features/preferences";
import { useSessionStore } from "@/features/session";
import { requestConfirmation } from "@/lib/confirmation";
import { toastManager } from "@/lib/toast";
import {
  createSavedDocument,
  createSavedMarkdownDocumentResult,
  createUntitledDocument,
  TEST_UNTITLED_DOCUMENT_ID,
} from "@/test/factories/document";
import { createMilkdownEditorBridge } from "@/test/factories/editor";
import { createArticleTree, createFolderContext } from "@/test/factories/folderContext";
import { TEST_MARKDOWN_FILE_PATH } from "@/test/fixtures/paths";
import {
  replaceActiveDocument,
  setDefaultSession,
  setDefaultSettings,
} from "@/test/utils/appStores";
import {
  countTauriApiCalls,
  getLastTauriApiArgs,
  mockTauriApi,
  mockTauriApiCommand,
  tauriApiCommand,
} from "@/test/utils/tauriApi";

import { documentEditorBridge } from "./documentEditorBridge";
import {
  closeActiveMarkdownDocument,
  closeDocumentTab,
  closeDocumentTabs,
  createNewMarkdownDocument,
  removeDocumentDrawing,
  retainEditorMarkdown,
  saveActiveMarkdownDocument,
  saveActiveMarkdownDocumentAs,
  saveMarkdownCopy,
} from "./documentWorkflows";

vi.mock("@/lib/confirmation", () => ({ requestConfirmation: vi.fn(async () => false) }));

const DRAFT_MARKDOWN_PATH = "C:/Notes/draft.markdown";
const DRAFT_MD_PATH = "C:/Notes/draft.md";
const OUTSIDE_DRAFT_MD_PATH = "C:/Other/draft.md";
const OUTSIDE_FOLDER_PATH = "C:/Other";
const NEXT_UNTITLED_DOCUMENT_ID = "untitled:next";
const RECOVERED_MARKDOWN_PATH = "C:/Notes/recovered.md";

const notesFolderContext = createFolderContext();
const updatedFolderContext = createFolderContext({
  tree: createArticleTree({
    children: [{ kind: "file", name: "draft.markdown", path: DRAFT_MARKDOWN_PATH }],
  }),
});

const createNextUntitledDocument = () =>
  createUntitledDocument({
    id: NEXT_UNTITLED_DOCUMENT_ID,
  });

describe("document workflows", () => {
  beforeEach(() => {
    vi.mocked(requestConfirmation).mockReset().mockResolvedValue(false);
    documentEditorBridge.clear();
  });

  describe("new document", () => {
    it("requests focus for the new tab when its editor is shown", async () => {
      setDefaultSession({});
      await createNewMarkdownDocument();
      const focus = vi.fn();
      documentEditorBridge.set("untitled:1", createMilkdownEditorBridge({ focus }));
      documentEditorBridge.show("untitled:1");
      expect(focus).toHaveBeenCalledOnce();
    });

    it("creates an untitled document without changing the active folder context", async () => {
      setDefaultSettings({ defaultNewDocumentLineEnding: "lf" });
      setDefaultSession({ folderContext: notesFolderContext });

      await expect(createNewMarkdownDocument()).resolves.toBe(true);

      expect(useSessionStore.getState()).toMatchObject({
        folderContext: { path: "C:/Notes" },
        activeDocument: {
          status: "untitled",
          content: "",
          isDirty: false,
          lineEnding: "lf",
          encoding: { name: "UTF-8", bom: false },
        },
      });
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        id: expect.stringMatching(/^untitled:/u),
      });
      expect(invoke).not.toHaveBeenCalled();
    });

    it("adds an untitled tab after the active one, keeping the unsaved document open", async () => {
      setDefaultSession({
        documents: [
          createUntitledDocument({ isDirty: true }),
          createSavedDocument({ path: OUTSIDE_DRAFT_MD_PATH }),
        ],
      });

      await expect(createNewMarkdownDocument()).resolves.toBe(true);

      expect(requestConfirmation).not.toHaveBeenCalled();
      expect(useSessionStore.getState().tabs.map(({ document }) => document)).toMatchObject([
        { id: TEST_UNTITLED_DOCUMENT_ID, content: "Draft", isDirty: true },
        { status: "untitled", id: "untitled:2", content: "" },
        { path: OUTSIDE_DRAFT_MD_PATH },
      ]);
      expect(useSessionStore.getState().activeDocument).toMatchObject({ id: "untitled:2" });
    });

    it("numbers a new untitled document with the lowest number no open one uses", async () => {
      setDefaultSession({
        documents: [createUntitledDocument({ id: "untitled:2" })],
      });

      await createNewMarkdownDocument();
      await createNewMarkdownDocument();

      expect(useSessionStore.getState().tabs.map(({ document }) => document)).toMatchObject([
        { id: "untitled:2" },
        { id: "untitled:1" },
        { id: "untitled:3" },
      ]);
    });
  });

  describe("save a copy", () => {
    beforeEach(() => {
      setDefaultSettings({ insertFinalNewline: true, defaultNewDocumentExtension: ".markdown" });
      vi.mocked(save).mockResolvedValue(DRAFT_MD_PATH);
    });

    it("copies a clean preview without keeping it or opening a folder", async () => {
      setDefaultSession({ documents: [createSavedDocument()], previewIndex: 0 });
      const before = useSessionStore.getState();
      mockTauriApiCommand("saveMarkdownCopy", () =>
        createSavedMarkdownDocumentResult({ path: DRAFT_MD_PATH }),
      );
      await expect(saveMarkdownCopy()).resolves.toBe(true);
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Save a copy",
          defaultPath: "C:/Notes/readme - Copy.md",
        }),
      );
      expect(getLastTauriApiArgs("saveMarkdownCopy").request).toMatchObject({
        path: DRAFT_MD_PATH,
        sourcePath: TEST_MARKDOWN_FILE_PATH,
        content: "# Notes\n",
      });
      expect(useSessionStore.getState()).toBe(before);
      expect(countTauriApiCalls("saveMarkdownFile")).toBe(0);
    });

    it("takes a settled untitled snapshot and leaves later prose and strokes dirty", async () => {
      const pending = Promise.withResolvers<SavedMarkdownDocument>();
      const draft = createUntitledDocument({ isDirty: true, lineEnding: "crlf" });
      setDefaultSession({ activeDocument: draft });
      const scene = emptyDrawing();
      useSessionStore.getState().setDrawing(draft.id, scene);
      let prose = "Captured";
      const getMarkdown = vi.fn(() => "mutating read");
      documentEditorBridge.set(
        draft.id,
        createMilkdownEditorBridge({
          getSettledMarkdown: () => prose,
          getMarkdown,
        }),
      );
      vi.mocked(save).mockResolvedValue("C:/Notes/draft");
      mockTauriApiCommand("saveMarkdownCopy", () => pending.promise);
      const saving = saveMarkdownCopy();
      await vi.waitFor(() => expect(countTauriApiCalls("saveMarkdownCopy")).toBe(1));
      prose = "Later";
      documentEditorBridge.fireContentChanged(draft.id);
      const later = emptyDrawing();
      useSessionStore.getState().setDrawing(draft.id, later);
      const edited = useSessionStore.getState();
      pending.resolve(createSavedMarkdownDocumentResult({ path: DRAFT_MARKDOWN_PATH }));
      await expect(saving).resolves.toBe(true);
      expect(getLastTauriApiArgs("saveMarkdownCopy").request).toMatchObject({
        path: DRAFT_MARKDOWN_PATH,
        sourcePath: null,
        content: "Captured\r\n",
        drawing: scene,
      });
      expect(getMarkdown).not.toHaveBeenCalled();
      expect(useSessionStore.getState()).toBe(edited);
      expect(edited.activeDocument).toMatchObject({
        status: "untitled",
        isDirty: true,
        drawing: { scene: later, dirty: true },
      });
      expect(documentEditorBridge.getSettledMarkdown(draft.id)).toBe("Later");
    });

    it("includes a drawing-only edit and reports destination recovery on a failed paired write", async () => {
      const doc = createSavedDocument({ content: "Prose" });
      setDefaultSession({ activeDocument: doc });
      const scene = emptyDrawing();
      useSessionStore.getState().setDrawing(doc.path, scene);
      const before = useSessionStore.getState();
      mockTauriApiCommand("saveMarkdownCopy", () =>
        Promise.reject({ kind: "writeFailed", path: DRAFT_MD_PATH }),
      );
      await expect(saveMarkdownCopy()).resolves.toBe(false);
      expect(getLastTauriApiArgs("saveMarkdownCopy").request).toMatchObject({
        content: "Prose\n",
        drawing: scene,
      });
      expect(useSessionStore.getState()).toBe(before);
      expect(toastManager.add).toHaveBeenCalledWith(
        expect.objectContaining({
          title: expect.stringContaining("interrupted save"),
          description: DRAFT_MD_PATH,
        }),
      );
    });

    it.each([null, "c:\\NOTES\\readme.md", "c:\\notes\\other.md"])(
      "does not write on cancellation or an open path (%s)",
      async (path) => {
        setDefaultSession({
          documents: [
            createSavedDocument({ isDirty: true }),
            createSavedDocument({ path: "C:/Notes/other.md" }),
          ],
        });
        const before = useSessionStore.getState();
        vi.mocked(save).mockResolvedValue(path);
        await expect(saveMarkdownCopy()).resolves.toBe(false);
        expect(invoke).not.toHaveBeenCalled();
        expect(useSessionStore.getState()).toBe(before);
      },
    );

    it("rechecks the source generation after the picker", async () => {
      setDefaultSession({ activeDocument: createSavedDocument() });
      vi.mocked(save).mockImplementationOnce(async () => {
        replaceActiveDocument(createUntitledDocument());
        return DRAFT_MD_PATH;
      });
      await expect(saveMarkdownCopy()).resolves.toBe(false);
      expect(countTauriApiCalls("saveMarkdownCopy")).toBe(0);
    });

    it("requires consent to leave frame references without a drawing", async () => {
      setDefaultSession({
        activeDocument: createSavedDocument({ content: "![A](leafdown-frame:a)" }),
      });
      const before = useSessionStore.getState();
      mockTauriApiCommand("saveMarkdownCopy", () =>
        createSavedMarkdownDocumentResult({ path: DRAFT_MD_PATH }),
      );
      await expect(saveMarkdownCopy()).resolves.toBe(false);
      expect(countTauriApiCalls("saveMarkdownCopy")).toBe(0);
      vi.mocked(requestConfirmation).mockResolvedValueOnce(true);
      await expect(saveMarkdownCopy()).resolves.toBe(true);
      expect(getLastTauriApiArgs("saveMarkdownCopy").request.content).toBe(
        "![A](leafdown-frame:a)\n",
      );
      expect(useSessionStore.getState()).toBe(before);
    });

    it.each([true, false])(
      "only converts the captured copy to UTF-8 with consent (%s)",
      async (confirm) => {
        const doc = createSavedDocument({
          isDirty: true,
          encoding: { name: "windows-1252", bom: false },
        });
        setDefaultSession({ activeDocument: doc });
        const before = useSessionStore.getState();
        const read = vi.fn().mockReturnValueOnce("💡").mockReturnValue("later");
        documentEditorBridge.set(
          doc.path,
          createMilkdownEditorBridge({ getSettledMarkdown: read }),
        );
        vi.mocked(requestConfirmation).mockResolvedValue(confirm);
        mockTauriApiCommand(
          "saveMarkdownCopy",
          vi
            .fn()
            .mockRejectedValueOnce({
              kind: "unrepresentableCharacters",
              encoding: "windows-1252",
              characters: ["💡"],
              path: DRAFT_MD_PATH,
            })
            .mockRejectedValueOnce({
              kind: "externalModification",
              path: DRAFT_MD_PATH,
              currentFingerprint: "destination",
            })
            .mockResolvedValueOnce(createSavedMarkdownDocumentResult({ path: DRAFT_MD_PATH })),
        );
        await expect(saveMarkdownCopy()).resolves.toBe(confirm);
        expect(countTauriApiCalls("saveMarkdownCopy")).toBe(confirm ? 3 : 1);
        expect(getLastTauriApiArgs("saveMarkdownCopy").request).toMatchObject({
          content: "💡\n",
          encoding: confirm ? { name: "UTF-8", bom: false } : doc.encoding,
          confirmation: confirm ? { path: DRAFT_MD_PATH, fingerprint: "destination" } : undefined,
        });
        expect(read).toHaveBeenCalledOnce();
        expect(useSessionStore.getState()).toBe(before);
      },
    );
  });

  describe("save", () => {
    it("retains a drawing on cancellation and blocks removal while references exist", async () => {
      const document = createSavedDocument({ content: "![Sketch](leafdown-frame:a)" });
      setDefaultSession({
        activeDocument: {
          ...document,
          drawing: { scene: emptyDrawing(), fingerprint: "drawing", unavailable: false },
        },
      });
      const id = useSessionStore.getState().tabs[0].id;
      await removeDocumentDrawing(id);
      vi.mocked(requestConfirmation).mockResolvedValueOnce(true);
      await removeDocumentDrawing(id);
      expect(useSessionStore.getState().activeDocument?.drawing?.scene).toBeDefined();
      expect(invoke).not.toHaveBeenCalledWith("trash_document_drawing", expect.anything());
    });
    it.each([
      "`![A](leafdown-frame:a)`",
      "~~~md\n![A](leafdown-frame:a)\n~~~",
      "Text ![A](leafdown-frame:a)",
      "[A](leafdown-frame:a)",
      "![A](leafdown-frame:a/b)",
    ])(
      "does not treat examples as linked frames during removal or Save As (%s)",
      async (content) => {
        const doc = createSavedDocument({ content });
        setDefaultSession({
          activeDocument: {
            ...doc,
            drawing: { scene: emptyDrawing(), fingerprint: "ink", unavailable: false },
          },
        });
        vi.mocked(requestConfirmation).mockResolvedValueOnce(true);
        vi.mocked(invoke).mockResolvedValueOnce(undefined);
        await removeDocumentDrawing(useSessionStore.getState().tabs[0].id);
        expect(invoke).toHaveBeenCalledWith(
          "trash_document_drawing",
          expect.objectContaining({ expected: "ink" }),
        );
        expect(useSessionStore.getState().activeDocument?.drawing).toBeUndefined();
        vi.mocked(save).mockResolvedValue(DRAFT_MD_PATH);
        mockTauriApi({
          saveMarkdownFile: () => createSavedMarkdownDocumentResult({ path: DRAFT_MD_PATH }),
          scanMarkdownFolder: () => updatedFolderContext,
        });
        await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(true);
        expect(requestConfirmation).toHaveBeenCalledTimes(1);
      },
    );

    it("confirms each new Markdown version before overwriting with a drawing", async () => {
      const doc = createSavedDocument({ content: "Local" });
      setDefaultSession({ activeDocument: doc });
      useSessionStore.getState().setDrawing(doc.path, emptyDrawing());
      const saveFile = vi
        .fn()
        .mockRejectedValueOnce({
          kind: "externalModification",
          path: doc.path,
          currentMetadata: doc.metadata,
          currentFingerprint: "observed",
        })
        .mockRejectedValueOnce({
          kind: "externalModification",
          path: doc.path,
          currentMetadata: doc.metadata,
          currentFingerprint: "newer",
        });
      mockTauriApiCommand("saveMarkdownFile", saveFile);
      vi.mocked(requestConfirmation).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      await expect(saveActiveMarkdownDocument()).resolves.toBe(false);
      expect(requestConfirmation).toHaveBeenCalledTimes(2);
      expect(getLastTauriApiArgs("saveMarkdownFile")).toMatchObject({
        overwrite: true,
        capture: {
          originalFingerprint: doc.fingerprint,
          drawing: { markdown: "observed", inkOnly: false, changed: true },
        },
      });
      expect(useSessionStore.getState().activeDocument?.isDirty).toBe(true);
    });

    it("saves ink without serializing prose and keeps a later stroke dirty", async () => {
      const pending = Promise.withResolvers<SavedMarkdownDocument>();
      const doc = createSavedDocument({ content: "No newline" });
      setDefaultSession({ activeDocument: doc });
      setDefaultSettings({ insertFinalNewline: true });
      const scene = emptyDrawing();
      useSessionStore.getState().setDrawing(doc.path, scene);
      mockTauriApiCommand("saveMarkdownFile", () => pending.promise);
      const saving = saveActiveMarkdownDocument();
      await vi.waitFor(() =>
        expect(invoke).toHaveBeenCalledWith(
          tauriApiCommand("saveMarkdownFile"),
          expect.any(Object),
        ),
      );
      expect(getLastTauriApiArgs("saveMarkdownFile")).toMatchObject({
        content: "No newline",
        capture: { drawing: { scene, inkOnly: true, changed: true } },
      });
      const newer = {
        ...scene,
        frames: [
          {
            id: "id",
            bounds: [0, 0, 120, 60] as [number, number, number, number],
            order: 0,
            title: "First",
            scale: 1,
          },
        ],
      };
      useSessionStore.getState().setDrawing(doc.path, newer);
      pending.resolve({
        ...createSavedMarkdownDocumentResult(),
        drawing: { scene, unavailable: false, fingerprint: "saved" },
      });
      await saving;
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        isDirty: true,
        drawing: { scene: newer, fingerprint: "saved" },
      });
    });

    it("points to the preserved recovery journal after retrying an interrupted save", async () => {
      setDefaultSession({ activeDocument: createSavedDocument({ isDirty: true }) });
      const recoveryPath = "C:/Data/old.rejected";
      mockTauriApiCommand("saveMarkdownFile", () =>
        createSavedMarkdownDocumentResult({ recoveryPath }),
      );
      await expect(saveActiveMarkdownDocument()).resolves.toBe(true);
      expect(toastManager.add).toHaveBeenCalledWith(
        expect.objectContaining({ type: "warning", description: recoveryPath }),
      );
    });

    it("keeps a successful save and shows a warning when history capture fails", async () => {
      setDefaultSession({ activeDocument: createSavedDocument({ isDirty: true }) });
      mockTauriApiCommand("saveMarkdownFile", () =>
        createSavedMarkdownDocumentResult({ historyWarning: true }),
      );

      await expect(saveActiveMarkdownDocument()).resolves.toBe(true);

      expect(useSessionStore.getState().activeDocument?.isDirty).toBe(false);
      expect(toastManager.add).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "warning",
          title: "Document saved, but the version was not added to local history.",
        }),
      );
    });

    it("saves saved documents through the native backend command", async () => {
      const activeDocument = createSavedDocument({
        content: "# Original\n",
        lineEnding: "crlf",
        encoding: { name: "UTF-8", bom: true },
      });
      const savedDocument = createSavedMarkdownDocumentResult({
        metadata: { sizeBytes: 9 },
      });

      setDefaultSettings({ insertFinalNewline: true });
      setDefaultSession({
        activeDocument,
      });
      documentEditorBridge.set(
        TEST_MARKDOWN_FILE_PATH,
        createMilkdownEditorBridge({
          getMarkdown: () => "# Saved\n",
        }),
      );
      mockTauriApiCommand("saveMarkdownFile", () => savedDocument);

      await expect(saveActiveMarkdownDocument()).resolves.toBe(true);

      expect(invoke).toHaveBeenCalledWith(tauriApiCommand("saveMarkdownFile"), {
        path: TEST_MARKDOWN_FILE_PATH,
        content: "# Saved\r\n",
        encoding: { name: "UTF-8", bom: true },
        expectedMetadata: activeDocument.metadata,
        capture: { expectedFingerprint: activeDocument.fingerprint },
        overwrite: false,
      });
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        status: "saved",
        path: TEST_MARKDOWN_FILE_PATH,
        content: "# Saved\r\n",
        isDirty: false,
        lineEnding: "crlf",
        encoding: { name: "UTF-8", bom: true },
        metadata: savedDocument.metadata,
      });
      expect(save).not.toHaveBeenCalled();
    });

    it("keeps a clean preview tab without writing it", async () => {
      setDefaultSession({ documents: [createSavedDocument()], previewIndex: 0 });
      mockTauriApi({});

      await expect(saveActiveMarkdownDocument()).resolves.toBe(false);

      expect(countTauriApiCalls("saveMarkdownFile")).toBe(0);
      expect(useSessionStore.getState().tabs[0].preview).toBe(false);
    });

    it("does not apply saved document save results after the active document changes", async () => {
      const saveDeferred = Promise.withResolvers<SavedMarkdownDocument>();
      setDefaultSession({
        activeDocument: createSavedDocument(),
      });
      mockTauriApiCommand("saveMarkdownFile", () => saveDeferred.promise);

      const savePromise = saveActiveMarkdownDocument();

      await vi.waitFor(() => {
        expect(invoke).toHaveBeenCalledWith(
          tauriApiCommand("saveMarkdownFile"),
          expect.any(Object),
        );
      });

      replaceActiveDocument(createNextUntitledDocument());
      saveDeferred.resolve(createSavedMarkdownDocumentResult());

      await expect(savePromise).resolves.toBe(false);
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        status: "untitled",
        id: NEXT_UNTITLED_DOCUMENT_ID,
      });
    });

    it("keeps an edit made while the save was writing unsaved", async () => {
      const saveDeferred = Promise.withResolvers<SavedMarkdownDocument>();
      let markdown = "# Saved\n";
      setDefaultSession({ activeDocument: createSavedDocument({ isDirty: true }) });
      documentEditorBridge.set(
        TEST_MARKDOWN_FILE_PATH,
        createMilkdownEditorBridge({ getMarkdown: () => markdown }),
      );
      mockTauriApiCommand("saveMarkdownFile", () => saveDeferred.promise);

      const savePromise = saveActiveMarkdownDocument();

      await vi.waitFor(() => expect(countTauriApiCalls("saveMarkdownFile")).toBe(1));
      markdown = "# Saved\n\nTyped meanwhile\n";
      documentEditorBridge.fireContentChanged(TEST_MARKDOWN_FILE_PATH);
      saveDeferred.resolve(createSavedMarkdownDocumentResult());

      await expect(savePromise).resolves.toBe(true);
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        status: "saved",
        isDirty: true,
      });
    });

    it("saves the document that was active when Save was chosen, after a queued save", async () => {
      const firstSave = Promise.withResolvers<SavedMarkdownDocument>();
      setDefaultSession({
        documents: [
          createSavedDocument({ isDirty: true }),
          createSavedDocument({ path: OUTSIDE_DRAFT_MD_PATH, isDirty: true }),
        ],
      });
      mockTauriApiCommand("saveMarkdownFile", (args: { path: string }) =>
        args.path === TEST_MARKDOWN_FILE_PATH && countTauriApiCalls("saveMarkdownFile") === 1
          ? firstSave.promise
          : createSavedMarkdownDocumentResult({ path: args.path }),
      );

      const first = saveActiveMarkdownDocument();
      await vi.waitFor(() => expect(countTauriApiCalls("saveMarkdownFile")).toBe(1));
      const second = saveActiveMarkdownDocument();

      useSessionStore.getState().activateTab(useSessionStore.getState().tabs[1].id);
      firstSave.resolve(createSavedMarkdownDocumentResult());

      await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
      expect(getLastTauriApiArgs("saveMarkdownFile")).toMatchObject({
        path: TEST_MARKDOWN_FILE_PATH,
      });
      expect(useSessionStore.getState().tabs[1].document).toMatchObject({ isDirty: true });
    });

    it("serializes concurrent save requests", async () => {
      const firstSave = Promise.withResolvers<SavedMarkdownDocument>();
      const secondSave = Promise.withResolvers<SavedMarkdownDocument>();
      let saveCallCount = 0;
      setDefaultSession({
        activeDocument: createSavedDocument({ isDirty: true }),
      });
      mockTauriApiCommand("saveMarkdownFile", () => {
        saveCallCount += 1;
        return saveCallCount === 1 ? firstSave.promise : secondSave.promise;
      });

      const firstSavePromise = saveActiveMarkdownDocument();

      await vi.waitFor(() => {
        expect(invoke).toHaveBeenCalledTimes(1);
      });

      const secondSavePromise = saveActiveMarkdownDocument();

      await Promise.resolve();
      expect(invoke).toHaveBeenCalledTimes(1);

      firstSave.resolve(createSavedMarkdownDocumentResult({ metadata: { sizeBytes: 11 } }));
      await expect(firstSavePromise).resolves.toBe(true);

      await vi.waitFor(() => {
        expect(invoke).toHaveBeenCalledTimes(2);
      });

      secondSave.resolve(createSavedMarkdownDocumentResult({ metadata: { sizeBytes: 12 } }));
      await expect(secondSavePromise).resolves.toBe(true);
    });

    it("saves the text an editor handed over when it let go of the edited document", async () => {
      setDefaultSettings({ insertFinalNewline: true });
      setDefaultSession({
        activeDocument: createSavedDocument({ content: "# Original\n", isDirty: true }),
      });
      documentEditorBridge.set(
        TEST_MARKDOWN_FILE_PATH,
        createMilkdownEditorBridge({ getMarkdown: () => "# Edited\n" }),
      );
      mockTauriApiCommand("saveMarkdownFile", () => createSavedMarkdownDocumentResult());

      retainEditorMarkdown(TEST_MARKDOWN_FILE_PATH);
      documentEditorBridge.set(TEST_MARKDOWN_FILE_PATH, null);

      await expect(saveActiveMarkdownDocument()).resolves.toBe(true);
      expect(getLastTauriApiArgs("saveMarkdownFile")).toMatchObject({ content: "# Edited\n" });
    });

    it("reads nothing from the editor of a clean or replaced document", () => {
      const getMarkdown = vi.fn(() => "# Edited\n");
      setDefaultSession({ activeDocument: createSavedDocument({ content: "# Original\n" }) });
      documentEditorBridge.set(
        TEST_MARKDOWN_FILE_PATH,
        createMilkdownEditorBridge({ getMarkdown }),
      );

      retainEditorMarkdown(TEST_MARKDOWN_FILE_PATH);
      useSessionStore.getState().markDocumentDirty(TEST_MARKDOWN_FILE_PATH);
      retainEditorMarkdown(OUTSIDE_DRAFT_MD_PATH);

      expect(getMarkdown).not.toHaveBeenCalled();
      expect(useSessionStore.getState().activeDocument).toMatchObject({ content: "# Original\n" });
    });
  });

  describe("save as", () => {
    it("can recreate an intentionally selected missing file without confirming an old version", async () => {
      const document = createSavedDocument({ isDirty: true });
      setDefaultSession({ activeDocument: document, folderContext: notesFolderContext });
      const saveFile = vi
        .fn()
        .mockRejectedValueOnce({ kind: "missingFile", path: document.path })
        .mockResolvedValueOnce(createSavedMarkdownDocumentResult());
      mockTauriApi({ saveMarkdownFile: saveFile, scanMarkdownFolder: () => updatedFolderContext });
      vi.mocked(requestConfirmation).mockResolvedValue(true);
      vi.mocked(save).mockResolvedValue(document.path);
      await expect(saveActiveMarkdownDocument()).resolves.toBe(true);
      expect(getLastTauriApiArgs("saveMarkdownFile").capture).toEqual({ newLineage: true });
    });

    it("asks again if the destination changes while an overwrite is being confirmed", async () => {
      const document = createSavedDocument({ isDirty: true });
      setDefaultSession({ activeDocument: document });
      vi.mocked(save).mockResolvedValue(DRAFT_MARKDOWN_PATH);
      const conflict = (currentFingerprint: string) => ({
        kind: "externalModification",
        path: DRAFT_MARKDOWN_PATH,
        currentMetadata: document.metadata,
        currentFingerprint,
      });
      const saveFile = vi
        .fn()
        .mockRejectedValueOnce(conflict("first"))
        .mockRejectedValueOnce(conflict("second"));
      mockTauriApiCommand("saveMarkdownFile", saveFile);
      vi.mocked(requestConfirmation).mockResolvedValueOnce(true).mockResolvedValueOnce(false);

      await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(false);
      expect(requestConfirmation).toHaveBeenCalledTimes(2);
      expect(getLastTauriApiArgs("saveMarkdownFile")).toMatchObject({
        capture: { expectedFingerprint: "first" },
      });
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        path: document.path,
        isDirty: true,
      });
    });

    it("carries the verified source encoding when saving back to the same path", async () => {
      const document = createSavedDocument({ encoding: { name: "windows-1252", bom: false } });
      setDefaultSession({ activeDocument: document, folderContext: notesFolderContext });
      vi.mocked(save).mockResolvedValue(document.path);
      mockTauriApi({
        saveMarkdownFile: () => createSavedMarkdownDocumentResult(),
        scanMarkdownFolder: () => updatedFolderContext,
      });
      await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(true);
      expect(getLastTauriApiArgs("saveMarkdownFile")).toMatchObject({
        capture: {
          newLineage: true,
          originalEncoding: document.fileEncoding,
          originalFingerprint: document.fingerprint,
        },
      });
    });

    it.each(["C:/Notes/draft.mdown", "C:/Notes/draft.MKD"])(
      "keeps the supplied %s extension instead of the default",
      async (selectedPath) => {
        setDefaultSettings({ defaultNewDocumentExtension: ".md", insertFinalNewline: false });
        setDefaultSession({
          folderContext: notesFolderContext,
          activeDocument: createUntitledDocument(),
        });
        documentEditorBridge.set(
          TEST_UNTITLED_DOCUMENT_ID,
          createMilkdownEditorBridge({ getMarkdown: () => "Draft\n" }),
        );
        vi.mocked(save).mockResolvedValue(selectedPath);
        mockTauriApi({
          saveMarkdownFile: () =>
            createSavedMarkdownDocumentResult({ path: selectedPath, metadata: { sizeBytes: 5 } }),
          scanMarkdownFolder: () => updatedFolderContext,
        });

        await expect(saveActiveMarkdownDocument()).resolves.toBe(true);

        expect(getLastTauriApiArgs("saveMarkdownFile")).toMatchObject({ path: selectedPath });
        expect(useSessionStore.getState().activeDocument).toMatchObject({
          status: "saved",
          path: selectedPath,
        });
      },
    );

    it("routes untitled Save through Save As and applies the default extension", async () => {
      setDefaultSettings({
        defaultNewDocumentExtension: ".markdown",
        insertFinalNewline: false,
      });
      setDefaultSession({
        folderContext: notesFolderContext,
        activeDocument: createUntitledDocument(),
      });
      documentEditorBridge.set(
        TEST_UNTITLED_DOCUMENT_ID,
        createMilkdownEditorBridge({
          getMarkdown: () => "Draft\n",
        }),
      );
      vi.mocked(save).mockResolvedValue("C:/Notes/draft");
      mockTauriApi({
        saveMarkdownFile: () =>
          createSavedMarkdownDocumentResult({
            path: DRAFT_MARKDOWN_PATH,
            metadata: { sizeBytes: 5 },
          }),
        scanMarkdownFolder: () => updatedFolderContext,
      });

      await expect(saveActiveMarkdownDocument()).resolves.toBe(true);

      expect(save).toHaveBeenCalledWith({
        title: "Save Markdown document",
        filters: [{ name: "Markdown", extensions: ["md", "markdown", "mdown", "mkd"] }],
        defaultPath: "C:/Notes/Untitled.markdown",
      });
      expect(invoke).toHaveBeenNthCalledWith(1, tauriApiCommand("claimWindowDocument"), {
        path: DRAFT_MARKDOWN_PATH,
        activate: false,
      });
      expect(invoke).toHaveBeenNthCalledWith(2, tauriApiCommand("saveMarkdownFile"), {
        path: DRAFT_MARKDOWN_PATH,
        content: "Draft",
        encoding: { name: "UTF-8", bom: false },
        expectedMetadata: null,
        overwrite: false,
        capture: { newLineage: true },
      });
      expect(invoke).toHaveBeenNthCalledWith(3, tauriApiCommand("scanMarkdownFolder"), {
        path: "C:/Notes",
        ignoredDirectories: DEFAULT_IGNORED_DIRECTORIES,
        sortOrder: "name",
      });
      expect(useSessionStore.getState()).toMatchObject({
        folderContext: { path: "C:/Notes", tree: updatedFolderContext.tree },
        activeDocument: createSavedDocument({
          path: DRAFT_MARKDOWN_PATH,
          content: "Draft",
        }),
      });
    });

    it("writes a saved document to a new path in the encoding it was opened with", async () => {
      setDefaultSettings({ insertFinalNewline: true });
      setDefaultSession({
        folderContext: notesFolderContext,
        activeDocument: createSavedDocument({
          content: "# Notes\r\n",
          lineEnding: "crlf",
          encoding: { name: "UTF-16BE", bom: true },
        }),
      });
      vi.mocked(save).mockResolvedValue(DRAFT_MD_PATH);
      mockTauriApi({
        saveMarkdownFile: () => createSavedMarkdownDocumentResult({ path: DRAFT_MD_PATH }),
        scanMarkdownFolder: () => updatedFolderContext,
      });

      await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(true);

      expect(invoke).toHaveBeenNthCalledWith(2, tauriApiCommand("saveMarkdownFile"), {
        path: DRAFT_MD_PATH,
        content: "# Notes\r\n",
        encoding: { name: "UTF-16BE", bom: true },
        expectedMetadata: null,
        overwrite: false,
        capture: { newLineage: true },
      });
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        status: "saved",
        path: DRAFT_MD_PATH,
        encoding: { name: "UTF-16BE", bom: true },
      });
    });

    it("writes the blank lines a document ends with as Save does", async () => {
      setDefaultSettings({ insertFinalNewline: false });
      setDefaultSession({
        folderContext: notesFolderContext,
        activeDocument: createSavedDocument({
          content: "# Notes\r\n\r\n\r\n",
          lineEnding: "crlf",
          encoding: { name: "UTF-16BE", bom: true },
        }),
      });
      documentEditorBridge.set(
        TEST_MARKDOWN_FILE_PATH,
        createMilkdownEditorBridge({ getMarkdown: () => "# Notes\n\n\n" }),
      );
      vi.mocked(save).mockResolvedValue(DRAFT_MD_PATH);
      mockTauriApi({
        saveMarkdownFile: (args: { path: string }) =>
          createSavedMarkdownDocumentResult({ path: args.path }),
        scanMarkdownFolder: () => updatedFolderContext,
      });

      await expect(saveActiveMarkdownDocument()).resolves.toBe(true);

      const saved = getLastTauriApiArgs("saveMarkdownFile");

      await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(true);

      expect(saved).toMatchObject({
        content: "# Notes\r\n\r\n\r\n",
        encoding: { name: "UTF-16BE", bom: true },
      });
      expect(getLastTauriApiArgs("saveMarkdownFile")).toMatchObject({
        path: DRAFT_MD_PATH,
        content: saved.content,
        encoding: saved.encoding,
      });
    });

    it("keeps a preview tab that is saved under a new path", async () => {
      setDefaultSession({
        folderContext: notesFolderContext,
        documents: [createSavedDocument()],
        previewIndex: 0,
      });
      vi.mocked(save).mockResolvedValue(DRAFT_MD_PATH);
      mockTauriApi({
        saveMarkdownFile: () => createSavedMarkdownDocumentResult({ path: DRAFT_MD_PATH }),
        scanMarkdownFolder: () => updatedFolderContext,
      });

      await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(true);

      expect(useSessionStore.getState().tabs).toMatchObject([
        { document: { path: DRAFT_MD_PATH }, preview: false },
      ]);
    });

    it("does not apply Save As results after the active document changes", async () => {
      const saveDeferred = Promise.withResolvers<SavedMarkdownDocument>();
      setDefaultSession({
        folderContext: notesFolderContext,
        activeDocument: createUntitledDocument(),
      });
      vi.mocked(save).mockResolvedValue(DRAFT_MD_PATH);
      mockTauriApi({
        saveMarkdownFile: () => saveDeferred.promise,
        scanMarkdownFolder: () => updatedFolderContext,
      });

      const savePromise = saveActiveMarkdownDocumentAs();

      await vi.waitFor(() => {
        expect(invoke).toHaveBeenCalledWith(
          tauriApiCommand("saveMarkdownFile"),
          expect.any(Object),
        );
      });

      replaceActiveDocument(createNextUntitledDocument());
      saveDeferred.resolve(createSavedMarkdownDocumentResult());

      await expect(savePromise).resolves.toBe(false);
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        status: "untitled",
        id: NEXT_UNTITLED_DOCUMENT_ID,
      });
    });

    it("keeps an edit made while Save As was writing unsaved, with the editor's text", async () => {
      const saveDeferred = Promise.withResolvers<SavedMarkdownDocument>();
      let markdown = "Draft";
      setDefaultSettings({ insertFinalNewline: false });
      setDefaultSession({
        folderContext: notesFolderContext,
        activeDocument: createUntitledDocument({ isDirty: true }),
      });
      documentEditorBridge.set(
        TEST_UNTITLED_DOCUMENT_ID,
        createMilkdownEditorBridge({ getMarkdown: () => markdown }),
      );
      vi.mocked(save).mockResolvedValue(DRAFT_MD_PATH);
      mockTauriApi({
        saveMarkdownFile: () => saveDeferred.promise,
        scanMarkdownFolder: () => updatedFolderContext,
      });

      const savePromise = saveActiveMarkdownDocumentAs();

      await vi.waitFor(() => expect(countTauriApiCalls("saveMarkdownFile")).toBe(1));
      markdown = "Draft\n\nTyped meanwhile";
      documentEditorBridge.fireContentChanged(TEST_UNTITLED_DOCUMENT_ID);
      saveDeferred.resolve(createSavedMarkdownDocumentResult({ path: DRAFT_MD_PATH }));

      await expect(savePromise).resolves.toBe(true);
      expect(getLastTauriApiArgs("saveMarkdownFile")).toMatchObject({ content: "Draft" });
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        status: "saved",
        path: DRAFT_MD_PATH,
        content: "Draft\n\nTyped meanwhile",
        isDirty: true,
      });
    });

    it("keeps the active folder context when Save As writes outside it", async () => {
      setDefaultSession({
        folderContext: notesFolderContext,
        activeDocument: createUntitledDocument(),
      });
      vi.mocked(save).mockResolvedValue(OUTSIDE_DRAFT_MD_PATH);
      mockTauriApi({
        saveMarkdownFile: () =>
          createSavedMarkdownDocumentResult({
            path: OUTSIDE_DRAFT_MD_PATH,
            parentFolderPath: OUTSIDE_FOLDER_PATH,
          }),
      });

      await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(true);

      expect(countTauriApiCalls("scanMarkdownFolder")).toBe(0);
      expect(useSessionStore.getState()).toMatchObject({
        folderContext: { path: "C:/Notes" },
        activeDocument: {
          status: "saved",
          path: OUTSIDE_DRAFT_MD_PATH,
          content: "Draft\n",
          isDirty: false,
        },
      });
    });

    it("keeps a loading folder context when Save As writes before its scan finishes", async () => {
      setDefaultSession({
        folderContextLoad: { id: 1, path: "C:/Notes" },
        activeDocument: createUntitledDocument(),
      });
      vi.mocked(save).mockResolvedValue(OUTSIDE_DRAFT_MD_PATH);
      mockTauriApi({
        saveMarkdownFile: () =>
          createSavedMarkdownDocumentResult({
            path: OUTSIDE_DRAFT_MD_PATH,
            parentFolderPath: OUTSIDE_FOLDER_PATH,
          }),
      });

      await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(true);

      expect(countTauriApiCalls("scanMarkdownFolder")).toBe(0);
      expect(useSessionStore.getState()).toMatchObject({
        folderContext: null,
        folderContextLoad: { id: 1, path: "C:/Notes" },
        activeDocument: { status: "saved", path: OUTSIDE_DRAFT_MD_PATH },
      });
    });

    it("bootstraps the folder context when Save As writes without an active context", async () => {
      const outsideFolderContext = createFolderContext({
        path: OUTSIDE_FOLDER_PATH,
        tree: createArticleTree({
          name: "Other",
          path: OUTSIDE_FOLDER_PATH,
          children: [{ kind: "file", name: "draft.md", path: OUTSIDE_DRAFT_MD_PATH }],
        }),
      });
      setDefaultSession({
        activeDocument: createUntitledDocument(),
      });
      vi.mocked(save).mockResolvedValue(OUTSIDE_DRAFT_MD_PATH);
      mockTauriApi({
        saveMarkdownFile: () =>
          createSavedMarkdownDocumentResult({
            path: OUTSIDE_DRAFT_MD_PATH,
            parentFolderPath: OUTSIDE_FOLDER_PATH,
          }),
        scanMarkdownFolder: () => outsideFolderContext,
      });

      await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(true);

      expect(invoke).toHaveBeenCalledWith(tauriApiCommand("scanMarkdownFolder"), {
        path: OUTSIDE_FOLDER_PATH,
        ignoredDirectories: DEFAULT_IGNORED_DIRECTORIES,
        sortOrder: "name",
      });
      expect(useSessionStore.getState()).toMatchObject({
        folderContext: { path: OUTSIDE_FOLDER_PATH },
        activeDocument: {
          status: "saved",
          path: OUTSIDE_DRAFT_MD_PATH,
          content: "Draft\n",
          isDirty: false,
        },
      });
    });

    it("leaves the active document unchanged when Save As is cancelled", async () => {
      setDefaultSession({
        activeDocument: createUntitledDocument(),
      });

      await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(false);

      expect(invoke).not.toHaveBeenCalled();
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        status: "untitled",
        id: TEST_UNTITLED_DOCUMENT_ID,
        content: "Draft",
        isDirty: false,
      });
    });

    it("refuses to save over a file open in another tab", async () => {
      setDefaultSession({
        documents: [createUntitledDocument(), createSavedDocument({ path: DRAFT_MD_PATH })],
      });
      vi.mocked(save).mockResolvedValue("c:\\notes\\DRAFT.md");

      await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(false);

      expect(countTauriApiCalls("saveMarkdownFile")).toBe(0);
      expect(toastManager.add).toHaveBeenCalledWith({
        title: "Document is already open",
        description:
          "draft.md is open in another tab. Close it before saving over it, or choose another name.",
        type: "error",
      });
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        id: TEST_UNTITLED_DOCUMENT_ID,
      });
    });

    it("refuses to save over a file open in another window without showing it there", async () => {
      setDefaultSession({ activeDocument: createUntitledDocument() });
      vi.mocked(save).mockResolvedValue(DRAFT_MD_PATH);
      mockTauriApi({ claimWindowDocument: () => ({ kind: "openElsewhere" }) });

      await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(false);

      expect(getLastTauriApiArgs("claimWindowDocument")).toEqual({
        path: DRAFT_MD_PATH,
        activate: false,
      });
      expect(countTauriApiCalls("saveMarkdownFile")).toBe(0);
      expect(toastManager.add).toHaveBeenCalledWith({
        title: "Document is in use",
        description:
          "draft.md is open or reserved. Close the document or wait for the copy to finish, then try again.",
        type: "error",
      });
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        status: "untitled",
        id: TEST_UNTITLED_DOCUMENT_ID,
      });
    });

    it("saves a document again at its own path", async () => {
      setDefaultSession({ activeDocument: createSavedDocument({ isDirty: true }) });
      vi.mocked(save).mockResolvedValue(TEST_MARKDOWN_FILE_PATH);
      mockTauriApi({
        saveMarkdownFile: () => createSavedMarkdownDocumentResult(),
        scanMarkdownFolder: () => notesFolderContext,
      });

      await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(true);

      expect(countTauriApiCalls("saveMarkdownFile")).toBe(1);
    });
  });

  describe("close", () => {
    it("closes clean active documents without prompting", async () => {
      setDefaultSession({
        folderContext: notesFolderContext,
        activeDocument: createSavedDocument(),
      });

      await expect(closeActiveMarkdownDocument()).resolves.toBe(true);

      expect(requestConfirmation).not.toHaveBeenCalled();
      expect(useSessionStore.getState()).toMatchObject({
        folderContext: { path: "C:/Notes" },
        activeDocument: null,
      });
    });

    it("keeps dirty active documents open when close document is cancelled", async () => {
      setDefaultSession({
        activeDocument: createSavedDocument({ isDirty: true }),
      });

      await expect(closeActiveMarkdownDocument()).resolves.toBe(false);

      expect(useSessionStore.getState().activeDocument).toMatchObject({
        status: "saved",
        path: TEST_MARKDOWN_FILE_PATH,
        isDirty: true,
      });
    });

    it("activates the next tab after closing the active one and focuses its editor", async () => {
      const focus = vi.fn();
      setDefaultSession({
        documents: [createSavedDocument(), createSavedDocument({ path: OUTSIDE_DRAFT_MD_PATH })],
      });
      documentEditorBridge.set(OUTSIDE_DRAFT_MD_PATH, createMilkdownEditorBridge({ focus }));

      await expect(closeActiveMarkdownDocument()).resolves.toBe(true);
      documentEditorBridge.show(OUTSIDE_DRAFT_MD_PATH);

      expect(useSessionStore.getState().activeDocument).toMatchObject({
        path: OUTSIDE_DRAFT_MD_PATH,
      });
      expect(focus).toHaveBeenCalledOnce();
    });

    it("asks about an inactive tab's unsaved changes by name and leaves the active tab", async () => {
      setDefaultSession({
        documents: [
          createSavedDocument(),
          createSavedDocument({ path: OUTSIDE_DRAFT_MD_PATH, isDirty: true }),
        ],
      });
      vi.mocked(requestConfirmation).mockResolvedValue(true);
      const [, inactiveTab] = useSessionStore.getState().tabs;

      await expect(closeDocumentTab(inactiveTab.id)).resolves.toBe(true);

      expect(requestConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "draft.md has unsaved changes. Discard them and continue?",
        }),
      );
      expect(useSessionStore.getState().tabs.map(({ document }) => document)).toMatchObject([
        { path: TEST_MARKDOWN_FILE_PATH },
      ]);
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        path: TEST_MARKDOWN_FILE_PATH,
      });
    });

    it("keeps every tab if another tab gains unsaved drawing edits during confirmation", async () => {
      setDefaultSession({
        documents: [createUntitledDocument({ isDirty: true }), createSavedDocument()],
      });
      const confirmation = Promise.withResolvers<boolean>();
      vi.mocked(requestConfirmation).mockReturnValueOnce(confirmation.promise);
      const session = useSessionStore.getState();

      const closing = closeDocumentTabs(session.tabs.map((tab) => tab.id));
      session.setDrawing(TEST_MARKDOWN_FILE_PATH, emptyDrawing());
      confirmation.resolve(true);

      await expect(closing).resolves.toBe(false);
      expect(useSessionStore.getState().tabs.map((tab) => tab.document.isDirty)).toEqual([
        true,
        true,
      ]);
    });
  });

  describe("unrepresentable characters", () => {
    const windows1252 = { name: "windows-1252", bom: false } as const;
    const unrepresentableError = {
      kind: "unrepresentableCharacters",
      path: TEST_MARKDOWN_FILE_PATH,
      encoding: "windows-1252",
      characters: ["✓", "日"],
    };

    it("converts the document to UTF-8 and saves it when confirmed", async () => {
      setDefaultSession({
        activeDocument: createSavedDocument({
          content: "# Done ✓ 日",
          encoding: windows1252,
          isDirty: true,
        }),
      });
      const saveMarkdownFile = vi
        .fn()
        .mockRejectedValueOnce(unrepresentableError)
        .mockResolvedValueOnce(createSavedMarkdownDocumentResult());
      mockTauriApiCommand("saveMarkdownFile", saveMarkdownFile);
      vi.mocked(requestConfirmation).mockResolvedValue(true);

      await expect(saveActiveMarkdownDocument()).resolves.toBe(true);

      expect(requestConfirmation).toHaveBeenCalledWith({
        title: "Characters cannot be saved",
        message:
          "Windows-1252 cannot represent some characters in this document, so nothing was saved. Convert the document to UTF-8 and save it?",
        detail: "✓ (U+2713), 日 (U+65E5)",
        confirmLabel: "Convert to UTF-8 and save",
        cancelLabel: "Cancel",
      });
      expect(saveMarkdownFile).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ encoding: windows1252 }),
      );
      expect(saveMarkdownFile).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          content: "# Done ✓ 日\n",
          encoding: { name: "UTF-8", bom: false },
          capture: { originalEncoding: windows1252, expectedFingerprint: expect.any(String) },
        }),
      );
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        encoding: { name: "UTF-8", bom: false },
        fileEncoding: { name: "UTF-8", bom: false },
        isDirty: false,
      });
    });

    it("keeps the document's encoding and writes nothing more when cancelled", async () => {
      const activeDocument = createSavedDocument({
        content: "# Done ✓",
        encoding: windows1252,
        isDirty: true,
      });
      setDefaultSession({ activeDocument });
      mockTauriApiCommand("saveMarkdownFile", () => Promise.reject(unrepresentableError));

      await expect(saveActiveMarkdownDocument()).resolves.toBe(false);

      expect(countTauriApiCalls("saveMarkdownFile")).toBe(1);
      expect(useSessionStore.getState().activeDocument).toEqual(activeDocument);
    });

    it("saves as to the chosen path in UTF-8 after conversion", async () => {
      setDefaultSession({
        folderContext: notesFolderContext,
        activeDocument: createSavedDocument({
          content: "# Done ✓",
          encoding: windows1252,
          isDirty: true,
        }),
      });
      const saveMarkdownFile = vi
        .fn()
        .mockRejectedValueOnce({ ...unrepresentableError, path: DRAFT_MD_PATH })
        .mockResolvedValueOnce(createSavedMarkdownDocumentResult({ path: DRAFT_MD_PATH }));
      mockTauriApi({ saveMarkdownFile, scanMarkdownFolder: () => notesFolderContext });
      vi.mocked(save).mockResolvedValue(DRAFT_MD_PATH);
      vi.mocked(requestConfirmation).mockResolvedValue(true);

      await expect(saveActiveMarkdownDocumentAs()).resolves.toBe(true);

      expect(save).toHaveBeenCalledOnce();
      expect(saveMarkdownFile).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          path: DRAFT_MD_PATH,
          encoding: { name: "UTF-8", bom: false },
        }),
      );
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        path: DRAFT_MD_PATH,
        encoding: { name: "UTF-8", bom: false },
      });
    });
  });

  describe("save conflicts", () => {
    it("surfaces unexpected save failures after the active document changes", async () => {
      const result = Promise.withResolvers<never>();
      setDefaultSession({ activeDocument: createSavedDocument() });
      mockTauriApiCommand("saveMarkdownFile", () => result.promise);

      const saving = saveActiveMarkdownDocument();
      await vi.waitFor(() => expect(countTauriApiCalls("saveMarkdownFile")).toBe(1));

      replaceActiveDocument(createUntitledDocument());
      result.reject(new Error("Disk unavailable"));

      await expect(saving).rejects.toThrow("Disk unavailable");
    });

    it("routes missing saved files to Save As when confirmed", async () => {
      setDefaultSession({
        folderContext: notesFolderContext,
        activeDocument: createSavedDocument({
          content: "# Missing",
        }),
      });
      const saveMarkdownFile = vi
        .fn()
        .mockRejectedValueOnce({ kind: "missingFile", path: TEST_MARKDOWN_FILE_PATH })
        .mockResolvedValueOnce(
          createSavedMarkdownDocumentResult({
            path: RECOVERED_MARKDOWN_PATH,
          }),
        );
      mockTauriApi({
        saveMarkdownFile,
        scanMarkdownFolder: () => updatedFolderContext,
      });
      vi.mocked(requestConfirmation).mockResolvedValue(true);
      vi.mocked(save).mockResolvedValue(RECOVERED_MARKDOWN_PATH);

      await expect(saveActiveMarkdownDocument()).resolves.toBe(true);

      expect(requestConfirmation).toHaveBeenCalledWith({
        title: "File missing",
        message: "The saved Markdown file no longer exists. Save this document to a new path?",
        confirmLabel: "Save as",
        cancelLabel: "Cancel",
      });
      expect(save).toHaveBeenCalledWith({
        title: "Save Markdown document",
        filters: [{ name: "Markdown", extensions: ["md", "markdown", "mdown", "mkd"] }],
        defaultPath: TEST_MARKDOWN_FILE_PATH,
      });
      expect(saveMarkdownFile).toHaveBeenNthCalledWith(2, {
        path: RECOVERED_MARKDOWN_PATH,
        content: "# Missing\n",
        encoding: { name: "UTF-8", bom: false },
        expectedMetadata: null,
        overwrite: false,
        capture: { newLineage: true },
      });
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        status: "saved",
        path: RECOVERED_MARKDOWN_PATH,
      });
    });

    it("cancels Save when the saved file is missing and Save As is declined", async () => {
      const activeDocument = createSavedDocument();

      setDefaultSession({
        activeDocument,
      });
      mockTauriApiCommand("saveMarkdownFile", () =>
        Promise.reject({
          kind: "missingFile",
          path: TEST_MARKDOWN_FILE_PATH,
        }),
      );

      await expect(saveActiveMarkdownDocument()).resolves.toBe(false);

      expect(save).not.toHaveBeenCalled();
      expect(useSessionStore.getState().activeDocument).toMatchObject(activeDocument);
    });

    it("does not open Save As for a reopened document at the same path", async () => {
      const decision = Promise.withResolvers<boolean>();
      setDefaultSession({ activeDocument: createSavedDocument() });
      mockTauriApiCommand("saveMarkdownFile", () =>
        Promise.reject({ kind: "missingFile", path: TEST_MARKDOWN_FILE_PATH }),
      );
      vi.mocked(requestConfirmation).mockReturnValue(decision.promise);

      const saving = saveActiveMarkdownDocument();
      await vi.waitFor(() => expect(requestConfirmation).toHaveBeenCalledOnce());

      replaceActiveDocument(createSavedDocument({ content: "Reopened" }));
      decision.resolve(true);

      await expect(saving).resolves.toBe(false);
      expect(save).not.toHaveBeenCalled();
    });

    it("overwrites external modifications only after confirmation", async () => {
      const activeDocument = createSavedDocument({
        content: "# Local",
      });

      setDefaultSession({
        activeDocument,
      });
      const saveMarkdownFile = vi
        .fn()
        .mockRejectedValueOnce({
          kind: "externalModification",
          path: TEST_MARKDOWN_FILE_PATH,
          currentMetadata: { ...activeDocument.metadata, sizeBytes: 10 },
          currentFingerprint: "observed",
        })
        .mockResolvedValueOnce(
          createSavedMarkdownDocumentResult({
            metadata: { sizeBytes: 8 },
          }),
        );
      mockTauriApiCommand("saveMarkdownFile", saveMarkdownFile);
      vi.mocked(requestConfirmation).mockResolvedValue(true);

      await expect(saveActiveMarkdownDocument()).resolves.toBe(true);

      expect(requestConfirmation).toHaveBeenCalledWith({
        title: "File changed",
        message:
          "The saved Markdown file changed outside Leafdown. Overwrite the file with the current document?",
        confirmLabel: "Overwrite anyway",
        cancelLabel: "Cancel save",
      });
      expect(saveMarkdownFile).toHaveBeenNthCalledWith(2, {
        path: TEST_MARKDOWN_FILE_PATH,
        content: "# Local\n",
        encoding: { name: "UTF-8", bom: false },
        expectedMetadata: activeDocument.metadata,
        overwrite: true,
        capture: {
          expectedFingerprint: "observed",
          originalEncoding: activeDocument.fileEncoding,
          originalFingerprint: activeDocument.fingerprint,
        },
      });
      expect(useSessionStore.getState().activeDocument).toMatchObject({
        metadata: { sizeBytes: 8 },
      });
    });

    it("cancels Save when external modifications are not confirmed", async () => {
      const activeDocument = createSavedDocument();

      setDefaultSession({
        activeDocument,
      });
      mockTauriApiCommand("saveMarkdownFile", () =>
        Promise.reject({
          kind: "externalModification",
          path: TEST_MARKDOWN_FILE_PATH,
          currentMetadata: { ...activeDocument.metadata, sizeBytes: 10 },
        }),
      );

      await expect(saveActiveMarkdownDocument()).resolves.toBe(false);

      expect(countTauriApiCalls("saveMarkdownFile")).toBe(1);
      expect(useSessionStore.getState().activeDocument).toMatchObject(activeDocument);
    });

    it("does not overwrite through a previous document's confirmation", async () => {
      const decision = Promise.withResolvers<boolean>();
      setDefaultSession({ activeDocument: createSavedDocument() });
      mockTauriApiCommand("saveMarkdownFile", () =>
        Promise.reject({ kind: "externalModification", path: TEST_MARKDOWN_FILE_PATH }),
      );
      vi.mocked(requestConfirmation).mockReturnValue(decision.promise);

      const saving = saveActiveMarkdownDocument();
      await vi.waitFor(() => expect(requestConfirmation).toHaveBeenCalledOnce());

      replaceActiveDocument(createSavedDocument({ content: "Reopened" }));
      decision.resolve(true);

      await expect(saving).resolves.toBe(false);
      expect(countTauriApiCalls("saveMarkdownFile")).toBe(1);
    });
  });
});
