import { afterEach, describe, expect, it, vi } from "vitest";

import { createSavedDocument, createUntitledDocument } from "@/test/factories/document";
import { createMilkdownEditorBridge } from "@/test/factories/editor";
import { setDefaultSession } from "@/test/utils/appStores";
import { mockTauriApi } from "@/test/utils/tauriApi";

import { useSessionStore } from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import { followDocumentLink, navigateHistory, rememberHeadingJump } from "./linkNavigation";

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
