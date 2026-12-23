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
import { ShortcutKeys } from "@/components/ui/shortcut-keys";
import {
  getArticleAncestorDirectoryPaths,
  type FolderContextState,
} from "@/features/folder-context";
import {
  closeDocumentTab,
  closeDocumentTabs,
  keepDocumentTab,
  type DocumentTab,
} from "@/features/session";
import { handleUnexpectedError } from "@/lib/errors";
import { useLocalization } from "@/lib/i18n";
import { getRelativePath, isSameOrParentPath } from "@/lib/path";

interface DocumentTabMenuProps {
  activeTabId: string | null;
  folderContext: FolderContextState | null;
  onReveal: () => void;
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

  return (
    shortcut && (
      <ContextMenuShortcut aria-hidden>
        <ShortcutKeys keys={getShortcutKeys(shortcut)} size="sm" />
      </ContextMenuShortcut>
    )
  );
}

export function DocumentTabMenu({
  activeTabId,
  folderContext,
  onReveal,
  tab,
  tabs,
}: DocumentTabMenuProps) {
  const { t } = useLocalization();
  const { document, id } = tab;
  const isActive = id === activeTabId;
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
  const tabsToRight = tabs.slice(tabs.indexOf(tab) + 1);

  return (
    <>
      {tab.preview && (
        <>
          <ContextMenuGroup>
            <ContextMenuItem onClick={() => keepDocumentTab(id)}>
              {t("command.view.keepTab")}
              {isActive && <TabMenuShortcut command="view.keepTab" />}
            </ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
        </>
      )}
      <ContextMenuGroup>
        <ContextMenuItem disabled={!canSave} onClick={() => void saveTabDocument(id)}>
          {t("command.file.save")}
          {isActive && canSave && <TabMenuShortcut command="file.save" />}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void saveTabDocument(id, "as")}>
          {t("command.file.saveAs")}
          {isActive && <TabMenuShortcut command="file.saveAs" />}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void saveTabDocument(id, "copy")}>
          {t("command.file.saveCopy")}
        </ContextMenuItem>
      </ContextMenuGroup>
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
                {t("command.file.revealInSidebar")}
              </ContextMenuItem>
            )}
            <ContextMenuItem onClick={() => void openFileLocation(savedPath)}>
              {t("command.file.openLocation")}
            </ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            <ContextMenuItem onClick={() => void copyFilePath(savedPath)}>
              {t("articleNavigator.menu.copyPath")}
            </ContextMenuItem>
            {copyRelativePath && (
              <ContextMenuItem onClick={() => void copyFilePath(copyRelativePath)}>
                {t("articleNavigator.menu.copyRelativePath")}
              </ContextMenuItem>
            )}
          </ContextMenuGroup>
        </>
      )}
      <ContextMenuSeparator />
      <ContextMenuGroup>
        <ContextMenuItem onClick={() => closeTab(id)}>
          {t("shell.documentTabs.menu.close")}
          {isActive && <TabMenuShortcut command="file.closeDocument" />}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!otherTabs.length}
          onClick={() => closeTabs(otherTabs.map((other) => other.id))}
        >
          {t("shell.documentTabs.menu.closeOthers")}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!tabsToRight.length}
          onClick={() => closeTabs(tabsToRight.map((other) => other.id))}
        >
          {t("shell.documentTabs.menu.closeRight")}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => closeTabs(tabs.map((other) => other.id))}>
          {t("shell.documentTabs.menu.closeAll")}
        </ContextMenuItem>
      </ContextMenuGroup>
    </>
  );
}
