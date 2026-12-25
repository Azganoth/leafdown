import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { emptyDrawing } from "@/features/document";
import {
  documentProvider,
  filePlatform,
  installStorage,
  sessionPlatform,
  type DocumentProvider,
} from "@/features/storage";
import { requestDecision } from "@/lib/confirmation";
import {
  createOpenedMarkdownDocument,
  createSavedDocument,
  createSavedMarkdownDocumentResult,
} from "@/test/factories/document";
import { createMilkdownEditorBridge } from "@/test/factories/editor";
import { createFolderContext } from "@/test/factories/folderContext";
import {
  TEST_MARKDOWN_FILE_PATH as path,
  TEST_NESTED_DIRECTORY_PATH as parent,
} from "@/test/fixtures/paths";
import { setDefaultSession, setDefaultSettings } from "@/test/utils/appStores";

import { documentEditorBridge } from "../services/documentEditorBridge";
import { saveMarkdownCopy } from "../services/documentWorkflows";
import { checkDocumentFile } from "../services/externalChanges";
import { copyFolderEntries, duplicateFolderEntries } from "../services/folderEntryWorkflows";
import { pickAndOpenMarkdownFile } from "../services/openSession";
import { useSessionStore } from "../stores/session";

vi.mock("@/lib/confirmation", () => ({
  requestDecision: vi.fn(async () => "alternate"),
  requestConfirmation: vi.fn(async () => true),
}));

const folderContext = createFolderContext();
const copy = "C:/Notes/snapshot.md";
const target = parent + "/readme.md";
const control = () => ({ signal: new AbortController().signal, onProgress: vi.fn() });
const file = (source: string) => ({ kind: "file" as const, path: source });

beforeEach(() => {
  setDefaultSettings({ insertFinalNewline: true, updateLinksOnMove: "always" });
  installStorage(
    {
      ...documentProvider,
      capabilities: { ...documentProvider.capabilities, linkUpdates: false },
      scanMarkdownFolder: vi.fn(async () => folderContext),
      readFolderSearchFiles: vi.fn(async () => []),
    },
    {
      ...filePlatform,
      pickPath: async () => path,
      savePath: async () => copy,
      extname: async () => "md",
      join: async (...paths) => paths.join("/"),
    },
    {
      ...sessionPlatform,
      claimWindowDocument: async () => ({ kind: "claimed" }),
      listOtherDrafts: async () => [],
      notifyDocumentsMoved: vi.fn(async () => {}),
    },
  );
});

afterEach(() => {
  documentEditorBridge.clear();
});

it("opens and checks a versioned document without a directory handle or watcher", async () => {
  const opened = createOpenedMarkdownDocument({ content: "*authored*\n", lineEnding: "crlf" });
  const inspect = vi
    .fn<DocumentProvider["inspectMarkdownFile"]>()
    .mockResolvedValue({ kind: "missing" });
  installStorage(
    {
      ...documentProvider,
      capabilities: {
        ...documentProvider.capabilities,
        directories: false,
        changeNotifications: false,
      },
      openMarkdownFile: async () => opened,
      inspectMarkdownFile: inspect,
    },
    filePlatform,
    sessionPlatform,
  );
  setDefaultSession({ documents: [] });

  await expect(pickAndOpenMarkdownFile()).resolves.toBe(true);
  await checkDocumentFile(path);

  expect(documentProvider.scanMarkdownFolder).not.toHaveBeenCalled();
  expect(inspect).toHaveBeenCalledWith(
    expect.objectContaining({
      path,
      metadata: opened.metadata,
      fingerprint: opened.fingerprint,
    }),
  );
  expect(useSessionStore.getState().activeDocument).toMatchObject({
    path,
    content: opened.content,
    lineEnding: "crlf",
    encoding: opened.encoding,
    externalChange: { kind: "missing" },
  });
  expect(invoke).not.toHaveBeenCalled();
});

