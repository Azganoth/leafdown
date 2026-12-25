import { useEffect, useRef, useState } from "react";

import { filePlatform, type ClipboardFiles, type FolderClipboardAction } from "@/features/storage";
import { notifyOperationFailure } from "@/lib/errors";
import { useLocalization } from "@/lib/i18n";
import { PathSet } from "@/lib/path";
import { notifyError } from "@/lib/toast";

import type { NavigatorEntry } from "../utils/articleNavigatorSelection";
import { getFolderEntryErrorMessage, isFolderEntryError } from "../utils/folderContextErrors";

const CLIPBOARD_REFRESH_MS = 500;

export const useNavigatorClipboard = (
  folderPath: string,
  confirmCopy: ((entries: NavigatorEntry[]) => Promise<boolean>) | undefined,
  pasteFiles: (files: ClipboardFiles, parent: string) => Promise<void>,
) => {
  const { t } = useLocalization();
  const [files, setFiles] = useState<ClipboardFiles | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const request = useRef(0);
  const busy = useRef(false);
  const enabled = !!confirmCopy;
  const pending = files?.own;

  const refresh = async (checkPaste: boolean) => {
    const id = ++request.current;
    const value = await filePlatform
      .folderClipboard({ kind: "status", menuOpen: checkPaste })
      .catch(() => undefined);
    if (value !== undefined && request.current === id)
      setFiles((old) => (old?.sequence === value?.sequence ? old : value));
  };

  useEffect(() => {
    if (!enabled) return;
    void refresh(menuOpen);
    const focus = () => void refresh(menuOpen);
    window.addEventListener("focus", focus);
    const timer = menuOpen || pending ? window.setInterval(focus, CLIPBOARD_REFRESH_MS) : undefined;
    return () => {
      window.removeEventListener("focus", focus);
      window.clearInterval(timer);
    };
  }, [enabled, menuOpen, pending, folderPath]);

  if (!confirmCopy) return;

  const perform = async (action: FolderClipboardAction, parent?: string) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const value = await filePlatform.folderClipboard(action);
      request.current++;
      setFiles(value);
      if (value && parent) {
        await pasteFiles(value, parent);
        await refresh(menuOpen);
      }
    } catch (error) {
      const title = t("articleNavigator.clipboard.failed");
      if (isFolderEntryError(error)) notifyError(getFolderEntryErrorMessage(error, { title }));
      else notifyOperationFailure(title, error, "folderClipboard");
    } finally {
      busy.current = false;
    }
  };

  return {
    setMenuOpen,
    available: !!files,
    cutPaths: new PathSet(files?.own ? files.paths : []),
    cancel: files?.own
      ? () => void perform({ kind: "cancel", sequence: files.sequence })
      : undefined,
    write: async (entries: NavigatorEntry[], cut: boolean) => {
      if (!entries.length || busy.current) return;
      try {
        if (!cut && !(await confirmCopy(entries))) return;
        await perform({
          kind: "write",
          folderPath,
          cut,
          paths: entries.map((entry) => entry.path),
        });
      } catch (error) {
        notifyOperationFailure(
          t("articleNavigator.clipboard.failed"),
          error,
          "confirmClipboardCopy",
        );
      }
    },
    paste: (parent: string) => void perform({ kind: "read" }, parent),
  };
};
