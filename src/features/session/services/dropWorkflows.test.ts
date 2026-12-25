import { describe, expect, it, vi } from "vitest";

import { INSPECT_DROPPED_PATH_COMMAND } from "@/features/desktop";
import { documentEditorBridge } from "@/features/session";
import {
  documentProvider,
  filePlatform,
  installStorage,
  sessionPlatform,
} from "@/features/storage";
import { toastManager } from "@/lib/toast";
import { createSavedDocument, createUntitledDocument } from "@/test/factories/document";
import { createMilkdownEditorBridge } from "@/test/factories/editor";
import {
  replaceActiveDocument,
  setDefaultSession,
  setDefaultSettings,
} from "@/test/utils/appStores";
import { mockInvokeCommands } from "@/test/utils/tauri";

import { useSessionStore } from "../stores/session";
import { prepareNavigatorLinkDrop, handleDroppedPaths, prepareDroppedPaths } from "./dropWorkflows";

const openSessionMocks = vi.hoisted(() => ({
  openFolderContextAtPath: vi.fn(async () => true),
  openMarkdownFileAtPath: vi.fn(async () => true),
}));

vi.mock("./openSession", () => openSessionMocks);

const inspectAs = (result: { kind: "folder" | "markdownFile" | "unsupported"; path: string }) => {
  mockInvokeCommands({
    [INSPECT_DROPPED_PATH_COMMAND]: () => result,
  });
};

