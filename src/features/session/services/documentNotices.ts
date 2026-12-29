import { getActiveDocumentKey, getSaveMarkdownFileErrorMessage } from "@/features/document";
import { t } from "@/lib/i18n";
import { getPathParts } from "@/lib/path";
import { notifyError } from "@/lib/toast";

import { findTab, useSessionStore, type DocumentTab } from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import { notifyOpenMarkdownFileError, openMarkdownFileAtPath } from "./documentOpenWorkflows";
import { saveDocumentTabAs } from "./documentWorkflows";
import { getExternalChangeKey } from "./externalChanges";

interface FileAction {
  label: string;
  caption: string;
  run: () => void;
}
export const getDocumentNotice = (tab: DocumentTab) => {
  const items: FileAction[] = [];
  const document = tab.document;
  if (document.status !== "saved" || !document.externalChange) return null;
  const path = document.path;
  const name = getPathParts(path).name;
  const stillAffected = () => {
    const current = findTab(useSessionStore.getState(), tab.id);
    return current && getExternalChangeKey(current) === getExternalChangeKey(tab) ? current : null;
  };
  items.push(
    {
      label: t("session.notices.show", { name }),
      caption: t("session.notices.shortShow"),
      run: () => {
        const current = stillAffected();
        if (!current) return;
        useSessionStore.getState().activateTab(current.id);
        documentEditorBridge.focusWhenShown(getActiveDocumentKey(current.document));
      },
    },
    {
      label: t("session.notices.saveAs", { name }),
      caption: t("session.notices.shortSave"),
      run: () => {
        if (!stillAffected()) return;
        void saveDocumentTabAs(tab.id).catch((error) =>
          notifyError(getSaveMarkdownFileErrorMessage(error)),
        );
      },
    },
  );
  if (document.externalChange?.kind === "modified") {
    items.push({
      label: t("session.notices.reload", { name }),
      caption: t("session.notices.shortReload"),
      run: () => {
        if (!stillAffected()) return;
        void openMarkdownFileAtPath(path, { reload: true, activate: false }).catch((error) =>
          notifyOpenMarkdownFileError(error),
        );
      },
    });
  }
  return {
    id: tab.id,
    name,
    path,
    dirty: document.isDirty,
    missing: document.externalChange.kind === "missing",
    items,
  };
};
