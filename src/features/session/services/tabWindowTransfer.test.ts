import { afterEach, describe, expect, it, vi } from "vitest";

import { createSavedDocument, createUntitledDocument } from "@/test/factories/document";
import { createMilkdownEditorBridge } from "@/test/factories/editor";
import { setDefaultSession } from "@/test/utils/appStores";
import { countTauriApiCalls, mockTauriApi } from "@/test/utils/tauriApi";

import { useSessionStore } from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import { moveDocumentTabToNewWindow, receiveDocumentTabWindow } from "./tabWindowTransfer";
import { claimDocumentForWindow } from "./windowDocumentClaims";

describe("moving a tab to a new window", () => {
  afterEach(() => documentEditorBridge.clear());

  it("transfers the current draft and view without closing another tab", async () => {
    const document = createSavedDocument({ isDirty: true });
    const other = createUntitledDocument();
    setDefaultSession({ documents: [other, document], activeIndex: 0 });
    const original = useSessionStore.getState().tabs[1];
    const ready = Promise.withResolvers<string>();
    const finish = vi.fn(() => true);
    mockTauriApi({
      prepareDocumentTabWindow: () => ready.promise,
      finishDocumentTabWindow: finish,
    });
    const viewState = { anchor: 4, head: 6, focused: false };
    documentEditorBridge.set(
      document.path,
      createMilkdownEditorBridge({
        getSettledMarkdown: () => "Latest draft",
        getViewState: () => viewState,
      }),
    );

    const move = moveDocumentTabToNewWindow(original.id);
    expect(useSessionStore.getState().tabs).toHaveLength(2);
    ready.resolve("window-2");
    await expect(move).resolves.toBe(true);

    expect(finish).toHaveBeenCalledWith({
      destination: "window-2",
      tab: { document: { ...document, content: "Latest draft" }, viewState },
    });
    expect(useSessionStore.getState().tabs.map((tab) => tab.document)).toEqual([other]);
    expect(useSessionStore.getState().closedTabs).toEqual([]);
  });

  it("keeps the draft in its original position if the receiving window disappears", async () => {
    const document = createSavedDocument({ content: "Draft", isDirty: true });
    const other = createUntitledDocument();
    setDefaultSession({ documents: [document, other], activeIndex: 1 });
    mockTauriApi({
      prepareDocumentTabWindow: () => "window-2",
      finishDocumentTabWindow: () => false,
    });

    await expect(moveDocumentTabToNewWindow(useSessionStore.getState().tabs[0].id)).resolves.toBe(
      false,
    );

    const session = useSessionStore.getState();
    expect(session.tabs.map((tab) => tab.document)).toEqual([document, other]);
    expect(session.activeDocument).toEqual(other);
    expect(session.closedTabs).toEqual([]);
  });

  it("routes a concurrent open after the saved file changes windows", async () => {
    const document = createSavedDocument();
    setDefaultSession({ activeDocument: document });
    const completion = Promise.withResolvers<boolean>();
    mockTauriApi({
      prepareDocumentTabWindow: () => "window-2",
      finishDocumentTabWindow: () => completion.promise,
      claimWindowDocument: () => ({ kind: "openElsewhere" }),
    });
    const move = moveDocumentTabToNewWindow(useSessionStore.getState().tabs[0].id);
    await vi.waitFor(() => expect(countTauriApiCalls("finishDocumentTabWindow")).toBe(1));
    const concurrentOpen = claimDocumentForWindow(document.path, { activate: true });
    expect(countTauriApiCalls("claimWindowDocument")).toBe(0);
    completion.resolve(true);
    await expect(move).resolves.toBe(true);
    await expect(concurrentOpen).resolves.toBeNull();
    expect(countTauriApiCalls("claimWindowDocument")).toBe(1);
  });

  it("adopts the incoming draft once as a focused ordinary tab", async () => {
    setDefaultSession();
    const document = createUntitledDocument({ content: "Draft", isDirty: true });
    const receive = vi.fn(() => ({
      kind: "transferred" as const,
      tab: { document, viewState: { anchor: 3, head: 4, focused: false } },
    }));
    mockTauriApi({ receiveDocumentTabWindow: receive });

    await expect(
      Promise.all([receiveDocumentTabWindow(), receiveDocumentTabWindow()]),
    ).resolves.toEqual(["transferred", "transferred"]);
    expect(receive).toHaveBeenCalledTimes(1);
    expect(useSessionStore.getState().tabs).toMatchObject([
      { document, preview: false, viewState: { anchor: 3, head: 4, focused: true } },
    ]);
  });
});
