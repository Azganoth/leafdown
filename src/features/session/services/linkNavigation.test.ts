import { afterEach, describe, expect, it, vi } from "vitest";

import { answerConfirmation, useConfirmationStore } from "@/lib/confirmation";
import {
  createOpenedMarkdownDocument,
  createSavedDocument,
  createSavedMarkdownDocumentResult,
  createUntitledDocument,
} from "@/test/factories/document";
import { createMilkdownEditorBridge } from "@/test/factories/editor";
import { setDefaultSession } from "@/test/utils/appStores";
import { mockTauriApi } from "@/test/utils/tauriApi";

import { useSessionStore } from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import {
  followDocumentBreadcrumb,
  followDocumentLink,
  navigateHistory,
  rememberHeadingJump,
} from "./linkNavigation";

const show = (key: string, head: number) => {
  const restoreLocation = vi.fn();
  documentEditorBridge.set(
    key,
    createMilkdownEditorBridge({
      getViewState: () => ({ head, anchor: head, focused: true, scrollTop: 100 }),
      restoreLocation,
    }),
  );
  documentEditorBridge.show(key);
  return restoreLocation;
};

describe("link navigation history", () => {
  afterEach(() => documentEditorBridge.clear());

  it("replaces the same breadcrumb tab on Back and Forward and restores both locations", async () => {
    const first = createSavedDocument();
    const secondPath = "C:/Notes/second.md";
    setDefaultSession({ activeDocument: first });
    mockTauriApi({ openMarkdownFile: ({ path }) => createOpenedMarkdownDocument({ path }) });
    show(first.path, 4);
    const tabId = useSessionStore.getState().activeTabId!;
    await expect(followDocumentBreadcrumb(secondPath, tabId)).resolves.toBe(true);
    expect(useSessionStore.getState().activeTabId).toBe(tabId);
    show(secondPath, 9);
    await navigateHistory("back");
    expect(useSessionStore.getState().activeDocument).toMatchObject({ path: first.path });
    expect(show(first.path, 1)).toHaveBeenCalledWith(
      expect.objectContaining({ head: 4, scrollTop: 100 }),
    );
    await navigateHistory("forward");
    expect(useSessionStore.getState().tabs).toHaveLength(1);
    expect(useSessionStore.getState().activeTabId).toBe(tabId);
    expect(useSessionStore.getState().activeDocument).toMatchObject({ path: secondPath });
    expect(show(secondPath, 1)).toHaveBeenCalledWith(expect.objectContaining({ head: 9 }));
  });

  it.each(["confirm", "alternate", "cancel"] as const)(
    "handles a dirty source tab when the user chooses %s",
    async (decision) => {
      const first = createSavedDocument({ isDirty: true });
      const path = "C:/Notes/second.md";
      setDefaultSession({ activeDocument: first });
      const originalDocument = useSessionStore.getState().tabs[0].document;
      const saveMarkdownFile = vi.fn(() => createSavedMarkdownDocumentResult({ path: first.path }));
      mockTauriApi({
        openMarkdownFile: () => createOpenedMarkdownDocument({ path }),
        saveMarkdownFile,
      });
      const id = useSessionStore.getState().activeTabId!;
      const opened = followDocumentBreadcrumb(path, id);
      await vi.waitFor(() => expect(useConfirmationStore.getState().current).not.toBeNull());
      answerConfirmation(useConfirmationStore.getState().current!.id, decision);
      await expect(opened).resolves.toBe(decision !== "cancel");

      const state = useSessionStore.getState();
      expect(state.activeDocument).toMatchObject({
        path: decision === "cancel" ? first.path : path,
      });
      expect(state.tabs).toHaveLength(decision === "alternate" ? 2 : 1);
      expect(state.tabs[0].id).toBe(id);
      expect(saveMarkdownFile).toHaveBeenCalledTimes(decision === "confirm" ? 1 : 0);
      expect(state.tabs[0].document === originalDocument).toBe(decision !== "confirm");
    },
  );

  it("leaves the source in place if a breadcrumb file is open or cannot be read", async () => {
    const first = createSavedDocument();
    const second = createSavedDocument({ path: "C:/Notes/second.md" });
    setDefaultSession({ documents: [first, second] });
    const { activeTabId: id, tabs: originalTabs } = useSessionStore.getState();
    mockTauriApi({
      openMarkdownFile: ({ path }) => {
        throw { kind: "missingFile", path };
      },
    });
    await expect(followDocumentBreadcrumb("C:/Notes/missing.md", id!)).resolves.toBe(false);
    expect(useSessionStore.getState().activeTabId).toBe(id);
    await expect(followDocumentBreadcrumb(second.path, id!)).resolves.toBe(true);
    expect(useSessionStore.getState().activeDocument).toBe(originalTabs[1].document);
    expect(useSessionStore.getState().tabs).toBe(originalTabs);
  });

  it("returns to an open untitled draft and keeps the forward destination after a failed jump", async () => {
    const draft = createUntitledDocument({ isDirty: true });
    const file = createSavedDocument();
    setDefaultSession({ documents: [draft, file] });
    const restoreDraft = show(draft.id, 4);
    await expect(followDocumentLink(file.path)).resolves.toBe(true);
    const restoreFile = show(file.path, 9);
    await navigateHistory("back");
    expect(useSessionStore.getState().activeDocument).toMatchObject(draft);
    expect(restoreDraft).not.toHaveBeenCalled();
    documentEditorBridge.show(draft.id);
    expect(restoreDraft).toHaveBeenCalledWith(expect.objectContaining({ head: 4 }));
    mockTauriApi({
      openMarkdownFile: ({ path }) => {
        throw { kind: "missingFile", path };
      },
    });
    await expect(followDocumentLink("C:/Notes/missing.md")).resolves.toBe(false);
    await navigateHistory("forward");
    documentEditorBridge.show(file.path);
    expect(restoreFile).toHaveBeenCalledWith(expect.objectContaining({ head: 9 }));
    expect(useSessionStore.getState().tabs).toHaveLength(2);
  });

  it("does not recreate a closed untitled tab", async () => {
    const draft = createUntitledDocument();
    const file = createSavedDocument();
    setDefaultSession({ documents: [draft, file] });
    show(draft.id, 2);
    const [first] = useSessionStore.getState().tabs;
    await followDocumentLink(file.path);
    show(file.path, 1);
    useSessionStore.getState().closeTabs([first.id]);
    await navigateHistory("back");
    expect(useSessionStore.getState().activeDocument).toMatchObject(file);
    expect(useSessionStore.getState().navigation).toEqual({ back: [], forward: [] });
  });

  it("bounds history and drops it when the workspace changes", () => {
    const file = createSavedDocument();
    setDefaultSession({ activeDocument: file });
    show(file.path, 1);
    for (let i = 0; i < 110; i++) rememberHeadingJump();
    expect(useSessionStore.getState().navigation.back).toHaveLength(100);
    useSessionStore.getState().clearWorkspace();
    expect(useSessionStore.getState().navigation).toEqual({ back: [], forward: [] });
  });
});
