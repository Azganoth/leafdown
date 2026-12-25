import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { emptyDrawing } from "@/features/document";
import { useArticleNavigatorStore } from "@/features/folder-context";
import { useRecentItemsStore, useSettingsStore } from "@/features/preferences";
import { requestConfirmation, requestDecision } from "@/lib/confirmation";
import {
  createOpenedMarkdownDocument,
  createSavedDocument,
  createSavedMarkdownDocumentResult,
} from "@/test/factories/document";
import { createFolderContext } from "@/test/factories/folderContext";
import {
  TEST_MARKDOWN_FILE_PATH,
  TEST_NESTED_DIRECTORY_PATH,
  TEST_NESTED_MARKDOWN_FILE_PATH,
  TEST_NOTES_FOLDER_PATH,
} from "@/test/fixtures/paths";
import {
  setDefaultRecentItems,
  setDefaultSession,
  setDefaultSettings,
} from "@/test/utils/appStores";
import { countTauriApiCalls, getLastTauriApiArgs, mockTauriApi } from "@/test/utils/tauriApi";

import { useNamedFoldersStore } from "../stores/namedFolders";
import { useSessionStore } from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import {
  createFileInFolder,
  createDirectoryInFolder,
  deleteFolderEntries,
  duplicateFolderEntries,
  copyFolderEntries,
  renameFolderEntry,
} from "./folderEntryWorkflows";

vi.mock("@/lib/confirmation", () => ({
  requestDecision: vi.fn(),
  requestConfirmation: vi.fn(async () => false),
}));

const CREATED_ARTICLE_PATH = `${TEST_NOTES_FOLDER_PATH}/plan.md`;
const RENAMED_DIRECTORY_PATH = `${TEST_NOTES_FOLDER_PATH}/guides`;

const folderContext = createFolderContext();

const mockFolderEntryCommands = (handlers: Parameters<typeof mockTauriApi>[0] = {}) => {
  mockTauriApi({
    scanMarkdownFolder: () => folderContext,
    readFolderSearchFiles: ({ files }) =>
      files.map(({ path }) => ({ kind: "read", ...createSavedDocument({ path }) })),
    ...handlers,
  });
};

const attachEditorMarkdown = (documentKey: string, markdown: string) => {
  documentEditorBridge.set(documentKey, { getMarkdown: () => markdown });
};

