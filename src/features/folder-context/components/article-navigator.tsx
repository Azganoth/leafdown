import {
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  FilePlusIcon,
  FileTextIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  InfoIcon,
  LeafIcon,
  PencilLineIcon,
  ReplaceIcon,
  SearchIcon,
  TriangleAlertIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";

import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  createTooltipHandle,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  type TooltipHandle,
} from "@/components/ui/tooltip";
import {
  VirtualList,
  VirtualListContent,
  VirtualListItem,
  VirtualListItems,
  type VirtualItem,
  type VirtualListHandle,
} from "@/components/ui/virtual-list";
import { useLocalization } from "@/lib/i18n";
import { hasNoShortcutModifier } from "@/lib/input";
import { getRelativePath, isSameOrParentPath, isSamePath, type PathMap } from "@/lib/path";
import { cn } from "@/lib/utils";

import type { FolderContextState } from "../services/folderContext";
import { useArticleNavigatorStore } from "../stores/articleNavigator";
import {
  buildArticleNavigatorRows,
  filterArticleTreeByArticleName,
  filterArticleTreeToArticles,
  getArticleAncestorDirectoryPaths,
  getArticleDirectoryPaths,
  getArticleNavigatorRowIndexes,
  type ArticleNavigatorDirectoryRow,
  type ArticleNavigatorDraft,
  type ArticleNavigatorEntryKind,
  type ArticleNavigatorFileRow,
  type ArticleNavigatorRow,
  type ArticleNavigatorUnsupportedFileRow,
} from "../utils/articleNavigatorRows";
import {
  ARTICLE_NAVIGATOR_TYPEAHEAD_RESET_MS,
  getArticleNavigatorFocusedIndex,
  getArticleNavigatorTraversalAction,
  getArticleNavigatorTypeaheadIndex,
  isArticleNavigatorTraversalKey,
  isArticleNavigatorTypeaheadKey,
} from "../utils/articleNavigatorTraversal";
import { getFileIconKind, type FileIconStyle } from "../utils/fileIcons";
import { EmptyFolderArt, NoMatchesArt, NoVisibleEntriesArt } from "./article-navigator-art";
import { FileEntryIcon, FolderEntryIcon } from "./entry-icons";

const PATH_SIGNATURE_SEPARATOR = "\u0000";
const ARTICLE_NAVIGATOR_ROW_HEIGHT = 32;
const ROW_PATH_ATTRIBUTE = "data-navigator-path";
const ROW_MENU_KEYBOARD_OFFSET_X = 16;

export type { ArticleNavigatorEntryKind } from "../utils/articleNavigatorRows";

export type ArticleNavigatorEntryActionResult =
  | { outcome: "applied"; path: string }
  | { outcome: "cancelled" }
  | { outcome: "failed" };

export interface ArticleNavigatorEntryActions {
  copyPath: (path: string) => void;
  createEntry: (
    parentPath: string,
    entryKind: ArticleNavigatorEntryKind,
    name: string,
  ) => Promise<ArticleNavigatorEntryActionResult>;
  deleteEntry: (path: string, entryKind: ArticleNavigatorEntryKind) => void;
  renameEntry: (path: string, name: string) => Promise<ArticleNavigatorEntryActionResult>;
  revealEntry: (path: string) => void;
  searchFolder: (path: string, mode: "find" | "replace") => void;
}

interface ArticleNavigatorProps {
  folderSelector?: ReactNode;
  fileBookmarkItem?: (path: string) => ReactNode;
  actions?: ArticleNavigatorEntryActions;
  activeArticlePath: string | null;
  fileIconStyle?: FileIconStyle;
  folderContext: FolderContextState;
  /** Double-clicking an article asks for it to stay open rather than be previewed. */
  onKeepArticle?: (path: string) => void;
  onOpenArticle: (path: string) => void;
  /** Lists the files Leafdown cannot open, and the directories holding only them, as well. */
  showAllFiles?: boolean;
  unsavedArticlePaths?: readonly string[];
}

type ArticleNavigatorMenuTarget =
  | { kind: "root"; path: string }
  | { kind: ArticleNavigatorEntryKind; parentPath: string; path: string }
  | { kind: "unsupportedFile"; parentPath: string; path: string };

type ArticleNavigatorEdit =
  | (ArticleNavigatorDraft & { kind: "create"; originPath: string | null })
  | { kind: "rename"; entryKind: ArticleNavigatorEntryKind; name: string; path: string };

