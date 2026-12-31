import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowRightToLineIcon,
  CopyIcon,
  CopyXIcon,
  ExternalLinkIcon,
  FilePenLineIcon,
  FilesIcon,
  FolderOpenIcon,
  FolderTreeIcon,
  PanelLeftOpenIcon,
  PinIcon,
  RotateCcwIcon,
  SaveIcon,
  SquareXIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";

import {
  COMMAND_DEFINITIONS,
  copyFilePath,
  getShortcutKeys,
  openFileLocation,
  revealFileInSidebar,
  saveTabDocument,
  type AppCommandId,
} from "@/commands";
import {
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from "@/components/ui/context-menu";
import {
  getArticleAncestorDirectoryPaths,
  type FolderContextState,
} from "@/features/folder-context";
import {
  canDiscardDocumentChanges,
  canMoveDocumentTabToNewWindow,
  closeDocumentTab,
  closeDocumentTabs,
  discardDocumentTabChanges,
  keepDocumentTab,
  moveDocumentTabToNewWindow,
  useSessionStore,
  type DocumentTab,
} from "@/features/session";
import { handleUnexpectedError } from "@/lib/errors";
import { useLocalization } from "@/lib/i18n";
import { getRelativePath, isSameOrParentPath } from "@/lib/path";

interface DocumentTabMenuProps {
  activeTabId: string | null;
  folderContext: FolderContextState | null;
  onReveal: () => void;
  onReview: () => void;
  tab: DocumentTab;
  tabs: readonly DocumentTab[];
}

export const closeTabs = (ids: readonly string[]) => {
  void closeDocumentTabs(ids).catch((error) => handleUnexpectedError(error, "closeDocumentTabs"));
};

export const closeTab = (id: string) => {
  void closeDocumentTab(id).catch((error) => handleUnexpectedError(error, "closeDocumentTab"));
};

export function TabMenuShortcut({ command }: { command: AppCommandId }) {
  const shortcut = COMMAND_DEFINITIONS[command].shortcuts?.[0];

  return shortcut && <ContextMenuShortcut keys={getShortcutKeys(shortcut)} />;
}

export function DocumentTabMenu({
  activeTabId,
  folderContext,
  onReveal,
  onReview,
  tab,
  tabs,
}: DocumentTabMenuProps) {
  const { t } = useLocalization();
  const { document, id } = tab;
  const isActive = id === activeTabId;
  const index = tabs.indexOf(tab);
  const previousId = tabs[index - 1]?.id;
  const nextId = tabs[index + 1]?.id;
  const canSave = document.status === "untitled" || document.isDirty;
  const savedPath = document.status === "saved" ? document.path : null;
  const ancestorPaths =
    savedPath && folderContext
      ? getArticleAncestorDirectoryPaths(folderContext.tree, savedPath)
      : null;
  const relativePath =
    savedPath && folderContext && isSameOrParentPath(folderContext.path, savedPath)
      ? getRelativePath(folderContext.path, savedPath)
      : null;
  const copyRelativePath =
    relativePath && folderContext?.path.includes("\\")
      ? relativePath.replaceAll("/", "\\")
      : relativePath;
  const otherTabs = tabs.filter((other) => other.id !== id);
  const tabsToRight = tabs.slice(index + 1);

  return (
    <>
      {tab.preview && (
        <>
          <ContextMenuGroup>
            <ContextMenuItem onClick={() => keepDocumentTab(id)}>
              <PinIcon />
              {t("command.view.keepTab")}
              {isActive && <TabMenuShortcut command="view.keepTab" />}
            </ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
        </>
      )}
      {document.status === "saved" && document.externalChange && (
        <>
          <ContextMenuGroup>
            <ContextMenuItem onClick={onReview}>
              <TriangleAlertIcon />
              {t("session.notices.reviewFile")}
            </ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
        </>
      )}
      <ContextMenuGroup>
        <ContextMenuItem disabled={!canSave} onClick={() => void saveTabDocument(id)}>
          <SaveIcon />
          {t("command.file.save")}
          {isActive && canSave && <TabMenuShortcut command="file.save" />}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void saveTabDocument(id, "as")}>
          <FilePenLineIcon />
          {t("command.file.saveAs")}
          {isActive && <TabMenuShortcut command="file.saveAs" />}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void saveTabDocument(id, "copy")}>
          <FilesIcon />
          {t("command.file.saveCopy")}
        </ContextMenuItem>
        {canDiscardDocumentChanges(document) && (
          <ContextMenuItem variant="destructive" onClick={() => void discardDocumentTabChanges(id)}>
            <RotateCcwIcon />
            {t("session.unsavedChanges.menu")}
          </ContextMenuItem>
        )}
      </ContextMenuGroup>
      {canMoveDocumentTabToNewWindow() && (
        <>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            <ContextMenuItem onClick={() => void moveDocumentTabToNewWindow(id)}>
              <ExternalLinkIcon />
              {t("session.bookmarks.newWindow")}
            </ContextMenuItem>
          </ContextMenuGroup>
        </>
      )}
      {savedPath && (
        <>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            {ancestorPaths && (
              <ContextMenuItem
                onClick={() => {
                  onReveal();
                  revealFileInSidebar(savedPath, ancestorPaths);
                }}
              >
                <PanelLeftOpenIcon />
                {t("command.file.revealInSidebar")}
              </ContextMenuItem>
            )}
            <ContextMenuItem onClick={() => void openFileLocation(savedPath)}>
              <FolderOpenIcon />
              {t("command.file.openLocation")}
            </ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            <ContextMenuItem onClick={() => void copyFilePath(savedPath)}>
              <CopyIcon />
              {t("articleNavigator.menu.copyPath")}
            </ContextMenuItem>
            {copyRelativePath && (
              <ContextMenuItem onClick={() => void copyFilePath(copyRelativePath)}>
                <FolderTreeIcon />
                {t("articleNavigator.menu.copyRelativePath")}
              </ContextMenuItem>
            )}
          </ContextMenuGroup>
        </>
      )}
      <ContextMenuSeparator />
      <ContextMenuGroup>
        <ContextMenuItem
          disabled={!previousId}
          onClick={
            previousId
              ? () => useSessionStore.getState().moveTab(id, previousId, "before")
              : undefined
          }
        >
          <ArrowLeftIcon />
          {t("shell.documentTabs.menu.moveLeft")}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!nextId}
          onClick={
            nextId ? () => useSessionStore.getState().moveTab(id, nextId, "after") : undefined
          }
        >
          <ArrowRightIcon />
          {t("shell.documentTabs.menu.moveRight")}
        </ContextMenuItem>
      </ContextMenuGroup>
      <ContextMenuSeparator />
      <ContextMenuGroup>
        <ContextMenuItem onClick={() => closeTab(id)}>
          <XIcon />
          {t("shell.documentTabs.menu.close")}
          {isActive && <TabMenuShortcut command="file.closeDocument" />}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!otherTabs.length}
          onClick={() => closeTabs(otherTabs.map((other) => other.id))}
        >
          <SquareXIcon />
          {t("shell.documentTabs.menu.closeOthers")}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!tabsToRight.length}
          onClick={() => closeTabs(tabsToRight.map((other) => other.id))}
        >
          <ArrowRightToLineIcon />
          {t("shell.documentTabs.menu.closeRight")}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => closeTabs(tabs.map((other) => other.id))}>
          <CopyXIcon />
          {t("shell.documentTabs.menu.closeAll")}
        </ContextMenuItem>
      </ContextMenuGroup>
    </>
  );
}
