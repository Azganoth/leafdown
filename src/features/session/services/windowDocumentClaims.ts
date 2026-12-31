import { sessionPlatform, type WindowDocument } from "@/features/storage";
import { CancellationError } from "@/lib/cancellation";
import { handleUnexpectedError } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { DisposableStore, toDisposable, type Disposable } from "@/lib/lifecycle";
import { PathMap, PathSet } from "@/lib/path";
import { SignalSource } from "@/lib/signal";
import { notifyError } from "@/lib/toast";

import { useNamedFoldersStore } from "../stores/namedFolders";
import { getSessionFolderPath, useSessionStore, type SessionState } from "../stores/session";

interface PendingClaim {
  path: string;
  unsaved: boolean;
}

const pendingClaims = new Set<PendingClaim>();
const pendingTabTransfers = new PathMap<Promise<void>>();
const claimReleased = new SignalSource();

export class DocumentOwnedByContext extends Error {
  constructor(
    readonly contextId: string,
    readonly path: string,
  ) {
    super("Document belongs to another context.");
  }
}

/**
 * Claims a saved document for this window before it opens or saves to it, so another window cannot
 * open the same file meanwhile. Resolves `null` when another window holds the file, which then
 * shows it if `activate` is set. The claim lasts until it is disposed, once a tab holds the
 * document or the attempt ended without one.
 */
export const claimDocumentForWindow = async (
  path: string,
  { activate }: { activate: boolean },
): Promise<Disposable | null> => {
  const transferring = pendingTabTransfers.get(path);
  if (transferring) await transferring;
  const result = await sessionPlatform.claimWindowDocument(path, activate);

  if (result.kind === "ownedByContext") {
    if (activate) {
      throw new DocumentOwnedByContext(result.contextId, path);
    }
    return null;
  }

  if (result.kind === "copyPending") {
    if (!activate) return null;
    notifyError({ title: t("session.copy.pending"), description: path });
    throw new CancellationError();
  }

  if (result.kind === "openElsewhere") {
    return null;
  }

  return holdWindowDocumentClaim({ path, unsaved: false });
};

const holdWindowDocumentClaim = (claim: PendingClaim): Disposable => {
  pendingClaims.add(claim);

  return toDisposable(() => {
    if (pendingClaims.delete(claim)) {
      claimReleased.notify();
    }
  });
};

export const holdWindowDocumentForTransfer = (path: string, unsaved: boolean): Disposable => {
  const claim = holdWindowDocumentClaim({ path, unsaved });
  const release = Promise.withResolvers<void>();
  pendingTabTransfers.set(path, release.promise);
  return toDisposable(() => {
    claim.dispose();
    pendingTabTransfers.delete(path);
    release.resolve();
  });
};

const collectWindowDocuments = (state: Pick<SessionState, "tabs">) => {
  const paths = new PathSet();
  const documents: WindowDocument[] = [];
  const add = (path: string, unsaved: boolean) => {
    if (!paths.has(path)) {
      paths.add(path);
      documents.push({ path, unsaved });
    }
  };

  for (const { document } of state.tabs) {
    if (document.status === "saved") {
      add(document.path, document.isDirty);
    }
  }

  for (const { path, unsaved } of pendingClaims) {
    add(path, unsaved);
  }

  return documents;
};

/**
 * Keeps the backend's record of this window's saved documents, and of whether each has unsaved
 * changes, in step with its tabs and its pending claims.
 */
export class WindowDocumentsSync implements Disposable {
  private readonly subscriptions = new DisposableStore();
  private lastSentKey: string | null = null;
  // A claim is recorded by the backend without passing through this window's list, so giving it
  // back must send the list even when it looks unchanged.
  private resendRequested = false;
  private isSending = false;
  private isDisposed = false;

  constructor() {
    this.subscriptions.add(
      toDisposable(
        useNamedFoldersStore.subscribe((state, previous) => {
          if (!state.transitioning && previous.transitioning) {
            this.resendRequested = true;
            void this.send();
          }
        }),
      ),
    );
    this.subscriptions.add(
      useSessionStore.subscribe((state, previous) => {
        if (
          state.tabs !== previous.tabs ||
          getSessionFolderPath(state) !== getSessionFolderPath(previous)
        ) {
          void this.send();
        }
      }),
    );
    this.subscriptions.add(
      claimReleased.signal(() => {
        this.resendRequested = true;
        void this.send();
      }),
    );
    void this.send();
  }

  dispose() {
    this.isDisposed = true;
    this.subscriptions.dispose();
  }

  // One request at a time, sending again until the list it sent is the list the window holds.
  private async send() {
    if (this.isSending) {
      return;
    }

    this.isSending = true;

    try {
      while (!this.isDisposed) {
        if (useNamedFoldersStore.getState().transitioning) {
          return;
        }
        const session = useSessionStore.getState();
        const documents = collectWindowDocuments(session);
        const contextId = useNamedFoldersStore.getState().activeId;
        const folderPath = contextId ? null : getSessionFolderPath(session);
        const key = JSON.stringify([documents, folderPath]);

        if (key === this.lastSentKey && !this.resendRequested) {
          return;
        }

        this.resendRequested = false;
        await sessionPlatform.setWindowDocuments({
          documents,
          ...(folderPath && { folderPath }),
          ...(contextId && { contextId }),
        });
        this.lastSentKey = key;
      }
    } catch (error) {
      this.lastSentKey = null;
      handleUnexpectedError(error, "setWindowDocuments");
    } finally {
      this.isSending = false;
    }
  }
}