export function ArticleNavigator({
  folderSelector,
  fileBookmarkItem,
  actions,
  activeArticlePath,
  fileIconStyle = "neutral",
  folderContext,
  onKeepArticle,
  onOpenArticle,
  showAllFiles = false,
  unsavedArticlePaths,
}: ArticleNavigatorProps) {
  const { t } = useLocalization();
  const expandedDirectoryPaths = useArticleNavigatorStore((state) => state.expandedDirectoryPaths);
  const expandDirectories = useArticleNavigatorStore((state) => state.expandDirectories);
  const requestFocus = useArticleNavigatorStore((state) => state.requestFocus);
  const toggleDirectory = useArticleNavigatorStore((state) => state.toggleDirectory);
  const [filterQuery, setFilterQuery] = useState("");
  const [menuTarget, setMenuTarget] = useState<ArticleNavigatorMenuTarget>({
    kind: "root",
    path: folderContext.path,
  });
  const [edit, setEdit] = useState<ArticleNavigatorEdit | null>(null);
  const menuCloseFocusRef = useRef<"editor" | "search" | "target" | null>(null);
  const rowsHostRef = useRef<HTMLDivElement>(null);
  const isFiltering = filterQuery.trim().length > 0;
  const listedTree = showAllFiles
    ? folderContext.tree
    : filterArticleTreeToArticles(folderContext.tree);
  const filteredTree = filterArticleTreeByArticleName(listedTree, filterQuery);
  const expandedPaths = isFiltering
    ? getArticleDirectoryPaths(filteredTree)
    : expandedDirectoryPaths;
  const activeFileAncestorDirectoryPaths = activeArticlePath
    ? getArticleAncestorDirectoryPaths(folderContext.tree, activeArticlePath)
    : null;
  const activeFileAncestorDirectoryPathSignature =
    activeFileAncestorDirectoryPaths?.join(PATH_SIGNATURE_SEPARATOR) ?? "";
  const activeDocumentIsDetached = activeArticlePath
    ? !isSameOrParentPath(folderContext.path, activeArticlePath)
    : false;
  const scanWarningCount = folderContext.warnings.length;
  const emptyFolderMessage = t(
    scanWarningCount > 0 ? "articleNavigator.emptyWithWarnings" : "articleNavigator.empty",
  );
  const rows = buildArticleNavigatorRows({
    activeArticlePath,
    draft: edit?.kind === "create" ? edit : null,
    expandedDirectoryPaths: expandedPaths,
    tree: filteredTree,
    unsavedArticlePaths,
  });
  const hasRows = rows.length > 0;
  const menuTargetLabelKind = menuTarget.kind === "unsupportedFile" ? "file" : menuTarget.kind;
  const renamingPath = edit?.kind === "rename" ? edit.path : null;
  const isEditing =
    edit !== null &&
    (renamingPath === null || rows.some((row) => isSamePath(row.path, renamingPath)));

  useEffect(() => {
    if (!activeFileAncestorDirectoryPathSignature) {
      return;
    }

    expandDirectories(activeFileAncestorDirectoryPathSignature.split(PATH_SIGNATURE_SEPARATOR));
  }, [activeFileAncestorDirectoryPathSignature, expandDirectories]);

  const handleOpenArticle = (path: string) => {
    if (activeArticlePath && isSamePath(path, activeArticlePath)) {
      return;
    }

    onOpenArticle(path);
  };

  const handleContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    const rowPath =
      event.target instanceof Element
        ? event.target.closest(`[${ROW_PATH_ATTRIBUTE}]`)?.getAttribute(ROW_PATH_ATTRIBUTE)
        : null;
    const row = rowPath ? rows.find((candidate) => candidate.path === rowPath) : undefined;

    if (!row || row.kind === "draft") {
      setMenuTarget({ kind: "root", path: folderContext.path });
      return;
    }

    const parentRow = row.parentIndex === null ? null : rows[row.parentIndex];

    setMenuTarget({
      kind: row.kind,
      parentPath: parentRow?.path ?? folderContext.path,
      path: row.path,
    });
  };

  const startCreate = (entryKind: ArticleNavigatorEntryKind) => {
    const parentPath =
      menuTarget.kind === "file" || menuTarget.kind === "unsupportedFile"
        ? menuTarget.parentPath
        : menuTarget.path;

    if (!isSamePath(parentPath, folderContext.path)) {
      expandDirectories([parentPath]);
    }

    menuCloseFocusRef.current = "editor";
    setFilterQuery("");
    setEdit({
      entryKind,
      kind: "create",
      originPath: menuTarget.kind === "root" ? null : menuTarget.path,
      parentPath,
    });
  };

  const startRename = () => {
    if (menuTarget.kind === "root" || menuTarget.kind === "unsupportedFile") {
      return;
    }

    const row = rows.find((candidate) => candidate.path === menuTarget.path);

    menuCloseFocusRef.current = "editor";
    setEdit({
      entryKind: menuTarget.kind,
      kind: "rename",
      name: row?.name ?? "",
      path: menuTarget.path,
    });
  };

  const commitEdit = (name: string): Promise<ArticleNavigatorEntryActionResult> => {
    if (!actions || !edit) {
      return Promise.resolve({ outcome: "cancelled" });
    }

    return edit.kind === "create"
      ? actions.createEntry(edit.parentPath, edit.entryKind, name)
      : actions.renameEntry(edit.path, name);
  };

  const finishEdit = (result: ArticleNavigatorEntryActionResult) => {
    const finishedEdit = edit;

    setEdit(null);

    if (result.outcome === "applied") {
      requestFocus(result.path);
      return;
    }

    const originPath =
      finishedEdit?.kind === "rename" ? finishedEdit.path : finishedEdit?.originPath;

    if (originPath) {
      requestFocus(originPath);
    }
  };

  const copyRelativePath = (path: string) => {
    const relativePath = getRelativePath(folderContext.path, path) ?? path;

    actions?.copyPath(
      folderContext.path.includes("\\") ? relativePath.replaceAll("/", "\\") : relativePath,
    );
  };

  // Focus returns to the row the menu was opened on, or stays with the name editor it opened.
  // This is answered once per opening; a later answer would pull focus away from a row an
  // action focused after the menu closed.
  const getMenuFinalFocus = () => {
    const closeFocus = menuCloseFocusRef.current;

    menuCloseFocusRef.current = null;

    if (closeFocus !== "target") {
      return false;
    }

    const rowElements = rowsHostRef.current?.querySelectorAll<HTMLElement>(
      `[${ROW_PATH_ATTRIBUTE}]`,
    );
    const targetRow = [...(rowElements ?? [])].find(
      (element) => element.getAttribute(ROW_PATH_ATTRIBUTE) === menuTarget.path,
    );

    return (
      targetRow ??
      rowsHostRef.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]') ??
      true
    );
  };

  const rowsContent = (
    <>
      {activeDocumentIsDetached && <DetachedDocumentNotice />}
      {scanWarningCount > 0 && <FolderScanWarningNotice warningCount={scanWarningCount} />}
      {folderContext.isEmpty &&
        (hasRows ? (
          <NavigatorNotice icon={LeafIcon}>{emptyFolderMessage}</NavigatorNotice>
        ) : (
          <NavigatorEmptyState art={<EmptyFolderArt />}>{emptyFolderMessage}</NavigatorEmptyState>
        ))}
      {hasRows && (
        <ArticleNavigatorRows
          edit={isEditing ? edit : null}
          fileIconStyle={fileIconStyle}
          onCancelEdit={() => finishEdit({ outcome: "cancelled" })}
          onCommitEdit={commitEdit}
          onFinishEdit={finishEdit}
          onKeepArticle={onKeepArticle}
          onOpenArticle={handleOpenArticle}
          onToggleDirectory={toggleDirectory}
          rows={rows}
        />
      )}
      {!folderContext.isEmpty && !hasRows && (
        <NavigatorEmptyState art={isFiltering ? <NoMatchesArt /> : <NoVisibleEntriesArt />}>
          {t(isFiltering ? "articleNavigator.noMatches" : "articleNavigator.noVisibleEntries")}
        </NavigatorEmptyState>
      )}
    </>
  );

  return (
    <Card size="sm" className="min-h-0 min-w-0 flex-1">
      <CardHeader className="shrink-0">
        <CardTitle className="flex min-w-0 items-center gap-2">
          {folderSelector ?? (
            <Tooltip>
              <TooltipTrigger render={<span className="min-w-0 flex-1 truncate" />}>
                {folderContext.tree.name || folderContext.path}
              </TooltipTrigger>
              <TooltipContent side="bottom">{folderContext.path}</TooltipContent>
            </Tooltip>
          )}
        </CardTitle>
      </CardHeader>

      <CardContent className="min-h-0 flex-1 gap-2">
        {!folderContext.isEmpty && (
          <InputGroup className="h-7 border-transparent bg-muted/50 shadow-none dark:bg-muted/50">
            <InputGroupInput
              aria-label={t("articleNavigator.filter.label")}
              className="text-[0.8125rem]/5 md:text-[0.8125rem]/5"
              onChange={(event) => setFilterQuery(event.target.value)}
              placeholder={t("articleNavigator.filter.placeholder")}
              type="text"
              value={filterQuery}
            />
            <InputGroupAddon align="inline-start">
              <SearchIcon className="size-4" />
            </InputGroupAddon>
            {filterQuery && (
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  aria-label={t("articleNavigator.filter.clear")}
                  onClick={() => setFilterQuery("")}
                  size="icon-xs"
                >
                  <XIcon data-icon="inline-end" />
                </InputGroupButton>
              </InputGroupAddon>
            )}
          </InputGroup>
        )}
        {actions ? (
          <ContextMenu
            disabled={isEditing}
            onOpenChange={(open) => {
              if (open) {
                menuCloseFocusRef.current = "target";
              }
            }}
          >
            <ContextMenuTrigger
              className="flex min-h-0 flex-1 flex-col select-auto"
              onContextMenu={handleContextMenu}
              ref={rowsHostRef}
            >
              {rowsContent}
            </ContextMenuTrigger>
            <ContextMenuContent
              aria-label={t("articleNavigator.menu.label", { kind: menuTargetLabelKind })}
              className="min-w-56"
              finalFocus={getMenuFinalFocus}
            >
              {menuTarget.kind === "file" && (
                <>
                  <ContextMenuGroup>
                    <ContextMenuItem onClick={() => handleOpenArticle(menuTarget.path)}>
                      <FileTextIcon />
                      {t("articleNavigator.menu.open")}
                    </ContextMenuItem>
                    {fileBookmarkItem?.(menuTarget.path)}
                  </ContextMenuGroup>
                  <ContextMenuSeparator />
                </>
              )}
              <ContextMenuGroup>
                <ContextMenuItem onClick={() => startCreate("file")}>
                  <FilePlusIcon />
                  {t("articleNavigator.menu.newFile")}
                </ContextMenuItem>
                <ContextMenuItem onClick={() => startCreate("directory")}>
                  <FolderPlusIcon />
                  {t("articleNavigator.menu.newFolder")}
                </ContextMenuItem>
              </ContextMenuGroup>
              {(menuTarget.kind === "file" || menuTarget.kind === "directory") && (
                <>
                  <ContextMenuSeparator />
                  <ContextMenuGroup>
                    <ContextMenuItem onClick={startRename}>
                      <PencilLineIcon />
                      {t("articleNavigator.menu.rename")}
                    </ContextMenuItem>
                  </ContextMenuGroup>
                </>
              )}
              {menuTarget.kind === "directory" && (
                <>
                  <ContextMenuSeparator />
                  <ContextMenuGroup>
                    <ContextMenuItem
                      onClick={() => {
                        menuCloseFocusRef.current = "search";
                        actions.searchFolder(menuTarget.path, "find");
                      }}
                    >
                      <SearchIcon />
                      {t("articleNavigator.menu.findInFolder")}
                    </ContextMenuItem>
                    <ContextMenuItem
                      onClick={() => {
                        menuCloseFocusRef.current = "search";
                        actions.searchFolder(menuTarget.path, "replace");
                      }}
                    >
                      <ReplaceIcon />
                      {t("articleNavigator.menu.replaceInFolder")}
                    </ContextMenuItem>
                  </ContextMenuGroup>
                </>
              )}
              <ContextMenuSeparator />
              <ContextMenuGroup>
                <ContextMenuItem onClick={() => actions.revealEntry(menuTarget.path)}>
                  <FolderOpenIcon />
                  {t("articleNavigator.menu.openLocation", { kind: menuTargetLabelKind })}
                </ContextMenuItem>
                <ContextMenuItem onClick={() => actions.copyPath(menuTarget.path)}>
                  <CopyIcon />
                  {t("articleNavigator.menu.copyPath")}
                </ContextMenuItem>
                <ContextMenuItem onClick={() => copyRelativePath(menuTarget.path)}>
                  <CopyIcon />
                  {t("articleNavigator.menu.copyRelativePath")}
                </ContextMenuItem>
              </ContextMenuGroup>
              {(menuTarget.kind === "file" || menuTarget.kind === "directory") && (
                <>
                  <ContextMenuSeparator />
                  <ContextMenuGroup>
                    <ContextMenuItem
                      variant="destructive"
                      onClick={() => actions.deleteEntry(menuTarget.path, menuTarget.kind)}
                    >
                      <Trash2Icon />
                      {t("articleNavigator.menu.delete")}
                    </ContextMenuItem>
                  </ContextMenuGroup>
                </>
              )}
            </ContextMenuContent>
          </ContextMenu>
        ) : (
          rowsContent
        )}
      </CardContent>
    </Card>
  );
}