it("duplicates and copies the saved pair by path but saves the dirty snapshot with its current drawing", async () => {
  const transfer = vi
    .fn<DocumentProvider["transferEntry"]>()
    .mockResolvedValueOnce({ kind: "copied", path: "C:/Notes/readme - Copy.md" })
    .mockResolvedValueOnce({ kind: "copied", path: target });
  const snapshot = vi
    .fn<DocumentProvider["saveSnapshotCopy"]>()
    .mockResolvedValue(createSavedMarkdownDocumentResult({ path: copy }));
  installStorage(
    { ...documentProvider, transferEntry: transfer, saveSnapshotCopy: snapshot },
    filePlatform,
    sessionPlatform,
  );
  setDefaultSession({ activeDocument: createSavedDocument({ lineEnding: "crlf" }), folderContext });
  const scene = emptyDrawing();
  useSessionStore.getState().setDrawing(path, scene);
  documentEditorBridge.set(
    path,
    createMilkdownEditorBridge({ getSettledMarkdown: () => "_unsaved_" }),
  );
  const before = useSessionStore.getState();
  await duplicateFolderEntries([file(path)], control());
  await copyFolderEntries([file(path)], control(), { parent, resolve: vi.fn() });

  expect(requestDecision).toHaveBeenCalledTimes(2);
  const source = {
    folderPath: folderContext.path,
    path,
    directory: false,
    ignoredDirectories: expect.any(Array),
    mode: "exclude",
  };
  expect(transfer.mock.calls.map(([request]) => request)).toEqual([
    source,
    { ...source, destination: { parent, protectedPaths: [] } },
  ]);
  expect(snapshot).not.toHaveBeenCalled();
  await expect(saveMarkdownCopy()).resolves.toBe(true);
  expect(snapshot).toHaveBeenCalledWith(
    expect.objectContaining({
      path: copy,
      sourcePath: path,
      content: "_unsaved_\r\n",
      drawing: scene,
    }),
  );
  expect(useSessionStore.getState()).toMatchObject({
    activeTabId: before.activeTabId,
    tabs: before.tabs,
    activeDocument: { path, isDirty: true, drawing: { scene, dirty: true } },
  });
  expect(invoke).not.toHaveBeenCalled();
});

it("rebinds only completed moves when link updates are unavailable and the batch stops", async () => {
  const paths = [path, "C:/Notes/error.md", "C:/Notes/cancel.md", "C:/Notes/later.md"];
  const failure = { kind: "missingEntry", path: paths[1] };
  const transfer = vi
    .fn<DocumentProvider["transferEntry"]>()
    .mockResolvedValueOnce({
      kind: "moved",
      path: target,
      drawingVersions: null,
      remainingPath: null,
      sessionSaved: true,
    })
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({ kind: "cancelled" });
  installStorage({ ...documentProvider, transferEntry: transfer }, filePlatform, sessionPlatform);
  setDefaultSession({
    folderContext,
    documents: paths.map((source) => createSavedDocument({ path: source, isDirty: true })),
  });
  const result = await copyFolderEntries(paths.map(file), control(), {
    parent,
    move: true,
    resolve: vi.fn(),
  });

  expect(result).toMatchObject({
    cancelled: true,
    moves: [{ from: path, to: target }],
    failures: [{ entry: file(paths[1]), error: failure }],
    skipped: paths.slice(2),
  });
  expect(documentProvider.readFolderSearchFiles).not.toHaveBeenCalled();
  expect(sessionPlatform.notifyDocumentsMoved).toHaveBeenCalledExactlyOnceWith(
    path,
    target,
    undefined,
  );
  expect(useSessionStore.getState().tabs.map((tab) => tab.document)).toMatchObject(
    [target, ...paths.slice(1)].map((source) => ({ path: source, isDirty: true })),
  );
  expect(invoke).not.toHaveBeenCalled();
});
