import { sessionPlatform } from "@/features/storage";
import { notifyOperationFailure } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { type Disposable } from "@/lib/lifecycle";
import { notifyError } from "@/lib/toast";

import { useNamedFoldersStore } from "../stores/namedFolders";
import {
  findCurrentTab,
  findTab,
  findTabByDocumentKey,
  getActiveTab,
  getTabDocumentKey,
  useSessionStore,
  type RestoredTab,
} from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import { runAfterPendingSaves } from "./sessionTasks";
import { holdWindowDocumentForTransfer } from "./windowDocumentClaims";

type TransferredTab = Omit<RestoredTab, "preview">;
const preparing = new Set<string>();
const handingOff = new Set<Promise<boolean>>();

export const waitForDocumentTabHandoffs = () => Promise.allSettled(handingOff);

export const canMoveDocumentTabToNewWindow = () => Boolean(sessionPlatform?.tabWindowTransfer);

export const moveDocumentTabToNewWindow = async (tabId: string) => {
  const platform = sessionPlatform?.tabWindowTransfer;
  const original = findTab(useSessionStore.getState(), tabId);
  if (!platform || !original || preparing.has(tabId)) return false;

  let destination: string | undefined;
  preparing.add(tabId);
  try {
    const target = await platform.prepare();
    destination = target;
    return await runAfterPendingSaves(async () => {
      const session = useSessionStore.getState();
      const tab = findCurrentTab(session, tabId, original.generation);
      if (!tab || useNamedFoldersStore.getState().transitioning) {
        await platform.finish(target, null);
        return false;
      }

      const key = getTabDocumentKey(tab);
      const draft = tab.document.isDirty ? documentEditorBridge.getSettledMarkdown(key) : null;
      const viewState = documentEditorBridge.getViewState(key) ?? tab.viewState;
      const snapshot: TransferredTab = {
        document: draft === null ? tab.document : { ...tab.document, content: draft },
        viewState,
      };
      const index = session.tabs.indexOf(tab);
      const wasActive = session.activeTabId === tabId;
      let claim: Disposable | undefined;
      if (tab.document.status === "saved") {
        claim = holdWindowDocumentForTransfer(tab.document.path, tab.document.isDirty);
      }

      session.closeTabs([tabId]);
      const handoff = platform.finish(target, snapshot);
      handingOff.add(handoff);
      let moved = false;
      try {
        moved = await handoff;
        if (!moved) notifyError({ title: t("session.tabWindowTransfer.failed") });
        return moved;
      } finally {
        handingOff.delete(handoff);
        if (!moved) {
          const latest = useSessionStore.getState();
          if (!findTabByDocumentKey(latest, key)) {
            const next = latest.tabs[index];
            const { tabs } = latest.restoreTabs([{ ...snapshot, preview: tab.preview }], 0, null);
            const restored = tabs[0];
            if (restored && next) latest.moveTab(restored.id, next.id, "before");
            if (!wasActive && latest.activeTabId) latest.activateTab(latest.activeTabId);
          }
        }
        claim?.dispose();
        const active = getActiveTab(useSessionStore.getState());
        if (wasActive && active) documentEditorBridge.focusWhenShown(getTabDocumentKey(active));
      }
    });
  } catch (error) {
    if (destination) await platform.finish(destination, null).catch(() => false);
    notifyOperationFailure(
      t("session.tabWindowTransfer.failed"),
      error,
      "moveDocumentTabToNewWindow",
    );
    return false;
  } finally {
    preparing.delete(tabId);
  }
};

const receiveWindowTab = async () => {
  const result = await sessionPlatform?.tabWindowTransfer?.receive();
  if (result?.kind === "transferred") {
    const snapshot = result.tab as TransferredTab;
    const viewState = snapshot.viewState ? { ...snapshot.viewState, focused: true } : null;
    const [tab] = useSessionStore
      .getState()
      .restoreTabs([{ ...snapshot, preview: false, viewState }], 0, null).tabs;
    if (tab) documentEditorBridge.focusWhenShown(getTabDocumentKey(tab));
  }
  return result?.kind ?? "none";
};

let receiving: ReturnType<typeof receiveWindowTab> | undefined;
export const receiveDocumentTabWindow = () => (receiving ??= receiveWindowTab());