function NavigatorEmptyState({ art, children }: { art: ReactNode; children: ReactNode }) {
  return (
    <div className="sidebar-empty-state">
      {art}
      <p>{children}</p>
    </div>
  );
}

function DetachedDocumentNotice() {
  const { t } = useLocalization();

  return (
    <NavigatorNotice icon={InfoIcon}>{t("articleNavigator.detachedDocument")}</NavigatorNotice>
  );
}

interface FolderScanWarningNoticeProps {
  warningCount: number;
}

function FolderScanWarningNotice({ warningCount }: FolderScanWarningNoticeProps) {
  const { t } = useLocalization();

  return (
    <NavigatorNotice icon={TriangleAlertIcon} tone="warning">
      {t("articleNavigator.scanWarnings", { count: warningCount })}
    </NavigatorNotice>
  );
}

interface NavigatorNoticeProps {
  children: ReactNode;
  icon: LucideIcon;
  tone?: "info" | "warning";
}

function NavigatorNotice({ children, icon: Icon, tone = "info" }: NavigatorNoticeProps) {
  return (
    <div className="mx-1 flex shrink-0 gap-2 rounded-md bg-muted/60 px-2 py-1.5 text-[0.8125rem]/5 text-muted-foreground">
      <span
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded-md",
          tone === "warning" ? "bg-foreground/10 text-foreground" : "bg-art-tint text-primary",
        )}
      >
        <Icon className="size-3.5" />
      </span>
      <span>{children}</span>
    </div>
  );
}

