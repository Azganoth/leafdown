import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ReportWindowSessionArgs, NamedFolder } from "@/features/storage";
import { requestConfirmation } from "@/lib/confirmation";
import type { Disposable } from "@/lib/lifecycle";
import { toastManager } from "@/lib/toast";
import {
  createOpenedMarkdownDocument,
  createSavedDocument,
  createUntitledDocument,
} from "@/test/factories/document";
import { createMilkdownEditorBridge } from "@/test/factories/editor";
import { createFolderContext } from "@/test/factories/folderContext";
import { TEST_MARKDOWN_FILE_PATH, TEST_NOTES_FOLDER_PATH } from "@/test/fixtures/paths";
import { setDefaultSession, setDefaultSettings } from "@/test/utils/appStores";
import { countInvokeCalls, getLastInvokeArgs, mockInvokeCommands } from "@/test/utils/tauri";

import { useNamedFoldersStore } from "../stores/namedFolders";
import { getActiveTab, useSessionStore } from "../stores/session";
import { toKeptWindowState } from "../utils/keptWindowState";
import { documentEditorBridge } from "./documentEditorBridge";
import { closeFolderContext, parkFolderSession } from "./folderContextWorkflows";
import { followKeptSession } from "./keptSession";
import {
  activateNamedFolder,
  createBookmark,
  createFileBookmark,
  keepNamedFolder,
  locateNamedFolder,
  openFolderInNewWindow,
  removeNamedFolder,
  renameNamedFolder,
  toggleFolderBookmark,
} from "./namedFolderWorkflows";
import { openBookmark, openLaunchDocuments, openFolderContextAtPath } from "./openSession";
import { confirmWindowClose } from "./windowClose";

vi.mock("@/lib/confirmation", () => ({ requestConfirmation: vi.fn(async () => false) }));

const folder: NamedFolder = {
  id: "personal",
  name: "Personal notes",
  path: TEST_NOTES_FOLDER_PATH,
  windowLabel: null,
  contextId: "personal",
  hasUnsavedDrafts: true,
};
let following: Disposable | undefined;

const mocks = (overrides: Record<string, (args: unknown) => unknown> = {}) =>
  mockInvokeCommands({
    list_named_folders: () => ({ revision: 1, folders: [folder], sessions: [folder] }),
    create_named_folder: () => folder.contextId,
    select_named_folder: () => ({ kind: "selected", session: null }),
    edit_named_folder: () => undefined,
    scan_markdown_folder: () => createFolderContext(),
    inspect_markdown_file: () => ({ kind: "unchanged" }),
    ...overrides,
  });

beforeEach(() => {
  documentEditorBridge.clear();
  vi.mocked(requestConfirmation).mockReset().mockResolvedValue(false);
  mocks();
});
afterEach(() => {
  following ??= followKeptSession();
  following.dispose();
  following = undefined;
  documentEditorBridge.clear();
});

