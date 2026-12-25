import { useEffect } from "react";

import { sessionPlatform } from "@/features/storage";
import { handleUnexpectedError } from "@/lib/errors";
import { DisposableStore } from "@/lib/lifecycle";

import { followDocumentNotices } from "../services/documentNotices";
import { ExternalChangeDialogs } from "../services/externalChangeDialogs";

export const useDocumentNotices = () => {
  useEffect(() => {
    const disposables = new DisposableStore();
    disposables.add(followDocumentNotices());
    const dialogs = disposables.add(new ExternalChangeDialogs());
    let focusChanged = false;
    void sessionPlatform
      .onFocusChanged((payload) => {
        focusChanged = true;
        dialogs.setFocused(payload);
      })
      .then(async (unlisten) => {
        disposables.add(unlisten);
        const focused = await sessionPlatform.isFocused();
        if (!focusChanged) dialogs.setFocused(focused);
      })
      .catch((error) => handleUnexpectedError(error, "followExternalChangeFocus"));
    return () => disposables.dispose();
  }, []);
};