interface ArticleNavigatorRowsProps {
  edit: ArticleNavigatorEdit | null;
  fileIconStyle: FileIconStyle;
  onCancelEdit: () => void;
  onCommitEdit: (name: string) => Promise<ArticleNavigatorEntryActionResult>;
  onFinishEdit: (result: ArticleNavigatorEntryActionResult) => void;
  onKeepArticle?: (path: string) => void;
  onOpenArticle: (path: string) => void;
  onToggleDirectory: (path: string) => void;
  rows: ArticleNavigatorRow[];
}

interface ArticleNavigatorFocus {
  path: string | null;
  requestId: number;
}

function ArticleNavigatorRows({
  edit,
  fileIconStyle,
  onCancelEdit,
  onCommitEdit,
  onFinishEdit,
  onKeepArticle,
  onOpenArticle,
  onToggleDirectory,
  rows,
}: ArticleNavigatorRowsProps) {
  const { t } = useLocalization();
  const [rowTooltip] = useState(() => createTooltipHandle<string>());
  const virtualListRef = useRef<VirtualListHandle>(null);
  const revealPath = useArticleNavigatorStore((state) => state.revealPath);
  const revealRequestId = useArticleNavigatorStore((state) => state.revealRequestId);
  const focusRequestPath = useArticleNavigatorStore((state) => state.focusPath);
  const focusRequestId = useArticleNavigatorStore((state) => state.focusRequestId);
  const [focus, setFocus] = useState<ArticleNavigatorFocus>({ path: null, requestId: 0 });
  const rowElementsRef = useRef(new Map<string, HTMLLIElement>());
  const hasRowFocusRef = useRef(false);
  const typeaheadRef = useRef({ buffer: "", lastKeyAtMs: 0 });
  // React Compiler leaves this unmemoized, which would rebuild it, at one path key per row, on
  // every focus change.
  const rowIndexes = useMemo(() => getArticleNavigatorRowIndexes(rows), [rows]);
  const focusedIndex = getArticleNavigatorFocusedIndex({
    focusedPath: focus.path,
    rowIndexes,
    rows,
  });
  const focusedRowPath = rows[focusedIndex]?.path;
  const handledRevealRequestIdRef = useRef(0);
  const handledFocusRequestIdRef = useRef(0);
  const revealRowIndex = getRowIndex(rowIndexes, revealPath);
  const revealRowPath = revealRowIndex < 0 ? null : rows[revealRowIndex].path;
  const focusRequestRowIndex = getRowIndex(rowIndexes, focusRequestPath);
  const editRowIndex = rows.findIndex((row) =>
    edit?.kind === "rename" ? isSamePath(row.path, edit.path) : row.kind === "draft",
  );

  // A requested row may sit outside the rendered window, so it is pinned first and
  // focused once that render commits.
  useEffect(() => {
    if (focus.requestId === 0 || focus.path === null) {
      return;
    }

    const rowElement = rowElementsRef.current.get(focus.path);

    // Focus that arrives from a row's name editor bubbles here too, and must stay in the editor.
    if (rowElement && !rowElement.contains(document.activeElement)) {
      rowElement.focus();
    }
  }, [focus]);

  // The revealed row is pinned, so it is mounted by the time this reaches for it.
  useEffect(() => {
    // Expanding a directory renumbers the revealed row and re-runs this, which
    // must not pull focus back a second time.
    if (revealRequestId === handledRevealRequestIdRef.current || revealRowPath === null) {
      return;
    }

    handledRevealRequestIdRef.current = revealRequestId;
    virtualListRef.current?.scrollToIndex(revealRowIndex, { align: "center" });
    rowElementsRef.current.get(revealRowPath)?.focus();
  }, [revealRequestId, revealRowIndex, revealRowPath]);

  // A created or renamed entry only appears once the folder refresh lands, so the request
  // waits for its row.
  useEffect(() => {
    if (focusRequestId === handledFocusRequestIdRef.current || focusRequestRowIndex < 0) {
      return;
    }

    const path = rows[focusRequestRowIndex].path;

    handledFocusRequestIdRef.current = focusRequestId;
    virtualListRef.current?.scrollToIndex(focusRequestRowIndex, { align: "auto" });
    // A mounted row takes focus now: the name editor that just closed left focus on the body,
    // and the fallback below would otherwise hand the tab stop to another row first.
    rowElementsRef.current.get(path)?.focus();
    setFocus((currentFocus) => ({ path, requestId: currentFocus.requestId + 1 }));
  }, [focusRequestId, focusRequestRowIndex, rows]);

  useEffect(() => {
    if (
      focusedRowPath === undefined ||
      !hasRowFocusRef.current ||
      document.activeElement !== document.body
    ) {
      return;
    }

    rowElementsRef.current.get(focusedRowPath)?.focus();
  }, [focusedRowPath]);

  const focusRow = (index: number) => {
    const path = rows[index]?.path;

    if (path === undefined) {
      return;
    }

    setFocus((currentFocus) => ({ path, requestId: currentFocus.requestId + 1 }));
  };

  const activateRow = (index: number) => {
    const row = rows[index];

    if (!row || index === editRowIndex) {
      return;
    }

    if (row.kind === "directory") {
      onToggleDirectory(row.path);
    } else if (row.kind === "file") {
      onOpenArticle(row.path);
    }
  };

  // Nothing reads the buffer between keystrokes, so it expires by elapsed time
  // rather than on a timer.
  const readTypeaheadBuffer = () =>
    Date.now() - typeaheadRef.current.lastKeyAtMs > ARTICLE_NAVIGATOR_TYPEAHEAD_RESET_MS
      ? ""
      : typeaheadRef.current.buffer;

  const searchByTypeahead = (character: string) => {
    const typeaheadBuffer = readTypeaheadBuffer() + character;
    typeaheadRef.current = { buffer: typeaheadBuffer, lastKeyAtMs: Date.now() };

    const matchIndex = getArticleNavigatorTypeaheadIndex({ focusedIndex, rows, typeaheadBuffer });

    if (matchIndex !== null) {
      focusRow(matchIndex);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (isContextMenuKey(event)) {
      // Also suppresses the native contextmenu event the key would produce, which would open
      // the menu a second time at the pointer's position.
      event.preventDefault();
      openRowContextMenu(
        event.target instanceof Element
          ? (event.target.closest<HTMLElement>('[role="treeitem"]') ?? undefined)
          : undefined,
      );

      return;
    }

    if (!hasNoShortcutModifier(event.nativeEvent)) {
      return;
    }

    if (isArticleNavigatorTypeaheadKey(event.key, readTypeaheadBuffer())) {
      event.preventDefault();
      searchByTypeahead(event.key);

      return;
    }

    if (!isArticleNavigatorTraversalKey(event.key)) {
      return;
    }

    event.preventDefault();

    const action = getArticleNavigatorTraversalAction({ focusedIndex, key: event.key, rows });

    switch (action?.type) {
      case "activateRow":
        activateRow(action.index);
        break;
      case "focusRow":
        focusRow(action.index);
        break;
      case "toggleDirectory":
        onToggleDirectory(action.path);
        break;
    }
  };

  return (
    <>
      <VirtualList
        className="min-h-0 flex-1"
        estimateHeight={ARTICLE_NAVIGATOR_ROW_HEIGHT}
        getItemKey={(row) => row.path}
        items={rows}
        pinnedIndexes={[focusedIndex, revealRowIndex, editRowIndex]}
        virtualListRef={virtualListRef}
      >
        <VirtualListContent
          aria-label={t("articleNavigator.tree.label")}
          className="mx-1"
          onBlur={() => {
            hasRowFocusRef.current = false;
          }}
          onKeyDown={handleKeyDown}
          role="tree"
        >
          <VirtualListItems<ArticleNavigatorRow>>
            {(row, virtualRow, index) => (
              <ArticleNavigatorTreeItem
                key={row.path}
                fileIconStyle={fileIconStyle}
                isTabStop={index === focusedIndex}
                nameEditor={
                  index === editRowIndex && edit ? (
                    <EntryNameEditor
                      entryKind={edit.entryKind}
                      initialName={edit.kind === "rename" ? edit.name : ""}
                      onCancel={onCancelEdit}
                      onCommit={onCommitEdit}
                      onFinish={onFinishEdit}
                    />
                  ) : null
                }
                onActivate={() => activateRow(index)}
                onKeep={
                  row.kind === "file" && onKeepArticle && index !== editRowIndex
                    ? () => onKeepArticle(row.path)
                    : undefined
                }
                onFocus={() => {
                  hasRowFocusRef.current = true;
                  setFocus((currentFocus) => ({ ...currentFocus, path: row.path }));
                }}
                registerElement={(element) =>
                  registerRowElement(rowElementsRef.current, row, element)
                }
                row={row}
                tooltip={rowTooltip}
                virtualRow={virtualRow}
              />
            )}
          </VirtualListItems>
        </VirtualListContent>
      </VirtualList>
      <Tooltip handle={rowTooltip}>
        {({ payload }) => (
          <TooltipContent className="whitespace-pre-line" side="right">
            {payload}
          </TooltipContent>
        )}
      </Tooltip>
    </>
  );
}

const getRowIndex = (rowIndexes: PathMap<number>, path: string | null) =>
  path === null ? -1 : (rowIndexes.get(path) ?? -1);

const isContextMenuKey = (event: KeyboardEvent) =>
  event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);