const file = {
  ...folder,
  id: "file",
  isFile: true as const,
  contextId: null,
  path: TEST_MARKDOWN_FILE_PATH,
};
describe("named folder workflows", () => {
  it("adds and removes a nested shortcut without claiming or replacing either session", async () => {
    const nested = { ...folder, id: "nested-bookmark", path: `${folder.path}/docs` };
    useNamedFoldersStore.setState({ activeId: "source", sessions: [nested] });
    setDefaultSession({
      folderContext: createFolderContext(),
      activeDocument: createUntitledDocument({ isDirty: true }),
    });
    const original = useSessionStore.getState();
    mocks({ list_named_folders: () => ({ revision: 1, folders: [nested], sessions: [nested] }) });
    await toggleFolderBookmark(nested.path);
    expect(getLastInvokeArgs("create_named_folder")).toEqual({
      id: expect.any(String),
      name: "docs",
      path: nested.path,
      adoptCurrent: false,
    });
    mocks({ list_named_folders: () => ({ revision: 2, folders: [], sessions: [nested] }) });
    await toggleFolderBookmark(nested.path, nested);
    expect(getLastInvokeArgs("edit_named_folder")).toEqual({
      id: nested.id,
      changes: { remove: true },
    });
    expect(useNamedFoldersStore.getState()).toMatchObject({
      activeId: "source",
      folders: [],
      sessions: [nested],
    });
    expect(useSessionStore.getState()).toBe(original);
    expect(countInvokeCalls("select_named_folder")).toBe(0);
  });

  it.each([
    [{ kind: "folderUnavailable", message: "Folder not found." }, "Folder not found."],
    [{ kind: "contextBusy" }, "This folder contains documents already open in another session."],
    [{ kind: "folderWindowUnavailable" }, "The folder’s window is opening or closing. Try again."],
  ])("surfaces a failed folder window without replacing the current work", async (error, title) => {
    setDefaultSession({ activeDocument: createUntitledDocument({ isDirty: true }) });
    const original = useSessionStore.getState();
    mocks({
      open_folder_session_in_new_window: () => {
        throw error;
      },
    });
    await openFolderInNewWindow(`${folder.path}/docs`);
    expect(toastManager.add).toHaveBeenCalledWith(expect.objectContaining({ title }));
    expect(useSessionStore.getState()).toBe(original);
    expect(countInvokeCalls("create_named_folder")).toBe(0);
    expect(requestConfirmation).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "focuses an ordinary bookmark owner with newWindow %s",
    async (newWindow) => {
      setDefaultSession({ activeDocument: createUntitledDocument({ isDirty: true }) });
      useNamedFoldersStore.setState({ folders: [folder], sessions: [folder] });
      const original = useSessionStore.getState();
      mocks({ focus_folder_session: () => true });

      expect(await openBookmark(folder, newWindow)).toBe(true);
      expect(getLastInvokeArgs("focus_folder_session")).toEqual({ path: folder.path });
      expect(countInvokeCalls("select_named_folder")).toBe(0);
      expect(requestConfirmation).not.toHaveBeenCalled();
      expect(useSessionStore.getState()).toBe(original);
    },
  );

  it("protects current drafts when a bookmark's cached owner has already closed", async () => {
    const stale = { ...folder, windowLabel: "another-window" };
    setDefaultSession({ activeDocument: createUntitledDocument({ isDirty: true }) });
    useNamedFoldersStore.setState({ folders: [stale], sessions: [stale] });
    const original = useSessionStore.getState();
    mocks({ focus_folder_session: () => false });

    expect(await openBookmark(stale)).toBe(false);
    expect(requestConfirmation).toHaveBeenCalledOnce();
    expect(countInvokeCalls("select_named_folder")).toBe(0);
    expect(useSessionStore.getState()).toBe(original);
  });

  it("adds a file without claiming or replacing the current session", async () => {
    useNamedFoldersStore.setState({ activeId: "other" });
    await createFileBookmark(" Draft ", file.path);
    expect(getLastInvokeArgs("create_named_folder")).toMatchObject({
      name: "Draft",
      path: file.path,
      isFile: true,
    });
    expect(useNamedFoldersStore.getState().activeId).toBe("other");
    expect(countInvokeCalls("select_named_folder")).toBe(0);
  });
  it.each([null, "C:/Pinned"])("opens in a regular tab with initial root %s", async (root) => {
    if (root) setDefaultSession({ folderContext: createFolderContext({ path: root }) });
    mocks({
      open_markdown_file: () =>
        createOpenedMarkdownDocument({ path: file.path, parentFolderPath: TEST_NOTES_FOLDER_PATH }),
    });
    expect(await openBookmark(file)).toBe(true);
    expect(useSessionStore.getState().folderContext?.path ?? null).toBe(root);
    expect(getActiveTab(useSessionStore.getState())).toMatchObject({
      preview: false,
      document: { path: file.path },
    });
    await openBookmark(file, true);
    expect(countInvokeCalls("open_new_window")).toBe(0);
    expect(countInvokeCalls("open_markdown_file")).toBe(1);
  });
  it("reports a missing file and keeps the shortcut", async () => {
    useNamedFoldersStore.setState({ folders: [file] });
    mocks({
      open_markdown_file: () => {
        throw { kind: "missingFile", path: file.path };
      },
    });
    expect(await openBookmark(file)).toBe(false);
    expect(toastManager.add).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Markdown file not found." }),
    );
    expect(useNamedFoldersStore.getState().folders).toEqual([file]);
  });
  it("asks another window to activate its file without reading it again", async () => {
    mocks({ claim_window_document: () => ({ kind: "openElsewhere" }) });
    expect(await openBookmark(file)).toBe(true);
    expect(getLastInvokeArgs("claim_window_document")).toEqual({ path: file.path, activate: true });
    expect(countInvokeCalls("open_markdown_file")).toBe(0);
  });
  it("moves only the bookmarked draft to a new window", async () => {
    setDefaultSession({
      folderContext: createFolderContext(),
      documents: [
        createSavedDocument({ isDirty: true }),
        createUntitledDocument({ isDirty: true }),
      ],
    });
    const state = toKeptWindowState(useSessionStore.getState(), (tab) => ({
      snapshotId: tab.document.status,
      viewState: null,
    }));
    state.activeTabIndex = 1;
    useSessionStore.getState().reset();
    mocks({
      open_new_window: () => undefined,
      take_launch_document_paths: () => [file.path],
      inspect_dropped_path: () => ({ kind: "markdownFile", path: file.path }),
      claim_window_document: () => ({ kind: "ownedByContext", contextId: folder.id }),
      read_parked_document: () => ({ tab: state.tabs[0], snapshots: { saved: "My draft" } }),
      move_parked_document: () => undefined,
    });
    await openBookmark(file, true);
    expect(getLastInvokeArgs("open_new_window")).toEqual({ documentPath: file.path });
    await openLaunchDocuments();
    expect(useSessionStore.getState().activeDocument?.content).toBe("My draft");
    expect(useSessionStore.getState().tabs).toHaveLength(1);
    expect(useSessionStore.getState().folderContext).toBeNull();
    expect(getLastInvokeArgs("move_parked_document")).toEqual({
      contextId: folder.id,
      expectedTab: state.tabs[0],
    });
    expect(countInvokeCalls("select_named_folder")).toBe(0);
    expect(countInvokeCalls("open_markdown_file")).toBe(0);
  });
  it("registers the current root and flushes latest editor text before naming it", async () => {
    setDefaultSession({
      folderContext: createFolderContext(),
      activeDocument: createSavedDocument({ isDirty: true, content: "Old" }),
    });
    documentEditorBridge.set(
      TEST_MARKDOWN_FILE_PATH,
      createMilkdownEditorBridge({ getSettledMarkdown: () => "Latest unsaved text" }),
    );
    following = followKeptSession();
    const bookmarkId = await keepNamedFolder(" Personal notes ");
    expect(bookmarkId).toEqual(expect.any(String));
    expect(getLastInvokeArgs("report_window_session")).toMatchObject({
      snapshots: expect.any(Array),
      contextId: null,
    });
    expect(getLastInvokeArgs("create_named_folder")).toEqual({
      id: bookmarkId,
      name: "Personal notes",
      path: TEST_NOTES_FOLDER_PATH,
    });
    expect(useSessionStore.getState().activeDocument?.isDirty).toBe(true);
    expect(documentEditorBridge.getSettledMarkdown(TEST_MARKDOWN_FILE_PATH)).toBe(
      "Latest unsaved text",
    );
    expect(useNamedFoldersStore.getState().activeId).toBeTruthy();
    expect(countInvokeCalls("save_markdown_file")).toBe(0);
  });

  it("restores distinct dirty saved and untitled tabs in order, retaining their active tab", async () => {
    setDefaultSession({
      folderContext: createFolderContext(),
      documents: [
        createSavedDocument({ isDirty: true, content: "Saved draft" }),
        createUntitledDocument({ id: "untitled:42", isDirty: true, content: "Untitled draft" }),
      ],
    });
    const original = useSessionStore.getState();
    const state = toKeptWindowState(original, (tab) => ({
      snapshotId: tab.document.status === "saved" ? "saved" : "untitled",
      viewState: null,
    }));
    state.activeTabIndex = 1;
    documentEditorBridge.set(
      "untitled:42",
      createMilkdownEditorBridge({ getSettledMarkdown: () => "Previous context editor" }),
    );
    useNamedFoldersStore.setState({ activeId: "studies", folders: [folder] });
    mocks({
      select_named_folder: () => ({
        kind: "selected",
        session: {
          contextId: folder.id,
          state,
          snapshots: { saved: "Restored saved", untitled: "Restored untitled" },
        },
      }),
    });
    following = followKeptSession();
    expect(await activateNamedFolder(folder.id)).toBe(true);
    expect(useSessionStore.getState().tabs.map((tab) => tab.document.content)).toEqual([
      "Restored saved",
      "Restored untitled",
    ]);
    expect(getActiveTab(useSessionStore.getState())?.document.content).toBe("Restored untitled");
    expect(useSessionStore.getState().tabs.every((tab) => tab.document.isDirty)).toBe(true);
    expect(countInvokeCalls("open_markdown_folder")).toBe(0);
    expect(requestConfirmation).not.toHaveBeenCalled();
    expect(await confirmWindowClose({ keepsSession: true })).toBe(true);
    expect(
      getLastInvokeArgs<ReportWindowSessionArgs>("report_window_session").snapshots.map(
        (snapshot) => snapshot.text,
      ),
    ).toContain("Restored untitled");
    expect(
      getLastInvokeArgs<ReportWindowSessionArgs>("report_window_session").snapshots.map(
        (snapshot) => snapshot.text,
      ),
    ).not.toContain("Previous context editor");
  });

  it("failed parking stops the switch and retains the current tabs and editors", async () => {
    const silence = vi.spyOn(console, "error").mockImplementation(() => undefined);
    setDefaultSession({
      activeDocument: createUntitledDocument({ isDirty: true, content: "Do not lose" }),
    });
    const tabs = useSessionStore.getState().tabs;
    useNamedFoldersStore.setState({ activeId: "studies" });
    mocks({
      report_window_session: () => {
        throw { kind: "writeFailed", message: "Disk full" };
      },
    });
    following = followKeptSession();
    expect(await activateNamedFolder(folder.id)).toBe(false);
    expect(countInvokeCalls("select_named_folder")).toBe(0);
    expect(useSessionStore.getState().tabs).toBe(tabs);
    expect(useNamedFoldersStore.getState()).toMatchObject({
      activeId: "studies",
      transitioning: false,
    });
    silence.mockRestore();
  });

  it("resolves an unnamed session before entering a named one", async () => {
    setDefaultSession({ activeDocument: createUntitledDocument({ isDirty: true }) });
    expect(await activateNamedFolder(folder.id)).toBe(false);
    expect(countInvokeCalls("select_named_folder")).toBe(0);
    vi.mocked(requestConfirmation).mockResolvedValue(true);
    expect(await activateNamedFolder(folder.id)).toBe(true);
    expect(useSessionStore.getState().tabs).toEqual([]);
  });

  it("focuses an active context elsewhere without resolving or releasing current work", async () => {
    useNamedFoldersStore.setState({ folders: [{ ...folder, windowLabel: "window-2" }] });
    setDefaultSession({ activeDocument: createUntitledDocument({ isDirty: true }) });
    const tabs = useSessionStore.getState().tabs;
    mocks({ focus_folder_session: () => true });
    expect(await activateNamedFolder(folder.id)).toBe(true);
    expect(getLastInvokeArgs("focus_folder_session")).toEqual({ path: folder.path });
    expect(useSessionStore.getState().tabs).toBe(tabs);
    expect(requestConfirmation).not.toHaveBeenCalled();
  });

  it("opens a parked context in a new window without parking this window", async () => {
    setDefaultSession({ activeDocument: createUntitledDocument({ isDirty: true }) });
    expect(await activateNamedFolder(folder.id, true)).toBe(true);
    expect(getLastInvokeArgs("select_named_folder")).toEqual({
      id: folder.id,
      newWindow: true,
      documentPath: null,
    });
    expect(useSessionStore.getState().tabs).toHaveLength(1);
    expect(requestConfirmation).not.toHaveBeenCalled();
  });

  it("keeps named drafts when closing a secondary window with Restore session off", async () => {
    setDefaultSettings({ restoreSession: false });
    useNamedFoldersStore.setState({ activeId: folder.id });
    setDefaultSession({
      activeDocument: createUntitledDocument({ isDirty: true, content: "Named draft" }),
    });
    following = followKeptSession();
    expect(await confirmWindowClose({ keepsSession: false })).toBe(true);
    expect(getLastInvokeArgs("report_window_session")).toMatchObject({
      contextId: folder.id,
      restoreSession: false,
    });
    expect(requestConfirmation).not.toHaveBeenCalled();
  });

  it("retains a named window on failed close persistence and during a transition", async () => {
    const silence = vi.spyOn(console, "error").mockImplementation(() => undefined);
    useNamedFoldersStore.setState({ activeId: folder.id });
    mocks({
      report_window_session: () => {
        throw { kind: "writeFailed" };
      },
    });
    following = followKeptSession();
    expect(await confirmWindowClose({ keepsSession: true })).toBe(false);
    useNamedFoldersStore.setState({ transitioning: true });
    expect(await confirmWindowClose({ keepsSession: true })).toBe(false);
    silence.mockRestore();
  });

  it("Park folder session parks its tabs and drafts", async () => {
    useNamedFoldersStore.setState({ activeId: folder.id });
    setDefaultSession({ activeDocument: createUntitledDocument({ isDirty: true }) });
    expect(await parkFolderSession()).toBe(true);
    expect(getLastInvokeArgs("select_named_folder")).toMatchObject({ id: null });
    expect(useNamedFoldersStore.getState().activeId).toBeNull();
    expect(useSessionStore.getState().tabs).toHaveLength(0);
    expect(requestConfirmation).not.toHaveBeenCalled();
  });

  it("detaches a retained folder and leaves the same live tabs", async () => {
    useNamedFoldersStore.setState({ activeId: folder.id });
    setDefaultSession({
      folderContext: createFolderContext(),
      activeDocument: createUntitledDocument({ isDirty: true }),
    });
    const before = useSessionStore.getState();
    mocks({ detach_retained_folder: () => undefined });
    await expect(closeFolderContext()).resolves.toBe(true);
    expect(getLastInvokeArgs("detach_retained_folder")).toEqual({ contextId: folder.id });
    expect(useNamedFoldersStore.getState().activeId).toBeNull();
    expect(useSessionStore.getState().tabs).toBe(before.tabs);
    expect(useSessionStore.getState().folderContext).toBeNull();
    expect(requestConfirmation).not.toHaveBeenCalled();
  });

  it("Open Folder leaves a named context parked and does not rebind it", async () => {
    useNamedFoldersStore.setState({ activeId: folder.id });
    mocks({
      open_markdown_folder: () => ({
        folder: createFolderContext(),
        indexDocument: null,
        indexError: null,
      }),
    });
    expect(await openFolderContextAtPath(TEST_NOTES_FOLDER_PATH)).toBe(true);
    expect(countInvokeCalls("select_named_folder")).toBe(1);
    expect(countInvokeCalls("edit_named_folder")).toBe(0);
    expect(useNamedFoldersStore.getState().activeId).toBeNull();
  });

  it("keeps the current tabs and folder when taking a parked draft", async () => {
    setDefaultSession({ activeDocument: createSavedDocument({ isDirty: true }) });
    const state = toKeptWindowState(useSessionStore.getState(), () => ({
      snapshotId: "saved",
      viewState: null,
    }));
    const pinned = createFolderContext({ path: "C:/Pinned" });
    setDefaultSession({
      folderContext: pinned,
      activeDocument: createUntitledDocument({ isDirty: true }),
    });
    mocks({
      claim_window_document: () => ({ kind: "ownedByContext", contextId: folder.id }),
      read_parked_document: () => ({ tab: state.tabs[0], snapshots: { saved: "Draft" } }),
      move_parked_document: () => undefined,
    });
    expect(await openBookmark(file)).toBe(true);
    expect(useSessionStore.getState()).toMatchObject({
      folderContext: pinned,
      activeDocument: { content: "Draft" },
    });
    expect(useSessionStore.getState().tabs).toHaveLength(2);
    expect(countInvokeCalls("select_named_folder")).toBe(0);
    expect(countInvokeCalls("open_markdown_file")).toBe(0);
  });

  it("removes only the bookmark without confirmation, selection, or resetting current work", async () => {
    useNamedFoldersStore.setState({ revision: 12, activeId: folder.contextId });
    setDefaultSession({
      activeDocument: createUntitledDocument({ isDirty: true, content: "Keep me" }),
    });
    const tabs = useSessionStore.getState().tabs;
    await removeNamedFolder(folder);
    expect(getLastInvokeArgs("edit_named_folder")).toEqual({
      id: folder.id,
      changes: { remove: true },
    });
    expect(requestConfirmation).not.toHaveBeenCalled();
    expect(countInvokeCalls("select_named_folder")).toBe(0);
    expect(useSessionStore.getState().tabs).toBe(tabs);
    expect(useNamedFoldersStore.getState().activeId).toBe(folder.contextId);
  });

  it("renames only the display label", async () => {
    await renameNamedFolder(folder.id, "Studies");
    expect(getLastInvokeArgs("edit_named_folder")).toEqual({
      id: folder.id,
      changes: { name: "Studies" },
    });
  });

  it("locating a folder can be cancelled", async () => {
    await locateNamedFolder(folder.id);
    expect(countInvokeCalls("edit_named_folder")).toBe(0);
  });
  it("a failed Add leaves the active folder and drafts untouched", async () => {
    setDefaultSession({
      folderContext: createFolderContext(),
      activeDocument: createUntitledDocument({ isDirty: true, content: "Keep" }),
    });
    useNamedFoldersStore.setState({ activeId: "personal" });
    const tabs = useSessionStore.getState().tabs;
    mocks({
      create_named_folder: () => {
        throw { kind: "folderUnavailable", message: "Missing" };
      },
    });
    await expect(createBookmark("Missing", "C:/Missing")).rejects.toMatchObject({
      kind: "folderUnavailable",
    });
    expect(useSessionStore.getState().tabs).toBe(tabs);
    expect(useNamedFoldersStore.getState()).toMatchObject({
      activeId: "personal",
      transitioning: false,
    });
    expect(countInvokeCalls("select_named_folder")).toBe(0);
    expect(countInvokeCalls("open_markdown_folder")).toBe(0);
  });

  it("a failed destination scan leaves the current folder selected", async () => {
    setDefaultSession({
      activeDocument: createUntitledDocument({ isDirty: true, content: "Keep" }),
    });
    useNamedFoldersStore.setState({ activeId: "other", sessions: [folder] });
    const tabs = useSessionStore.getState().tabs;
    mocks({
      scan_markdown_folder: () => {
        throw { kind: "missingFolder", path: folder.path };
      },
    });
    await expect(activateNamedFolder(folder.contextId)).rejects.toMatchObject({
      kind: "missingFolder",
    });
    expect(countInvokeCalls("select_named_folder")).toBe(0);
    expect(useSessionStore.getState().tabs).toBe(tabs);
    expect(useNamedFoldersStore.getState().activeId).toBe("other");
  });

  it("reopening an unbookmarked path selects its retained session", async () => {
    useNamedFoldersStore.setState({ folders: [], sessions: [folder], activeId: "other" });
    expect(await openFolderContextAtPath(folder.path)).toBe(true);
    expect(getLastInvokeArgs("select_named_folder")).toMatchObject({ id: folder.id });
    expect(countInvokeCalls("open_markdown_folder")).toBe(0);
  });

  it("draft recovery can claim a session without validating a missing root first", async () => {
    useNamedFoldersStore.setState({ folders: [], sessions: [folder], activeId: "other" });
    expect(await activateNamedFolder(folder.id, false, undefined, true)).toBe(true);
    expect(countInvokeCalls("scan_markdown_folder")).toBe(0);
    expect(getLastInvokeArgs("select_named_folder")).toMatchObject({ id: folder.id });
  });

  it("invalid empty bookmark fields do not call the backend", async () => {
    expect(await createBookmark(" ", folder.path)).toBe(false);
    expect(await createBookmark("Name", " ")).toBe(false);
    expect(countInvokeCalls("create_named_folder")).toBe(0);
  });
});