describe("folder entry workflows", () => {
  beforeEach(() => {
    vi.mocked(requestDecision).mockReset().mockResolvedValue("cancel");
    vi.mocked(requestConfirmation).mockReset().mockResolvedValue(false);
    setDefaultSettings({ defaultNewDocumentExtension: ".markdown" });
    mockFolderEntryCommands();
  });

  afterEach(() => {
    documentEditorBridge.clear();
  });

  it("creates an article with the default extension and opens it in a new tab", async () => {
    const activeDocument = createSavedDocument({ isDirty: true });
    setDefaultSession({ activeDocument, folderContext });
    mockFolderEntryCommands({
      createFolderFile: () => ({ path: CREATED_ARTICLE_PATH }),
      openMarkdownFile: () =>
        createOpenedMarkdownDocument({ path: CREATED_ARTICLE_PATH, content: "" }),
    });

    await expect(createFileInFolder(TEST_NOTES_FOLDER_PATH, "plan")).resolves.toBe(
      CREATED_ARTICLE_PATH,
    );

    expect(requestConfirmation).not.toHaveBeenCalled();
    expect(getLastTauriApiArgs("createFolderFile")).toEqual({
      defaultExtension: ".markdown",
      showAllFiles: false,
      folderPath: TEST_NOTES_FOLDER_PATH,
      name: "plan",
      parentPath: TEST_NOTES_FOLDER_PATH,
    });
    expect(countTauriApiCalls("scanMarkdownFolder")).toBe(1);
    expect(useSessionStore.getState().tabs.map(({ document }) => document)).toEqual([
      activeDocument,
      expect.objectContaining({ isDirty: false, path: CREATED_ARTICLE_PATH }),
    ]);
    expect(useSessionStore.getState().activeDocument).toMatchObject({
      path: CREATED_ARTICLE_PATH,
    });
  });

  it.each([".gitignore", ".md", "cover.png"])(
    "creates %s without touching the active tab or launching it",
    async (name) => {
      const activeDocument = createSavedDocument({ isDirty: true });
      setDefaultSession({ activeDocument, folderContext });
      setDefaultSettings({ showAllFiles: true });
      const path = TEST_NOTES_FOLDER_PATH + "/" + name;
      mockFolderEntryCommands({ createFolderFile: () => ({ path }) });
      await expect(createFileInFolder(TEST_NOTES_FOLDER_PATH, name)).resolves.toBe(path);
      expect(getLastTauriApiArgs("createFolderFile")).toMatchObject({ name, showAllFiles: true });
      expect(countTauriApiCalls("openMarkdownFile")).toBe(0);
      expect(countTauriApiCalls("openFolderAsset")).toBe(0);
      expect(useSessionStore.getState().activeDocument).toEqual(activeDocument);
    },
  );

  it.each(["book", "book.md", "book.png"])(
    "confirms a change of extension to %s before renaming",
    async (name) => {
      setDefaultSession({ folderContext });
      const path = TEST_NOTES_FOLDER_PATH + "/book.pdf";
      const destination = TEST_NOTES_FOLDER_PATH + "/" + name;
      mockFolderEntryCommands({ renameFolderEntry: () => ({ path: destination }) });
      await expect(renameFolderEntry(path, name)).resolves.toBeNull();
      expect(countTauriApiCalls("renameFolderEntry")).toBe(0);
      vi.mocked(requestConfirmation).mockResolvedValueOnce(true);
      await expect(renameFolderEntry(path, name)).resolves.toBe(destination);
      expect(countTauriApiCalls("renameFolderEntry")).toBe(1);
      expect(getLastTauriApiArgs("renameFolderEntry")).toEqual({
        folderPath: TEST_NOTES_FOLDER_PATH,
        name,
        path,
        directory: false,
      });
      expect(countTauriApiCalls("openMarkdownFile")).toBe(0);
    },
  );

  it("keeps a case-only extension and confirms asset deletion without a drawing warning", async () => {
    setDefaultSession({ folderContext });
    const path = TEST_NOTES_FOLDER_PATH + "/book.PDF";
    mockFolderEntryCommands({
      renameFolderEntry: () => ({ path }),
      trashFolderEntry: () => undefined,
    });
    await renameFolderEntry(TEST_NOTES_FOLDER_PATH + "/book.pdf", "book.PDF");
    expect(requestConfirmation).not.toHaveBeenCalled();
    expect((await deleteFolderEntries([{ path, kind: "file" }])).removed).toEqual([]);
    expect(requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({ detail: path }));
    expect(countTauriApiCalls("trashFolderEntry")).toBe(0);
    vi.mocked(requestConfirmation).mockResolvedValueOnce(true);
    expect((await deleteFolderEntries([{ path, kind: "file" }])).removed).toEqual([path]);
    expect(getLastTauriApiArgs("trashFolderEntry")).toEqual({
      folderPath: TEST_NOTES_FOLDER_PATH,
      path,
      directory: false,
    });
  });

  it("creates a folder without changing the active document", async () => {
    const activeDocument = createSavedDocument({ isDirty: true });
    setDefaultSession({ activeDocument, folderContext });
    mockFolderEntryCommands({ createArticleDirectory: () => ({ path: RENAMED_DIRECTORY_PATH }) });

    await expect(createDirectoryInFolder(TEST_NOTES_FOLDER_PATH, "guides")).resolves.toBe(
      RENAMED_DIRECTORY_PATH,
    );

    expect(requestConfirmation).not.toHaveBeenCalled();
    expect(countTauriApiCalls("scanMarkdownFolder")).toBe(1);
    expect(useSessionStore.getState().activeDocument).toEqual(activeDocument);
  });

  it.each([
    ["original", "renamed"],
    ["stale", "stale"],
  ])("rebases only the verified drawing version on rename (%s)", async (fingerprint, expected) => {
    const activeDocument = createSavedDocument({
      drawing: { scene: null, fingerprint, unavailable: false },
    });
    setDefaultSession({ activeDocument, folderContext });
    mockFolderEntryCommands({
      renameFolderEntry: () => ({
        path: CREATED_ARTICLE_PATH,
        drawingVersions: ["original", "renamed"],
      }),
    });
    await renameFolderEntry(TEST_MARKDOWN_FILE_PATH, "plan");
    expect(useSessionStore.getState().activeDocument?.drawing?.fingerprint).toBe(expected);
  });

  it("moves the active document, its recent entry, and its editor content on rename", async () => {
    const renamedPath = `${TEST_NOTES_FOLDER_PATH}/intro.md`;
    const activeDocument = createSavedDocument({ content: "# Old", isDirty: true });
    setDefaultSession({ activeDocument, folderContext });
    setDefaultRecentItems({
      recentFiles: [{ openedAt: 1, path: TEST_MARKDOWN_FILE_PATH }],
    });
    attachEditorMarkdown(TEST_MARKDOWN_FILE_PATH, "# Latest edit");
    mockFolderEntryCommands({ renameFolderEntry: () => ({ path: renamedPath }) });

    await expect(renameFolderEntry(TEST_MARKDOWN_FILE_PATH, "intro")).resolves.toBe(renamedPath);

    expect(useSessionStore.getState().activeDocument).toEqual({
      ...activeDocument,
      content: "# Latest edit",
      path: renamedPath,
    });
    expect(useRecentItemsStore.getState().recentFiles).toEqual([
      { openedAt: 1, path: renamedPath },
    ]);
    expect(getLastTauriApiArgs("notifyDocumentsMoved")).toEqual({
      fromPath: TEST_MARKDOWN_FILE_PATH,
      toPath: renamedPath,
    });
    expect(countTauriApiCalls("scanMarkdownFolder")).toBe(1);
  });

  it("moves an active document and expanded folders inside a renamed directory", async () => {
    setDefaultSession({
      activeDocument: createSavedDocument({ path: TEST_NESTED_MARKDOWN_FILE_PATH }),
      folderContext,
    });
    setDefaultRecentItems({ recentFolders: [{ openedAt: 1, path: TEST_NESTED_DIRECTORY_PATH }] });
    useArticleNavigatorStore.getState().expandDirectories([TEST_NESTED_DIRECTORY_PATH]);
    mockFolderEntryCommands({ renameFolderEntry: () => ({ path: RENAMED_DIRECTORY_PATH }) });

    await renameFolderEntry(TEST_NESTED_DIRECTORY_PATH, "guides", "directory");
    expect(getLastTauriApiArgs("renameFolderEntry")?.directory).toBe(true);

    expect(useSessionStore.getState().activeDocument).toMatchObject({
      path: `${RENAMED_DIRECTORY_PATH}/readme.md`,
    });
    expect(useRecentItemsStore.getState().recentFolders).toEqual([
      { openedAt: 1, path: RENAMED_DIRECTORY_PATH },
    ]);
    expect(useArticleNavigatorStore.getState().expandedDirectoryPaths).toEqual([
      RENAMED_DIRECTORY_PATH,
    ]);
  });

  it("moves every open document inside a renamed directory, keeping their unsaved text", async () => {
    const nestedPath = `${TEST_NESTED_DIRECTORY_PATH}/notes.md`;
    setDefaultSession({
      documents: [
        createSavedDocument({ path: TEST_NESTED_MARKDOWN_FILE_PATH, isDirty: true }),
        createSavedDocument(),
        createSavedDocument({ path: nestedPath }),
      ],
      activeIndex: 1,
      folderContext,
    });
    attachEditorMarkdown(TEST_NESTED_MARKDOWN_FILE_PATH, "# Unsaved");
    mockFolderEntryCommands({ renameFolderEntry: () => ({ path: RENAMED_DIRECTORY_PATH }) });

    await renameFolderEntry(TEST_NESTED_DIRECTORY_PATH, "guides", "directory");
    expect(getLastTauriApiArgs("renameFolderEntry")?.directory).toBe(true);

    expect(useSessionStore.getState().tabs.map(({ document }) => document)).toMatchObject([
      { path: `${RENAMED_DIRECTORY_PATH}/readme.md`, content: "# Unsaved", isDirty: true },
      { path: TEST_MARKDOWN_FILE_PATH },
      { path: `${RENAMED_DIRECTORY_PATH}/notes.md` },
    ]);
    expect(useSessionStore.getState().activeDocument).toMatchObject({
      path: TEST_MARKDOWN_FILE_PATH,
    });
  });

  it("leaves the session unchanged when a rename is refused", async () => {
    const activeDocument = createSavedDocument();
    setDefaultSession({ activeDocument, folderContext });
    const collision = { kind: "alreadyExists", path: `${TEST_NOTES_FOLDER_PATH}/taken.md` };
    mockFolderEntryCommands({ renameFolderEntry: () => Promise.reject(collision) });

    await expect(renameFolderEntry(TEST_MARKDOWN_FILE_PATH, "taken")).rejects.toBe(collision);

    expect(useSessionStore.getState().activeDocument).toEqual(activeDocument);
    expect(countTauriApiCalls("notifyDocumentsMoved")).toBe(0);
    expect(countTauriApiCalls("scanMarkdownFolder")).toBe(0);
  });

  const entries = [
    { kind: "directory", path: TEST_NESTED_DIRECTORY_PATH },
    { kind: "file", path: TEST_MARKDOWN_FILE_PATH },
  ] as const;

  const control = () => ({ signal: new AbortController().signal, onProgress: vi.fn() });

  it.each([true, false])(
    "counts a recovered copy only when the provider completed publication (%s)",
    async (completed) => {
      setDefaultSession({ folderContext });
      const path = TEST_NOTES_FOLDER_PATH + "/readme - Copy.md";
      const error = { kind: "partialCopy", path, remainingPath: path + ".backup", completed };
      mockFolderEntryCommands({ duplicateFolderEntry: () => Promise.reject(error) });
      const result = await duplicateFolderEntries([entries[1]], control());
      expect(result).toMatchObject({
        copied: completed ? [path] : [],
        failures: [{ entry: entries[1], error }],
        skipped: [],
        cancelled: false,
      });
    },
  );

  it.each(["cancel", "alternate", "confirm"] as const)(
    "handles %s for a nested drawing and dirty text before copying",
    async (decision) => {
      const documents = [
        createSavedDocument({ path: TEST_NESTED_MARKDOWN_FILE_PATH }),
        createSavedDocument({ isDirty: true }),
        createSavedDocument({ path: "C:/other.md", isDirty: true }),
      ];
      setDefaultSession({ folderContext, documents, activeIndex: 2 });
      useSessionStore.getState().setDrawing(TEST_NESTED_MARKDOWN_FILE_PATH, emptyDrawing());
      const active = useSessionStore.getState().activeTabId;
      vi.mocked(requestDecision).mockResolvedValue(decision);
      const calls: string[] = [];
      mockFolderEntryCommands({
        duplicateFolderEntry: ({ request }) => {
          if (request.mode === "inspect") return { kind: "ready" };
          calls.push("copy");
          return { kind: "copied", path: request.path + " - Copy" };
        },
        saveMarkdownFile: ({ path }) => {
          calls.push("save");
          return createSavedMarkdownDocumentResult({ path });
        },
      });
      const result = await duplicateFolderEntries([...entries], control());
      expect(requestDecision).toHaveBeenCalledOnce();
      expect(requestDecision).toHaveBeenCalledWith(
        expect.objectContaining({
          detail: [TEST_NESTED_MARKDOWN_FILE_PATH, TEST_MARKDOWN_FILE_PATH].join("\n"),
        }),
      );
      expect(calls).toEqual(
        decision === "confirm"
          ? ["save", "save", "copy", "copy"]
          : decision === "alternate"
            ? ["copy", "copy"]
            : [],
      );
      expect(result.copied).toHaveLength(decision === "cancel" ? 0 : 2);
      expect(useSessionStore.getState().activeTabId).toBe(active);
      expect(useSessionStore.getState().tabs.map((tab) => tab.document.isDirty)).toEqual([
        decision !== "confirm",
        decision !== "confirm",
        true,
      ]);
      expect(countTauriApiCalls("openMarkdownFile")).toBe(0);
    },
  );

  it.each(["writeFailed", "externalModification"])(
    "stops before copying when Save first encounters %s",
    async (kind) => {
      setDefaultSession({ folderContext, activeDocument: createSavedDocument({ isDirty: true }) });
      vi.mocked(requestDecision).mockResolvedValue("confirm");
      mockFolderEntryCommands({
        saveMarkdownFile: () => Promise.reject({ kind, path: TEST_MARKDOWN_FILE_PATH }),
      });
      await expect(duplicateFolderEntries([entries[1]], control())).resolves.toEqual({
        copied: [],
        failures: [],
        skipped: [entries[1].path],
        cancelled: true,
        hasResults: false,
        moves: [],
        warnings: [],
      });
      expect(countTauriApiCalls("duplicateFolderEntry")).toBe(0);
      expect(useSessionStore.getState().activeDocument?.isDirty).toBe(true);
    },
  );

  it.each(["confirm", "alternate", "cancel"] as const)(
    "applies the ignored folder decision %s before copying",
    async (decision) => {
      setDefaultSession({
        folderContext,
        activeDocument: createSavedDocument({
          isDirty: true,
          path: TEST_NESTED_DIRECTORY_PATH + "/.git/hidden.md",
        }),
      });
      vi.mocked(requestDecision).mockResolvedValueOnce(decision).mockResolvedValueOnce("alternate");
      const modes: string[] = [];
      mockFolderEntryCommands({
        duplicateFolderEntry: ({ request }) => {
          modes.push(request.mode);
          return request.mode === "inspect"
            ? { kind: "ignored", path: request.path + "/.git" }
            : { kind: "copied", path: request.path + " - Copy" };
        },
      });
      await duplicateFolderEntries([entries[0]], control());
      expect(modes).toEqual(
        decision === "cancel"
          ? ["inspect"]
          : ["inspect", decision === "confirm" ? "exclude" : "include"],
      );
      expect(requestDecision).toHaveBeenCalledTimes(decision === "alternate" ? 2 : 1);
    },
  );

  it("moves a dirty subtree outside the folder without saving and leaves cancelled entries and detached tabs alone", async () => {
    const parent = "D:/Archive";
    const path = parent + "/docs";
    const detached = createSavedDocument({ path: "D:/other.md", isDirty: true });
    setDefaultSession({
      folderContext,
      documents: [
        createSavedDocument({ path: TEST_NESTED_MARKDOWN_FILE_PATH, isDirty: true }),
        createSavedDocument({ isDirty: true }),
        detached,
      ],
    });
    const session = useSessionStore.getState();
    session.setDrawing(TEST_NESTED_MARKDOWN_FILE_PATH, emptyDrawing());
    const drawing = useSessionStore.getState().tabs[0].document.drawing;
    attachEditorMarkdown(TEST_NESTED_MARKDOWN_FILE_PATH, "# Latest");
    setDefaultRecentItems({ recentFiles: [{ openedAt: 1, path: TEST_NESTED_MARKDOWN_FILE_PATH }] });
    mockFolderEntryCommands({
      duplicateFolderEntry: ({ request }) => {
        expect(request.mode).toBe("move");
        if (!request.directory) {
          return { kind: "cancelled" };
        }
        return {
          kind: "moved",
          path,
          sessionSaved: true,
          remainingPath: null,
          drawingVersions: null,
        };
      },
    });
    const result = await copyFolderEntries([...entries], control(), {
      parent,
      move: true,
      resolve: vi.fn(),
    });
    expect(
      getLastTauriApiArgs("duplicateFolderEntry")?.request.destination?.protectedPaths,
    ).toEqual([]);
    expect(result).toMatchObject({
      moves: [{ from: entries[0].path, to: path }],
      copied: [path],
      skipped: [entries[1].path],
      cancelled: true,
      failures: [],
    });
    expect(requestDecision).not.toHaveBeenCalled();
    expect(countTauriApiCalls("saveMarkdownFile")).toBe(0);
    expect(countTauriApiCalls("notifyDocumentsMoved")).toBe(1);
    expect(countTauriApiCalls("scanMarkdownFolder")).toBe(1);
    expect(useSessionStore.getState().folderContext?.path).toBe(TEST_NOTES_FOLDER_PATH);
    expect(useSessionStore.getState().tabs.map((tab) => tab.document)).toMatchObject([
      { path: path + "/readme.md", isDirty: true, content: "# Latest", drawing },
      { path: TEST_MARKDOWN_FILE_PATH, isDirty: true },
      detached,
    ]);
    expect(useRecentItemsStore.getState().recentFiles[0].path).toBe(path + "/readme.md");
  });

  it("does not apply Replace all to another entry already moved in this batch", async () => {
    setDefaultSession({ folderContext });
    const parent = "D:/Archive";
    const path = parent + "/readme.md";
    const resolve = vi
      .fn()
      .mockResolvedValueOnce({ choice: "replace", applyAll: true })
      .mockResolvedValueOnce({ choice: "skip", applyAll: false });
    mockFolderEntryCommands({
      duplicateFolderEntry: ({ request }) =>
        request.destination?.resolution?.kind === "replace"
          ? { kind: "moved", path, sessionSaved: true, remainingPath: null, drawingVersions: null }
          : { kind: "conflict", path, merge: false, fingerprint: "version" },
    });
    const result = await copyFolderEntries(
      [entries[1], { kind: "file", path: TEST_NESTED_MARKDOWN_FILE_PATH }],
      control(),
      { parent, move: true, resolve },
    );
    expect(result.copied).toEqual([path]);
    expect(result.skipped).toEqual([TEST_NESTED_MARKDOWN_FILE_PATH]);
    expect(resolve).toHaveBeenLastCalledWith(
      TEST_NESTED_MARKDOWN_FILE_PATH,
      expect.objectContaining({ fingerprint: null }),
    );
  });

  it("leaves ownership unchanged for a same-parent move and a failed cleanup", async () => {
    const doc = createSavedDocument({ isDirty: true });
    setDefaultSession({ folderContext, activeDocument: doc });
    const error = { kind: "partialMove", path: "D:/Archive/readme.md", remainingPath: doc.path };
    mockFolderEntryCommands({
      duplicateFolderEntry: ({ request }) =>
        request.directory ? { kind: "unchanged" } : Promise.reject(error),
    });
    const result = await copyFolderEntries([...entries], control(), {
      move: true,
      parent: "D:/Archive",
      resolve: vi.fn(),
    });
    expect(result.failures).toEqual([{ entry: entries[1], error }]);
    expect(result.skipped).toEqual([entries[0].path]);
    expect(result.copied).toEqual([]);
    expect(countTauriApiCalls("notifyDocumentsMoved")).toBe(0);
    expect(useSessionStore.getState().activeDocument).toEqual(doc);
  });

  it("keeps completed merge children and separates protected conflicts, failures and cancellation", async () => {
    const parent = "D:/Other";
    const path = parent + "/docs";
    const activeDocument = createSavedDocument();
    setDefaultSession({ folderContext, activeDocument });
    const children = ["a", "b", "c", "d", "e", "f"].map((name) => ({
      kind: "file" as const,
      path: TEST_NESTED_DIRECTORY_PATH + "/" + name,
    }));
    const failed = { kind: "permissionDenied", path: children[3].path, message: "denied" };
    const resolve = vi
      .fn()
      .mockResolvedValueOnce({ choice: "merge", applyAll: true })
      .mockResolvedValueOnce({ choice: "replace", applyAll: true })
      .mockResolvedValueOnce({ choice: "skip", applyAll: true });
    const versions: string[] = [];
    const progressResets: number[] = [];
    const progress = control();
    mockFolderEntryCommands({
      duplicateFolderEntry: ({ request }) => {
        if (request.mode === "inspect") return { kind: "ready" };
        const resolution = request.destination?.resolution;
        if (request.directory)
          return resolution?.kind === "merge"
            ? { kind: "merge", path, children }
            : { kind: "conflict", path, merge: true, fingerprint: null };
        const name = request.path.slice(-1);
        if (name === "d") return Promise.reject(failed);
        if (name === "e") return { kind: "cancelled" };
        if (resolution?.kind === "replace") {
          progressResets.push(progress.onProgress.mock.calls.length);
          versions.push(resolution.fingerprint);
          return { kind: "copied", path: request.destination?.parent + "/" + name };
        }
        return {
          kind: "conflict",
          path: path + "/" + name,
          merge: false,
          fingerprint: name === "c" ? null : name,
        };
      },
    });
    const result = await copyFolderEntries([...entries], progress, { parent, resolve });
    expect(versions).toEqual(["a", "b"]);
    expect(progressResets).toEqual([3, 3]);
    expect(resolve).toHaveBeenCalledTimes(3);
    expect(result).toEqual({
      hasResults: true,
      moves: [],
      warnings: [],
      copied: [path + "/a", path + "/b"],
      skipped: [children[2].path, children[4].path, children[5].path, entries[1].path],
      failures: [{ entry: children[3], error: failed }],
      cancelled: true,
    });
    expect(useSessionStore.getState().activeDocument).toEqual(activeDocument);
    expect(countTauriApiCalls("scanMarkdownFolder")).toBe(1);
    expect(countTauriApiCalls("duplicateFolderEntry")).toBe(10);
  });

  it("keeps both without replacing another selected source and stops at Cancel", async () => {
    const resolve = vi
      .fn()
      .mockResolvedValueOnce({ choice: "keepBoth", applyAll: false })
      .mockResolvedValueOnce({ choice: "cancel", applyAll: false });
    setDefaultSession({ folderContext });
    mockFolderEntryCommands({
      duplicateFolderEntry: ({ request }) =>
        request.destination?.resolution?.kind === "keepBoth"
          ? { kind: "copied", path: CREATED_ARTICLE_PATH }
          : {
              kind: "conflict",
              path: TEST_MARKDOWN_FILE_PATH,
              merge: false,
              fingerprint: "version",
            },
    });
    const result = await copyFolderEntries(
      [{ kind: "file", path: TEST_NESTED_MARKDOWN_FILE_PATH }, entries[1]],
      control(),
      { parent: TEST_NOTES_FOLDER_PATH, resolve },
    );
    expect(result.cancelled).toBe(true);
    expect(result.copied).toEqual([CREATED_ARTICLE_PATH]);
    expect(resolve).toHaveBeenCalledWith(
      TEST_NESTED_MARKDOWN_FILE_PATH,
      expect.objectContaining({ fingerprint: null }),
    );
    expect(countTauriApiCalls("duplicateFolderEntry")).toBe(3);
  });

  it.each([false, true])(
    "imports a mixed drop with Show all files set to %s",
    async (showAllFiles) => {
      setDefaultSettings({ showAllFiles, ignoredDirectories: [] });
      const activeDocument = createSavedDocument({ isDirty: true });
      setDefaultSession({ activeDocument, folderContext });
      const parent = TEST_NESTED_DIRECTORY_PATH;
      const file = "C:/Downloads/cover.png";
      const directory = "C:/Downloads/bundle";
      const missing = "C:/Downloads/missing.md";
      const extra = "C:/Downloads/extra.md";
      const resolve = vi.fn(async () => ({ choice: "cancel" as const, applyAll: false }));
      mockFolderEntryCommands({
        inspectDroppedPath: ({ path }) =>
          path === missing
            ? Promise.reject({ kind: "missingPath", path })
            : { path, kind: path === directory ? "folder" : "unsupported" },
        duplicateFolderEntry: ({ request }) =>
          request.path === file
            ? { kind: "copied", path: parent + "/cover.png" }
            : { kind: "conflict", path: parent + "/bundle", merge: true, fingerprint: null },
      });

      await expect(
        copyFolderEntries({ droppedPaths: [file, missing, directory, extra] }, control(), {
          parent,
          resolve,
        }),
      ).resolves.toEqual({
        copied: [parent + "/cover.png"],
        hasResults: true,
        moves: [],
        warnings: [],
        skipped: [directory, extra],
        cancelled: true,
        failures: [
          {
            entry: { kind: "file", path: missing },
            error: { kind: "missingEntry", path: missing },
          },
        ],
      });
      expect(resolve).toHaveBeenCalledOnce();
      expect(countTauriApiCalls("duplicateFolderEntry")).toBe(2);
      expect(getLastTauriApiArgs("duplicateFolderEntry")).toMatchObject({
        request: {
          directory: true,
          path: directory,
          externalSource: true,
          destination: { parent, protectedPaths: [file, directory, extra] },
        },
      });
      expect(countTauriApiCalls("scanMarkdownFolder")).toBe(1);
      expect(countTauriApiCalls("openMarkdownFile")).toBe(0);
      expect(useSessionStore.getState().activeDocument).toEqual(activeDocument);
      expect(useSettingsStore.getState().showAllFiles).toBe(showAllFiles);
    },
  );

  it("retires only completed cut sources after a stale path, a failed move and cancellation", async () => {
    setDefaultSession({ folderContext });
    const parent = TEST_NESTED_DIRECTORY_PATH;
    const droppedPaths = ["D:/ok.md", "D:/missing.md", "D:/locked.png", "D:/cancel.md"];
    mockFolderEntryCommands({
      inspectDroppedPath: ({ path }) =>
        path === droppedPaths[1]
          ? Promise.reject({ kind: "missingPath", path })
          : { kind: "unsupported", path },
      duplicateFolderEntry: ({ request }) => {
        if (request.path === droppedPaths[2])
          return Promise.reject({ kind: "protectedEntry", path: request.path });
        if (request.path === droppedPaths[3]) return { kind: "cancelled" };
        return {
          kind: "moved",
          path: parent + "/ok.md",
          sessionSaved: true,
          remainingPath: null,
          drawingVersions: null,
        };
      },
      folderClipboard: () => null,
    });
    const result = await copyFolderEntries({ droppedPaths }, control(), {
      parent,
      move: true,
      clipboardSequence: 68,
      resolve: vi.fn(),
    });
    expect(result).toMatchObject({
      copied: [parent + "/ok.md"],
      failures: [{ error: { kind: "missingEntry" } }, { error: { kind: "protectedEntry" } }],
      cancelled: true,
    });
    expect(getLastTauriApiArgs("duplicateFolderEntry")?.request).toMatchObject({
      externalSource: true,
      mode: "move",
      clipboardSequence: 68,
    });
    expect(getLastTauriApiArgs("folderClipboard")).toEqual({
      action: { kind: "finish", sequence: 68, completed: [droppedPaths[0]] },
    });
  });

  it("checks dirty clipboard sources before copying and honors cancellation", async () => {
    setDefaultSession({
      folderContext,
      activeDocument: createSavedDocument({ isDirty: true, path: TEST_MARKDOWN_FILE_PATH }),
    });
    mockFolderEntryCommands({ inspectDroppedPath: ({ path }) => ({ kind: "markdownFile", path }) });
    const result = await copyFolderEntries({ droppedPaths: [TEST_MARKDOWN_FILE_PATH] }, control(), {
      parent: TEST_NESTED_DIRECTORY_PATH,
      clipboardSequence: 2,
      resolve: vi.fn(),
    });
    expect(requestDecision).toHaveBeenCalledOnce();
    expect(result.cancelled).toBe(true);
    expect(countTauriApiCalls("duplicateFolderEntry")).toBe(0);
  });

  it("imports a selected drawing pair once and reports a directly excluded folder", async () => {
    setDefaultSession({ folderContext });
    setDefaultSettings({ ignoredDirectories: [".git"] });
    vi.mocked(requestDecision).mockResolvedValue("confirm");
    const owner = "C:/Downloads/notes.md";
    const drawing = owner + ".drawing.json";
    const ignored = "C:/Downloads/.git";
    const imported = TEST_NOTES_FOLDER_PATH + "/notes.md";
    mockFolderEntryCommands({
      inspectDroppedPath: ({ path }) => {
        if (path === drawing) return { kind: "unsupported", path, drawingOwner: owner };
        return { kind: path === ignored ? "folder" : "markdownFile", path };
      },
      duplicateFolderEntry: ({ request }) => {
        expect(request.path).not.toBe(drawing);
        if (request.mode === "inspect") return { kind: "ignored", path: ignored };
        if (request.path === ignored) return { kind: "skipped" };
        return { kind: "copied", path: imported };
      },
    });

    await expect(
      copyFolderEntries({ droppedPaths: [drawing, ignored, owner] }, control(), {
        parent: TEST_NOTES_FOLDER_PATH,
        resolve: vi.fn(),
      }),
    ).resolves.toEqual({
      hasResults: true,
      moves: [],
      warnings: [],
      copied: [imported],
      skipped: [ignored],
      failures: [],
      cancelled: false,
    });
    expect(requestDecision).toHaveBeenCalledOnce();
    expect(countTauriApiCalls("duplicateFolderEntry")).toBe(3);
  });

  it("keeps completed copies on cancellation and reports the exact failed path", async () => {
    setDefaultSession({ folderContext });
    const failure = {
      kind: "permissionDenied",
      path: "C:/Notes/docs/nested.png",
      message: "denied",
    };
    mockFolderEntryCommands({
      duplicateFolderEntry: ({ request }) => {
        if (request.mode === "inspect") return { kind: "ready" };
        if (request.directory) return Promise.reject(failure);
        return request.path === TEST_MARKDOWN_FILE_PATH
          ? { kind: "copied", path: CREATED_ARTICLE_PATH }
          : { kind: "cancelled" };
      },
    });
    await expect(
      duplicateFolderEntries(
        [
          ...entries,
          { kind: "file", path: "C:/Notes/a.txt" },
          { kind: "file", path: "C:/Notes/b.txt" },
        ],
        control(),
      ),
    ).resolves.toEqual({
      hasResults: true,
      moves: [],
      warnings: [],
      copied: [CREATED_ARTICLE_PATH],
      failures: [{ entry: entries[0], error: failure }],
      skipped: ["C:/Notes/a.txt", "C:/Notes/b.txt"],
      cancelled: true,
    });
    expect(countTauriApiCalls("duplicateFolderEntry")).toBe(4);
    expect(countTauriApiCalls("scanMarkdownFolder")).toBe(1);
  });

  it.each([true, false])("checks the owning window after Save first (saved %s)", async (saved) => {
    setDefaultSession({ folderContext });
    vi.mocked(requestDecision).mockResolvedValue("confirm");
    vi.mocked(requestConfirmation).mockResolvedValue(true);
    let checks = 0;
    mockFolderEntryCommands({
      listOtherDrafts: () =>
        ++checks > 1 && saved ? [] : [{ path: TEST_NESTED_MARKDOWN_FILE_PATH, contextId: null }],
      duplicateFolderEntry: ({ request }) =>
        request.mode === "inspect"
          ? { kind: "ready" }
          : { kind: "copied", path: RENAMED_DIRECTORY_PATH },
    });
    const result = await duplicateFolderEntries([entries[0]], control());
    expect(requestConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ detail: TEST_NESTED_MARKDOWN_FILE_PATH }),
    );
    expect(result.copied).toHaveLength(saved ? 1 : 0);
  });

  it("offers saved contents without disturbing a parked draft", async () => {
    setDefaultSession({ folderContext });
    const parked = {
      contextId: "book",
      id: "book",
      path: TEST_NESTED_DIRECTORY_PATH,
      name: "Book",
      windowLabel: null,
      hasUnsavedDrafts: true,
    };
    useNamedFoldersStore.setState({ sessions: [parked] });
    vi.mocked(requestDecision).mockResolvedValue("alternate");
    mockFolderEntryCommands({
      listOtherDrafts: () => [{ path: TEST_NESTED_MARKDOWN_FILE_PATH, contextId: "book" }],
      duplicateFolderEntry: () => ({ kind: "copied", path: CREATED_ARTICLE_PATH }),
    });
    await duplicateFolderEntries(
      [{ kind: "file", path: TEST_NESTED_MARKDOWN_FILE_PATH }],
      control(),
    );
    expect(requestDecision).toHaveBeenCalledWith(
      expect.objectContaining({ detail: TEST_NESTED_MARKDOWN_FILE_PATH }),
    );
    expect(useNamedFoldersStore.getState().sessions).toEqual([parked]);
    expect(countTauriApiCalls("duplicateFolderEntry")).toBe(1);
  });

  it("prompts for non-ASCII folder names distinct from ignored directory names", async () => {
    setDefaultSession({
      folderContext,
      activeDocument: createSavedDocument({
        path: TEST_NESTED_DIRECTORY_PATH + "/écriture/a.md",
        isDirty: true,
      }),
    });
    setDefaultSettings({ ignoredDirectories: ["Écriture"] });
    mockFolderEntryCommands({ duplicateFolderEntry: () => ({ kind: "ready" }) });
    await duplicateFolderEntries([entries[0]], control());
    expect(requestDecision).toHaveBeenCalledOnce();
    expect(countTauriApiCalls("duplicateFolderEntry")).toBe(1);
  });

  it("confirms the entire batch and all dirty tabs before touching any entry", async () => {
    const documents = [
      createSavedDocument({ path: TEST_NESTED_MARKDOWN_FILE_PATH, isDirty: true }),
      createSavedDocument({ isDirty: true }),
    ];
    setDefaultSession({ folderContext, documents, activeIndex: 1 });
    vi.mocked(requestConfirmation).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(deleteFolderEntries([...entries])).resolves.toEqual({
      removed: [],
      failures: [],
      skipped: entries.map(({ path }) => path),
      cancelled: true,
    });
    expect(requestConfirmation).toHaveBeenCalledTimes(2);
    expect(requestConfirmation).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        message: expect.stringContaining("verified companion drawings"),
        detail: entries.map((entry) => entry.path).join("\n"),
      }),
    );
    expect(requestConfirmation).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ confirmLabel: "Discard all" }),
    );
    expect(countTauriApiCalls("trashFolderEntry")).toBe(0);
    expect(useSessionStore.getState().tabs.map((tab) => tab.document)).toEqual(documents);
  });

  it("keeps failed tabs, continues with other targets and refreshes once", async () => {
    const documents = [
      createSavedDocument({ path: TEST_NESTED_MARKDOWN_FILE_PATH, isDirty: true }),
      createSavedDocument({ isDirty: true }),
    ];
    setDefaultSession({ folderContext, documents, activeIndex: 0 });
    vi.mocked(requestConfirmation).mockResolvedValue(true);
    const error = {
      kind: "trashFailed",
      path: TEST_NESTED_DIRECTORY_PATH,
      message: "Access denied",
    };
    mockFolderEntryCommands({
      trashFolderEntry: ({ path }) =>
        path === TEST_NESTED_DIRECTORY_PATH ? Promise.reject(error) : undefined,
    });
    await expect(deleteFolderEntries([...entries])).resolves.toEqual({
      cancelled: false,
      skipped: [],
      removed: [TEST_MARKDOWN_FILE_PATH],
      failures: [{ entry: entries[0], error }],
    });
    expect(countTauriApiCalls("trashFolderEntry")).toBe(2);
    expect(countTauriApiCalls("scanMarkdownFolder")).toBe(1);
    expect(countTauriApiCalls("notifyDocumentsRemoved")).toBe(1);
    expect(getLastTauriApiArgs("notifyDocumentsRemoved")).toEqual({
      path: TEST_MARKDOWN_FILE_PATH,
    });
    expect(useSessionStore.getState().tabs.map((tab) => tab.document)).toEqual([documents[0]]);
  });

  it("reports a surviving companion, but reconciles the trashed Markdown and other successful entries", async () => {
    setDefaultSession({ folderContext, activeDocument: createSavedDocument() });
    vi.mocked(requestConfirmation).mockResolvedValue(true);
    const error = { kind: "partialTrash", path: TEST_MARKDOWN_FILE_PATH + ".drawing.json" };
    mockFolderEntryCommands({
      trashFolderEntry: ({ path }) =>
        path === TEST_MARKDOWN_FILE_PATH ? Promise.reject(error) : undefined,
    });
    await expect(deleteFolderEntries([...entries])).resolves.toEqual({
      cancelled: false,
      skipped: [],
      removed: entries.map((entry) => entry.path),
      failures: [{ entry: entries[1], error }],
    });
    expect(countTauriApiCalls("notifyDocumentsRemoved")).toBe(2);
    expect(countTauriApiCalls("scanMarkdownFolder")).toBe(1);
    expect(useSessionStore.getState().tabs).toHaveLength(0);
  });

  it("preserves a tab edited while an earlier entry is moving to Trash", async () => {
    setDefaultSession({ folderContext, activeDocument: createSavedDocument() });
    vi.mocked(requestConfirmation).mockResolvedValue(true);
    mockFolderEntryCommands({
      trashFolderEntry: () => useSessionStore.getState().markDocumentDirty(TEST_MARKDOWN_FILE_PATH),
    });
    await expect(deleteFolderEntries([...entries])).resolves.toMatchObject({
      removed: [TEST_NESTED_DIRECTORY_PATH],
      failures: [],
      skipped: [entries[1].path],
      cancelled: false,
    });
    expect(countTauriApiCalls("trashFolderEntry")).toBe(1);
    expect(useSessionStore.getState().activeDocument?.isDirty).toBe(true);
  });

  it("keeps edits made in an already dirty editor during native Trash", async () => {
    setDefaultSession({ folderContext, activeDocument: createSavedDocument({ isDirty: true }) });
    vi.mocked(requestConfirmation).mockResolvedValue(true);
    mockFolderEntryCommands({
      trashFolderEntry: () => documentEditorBridge.fireContentChanged(TEST_MARKDOWN_FILE_PATH),
      inspectMarkdownFile: () => ({ kind: "missing" }),
    });
    await expect(deleteFolderEntries([entries[1]])).resolves.toMatchObject({
      removed: [TEST_MARKDOWN_FILE_PATH],
    });
    expect(useSessionStore.getState().activeDocument?.isDirty).toBe(true);
  });

  it("closes untouched siblings and marks late edits missing after native folder Trash", async () => {
    setDefaultSession({
      folderContext,
      documents: [
        createSavedDocument({ path: TEST_NESTED_MARKDOWN_FILE_PATH, isDirty: true }),
        createSavedDocument({ path: TEST_NESTED_DIRECTORY_PATH + "/other.md" }),
      ],
      activeIndex: 0,
    });
    vi.mocked(requestConfirmation).mockResolvedValue(true);
    const trash = Promise.withResolvers<void>();
    mockFolderEntryCommands({
      trashFolderEntry: () => trash.promise,
      inspectMarkdownFile: () => ({ kind: "missing" }),
    });
    const deletion = deleteFolderEntries([entries[0]]);
    await vi.waitFor(() => expect(countTauriApiCalls("trashFolderEntry")).toBe(1));
    documentEditorBridge.fireContentChanged(TEST_NESTED_MARKDOWN_FILE_PATH);
    trash.resolve();
    await deletion;
    expect(useSessionStore.getState().tabs.map((tab) => tab.document)).toMatchObject([
      { path: TEST_NESTED_MARKDOWN_FILE_PATH, isDirty: true, externalChange: { kind: "missing" } },
    ]);
  });

  it("does not trash anything when deletion is declined", async () => {
    setDefaultSession({ folderContext });

    await expect(
      deleteFolderEntries([{ path: TEST_MARKDOWN_FILE_PATH, kind: "file" }]),
    ).resolves.toEqual({
      removed: [],
      failures: [],
      skipped: [TEST_MARKDOWN_FILE_PATH],
      cancelled: true,
    });

    expect(countTauriApiCalls("trashFolderEntry")).toBe(0);
    expect(countTauriApiCalls("notifyDocumentsRemoved")).toBe(0);
  });

  it("keeps a dirty active document when discarding it is declined", async () => {
    vi.mocked(requestConfirmation).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const activeDocument = createSavedDocument({
      path: TEST_NESTED_MARKDOWN_FILE_PATH,
      isDirty: true,
    });
    setDefaultSession({ activeDocument, folderContext });

    await expect(
      deleteFolderEntries([{ path: TEST_NESTED_DIRECTORY_PATH, kind: "directory" }]),
    ).resolves.toEqual({
      removed: [],
      failures: [],
      skipped: [TEST_NESTED_DIRECTORY_PATH],
      cancelled: true,
    });

    expect(requestConfirmation).toHaveBeenCalledTimes(2);
    expect(countTauriApiCalls("trashFolderEntry")).toBe(0);
    expect(useSessionStore.getState().activeDocument).toEqual(activeDocument);
  });

  it("closes the active document after trashing the directory holding it", async () => {
    vi.mocked(requestConfirmation).mockResolvedValue(true);
    setDefaultSession({
      activeDocument: createSavedDocument({ path: TEST_NESTED_MARKDOWN_FILE_PATH, isDirty: true }),
      folderContext,
    });
    mockFolderEntryCommands({ trashFolderEntry: () => undefined });

    await expect(
      deleteFolderEntries([{ path: TEST_NESTED_DIRECTORY_PATH, kind: "directory" }]),
    ).resolves.toEqual({
      cancelled: false,
      skipped: [],
      removed: [TEST_NESTED_DIRECTORY_PATH],
      failures: [],
    });

    expect(getLastTauriApiArgs("trashFolderEntry")).toEqual({
      directory: true,
      folderPath: TEST_NOTES_FOLDER_PATH,
      path: TEST_NESTED_DIRECTORY_PATH,
    });
    expect(useSessionStore.getState().activeDocument).toBeNull();
    expect(getLastTauriApiArgs("notifyDocumentsRemoved")).toEqual({
      path: TEST_NESTED_DIRECTORY_PATH,
    });
    expect(countTauriApiCalls("scanMarkdownFolder")).toBe(1);
  });

  it("asks once about the unsaved tabs a deleted directory holds and closes all its tabs", async () => {
    const nestedPath = `${TEST_NESTED_DIRECTORY_PATH}/notes.md`;
    vi.mocked(requestConfirmation).mockResolvedValue(true);
    setDefaultSession({
      documents: [
        createSavedDocument({ path: TEST_NESTED_MARKDOWN_FILE_PATH, isDirty: true }),
        createSavedDocument(),
        createSavedDocument({ path: nestedPath, isDirty: true }),
        createSavedDocument({ path: `${TEST_NESTED_DIRECTORY_PATH}/clean.md` }),
      ],
      activeIndex: 2,
      folderContext,
    });
    mockFolderEntryCommands({ trashFolderEntry: () => undefined });

    await expect(
      deleteFolderEntries([{ path: TEST_NESTED_DIRECTORY_PATH, kind: "directory" }]),
    ).resolves.toEqual({
      cancelled: false,
      skipped: [],
      removed: [TEST_NESTED_DIRECTORY_PATH],
      failures: [],
    });

    expect(requestConfirmation).toHaveBeenCalledTimes(2);
    expect(requestConfirmation).toHaveBeenLastCalledWith(
      expect.objectContaining({ detail: "readme.md\nnotes.md", confirmLabel: "Discard all" }),
    );
    expect(useSessionStore.getState().tabs.map(({ document }) => document)).toMatchObject([
      { path: TEST_MARKDOWN_FILE_PATH },
    ]);
    expect(useSessionStore.getState().activeDocument).toMatchObject({
      path: TEST_MARKDOWN_FILE_PATH,
    });
  });

  it("keeps an unrelated active document open after trashing another file", async () => {
    vi.mocked(requestConfirmation).mockResolvedValue(true);
    const activeDocument = createSavedDocument({ isDirty: true });
    setDefaultSession({ activeDocument, folderContext });
    mockFolderEntryCommands({ trashFolderEntry: () => undefined });

    await expect(
      deleteFolderEntries([{ path: TEST_NESTED_MARKDOWN_FILE_PATH, kind: "file" }]),
    ).resolves.toEqual({
      cancelled: false,
      skipped: [],
      removed: [TEST_NESTED_MARKDOWN_FILE_PATH],
      failures: [],
    });

    expect(requestConfirmation).toHaveBeenCalledOnce();
    expect(useSessionStore.getState().activeDocument).toEqual(activeDocument);
  });
});