// The context menu opens from a contextmenu event, so the keyboard route raises one on the row
// with coordinates that place the menu just below it.
const openRowContextMenu = (rowElement: HTMLElement | undefined) => {
  if (!rowElement) {
    return;
  }

  const { bottom, left } = rowElement.getBoundingClientRect();

  rowElement.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      button: 2,
      cancelable: true,
      clientX: left + ROW_MENU_KEYBOARD_OFFSET_X,
      clientY: bottom,
    }),
  );
};

const registerRowElement = (
  rowElements: Map<string, HTMLLIElement>,
  row: ArticleNavigatorRow,
  element: HTMLLIElement | null,
) => {
  if (element) {
    rowElements.set(row.path, element);
  } else {
    rowElements.delete(row.path);
  }
};

interface ArticleNavigatorTreeItemProps {
  fileIconStyle: FileIconStyle;
  isTabStop: boolean;
  nameEditor: ReactNode;
  onActivate: () => void;
  onFocus: () => void;
  onKeep?: () => void;
  registerElement: (element: HTMLLIElement | null) => void;
  row: ArticleNavigatorRow;
  tooltip: TooltipHandle<string>;
  virtualRow: VirtualItem;
}

function ArticleNavigatorTreeItem({
  fileIconStyle,
  isTabStop,
  nameEditor,
  onActivate,
  onFocus,
  onKeep,
  registerElement,
  row,
  tooltip,
  virtualRow,
}: ArticleNavigatorTreeItemProps) {
  const { t } = useLocalization();
  const isUnsupportedFile = row.kind === "unsupportedFile";
  const isFileRow =
    row.kind === "file" || isUnsupportedFile || (row.kind === "draft" && row.entryKind === "file");
  const unsupportedFileDescription = isUnsupportedFile
    ? t("articleNavigator.unsupportedFile.description")
    : undefined;

  return (
    <TooltipTrigger
      disabled={row.kind === "draft" || nameEditor !== null}
      handle={tooltip}
      payload={
        row.kind === "draft"
          ? undefined
          : [row.name, unsupportedFileDescription].filter(Boolean).join("\n")
      }
      whenCutShort={!isUnsupportedFile}
      render={
        <VirtualListItem
          aria-description={
            row.kind === "file" && row.isDirty
              ? t("articleNavigator.unsavedChanges")
              : unsupportedFileDescription
          }
          aria-expanded={row.kind === "directory" && row.hasChildren ? row.isExpanded : undefined}
          aria-label={
            row.kind === "draft"
              ? t("articleNavigator.draftRow.label", { entryKind: row.entryKind })
              : undefined
          }
          aria-level={row.depth + 1}
          aria-posinset={row.posInSet}
          aria-selected={row.kind === "file" && row.isActive}
          aria-setsize={row.setSize}
          className={cn(
            buttonVariants({ variant: "ghost" }),
            "active-item-marker h-8 w-full justify-start gap-1 rounded-md pr-2 text-[0.8125rem]/5 font-normal [--active-item-font-weight:var(--font-weight-normal)] hover:bg-muted/70 aria-expanded:bg-transparent aria-expanded:text-inherit dark:aria-expanded:bg-transparent",
            isUnsupportedFile && "text-muted-foreground hover:text-muted-foreground",
          )}
          data-active={row.kind === "file" ? row.isActive : undefined}
          data-navigator-path={row.kind === "draft" ? undefined : row.path}
          onClick={nameEditor ? undefined : onActivate}
          onDoubleClick={nameEditor ? undefined : onKeep}
          onFocus={onFocus}
          ref={registerElement}
          role="treeitem"
          style={{ paddingLeft: `${row.depth * 16 + (isFileRow ? 25 : 6)}px` }}
          tabIndex={isTabStop ? 0 : -1}
          virtualRow={virtualRow}
        />
      }
    >
      {row.kind === "directory" ? (
        <DirectoryRowContent fileIconStyle={fileIconStyle} nameEditor={nameEditor} row={row} />
      ) : row.kind === "draft" ? (
        <DraftRowContent
          entryKind={row.entryKind}
          fileIconStyle={fileIconStyle}
          nameEditor={nameEditor}
        />
      ) : (
        <FileRowContent fileIconStyle={fileIconStyle} nameEditor={nameEditor} row={row} />
      )}
    </TooltipTrigger>
  );
}