describe("dropped path workflows", () => {
  it.each([
    [createUntitledDocument(), "C:/Notes/"],
    [createSavedDocument({ path: "D:/other.md" }), "C:/Notes/"],
    [createSavedDocument({ path: "C:/Notes/docs/other.md" }), "../"],
  ] as const)(
    "links navigator targets independently of external drop settings for %o",
    async (doc, prefix) => {
      const key = doc.status === "saved" ? doc.path : doc.id;
      const insert = vi.fn(() => true);
      const prepareLinkDrop = vi.fn(() => ({
        caret: { left: 1, right: 1, top: 2, bottom: 3 },
        insert,
      }));
      setDefaultSession({ activeDocument: doc });
      documentEditorBridge.set(key, createMilkdownEditorBridge({ prepareLinkDrop }));
      documentEditorBridge.show(key);
      inspectAs({ kind: "unsupported", path: "C:/Notes/Plan (2)%.pdf" });
      await prepareNavigatorLinkDrop(10, 20)?.commit([
        { kind: "file", path: "C:/Notes/Plan (2)%.pdf" },
      ]);
      expect(prepareLinkDrop).toHaveBeenCalledWith(10, 20);
      expect(insert).toHaveBeenCalledWith([
        { label: "Plan (2)%.pdf", target: prefix + "Plan (2)%.pdf" },
      ]);
      expect(openSessionMocks.openMarkdownFileAtPath).not.toHaveBeenCalled();
    },
  );

  it("checks internal file and directory links with the provider when native drops are unavailable", async () => {
    const inspectDroppedPath = vi.fn(async () => {
      throw new Error("No native filesystem");
    });
    const entries = [
      { kind: "file", path: "C:/Notes/other.md" },
      { kind: "file", path: "C:/Notes/photo.png" },
      { kind: "directory", path: "C:/Notes/docs" },
    ] as const;
    const inspectEntry = vi.fn(async (path: string) =>
      path === "C:/Notes/docs" ? ("directory" as const) : ("file" as const),
    );
    installStorage(
      { ...documentProvider, inspectEntry },
      { ...filePlatform, inspectDroppedPath },
      sessionPlatform,
    );
    const doc = createSavedDocument();
    setDefaultSession({ activeDocument: doc });
    const insert = vi.fn(() => true);
    documentEditorBridge.set(
      doc.path,
      createMilkdownEditorBridge({
        prepareLinkDrop: () => ({ caret: { left: 1, right: 1, top: 0, bottom: 10 }, insert }),
      }),
    );
    documentEditorBridge.show(doc.path);
    await prepareNavigatorLinkDrop(10, 20)?.commit([...entries]);
    expect(inspectDroppedPath).not.toHaveBeenCalled();
    expect(inspectEntry.mock.calls.flat()).toEqual(entries.map(({ path }) => path));
    expect(insert).toHaveBeenCalledWith(
      ["other.md", "photo.png", "docs"].map((name) => ({ label: name, target: name })),
    );
  });

  it("preserves a literal backslash in a POSIX name", async () => {
    const doc = createUntitledDocument();
    setDefaultSession({ activeDocument: doc });
    const insert = vi.fn(() => true);
    documentEditorBridge.set(
      doc.id,
      createMilkdownEditorBridge({
        prepareLinkDrop: () => ({ caret: { left: 1, right: 1, top: 0, bottom: 10 }, insert }),
      }),
    );
    documentEditorBridge.show(doc.id);
    const path = "/tmp/a\\b.md";
    inspectAs({ kind: "markdownFile", path });
    await prepareNavigatorLinkDrop(1, 4)?.commit([{ kind: "file", path }]);
    expect(insert).toHaveBeenCalledWith([{ label: "a\\b.md", target: "file:///tmp/a%5Cb.md" }]);
  });

  it("leaves both tabs unchanged when switching after the drag preview", async () => {
    const doc = createSavedDocument();
    const insert = vi.fn(() => true);
    setDefaultSession({ documents: [doc, createUntitledDocument()] });
    documentEditorBridge.set(
      doc.path,
      createMilkdownEditorBridge({
        prepareLinkDrop: () => ({ caret: { left: 1, right: 1, top: 0, bottom: 10 }, insert }),
      }),
    );
    documentEditorBridge.show(doc.path);
    const preview = prepareNavigatorLinkDrop(1, 4)!;
    const { activateTab, tabs } = useSessionStore.getState();
    activateTab(tabs[1].id);
    inspectAs({ kind: "markdownFile", path: "C:/Notes/plan.md" });
    await preview.commit([{ kind: "file", path: "C:/Notes/plan.md" }]);
    expect(insert).not.toHaveBeenCalled();
  });

  it("abandons the whole group for a missing or changed target or replaced document", async () => {
    const doc = createSavedDocument();
    const insert = vi.fn(() => true);
    setDefaultSession({ activeDocument: doc });
    documentEditorBridge.set(
      doc.path,
      createMilkdownEditorBridge({
        prepareLinkDrop: () => ({ caret: { left: 0, right: 0, top: 0, bottom: 3 }, insert }),
      }),
    );
    documentEditorBridge.show(doc.path);
    const entries = ["one.md", "two.md"].map((path) => ({ kind: "file" as const, path }));
    const drop = prepareNavigatorLinkDrop(20, 30)!;
    let count = 0;
    mockInvokeCommands({
      [INSPECT_DROPPED_PATH_COMMAND]: () => {
        if (++count === 2) throw { kind: "missingPath", path: "two.md" };
        return { kind: "markdownFile", path: "one.md" };
      },
    });
    await drop.commit(entries);
    expect(count).toBe(2);
    inspectAs({ kind: "folder", path: "one.md" });
    await drop.commit(entries);
    inspectAs({ kind: "markdownFile", path: "one.md" });
    const pending = drop.commit(entries);
    replaceActiveDocument(createSavedDocument({ path: doc.path }));
    await pending;
    expect(insert).not.toHaveBeenCalled();
  });

  it("prepares the configured action for drag feedback", async () => {
    setDefaultSettings({ whenDroppingMarkdownFile: "insertLink" });
    setDefaultSession({ activeDocument: createUntitledDocument() });
    inspectAs({ kind: "markdownFile", path: "C:/Notes/guide.md" });

    await expect(prepareDroppedPaths(["C:/Notes/guide.md"])).resolves.toEqual({
      action: "insertMarkdownFileLink",
      droppedPath: { kind: "markdownFile", path: "C:/Notes/guide.md" },
      status: "ready",
    });
  });

  it("opens Markdown on the tab strip and reports that a folder needs another destination", async () => {
    setDefaultSettings({ whenDroppingMarkdownFile: "insertLink" });
    const path = "C:/Downloads/guide.md";
    inspectAs({ kind: "markdownFile", path });
    await expect(handleDroppedPaths([path], "document")).resolves.toBe(true);
    expect(openSessionMocks.openMarkdownFileAtPath).toHaveBeenCalledWith(path);

    const folder = "C:/Downloads";
    inspectAs({ kind: "folder", path: folder });
    await expect(prepareDroppedPaths([folder], "document")).resolves.toEqual({
      status: "rejected",
      reason: "documentOnly",
      path: folder,
    });
    await expect(handleDroppedPaths([folder], "document")).resolves.toBe(false);
    expect(openSessionMocks.openFolderContextAtPath).not.toHaveBeenCalled();
    expect(toastManager.add).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Drop a Markdown file onto the tab strip.",
        type: "warning",
      }),
    );
    await expect(handleDroppedPaths([folder], "open")).resolves.toBe(true);
    expect(openSessionMocks.openFolderContextAtPath).toHaveBeenCalledWith(folder);
  });

  it("opens dropped Markdown files and folders under the default settings", async () => {
    inspectAs({ kind: "markdownFile", path: "C:/Notes/guide.md" });

    await expect(handleDroppedPaths(["C:\\Notes\\guide.md"])).resolves.toBe(true);
    expect(openSessionMocks.openMarkdownFileAtPath).toHaveBeenCalledWith("C:/Notes/guide.md");

    inspectAs({ kind: "folder", path: "C:/Notes/Guides" });

    await expect(handleDroppedPaths(["C:\\Notes\\Guides"])).resolves.toBe(true);
    expect(openSessionMocks.openFolderContextAtPath).toHaveBeenCalledWith("C:/Notes/Guides");
  });

  it("inserts relative file links into saved documents", async () => {
    const insertLink = vi.fn(() => true);
    const document = createSavedDocument({ path: "C:/Notes/drafts/readme.md" });
    setDefaultSettings({ whenDroppingMarkdownFile: "insertLink" });
    setDefaultSession({ activeDocument: document });
    documentEditorBridge.set(document.path, createMilkdownEditorBridge({ insertLink }));
    inspectAs({ kind: "markdownFile", path: "C:/Notes/guides/setup.md" });

    await expect(handleDroppedPaths(["C:/Notes/guides/setup.md"])).resolves.toBe(true);
    expect(insertLink).toHaveBeenCalledWith("setup.md", "../guides/setup.md");
  });

  it("inserts absolute folder links into untitled documents", async () => {
    const insertLink = vi.fn(() => true);
    const document = createUntitledDocument();
    setDefaultSettings({ whenDroppingFolder: "insertLink" });
    setDefaultSession({ activeDocument: document });
    documentEditorBridge.set(document.id, createMilkdownEditorBridge({ insertLink }));
    inspectAs({ kind: "folder", path: "C:/Notes/Guides" });

    await expect(handleDroppedPaths(["C:/Notes/Guides"])).resolves.toBe(true);
    expect(insertLink).toHaveBeenCalledWith("Guides", "C:/Notes/Guides");
  });

  it("rejects insert drops without an active document", async () => {
    setDefaultSettings({ whenDroppingMarkdownFile: "insertLink" });
    inspectAs({ kind: "markdownFile", path: "C:/Notes/guide.md" });

    await expect(handleDroppedPaths(["C:/Notes/guide.md"])).resolves.toBe(false);
    expect(toastManager.add).toHaveBeenCalledWith({
      title: "Open a document before inserting a dropped link.",
      type: "warning",
    });
  });

  it("rejects multi-item and unsupported drops", async () => {
    await expect(handleDroppedPaths(["C:/one.md", "C:/two.md"])).resolves.toBe(false);
    expect(toastManager.add).toHaveBeenCalledWith({
      title: "Drop one item at a time.",
      type: "warning",
    });

    inspectAs({ kind: "unsupported", path: "C:/Notes/image.png" });

    await expect(handleDroppedPaths(["C:/Notes/image.png"])).resolves.toBe(false);
    expect(toastManager.add).toHaveBeenCalledWith({
      description: "C:/Notes/image.png",
      title: "Drop a Markdown file or folder.",
      type: "warning",
    });
  });
});
