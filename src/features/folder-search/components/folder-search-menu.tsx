import {
  CopyIcon,
  FileTextIcon,
  FolderOpenIcon,
  FolderTreeIcon,
  PanelLeftOpenIcon,
  PanelTopOpenIcon,
  TextCursorInputIcon,
} from "lucide-react";

import {
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
} from "@/components/ui/context-menu";
import { useLocalization } from "@/lib/i18n";

import type { FolderSearchMatchKey } from "../stores/folderSearch";
import type { FolderSearchRow } from "../utils/folderSearchRows";

export interface FolderSearchActions {
  openFile: (path: string) => void;
  openBackground: (path: string) => void;
  openMatch: (match: FolderSearchMatchKey, mode?: "preview" | "regular") => void;
  reveal: (path: string) => (() => void) | null;
  openLocation: (path: string) => void;
  copyPath: (path: string) => void;
  copyMatch: (text: string) => void;
}

interface FolderSearchMenuProps {
  actions: FolderSearchActions;
  row: FolderSearchRow;
  relativePath: string;
}

export function FolderSearchMenu({ actions, row, relativePath }: FolderSearchMenuProps) {
  const { t } = useLocalization();
  const { path } = row;
  const reveal = row.kind === "file" ? actions.reveal(path) : null;
  const match = row.kind === "match" ? { path, ordinal: row.match.ordinal } : null;
  return (
    <>
      {row.kind === "match" && match ? (
        <>
          <ContextMenuGroup>
            <ContextMenuItem disabled={row.unavailable} onClick={() => actions.openMatch(match)}>
              <TextCursorInputIcon />
              {t("folderSearch.openMatch")}
            </ContextMenuItem>
            <ContextMenuItem
              disabled={row.unavailable}
              onClick={() => actions.openMatch(match, "regular")}
            >
              <FileTextIcon />
              {t("folderSearch.openMatchInNewTab")}
            </ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            <ContextMenuItem
              disabled={row.unavailable}
              onClick={() => actions.copyMatch(row.match.context.match)}
            >
              <CopyIcon />
              {t("folderSearch.copyMatch")}
            </ContextMenuItem>
          </ContextMenuGroup>
        </>
      ) : (
        <>
          <ContextMenuGroup>
            <ContextMenuItem onClick={() => actions.openFile(path)}>
              <FileTextIcon />
              {t("folderSearch.openInNewTab")}
            </ContextMenuItem>
            <ContextMenuItem onClick={() => actions.openBackground(path)}>
              <PanelTopOpenIcon />
              {t("articleNavigator.menu.openBackground")}
            </ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            {reveal && (
              <ContextMenuItem onClick={reveal}>
                <PanelLeftOpenIcon />
                {t("command.file.revealInSidebar")}
              </ContextMenuItem>
            )}
            <ContextMenuItem onClick={() => actions.openLocation(path)}>
              <FolderOpenIcon />
              {t("command.file.openLocation")}
            </ContextMenuItem>
          </ContextMenuGroup>
        </>
      )}
      <ContextMenuSeparator />
      <ContextMenuGroup>
        <ContextMenuItem onClick={() => actions.copyPath(path)}>
          <CopyIcon />
          {t("articleNavigator.menu.copyPath")}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => actions.copyPath(relativePath)}>
          <FolderTreeIcon />
          {t("articleNavigator.menu.copyRelativePath")}
        </ContextMenuItem>
      </ContextMenuGroup>
    </>
  );
}