function DirectoryRowContent({
  fileIconStyle,
  nameEditor,
  row,
}: {
  fileIconStyle: FileIconStyle;
  nameEditor: ReactNode;
  row: ArticleNavigatorDirectoryRow;
}) {
  const DisclosureIcon = row.isExpanded ? ChevronDownIcon : ChevronRightIcon;

  return (
    <>
      {row.hasChildren ? (
        <DisclosureIcon className="size-3.5 text-muted-foreground" />
      ) : (
        <span className="size-3.5 shrink-0" />
      )}
      <FolderEntryIcon appearance={fileIconStyle} open={row.isExpanded} />
      {nameEditor ?? <span className="min-w-0 truncate">{row.name}</span>}
    </>
  );
}

function FileRowContent({
  fileIconStyle,
  nameEditor,
  row,
}: {
  fileIconStyle: FileIconStyle;
  nameEditor: ReactNode;
  row: ArticleNavigatorFileRow | ArticleNavigatorUnsupportedFileRow;
}) {
  return (
    <>
      <FileEntryIcon
        appearance={fileIconStyle}
        kind={row.kind === "file" ? "article" : getFileIconKind(row.name)}
      />
      {nameEditor ?? <span className="min-w-0 truncate">{row.name}</span>}
      {row.kind === "file" && nameEditor === null && (
        <span aria-hidden className="ml-auto grid w-4 shrink-0 place-items-center">
          {row.isDirty && <span className="size-2 rounded-full bg-muted-foreground" />}
        </span>
      )}
    </>
  );
}

