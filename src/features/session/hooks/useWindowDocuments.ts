import { useEffect } from "react";

import { sessionPlatform } from "@/features/storage";
import { usePlatformEvent } from "@/lib/usePlatformEvent";

import {
  checkDocumentsRemovedElsewhere,
  followDocumentsMovedElsewhere,
  showDocumentOpenedElsewhere,
} from "../services/crossWindowDocuments";
import { WindowDocumentsSync } from "../services/windowDocumentClaims";
import { useOtherWindowDocumentsStore } from "../stores/otherWindowDocuments";

/**
 * Shares this window's saved documents with the other windows, and follows what they report: a
 * document opened elsewhere, a rename, a deletion, and their unsaved changes.
 */
export const useWindowDocuments = (sessionRestored = true) => {
  useEffect(() => {
    if (!sessionRestored) return;
    const sync = new WindowDocumentsSync();

    return () => {
      sync.dispose();
    };
  }, [sessionRestored]);

  usePlatformEvent(
    sessionPlatform.onWindowDocumentsChanged,
    (payload) => {
      useOtherWindowDocumentsStore.getState().applySnapshot(payload, sessionPlatform.windowLabel());
    },
    "windowDocumentsChanged",
  );
  usePlatformEvent(
    sessionPlatform.onActivateDocument,
    (payload) => {
      showDocumentOpenedElsewhere(payload.path);
    },
    "activateDocument",
  );
  usePlatformEvent(
    sessionPlatform.onDocumentsMoved,
    (payload) =>
      followDocumentsMovedElsewhere(payload.fromPath, payload.toPath, payload.drawingVersions),
    "documentsMoved",
  );
  usePlatformEvent(
    sessionPlatform.onDocumentsRemoved,
    (payload) => checkDocumentsRemovedElsewhere(payload.path),
    "documentsRemoved",
  );
};
