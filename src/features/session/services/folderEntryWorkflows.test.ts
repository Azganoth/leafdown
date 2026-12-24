import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useArticleNavigatorStore } from "@/features/folder-context";
import { useRecentItemsStore } from "@/features/preferences";
import { requestConfirmation } from "@/lib/confirmation";
import { createOpenedMarkdownDocument, createSavedDocument } from "@/test/factories/document";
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

import { useSessionStore } from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import {
  createFileInFolder,
  createDirectoryInFolder,
  deleteFolderEntries,
  renameFolderEntry,
} from "./folderEntryWorkflows";

vi.mock("@/lib/confirmation", () => ({ requestConfirmation: vi.fn(async () => false) }));

const CREATED_ARTICLE_PATH = `${TEST_NOTES_FOLDER_PATH}/plan.md`;
const RENAMED_DIRECTORY_PATH = `${TEST_NOTES_FOLDER_PATH}/guides`;

const folderContext = createFolderContext();

const mockFolderEntryCommands = (handlers: Parameters<typeof mockTauriApi>[0] = {}) => {
  mockTauriApi({ scanMarkdownFolder: () => folderContext, ...handlers });
};

const attachEditorMarkdown = (documentKey: string, markdown: string) => {
  documentEditorBridge.set(documentKey, { getMarkdown: () => markdown });
};

describe("folder entry workflows", () => {
  beforeEach(() => {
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

  it("confirms the entire batch and all dirty tabs before touching any entry", async () => {
    const documents = [
      createSavedDocument({ path: TEST_NESTED_MARKDOWN_FILE_PATH, isDirty: true }),
      createSavedDocument({ isDirty: true }),
    ];
    setDefaultSession({ folderContext, documents, activeIndex: 1 });
    vi.mocked(requestConfirmation).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(deleteFolderEntries([...entries])).resolves.toEqual({ removed: [], failures: [] });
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
      failures: [{ entry: entries[1] }],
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
    ).resolves.toEqual({ removed: [], failures: [] });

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
    ).resolves.toEqual({ removed: [], failures: [] });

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
    ).resolves.toEqual({ removed: [TEST_NESTED_DIRECTORY_PATH], failures: [] });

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
    ).resolves.toEqual({ removed: [TEST_NESTED_DIRECTORY_PATH], failures: [] });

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
    ).resolves.toEqual({ removed: [TEST_NESTED_MARKDOWN_FILE_PATH], failures: [] });

    expect(requestConfirmation).toHaveBeenCalledOnce();
    expect(useSessionStore.getState().activeDocument).toEqual(activeDocument);
  });
});