function DraftRowContent({
  entryKind,
  fileIconStyle,
  nameEditor,
}: {
  entryKind: ArticleNavigatorEntryKind;
  fileIconStyle: FileIconStyle;
  nameEditor: ReactNode;
}) {
  return (
    <>
      {entryKind === "directory" && <span className="size-3.5 shrink-0" />}
      {entryKind === "file" ? (
        <FileEntryIcon appearance={fileIconStyle} kind="article" />
      ) : (
        <FolderEntryIcon appearance={fileIconStyle} />
      )}
      {nameEditor}
    </>
  );
}

interface EntryNameEditorProps {
  entryKind: ArticleNavigatorEntryKind;
  initialName: string;
  onCancel: () => void;
  onCommit: (name: string) => Promise<ArticleNavigatorEntryActionResult>;
  onFinish: (result: ArticleNavigatorEntryActionResult) => void;
}

function EntryNameEditor({
  entryKind,
  initialName,
  onCancel,
  onCommit,
  onFinish,
}: EntryNameEditorProps) {
  const { t } = useLocalization();
  const [name, setName] = useState(initialName);
  const [isPending, setIsPending] = useState(false);
  const isSettledRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = inputRef.current;

    if (!input) {
      return;
    }

    const extensionIndex = entryKind === "file" ? initialName.lastIndexOf(".") : -1;

    input.focus();
    input.setSelectionRange(0, extensionIndex > 0 ? extensionIndex : initialName.length);
  }, [entryKind, initialName]);

  const settle = (result: ArticleNavigatorEntryActionResult) => {
    isSettledRef.current = true;
    onFinish(result);
  };

  const commit = async (source: "blur" | "enter") => {
    if (isPending || isSettledRef.current) {
      return;
    }

    const trimmedName = name.trim();

    if (!trimmedName || trimmedName === initialName) {
      isSettledRef.current = true;
      onCancel();
      return;
    }

    setIsPending(true);

    const result = await onCommit(trimmedName);

    if (result.outcome === "failed" && source === "enter") {
      setIsPending(false);
      inputRef.current?.focus();
      return;
    }

    settle(result);
  };

  return (
    <Input
      aria-label={t("articleNavigator.nameEditor.label", { entryKind })}
      className="h-7 flex-1 px-1.5 text-[0.8125rem]/5 md:text-[0.8125rem]/5"
      onBlur={() => {
        // Switching to another window blurs the field too, but the edit is still in progress
        // and resumes when the window returns.
        if (document.hasFocus()) {
          void commit("blur");
        }
      }}
      onChange={(event) => setName(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();

        if (event.key === "Enter") {
          event.preventDefault();
          void commit("enter");
        } else if (event.key === "Escape") {
          event.preventDefault();

          if (!isPending && !isSettledRef.current) {
            isSettledRef.current = true;
            onCancel();
          }
        }
      }}
      readOnly={isPending}
      ref={inputRef}
      spellCheck={false}
      type="text"
      value={name}
    />
  );
}
