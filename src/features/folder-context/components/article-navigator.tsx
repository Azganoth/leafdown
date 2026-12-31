import type { BaseUIEvent } from "@base-ui/react/types";
import type { LucideIcon } from "lucide-react";
import {
  CheckCheckIcon,
  FlipHorizontalIcon,
  ListChecksIcon,
  SquareIcon,
  SquareCheckIcon,
  SquareDashedIcon,
  BanIcon,
  LinkIcon,
  ChevronRightIcon,
  ClipboardPasteIcon,
  ScissorsIcon,
  CopyIcon,
  CopyPlusIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  FilePlusIcon,
  PanelTopOpenIcon,
  FileTextIcon,
  FolderInputIcon,
  FoldersIcon,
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
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type SyntheticEvent,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";

import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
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
import {
  documentProvider,
  supportsNativeFiles,
  type CopyDestination,
  type DuplicateControl,
  type DuplicateProgress,
} from "@/features/storage";
import { isContextMenuKey, openContextMenuAtElement } from "@/lib/contextMenu";
import { formatFileSize } from "@/lib/formatFileSize";
import { useLocalization } from "@/lib/i18n";
import {
  hasNoShortcutModifier,
  isPrimaryModifierEvent,
  hasNonPrimaryModifierEvent,
} from "@/lib/input";
import {
  getPathParts,
  getRelativePath,
  isSameOrParentPath,
  isSamePath,
  PathMap,
  PathSet,
  rebasePath,
} from "@/lib/path";
import { createNamePattern } from "@/lib/searchPattern";
import { cn } from "@/lib/utils";

import { useNavigatorClipboard } from "../hooks/useNavigatorClipboard";
import { useNavigatorDrag, type PrepareLinkDrop } from "../hooks/useNavigatorDrag";
import type { FolderContextState } from "../services/folderContext";
import { useArticleNavigatorStore } from "../stores/articleNavigator";
import {
  buildArticleNavigatorRows,
  filterArticleTreeByArticleName,
  filterArticleTreeToArticles,
  getArticleAncestorDirectoryPaths,
  getArticleDirectoryPaths,
  getArticleFileCount,
  getArticleNavigatorRowIndexes,
  type ArticleNavigatorDirectoryRow,
  type ArticleNavigatorDraft,
  type ArticleNavigatorEntryKind,
  type ArticleNavigatorFileRow,
  type ArticleNavigatorRow,
  type ArticleNavigatorUnsupportedFileRow,
} from "../utils/articleNavigatorRows";
import {
  getEntryTargets,
  rangeSelection,
  singleSelection,
  toggleSelection,
  filterSelection,
  type NavigatorEntry,
  type NavigatorSelection,
} from "../utils/articleNavigatorSelection";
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
import {
  CopyDestinationDialog,
  CopyConflictDialog,
  type ConflictPrompt,
} from "./copy-destination-dialog";
import { FileEntryIcon, FolderEntryIcon } from "./entry-icons";
import { NavigatorCopyMenu, type NavigatorCopyActions } from "./navigator-copy-menu";

const PATH_SIGNATURE_SEPARATOR = "\u0000";
const ARTICLE_NAVIGATOR_ROW_HEIGHT = 32;
const TOUCH_ROW_HEIGHT = 44;
const TREE_INDENT = 16;
const MIDDLE_MOUSE_BUTTON = 1;
const PROGRESS_DELAY_MS = 350;
const ROW_PATH_ATTRIBUTE = "data-navigator-path";

export type { ArticleNavigatorEntryKind } from "../utils/articleNavigatorRows";

export type ArticleNavigatorEntryActionResult =
  | { outcome: "applied"; path: string }
  | { outcome: "cancelled" }
  | { outcome: "failed" };

export interface ArticleNavigatorEntryActions extends NavigatorCopyActions {
  prepareLinkDrop?: PrepareLinkDrop;
  copyPath: (path: string) => void;
  createEntry: (
    parentPath: string,
    entryKind: ArticleNavigatorEntryKind,
    name: string,
  ) => Promise<ArticleNavigatorEntryActionResult>;
  copyEntries: (
    entries: NavigatorEntry[],
    control: DuplicateControl,
    destination: CopyDestination,
  ) => Promise<string[] | void>;
  confirmClipboardCopy?: (entries: NavigatorEntry[]) => Promise<boolean>;
  importEntries?: (
    paths: string[],
    control: DuplicateControl,
    destination: CopyDestination,
  ) => Promise<string[] | void>;
  duplicateEntries: (entries: NavigatorEntry[], control: DuplicateControl) => Promise<string[]>;
  deleteEntries: (entries: NavigatorEntry[]) => Promise<string[]>;
  openExternally: (folderPath: string, path: string) => void;
  renameEntry: (
    path: string,
    name: string,
    kind: ArticleNavigatorEntryKind,
  ) => Promise<ArticleNavigatorEntryActionResult>;
  revealEntry: (path: string) => void;
  searchFolder: (path: string, mode: "find" | "replace") => void;
}

export interface ArticleNavigatorHandle {
  importPaths: (paths: string[], parent: string) => boolean;
}

export interface NavigatorSearchContent {
  query: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  count: number;
  rows: ReactNode;
}

interface ArticleNavigatorProps {
  touchControls?: boolean;
  onReturnToArticle?: () => void;
  entryMenu?: (path: string, kind: "file" | "directory" | "root") => ReactNode;
  fileBookmarkItem?: (path: string) => ReactNode;
  folderShortcutItems?: (path: string) => ReactNode;
  folderSelector?: ReactNode;
  renderSearch?: (content: NavigatorSearchContent) => ReactNode;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  viewMenu?: ReactNode;
  onOpenBackgroundArticle?: (path: string) => void;
  onOpenArticleInNewWindow?: (path: string) => void;
  actions?: ArticleNavigatorEntryActions | NavigatorCopyActions;
  activeArticlePath: string | null;
  fileIconStyle?: FileIconStyle;
  folderContext: FolderContextState;
  importTarget?: string;
  ref?: Ref<ArticleNavigatorHandle>;
  /** Double-clicking an article asks for it to stay open rather than be previewed. */
  onKeepArticle?: (path: string) => void;
  onOpenArticle: (path: string) => void;
  showAllFiles?: boolean;
  unsavedArticlePaths?: readonly string[];
}

type ArticleNavigatorMenuTarget =
  | { kind: "root"; path: string }
  | Exclude<ArticleNavigatorRow, { kind: "draft" }>;

type ArticleNavigatorEdit =
  | (ArticleNavigatorDraft & { kind: "create"; originPath: string | null })
  | { kind: "rename"; entryKind: ArticleNavigatorEntryKind; name: string; path: string };

export function ArticleNavigator({
  touchControls = false,
  onReturnToArticle,
  entryMenu,
  fileBookmarkItem,
  folderShortcutItems,
  folderSelector,
  renderSearch,
  caseSensitive,
  wholeWord,
  viewMenu,
  onOpenBackgroundArticle,
  onOpenArticleInNewWindow,
  actions: offeredActions,
  activeArticlePath,
  fileIconStyle = "neutral",
  folderContext,
  importTarget,
  ref,
  onKeepArticle,
  onOpenArticle,
  showAllFiles = false,
  unsavedArticlePaths,
}: ArticleNavigatorProps) {
  const { t } = useLocalization();
  const { directories: canBrowse, recoverableRemoval } = documentProvider.capabilities;
  const nativeFiles = supportsNativeFiles();
  const actions =
    nativeFiles && canBrowse && offeredActions && "copyPath" in offeredActions
      ? offeredActions
      : undefined;
  const canDelete = actions && recoverableRemoval;
  const copyActions =
    canBrowse && (actions || typeof navigator.clipboard?.writeText === "function")
      ? offeredActions
      : undefined;
  const expandedDirectoryPaths = useArticleNavigatorStore((state) => state.expandedDirectoryPaths);
  const expandDirectories = useArticleNavigatorStore((state) => state.expandDirectories);
  const requestFocus = useArticleNavigatorStore((state) => state.requestFocus);
  const toggleDirectory = useArticleNavigatorStore((state) => state.toggleDirectory);
  const filterQuery = useArticleNavigatorStore((state) => state.filterQuery);
  const setFilterQuery = useArticleNavigatorStore((state) => state.setFilterQuery);
  const filterRef = useRef<HTMLInputElement>(null);
  const collapsedMatches = useArticleNavigatorStore((state) => state.collapsedMatches);
  useEffect(() => () => setFilterQuery(""), [setFilterQuery, folderContext.path]);
  const [menuTarget, setMenuTarget] = useState<ArticleNavigatorMenuTarget>({
    kind: "root",
    path: folderContext.path,
  });
  const [edit, setEdit] = useState<ArticleNavigatorEdit | null>(null);
  const menuCloseFocusRef = useRef<"editor" | "search" | "target" | "header" | "previous" | null>(
    null,
  );
  const headerRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const rowsHostRef = useRef<HTMLDivElement>(null);
  const isFiltering = filterQuery.trim().length > 0;
  const listedTree = showAllFiles
    ? folderContext.tree
    : filterArticleTreeToArticles(folderContext.tree);
  const nameMatch = createNamePattern(filterQuery, caseSensitive, wholeWord);
  const filteredTree = filterArticleTreeByArticleName(listedTree, nameMatch);
  const expandedPaths = isFiltering
    ? getArticleDirectoryPaths(filteredTree).filter((path) => !collapsedMatches.has(path))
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
    nameMatch: nameMatch ?? undefined,
    unsavedArticlePaths,
  });
  const rowIndexes = getArticleNavigatorRowIndexes(rows);
  const hasRows = rows.length > 0;
  const handleFilterKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (
      event.nativeEvent.isComposing ||
      event.shiftKey ||
      !hasNoShortcutModifier(event.nativeEvent)
    )
      return;

    if (event.key === "Escape" && filterQuery) {
      event.preventDefault();
      setFilterQuery("");
    } else if (event.key === "ArrowDown" && hasRows) {
      event.preventDefault();
      const first = isFiltering ? rows.find((row) => row.kind === "file") : null;
      requestFocus((first ?? rows[0]).path);
    }
  };
  const [selection, setSelection] = useState(() => singleSelection(null));
  const [selecting, setSelecting] = useState(false);
  const [inspect, setInspect] = useState(false);
  const clearSelection = () => {
    setSelection(singleSelection(null));
    setSelecting(false);
    setInspect(false);
  };
  useEffect(
    () =>
      useArticleNavigatorStore.subscribe((state, previous) => {
        const move = state.lastMove;
        if (!move || move === previous.lastMove) return;
        const rebase = (path: string) => rebasePath(path, move.fromPath, move.toPath) ?? path;
        setSelection((current) => ({
          ...current,
          anchor: current.anchor && rebase(current.anchor),
          paths: new PathSet([...current.paths].map(rebase)),
        }));
      }),
    [],
  );
  const [pendingFile, setPendingFile] = useState<string | null>(null);
  const created = rows[getRowIndex(rowIndexes, pendingFile)];
  if (created) {
    setPendingFile(null);
    if (created.kind === "unsupportedFile") setSelection(singleSelection(created.path));
  }
  const visible = filterSelection(selection, (path) => rowIndexes.get(path) !== undefined);
  if (selection !== visible) setSelection(visible);

  const [deleted, setDeleted] = useState<{ paths: PathSet; index: number } | null>(null);
  const handledDeletion = useRef<typeof deleted>(null);
  useEffect(() => {
    if (!deleted || handledDeletion.current === deleted) return;
    handledDeletion.current = deleted;
    const host = rowsHostRef.current;
    if (
      !host ||
      (document.activeElement !== document.body && !host.contains(document.activeElement))
    )
      return;
    const survivors = rows.filter((row) => !deleted.paths.has(row.path));
    const next =
      survivors.find((row) => selection.paths.has(row.path)) ??
      survivors[Math.min(deleted.index, survivors.length - 1)];
    if (next) requestFocus(next.path);
    else headerRef.current?.querySelector("button")?.focus();
  }, [deleted, requestFocus, rows, selection]);

  const deleteEntries = async (entries: NavigatorEntry[]) => {
    if (!canDelete || !entries.length) return;
    const removed = await actions.deleteEntries(entries);
    if (!removed.length) return;
    const paths = new PathSet(removed);
    for (const row of rows) {
      if (row.parentIndex !== null && paths.has(rows[row.parentIndex].path)) paths.add(row.path);
    }
    setSelection((current) => filterSelection(current, (path) => !paths.has(path)));
    setDeleted({ paths, index: rowIndexes.get(entries[0].path) ?? 0 });
  };
  const [singleMenu, setSingleMenu] = useState(false);
  const multiple =
    !singleMenu &&
    menuTarget.kind !== "root" &&
    selection.paths.has(menuTarget.path) &&
    selection.paths.size > 1;
  const menuEntries =
    menuTarget.kind === "root"
      ? []
      : getEntryTargets(rows, multiple ? selection.paths : new PathSet([menuTarget.path]));
  const copyEntries = multiple
    ? rows.filter(
        (row): row is Exclude<ArticleNavigatorRow, { kind: "draft" }> =>
          row.kind !== "draft" && selection.paths.has(row.path),
      )
    : menuTarget.kind === "root"
      ? []
      : [menuTarget];
  const [picker, setPicker] = useState<{
    entries: NavigatorEntry[];
    move: boolean;
    source: string;
    root: string;
  } | null>(null);
  const [prompt, setPrompt] = useState<ConflictPrompt | null>(null);
  const copying = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<DuplicateProgress | null>(null);
  const [duplicates, setDuplicates] = useState<{ paths: string[]; batch: boolean } | null>(null);
  useEffect(
    () => () => {
      copying.current?.abort();
      copying.current = null;
    },
    [folderContext.path],
  );

  const runCopy = async (
    run: (control: DuplicateControl, resolve: CopyDestination["resolve"]) => Promise<unknown>,
  ) => {
    if (copying.current) return;
    const controller = new AbortController();
    copying.current = controller;
    let latest: DuplicateProgress | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onProgress: DuplicateControl["onProgress"] = (value) => {
      if (!value) {
        clearTimeout(timer);
        timer = undefined;
        setProgress(null);
      } else if (!latest) {
        timer = setTimeout(() => {
          timer = undefined;
          setProgress(latest);
        }, PROGRESS_DELAY_MS);
      } else if (!timer) setProgress(value);
      latest = value;
    };
    const { signal } = controller;
    const resolve: CopyDestination["resolve"] = (source, conflict) =>
      new Promise((resolveChoice) => {
        const cancel = () => finish("cancel", false);
        const finish: ConflictPrompt["finish"] = (choice, applyAll) => {
          signal.removeEventListener("abort", cancel);
          setPrompt(null);
          resolveChoice({ choice, applyAll });
        };
        if (signal.aborted) cancel();
        else {
          signal.addEventListener("abort", cancel, { once: true });
          setPrompt({ source, conflict, finish });
        }
      });
    try {
      await run({ signal, onProgress }, resolve);
    } finally {
      if (copying.current === controller) copying.current = null;
      onProgress(null);
    }
  };

  const selectMovedPaths = (paths: string[]) => {
    const inside = paths.filter((path) => isSameOrParentPath(folderContext.path, path));
    if (inside.length) {
      setFilterQuery("");
      const ancestors = new PathSet();
      for (const path of inside) {
        let { parent } = getPathParts(path);
        while (parent && !isSamePath(parent, folderContext.path)) {
          ancestors.add(parent);
          parent = getPathParts(parent).parent;
        }
      }
      expandDirectories([...ancestors]);
      setSelection({
        paths: new PathSet(inside),
        anchor: inside[0],
        multiple: inside.length > 1,
      });
      requestFocus(inside[0]);
      return true;
    }
    return false;
  };

  const duplicateEntries = async (
    entries: NavigatorEntry[],
    batch: boolean,
    destination?: { parent: string; source: string; move: boolean },
  ) => {
    if (!actions || !entries.length) return;
    await runCopy(async (control, resolve) => {
      if (destination) {
        const paths = await actions.copyEntries(entries, control, {
          parent: destination.parent,
          move: destination.move,
          resolve,
        });
        if (copying.current?.signal !== control.signal) return;
        if (destination.move && paths?.length) {
          if (!selectMovedPaths(paths)) {
            setDeleted({
              paths: new PathSet(entries.map((entry) => entry.path)),
              index: rowIndexes.get(destination.source) ?? 0,
            });
          }
        } else requestFocus(destination.source);
        return;
      }
      const paths = await actions.duplicateEntries(entries, control);
      if (copying.current?.signal !== control.signal) return;
      if (!paths.length) {
        requestFocus(entries[0].path);
        return;
      }
      setFilterQuery("");
      if (isFiltering) expandDirectories(expandedPaths);
      if (batch) requestFocus(paths[0]);
      setDuplicates({ paths, batch });
    });
  };

  const duplicated = duplicates && rows[getRowIndex(rowIndexes, duplicates.paths[0])];
  if (duplicated && duplicates) {
    setDuplicates(null);
    setSelection({
      paths: new PathSet(duplicates.paths),
      anchor: duplicated.path,
      multiple: duplicates.batch,
    });
    if (!duplicates.batch) {
      setEdit({
        kind: "rename",
        entryKind: duplicated.kind === "directory" ? "directory" : "file",
        path: duplicated.path,
        name: duplicated.name,
      });
    }
  }

  const duplicateMenu = (multiple || menuEntries.length > 0) && (
    <>
      <ContextMenuGroup>
        <ContextMenuItem
          disabled={!menuEntries.length}
          onClick={() => {
            menuCloseFocusRef.current = "editor";
            void duplicateEntries(menuEntries, multiple);
          }}
        >
          <CopyPlusIcon />
          {t("articleNavigator.menu.duplicate")}
          <ContextMenuShortcut keys={["Mod", "D"]} />
        </ContextMenuItem>
        {(["move", "copy"] as const).map((action) => (
          <ContextMenuItem
            key={action}
            disabled={!menuEntries.length}
            onClick={() => {
              menuCloseFocusRef.current = "editor";
              setPicker({
                move: action === "move",
                entries: menuEntries,
                source: menuTarget.path,
                root: folderContext.path,
              });
            }}
          >
            {action === "move" ? <FolderInputIcon /> : <FoldersIcon />}
            {t(action === "move" ? "articleNavigator.menu.moveTo" : "articleNavigator.menu.copyTo")}
          </ContextMenuItem>
        ))}
      </ContextMenuGroup>
      {(!multiple || canDelete) && <ContextMenuSeparator />}
    </>
  );

  const menuTargetLabelKind = menuTarget.kind === "unsupportedFile" ? "file" : menuTarget.kind;
  const renamingPath = edit?.kind === "rename" ? edit.path : null;
  const isEditing =
    edit !== null &&
    (renamingPath === null || rows.some((row) => isSamePath(row.path, renamingPath)));
  const importEntries = actions?.importEntries;
  const canImport = Boolean(importEntries && !isEditing && !picker && !prompt && !progress);
  const clipboard = useNavigatorClipboard(
    folderContext.path,
    importEntries && actions?.confirmClipboardCopy,
    async (files, parent) => {
      if (!importEntries || !canImport) return;
      await runCopy(async (control, resolve) => {
        const paths = await importEntries(files.paths, control, {
          parent,
          resolve,
          move: files.cut,
          clipboardSequence: files.sequence,
        });
        if (files.cut && paths?.length && copying.current?.signal === control.signal)
          selectMovedPaths(paths);
      });
    },
  );
  const pasteItem = clipboard &&
    !multiple &&
    (menuTarget.kind === "root" || menuTarget.kind === "directory") && (
      <ContextMenuItem
        disabled={!clipboard.available || !canImport}
        onClick={() => clipboard.paste(menuTarget.path)}
      >
        <ClipboardPasteIcon />
        {t("command.edit.paste")}
        <ContextMenuShortcut keys={["Mod", "V"]} />
      </ContextMenuItem>
    );
  const copyMenu = copyActions && copyEntries.length > 0 && (
    <>
      <ContextMenuGroup>
        {clipboard && (multiple || menuEntries.length > 0) && (
          <>
            <ContextMenuItem
              disabled={!menuEntries.length}
              onClick={() => void clipboard.write(menuEntries, true)}
            >
              <ScissorsIcon />
              {t("command.edit.cut")}
              <ContextMenuShortcut keys={["Mod", "X"]} />
            </ContextMenuItem>
            <ContextMenuItem
              disabled={!menuEntries.length}
              onClick={() => void clipboard.write(menuEntries, false)}
            >
              <CopyIcon />
              {t("command.edit.copy")}
              <ContextMenuShortcut keys={["Mod", "C"]} />
            </ContextMenuItem>
            {pasteItem}
          </>
        )}
        <NavigatorCopyMenu
          actions={copyActions}
          allowHostPaths={!!actions}
          documentPath={activeArticlePath}
          entries={copyEntries}
          folderPath={folderContext.path}
        />
      </ContextMenuGroup>
      {actions && <ContextMenuSeparator />}
    </>
  );

  useImperativeHandle(ref, () => ({
    importPaths: (paths, parent) => {
      if (!importEntries || !canImport || copying.current || !paths.length) return false;
      void runCopy((control, resolve) => importEntries(paths, control, { parent, resolve }));
      return true;
    },
  }));

  useEffect(() => {
    if (!activeFileAncestorDirectoryPathSignature) {
      return;
    }

    expandDirectories(activeFileAncestorDirectoryPathSignature.split(PATH_SIGNATURE_SEPARATOR));
  }, [activeFileAncestorDirectoryPathSignature, expandDirectories]);

  const drag = useNavigatorDrag(rows, selection, {
    root: folderContext.path,
    expand: (path) => {
      if (!isFiltering) expandDirectories([path]);
      else if (collapsedMatches.has(path)) toggleDirectory(path);
    },
    enabled: Boolean(actions && !isEditing && !picker && !prompt && !progress),
    prepare: actions?.prepareLinkDrop,
    transfer: (entries, parent, source, move) =>
      duplicateEntries(entries, false, { parent, source, move }),
  });
  const { preview } = drag;
  const dropTarget = preview ? (preview.parent ?? undefined) : importTarget;

  const handleOpenArticle = (path: string) => {
    if (activeArticlePath && isSamePath(path, activeArticlePath)) {
      onReturnToArticle?.();
      return;
    }

    onOpenArticle(path);
  };

  const prepareHeaderMenu = (event: BaseUIEvent<SyntheticEvent<HTMLDivElement>>) => {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) {
      event.preventBaseUIHandler();
      return;
    }
    menuCloseFocusRef.current = "header";
    setMenuTarget({ kind: "root", path: folderContext.path });
  };

  const prepareRowsMenu = (event: SyntheticEvent<HTMLDivElement>) => {
    setSingleMenu(event.target instanceof Element && !!event.target.closest("[data-entry-menu]"));
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    menuCloseFocusRef.current = "target";
    const rowPath =
      event.target instanceof Element
        ? event.target.closest(`[${ROW_PATH_ATTRIBUTE}]`)?.getAttribute(ROW_PATH_ATTRIBUTE)
        : null;
    const row = rows[getRowIndex(rowIndexes, rowPath ?? null)];

    if (!row || row.kind === "draft") {
      setMenuTarget({ kind: "root", path: folderContext.path });
      return;
    }

    setMenuTarget(row);
  };

  const startCreate = (entryKind: ArticleNavigatorEntryKind) => {
    const parentPath = menuTarget.path;

    if (!isSamePath(parentPath, folderContext.path)) {
      const directories = [parentPath];
      let row = rows.find((candidate) => isSamePath(candidate.path, parentPath));
      while (row && row.parentIndex !== null) {
        row = rows[row.parentIndex];
        directories.push(row.path);
      }
      expandDirectories(directories);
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

  const startRename = (row: ArticleNavigatorRow) => {
    if (
      row.kind === "draft" ||
      (row.kind === "unsupportedFile" && row.restriction === "possibleDrawing")
    )
      return;
    menuCloseFocusRef.current = "editor";
    setEdit({
      entryKind: row.kind === "directory" ? "directory" : "file",
      kind: "rename",
      name: row.name,
      path: row.path,
    });
  };

  const openAsset = (path: string) => {
    setSelection(singleSelection(path));
    actions?.openExternally(folderContext.path, path);
  };

  const commitEdit = (name: string): Promise<ArticleNavigatorEntryActionResult> => {
    if (!actions || !edit) {
      return Promise.resolve({ outcome: "cancelled" });
    }

    return edit.kind === "create"
      ? actions.createEntry(edit.parentPath, edit.entryKind, name)
      : actions.renameEntry(edit.path, name, edit.entryKind);
  };

  const finishEdit = (result: ArticleNavigatorEntryActionResult) => {
    const finishedEdit = edit;

    setEdit(null);

    if (result.outcome === "applied") {
      if (
        isFiltering &&
        finishedEdit?.kind === "rename" &&
        finishedEdit.entryKind === "file" &&
        !nameMatch?.test(getPathParts(result.path).name)
      ) {
        setFilterQuery("");
        expandDirectories(
          getArticleAncestorDirectoryPaths(folderContext.tree, finishedEdit.path) ?? [],
        );
      }
      setPendingFile(finishedEdit?.entryKind === "file" ? result.path : null);
      setSelection(singleSelection(null));
      requestFocus(result.path);
      return;
    }

    const originPath =
      finishedEdit?.kind === "rename" ? finishedEdit.path : finishedEdit?.originPath;

    if (originPath) {
      requestFocus(originPath);
    }
  };

  // Focus returns to the row the menu was opened on, or stays with the name editor it opened.
  // This is answered once per opening; a later answer would pull focus away from a row an
  // action focused after the menu closed.
  const getMenuFinalFocus = () => {
    const closeFocus = menuCloseFocusRef.current;

    menuCloseFocusRef.current = null;

    if (closeFocus === "header") return headerRef.current?.querySelector("button") ?? true;
    if (closeFocus === "previous" && previousFocusRef.current?.isConnected) {
      return previousFocusRef.current;
    }
    if (closeFocus !== "target" && closeFocus !== "previous") {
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
      {scanWarningCount > 0 && <FolderScanWarningNotice warningCount={scanWarningCount} />}
      {folderContext.isEmpty &&
        (hasRows ? (
          <NavigatorNotice icon={LeafIcon}>{emptyFolderMessage}</NavigatorNotice>
        ) : (
          <NavigatorEmptyState art={<EmptyFolderArt />}>{emptyFolderMessage}</NavigatorEmptyState>
        ))}
      <ArticleNavigatorRows
        touchControls={touchControls}
        selecting={touchControls && selecting}
        onClear={clearSelection}
        clipboard={clipboard}
        edit={isEditing ? edit : null}
        fileIconStyle={fileIconStyle}
        dropTarget={dropTarget}
        onCancelEdit={() => finishEdit({ outcome: "cancelled" })}
        onCommitEdit={commitEdit}
        onFinishEdit={finishEdit}
        onOpenBackgroundArticle={onOpenBackgroundArticle}
        onKeepArticle={onKeepArticle}
        onOpenArticle={handleOpenArticle}
        onToggleDirectory={toggleDirectory}
        selection={selection}
        onSelectRows={setSelection}
        rowIndexes={rowIndexes}
        onOpenAsset={openAsset}
        onRename={actions ? startRename : undefined}
        onDelete={canDelete ? deleteEntries : undefined}
        onDuplicate={actions ? duplicateEntries : undefined}
        rows={rows}
      />
      {!folderContext.isEmpty && !hasRows && (
        <NavigatorEmptyState art={isFiltering ? <NoMatchesArt /> : <NoVisibleEntriesArt />}>
          {t(isFiltering ? "articleNavigator.noMatches" : "articleNavigator.noVisibleEntries")}
        </NavigatorEmptyState>
      )}
    </>
  );

  const title = folderSelector ?? (
    <Tooltip>
      <TooltipTrigger render={<span className="min-w-0 flex-1 truncate" />}>
        {folderContext.tree.name || folderContext.path}
      </TooltipTrigger>
      <TooltipContent side="bottom">{folderContext.path}</TooltipContent>
    </Tooltip>
  );
  const root = menuTarget.kind === "root";
  const selected = !root && selection.paths.has(menuTarget.path);
  const selectVisible = (invert: boolean) => {
    const paths = new PathSet(
      rows
        .filter((row) => row.kind !== "draft" && (!invert || !selection.paths.has(row.path)))
        .map((row) => row.path),
    );
    setSelection({ paths, anchor: root ? null : menuTarget.path, multiple: paths.size > 0 });
  };
  const search = (mode: "find" | "replace") => {
    menuCloseFocusRef.current = "search";
    actions?.searchFolder(menuTarget.path, mode);
  };

  const navigatorRows = offeredActions ? (
    <ContextMenuTrigger
      className="flex min-h-16 flex-1 flex-col gap-1 select-auto"
      onClick={(event) => {
        if (event.target instanceof Element && !event.target.closest("[data-navigator-path]")) {
          clearSelection();
        }
      }}
      onClickCapture={drag.suppressClick}
      onDoubleClickCapture={drag.suppressClick}
      onMouseDown={(event) => {
        drag.start(
          event,
          event.target instanceof Element
            ? (event.target.closest("[data-navigator-path]")?.getAttribute(ROW_PATH_ATTRIBUTE) ??
                null)
            : null,
        );
        if (event.button === 2 && !isEditing) event.preventDefault();
      }}
      onContextMenu={prepareRowsMenu}
      onTouchStart={prepareRowsMenu}
      ref={rowsHostRef}
    >
      {rowsContent}
    </ContextMenuTrigger>
  ) : (
    rowsContent
  );
  const card = (
    <Card
      size="sm"
      className="min-h-0 min-w-0 flex-1 gap-2 max-[41rem]:gap-0 max-[41rem]:py-1"
      data-external-import-root={canImport ? folderContext.path : undefined}
    >
      <CardHeader
        className={cn(
          "shrink-0 rounded-md px-3",
          dropTarget &&
            isSamePath(dropTarget, folderContext.path) &&
            "outline-2 -outline-offset-2 outline-primary",
        )}
      >
        <CardTitle className="flex min-w-0 items-center gap-2">
          {offeredActions ? (
            <ContextMenuTrigger
              ref={headerRef}
              className="flex min-w-0 flex-1"
              onContextMenu={prepareHeaderMenu}
              onTouchStart={prepareHeaderMenu}
              onKeyDown={(event) => {
                if (
                  clipboard &&
                  event.target instanceof HTMLButtonElement &&
                  event.currentTarget.contains(event.target) &&
                  !event.shiftKey &&
                  !event.altKey &&
                  !hasNonPrimaryModifierEvent(event.nativeEvent)
                ) {
                  if (
                    isPrimaryModifierEvent(event.nativeEvent) &&
                    event.key.toLowerCase() === "v"
                  ) {
                    event.preventDefault();
                    if (!event.repeat) clipboard.paste(folderContext.path);
                    return;
                  }
                  if (
                    !isPrimaryModifierEvent(event.nativeEvent) &&
                    event.key === "Escape" &&
                    clipboard.cancel
                  ) {
                    event.preventDefault();
                    clipboard.cancel();
                    return;
                  }
                }
                if (
                  isContextMenuKey(event) &&
                  event.target instanceof HTMLButtonElement &&
                  event.currentTarget.contains(event.target)
                ) {
                  event.preventDefault();
                  openContextMenuAtElement(event.target);
                }
              }}
            >
              {title}
            </ContextMenuTrigger>
          ) : (
            title
          )}
          {touchControls && hasRows && (
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={selecting}
              onClick={() => (selecting ? clearSelection() : setSelecting(true))}
            >
              {t(selecting ? "browser.cancel" : "articleNavigator.menu.select")}
            </Button>
          )}
        </CardTitle>
        {touchControls && selection.paths.size > 0 && (
          <div className="flex items-center justify-between">
            <Button size="sm" variant="secondary" onClick={() => setInspect(true)}>
              {t("browser.selected", { count: selection.paths.size })}
            </Button>
            <Button size="sm" variant="ghost" onClick={clearSelection}>
              {t("browser.clear")}
            </Button>
          </div>
        )}
      </CardHeader>

      <CardContent className="min-h-0 flex-1 gap-2 overflow-y-auto px-3 pt-1">
        {renderSearch ? (
          renderSearch({
            query: filterQuery,
            onKeyDown: handleFilterKeyDown,
            onChange: setFilterQuery,
            count: isFiltering ? getArticleFileCount(filteredTree) : 0,
            rows: navigatorRows,
          })
        ) : (
          <>
            {!folderContext.isEmpty && (
              <InputGroup className="h-8 shrink-0 border-transparent bg-muted/50 shadow-none dark:bg-muted/50">
                <InputGroupInput
                  aria-label={t("articleNavigator.filter.label")}
                  autoComplete="off"
                  className="h-8 text-[0.8125rem]/5 md:text-[0.8125rem]/5"
                  onChange={(event) => setFilterQuery(event.target.value)}
                  onKeyDown={handleFilterKeyDown}
                  placeholder={t("articleNavigator.filter.placeholder")}
                  ref={filterRef}
                  spellCheck={false}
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
                      onClick={() => {
                        filterRef.current?.focus();
                        setFilterQuery("");
                      }}
                      size="icon-xs"
                    >
                      <XIcon data-icon="inline-end" />
                    </InputGroupButton>
                  </InputGroupAddon>
                )}
              </InputGroup>
            )}
            {navigatorRows}
          </>
        )}
      </CardContent>
      {(nativeFiles || activeDocumentIsDetached) && (
        <CardFooter
          aria-hidden={!activeDocumentIsDetached}
          className="block shrink-0 px-3"
          role="status"
        >
          <NavigatorNotice
            className={cn(
              "mx-0 bg-art-tint ring-1 ring-primary/15 ring-inset",
              !activeDocumentIsDetached && "invisible max-[41rem]:hidden",
            )}
            icon={InfoIcon}
          >
            {t("articleNavigator.detachedDocument")}
          </NavigatorNotice>
        </CardFooter>
      )}
    </Card>
  );

  if (!offeredActions) return card;

  return (
    <ContextMenu disabled={isEditing} onOpenChange={clipboard?.setMenuOpen}>
      {card}
      {inspect && (
        <Dialog open onOpenChange={setInspect}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("browser.selected", { count: selection.paths.size })}</DialogTitle>
            </DialogHeader>
            <ul className="grid gap-2 wrap-anywhere">
              {Array.from(selection.paths, (path) => (
                <li key={path}>{getRelativePath(folderContext.path, path)}</li>
              ))}
            </ul>
            <Button variant="outline" onClick={clearSelection}>
              {t("browser.clear")}
            </Button>
          </DialogContent>
        </Dialog>
      )}
      {picker && isSamePath(picker.root, folderContext.path) && (
        <CopyDestinationDialog
          folder={folderContext}
          move={picker.move}
          entries={picker.entries}
          finish={(parent) => {
            setPicker(null);
            if (parent)
              void duplicateEntries(picker.entries, false, {
                parent,
                source: picker.source,
                move: picker.move,
              });
            else requestFocus(picker.source);
          }}
        />
      )}
      {prompt && <CopyConflictDialog {...prompt} />}
      {progress && (
        <DuplicateProgressDialog progress={progress} cancel={() => copying.current?.abort()} />
      )}
      {preview &&
        createPortal(
          <div className="pointer-events-none fixed inset-0 z-50" aria-hidden>
            {preview.caret && (
              <div
                className="absolute w-0.5 bg-primary"
                style={{
                  left: preview.caret.left,
                  top: preview.caret.top,
                  height: preview.caret.bottom - preview.caret.top,
                }}
              />
            )}
            <div
              className={cn(
                "absolute flex items-center gap-1.5 rounded-md border bg-popover px-2 py-1 text-xs font-medium text-popover-foreground shadow-md",
                preview.x > window.innerWidth / 2 && "-translate-x-full",
                preview.y > window.innerHeight / 2 && "-translate-y-full",
              )}
              style={{
                left: preview.x + (preview.x > window.innerWidth / 2 ? -14 : 14),
                top: preview.y + (preview.y > window.innerHeight / 2 ? -14 : 14),
              }}
            >
              {preview.parent ? (
                preview.move ? (
                  <FolderInputIcon className="size-4 text-primary" />
                ) : (
                  <CopyIcon className="size-4 text-primary" />
                )
              ) : preview.caret ? (
                <LinkIcon className="size-4 text-primary" />
              ) : (
                <BanIcon className="size-4 text-muted-foreground" />
              )}
              {preview.parent
                ? t(preview.move ? "articleNavigator.drag.move" : "articleNavigator.drag.copy", {
                    count: preview.count,
                  })
                : preview.caret
                  ? t("articleNavigator.drag.insert", { count: preview.count })
                  : t(
                      preview.inNavigator
                        ? "articleNavigator.drag.unavailable"
                        : "articleNavigator.drag.invalid",
                    )}
            </div>
          </div>,
          document.body,
        )}
      <ContextMenuContent
        aria-label={t("articleNavigator.menu.label", {
          kind: multiple ? "multiple" : menuTargetLabelKind,
        })}
        className="min-w-56"
        finalFocus={getMenuFinalFocus}
      >
        <ContextMenuGroup>
          {!root && (
            <ContextMenuItem
              onClick={() => setSelection(toggleSelection(selection, menuTarget.path))}
            >
              {selected ? <SquareIcon /> : <SquareCheckIcon />}
              {t(selected ? "articleNavigator.menu.deselect" : "articleNavigator.menu.select")}
            </ContextMenuItem>
          )}
          <ContextMenuSub>
            <ContextMenuSubTrigger disabled={!hasRows}>
              <ListChecksIcon />
              {t("articleNavigator.menu.selection")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuItem onClick={() => selectVisible(false)}>
                <CheckCheckIcon />
                {t("command.edit.selectAll")}
                <ContextMenuShortcut keys={["Mod", "A"]} />
              </ContextMenuItem>
              <ContextMenuItem
                disabled={!selection.paths.size}
                onClick={() => setSelection(singleSelection(null))}
              >
                <SquareDashedIcon />
                {t("articleNavigator.menu.none")}
                <ContextMenuShortcut keys={["Escape"]} />
              </ContextMenuItem>
              <ContextMenuItem onClick={() => selectVisible(true)}>
                <FlipHorizontalIcon />
                {t("articleNavigator.menu.invert")}
              </ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
        </ContextMenuGroup>
        {!actions ? (
          <>
            {!multiple && menuTarget.kind === "file" && (
              <ContextMenuItem onClick={() => handleOpenArticle(menuTarget.path)}>
                <FileTextIcon />
                {t("articleNavigator.menu.open")}
              </ContextMenuItem>
            )}
            {!multiple &&
              menuTarget.kind !== "unsupportedFile" &&
              entryMenu?.(menuTarget.path, menuTarget.kind)}
            {copyMenu}
          </>
        ) : multiple ? (
          <>
            <ContextMenuSeparator />
            {copyMenu}
            {duplicateMenu}
            {canDelete && (
              <ContextMenuGroup>
                <ContextMenuItem
                  variant="destructive"
                  disabled={!menuEntries.length}
                  onClick={() => void deleteEntries(menuEntries)}
                >
                  <Trash2Icon />
                  {t("articleNavigator.menu.delete")}
                  <ContextMenuShortcut keys={["Delete"]} />
                </ContextMenuItem>
              </ContextMenuGroup>
            )}
          </>
        ) : (
          <>
            <ContextMenuSeparator />
            {menuTarget.kind === "unsupportedFile" &&
              menuTarget.restriction !== "possibleDrawing" && (
                <>
                  <ContextMenuGroup>
                    <ContextMenuItem onClick={() => openAsset(menuTarget.path)}>
                      <ExternalLinkIcon />
                      {t("articleNavigator.menu.openExternally")}
                    </ContextMenuItem>
                  </ContextMenuGroup>
                  <ContextMenuSeparator />
                </>
              )}
            {menuTarget.kind === "file" && (
              <>
                <ContextMenuGroup>
                  <ContextMenuItem
                    onClick={() => {
                      onKeepArticle?.(menuTarget.path);
                    }}
                  >
                    <FileTextIcon />
                    {t("articleNavigator.menu.open")}
                  </ContextMenuItem>
                  <ContextMenuItem
                    onClick={() => {
                      menuCloseFocusRef.current = "previous";
                      onOpenBackgroundArticle?.(menuTarget.path);
                    }}
                  >
                    <PanelTopOpenIcon />
                    {t("articleNavigator.menu.openBackground")}
                  </ContextMenuItem>
                  {onOpenArticleInNewWindow && (
                    <ContextMenuItem onClick={() => onOpenArticleInNewWindow(menuTarget.path)}>
                      <PanelTopOpenIcon />
                      {t("session.bookmarks.newWindow")}
                    </ContextMenuItem>
                  )}
                  {fileBookmarkItem?.(menuTarget.path)}
                </ContextMenuGroup>
                <ContextMenuSeparator />
              </>
            )}
            {(root || menuTarget.kind === "directory") && (
              <>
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
                <ContextMenuSeparator />
                {root && pasteItem && (
                  <>
                    <ContextMenuGroup>{pasteItem}</ContextMenuGroup>
                    <ContextMenuSeparator />
                  </>
                )}
                {menuTarget.kind === "directory" && folderShortcutItems && (
                  <>
                    <ContextMenuGroup>{folderShortcutItems(menuTarget.path)}</ContextMenuGroup>
                    <ContextMenuSeparator />
                  </>
                )}
                <ContextMenuGroup>
                  <ContextMenuItem onClick={() => search("find")}>
                    <SearchIcon />
                    {t(root ? "command.edit.findInFolder" : "articleNavigator.menu.findInFolder")}
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => search("replace")}>
                    <ReplaceIcon />
                    {t(
                      root
                        ? "command.edit.replaceInFolder"
                        : "articleNavigator.menu.replaceInFolder",
                    )}
                  </ContextMenuItem>
                </ContextMenuGroup>
                <ContextMenuSeparator />
                {root && viewMenu}
              </>
            )}
            {copyMenu}
            {duplicateMenu}
            <ContextMenuGroup>
              <ContextMenuItem onClick={() => actions.revealEntry(menuTarget.path)}>
                <FolderOpenIcon />
                {t("articleNavigator.menu.openLocation", { kind: menuTargetLabelKind })}
              </ContextMenuItem>
              {root && (
                <ContextMenuItem onClick={() => actions.copyPath(menuTarget.path)}>
                  <CopyIcon />
                  {t("articleNavigator.menu.copyPath")}
                </ContextMenuItem>
              )}
            </ContextMenuGroup>
            {!root &&
              !(
                menuTarget.kind === "unsupportedFile" &&
                menuTarget.restriction === "possibleDrawing"
              ) && (
                <>
                  <ContextMenuSeparator />
                  <ContextMenuGroup>
                    <ContextMenuItem onClick={() => startRename(menuTarget)}>
                      <PencilLineIcon />
                      {t("articleNavigator.menu.rename")}
                      <ContextMenuShortcut keys={["F2"]} />
                    </ContextMenuItem>
                    {canDelete && (
                      <ContextMenuItem
                        variant="destructive"
                        onClick={() =>
                          void deleteEntries([
                            {
                              path: menuTarget.path,
                              kind: menuTarget.kind === "directory" ? "directory" : "file",
                            },
                          ])
                        }
                      >
                        <Trash2Icon />
                        {t("articleNavigator.menu.delete")}
                        <ContextMenuShortcut keys={["Delete"]} />
                      </ContextMenuItem>
                    )}
                  </ContextMenuGroup>
                </>
              )}
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function DuplicateProgressDialog({
  progress,
  cancel,
}: {
  progress: DuplicateProgress;
  cancel: () => void;
}) {
  const localization = useLocalization();
  const { t } = localization;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogContent showCloseButton={false} finalFocus={false}>
        <DialogHeader>
          <DialogTitle>
            {t(
              progress.checking
                ? "articleNavigator.duplicate.checking"
                : progress.moving
                  ? "articleNavigator.moveTo.moving"
                  : "articleNavigator.duplicate.copying",
              { index: progress.index, total: progress.total },
            )}
          </DialogTitle>
          <DialogDescription className="break-all">{progress.path}</DialogDescription>
        </DialogHeader>
        {!progress.checking && (
          <p className="text-sm tabular-nums">
            {t("articleNavigator.duplicate.progress", {
              files: progress.files,
              size: formatFileSize(progress.bytes, localization),
            })}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={cancel}>
            {t("articleNavigator.duplicate.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
  className?: string;
  icon: LucideIcon;
  tone?: "info" | "warning";
}

function NavigatorNotice({ children, className, icon: Icon, tone = "info" }: NavigatorNoticeProps) {
  return (
    <div
      className={cn(
        "mx-1 flex shrink-0 gap-2 rounded-md bg-muted/60 px-2 py-1.5 text-[0.8125rem]/5 text-muted-foreground",
        className,
      )}
    >
      <span
        aria-hidden="true"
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
  touchControls: boolean;
  selecting: boolean;
  onClear: () => void;
  clipboard?: ReturnType<typeof useNavigatorClipboard>;
  onOpenAsset: (path: string) => void;
  onRename?: (row: ArticleNavigatorRow) => void;

  edit: ArticleNavigatorEdit | null;
  fileIconStyle: FileIconStyle;
  dropTarget?: string;
  onCancelEdit: () => void;
  onCommitEdit: (name: string) => Promise<ArticleNavigatorEntryActionResult>;
  onOpenBackgroundArticle?: (path: string) => void;
  onFinishEdit: (result: ArticleNavigatorEntryActionResult) => void;
  onKeepArticle?: (path: string) => void;
  onOpenArticle: (path: string) => void;
  onToggleDirectory: (path: string) => void;
  rows: ArticleNavigatorRow[];
  rowIndexes: PathMap<number>;
  selection: NavigatorSelection;
  onSelectRows: (selection: NavigatorSelection) => void;
  onDuplicate?: (entries: NavigatorEntry[], batch: boolean) => void;
  onDelete?: (entries: NavigatorEntry[]) => void;
}

interface ArticleNavigatorFocus {
  path: string | null;
  requestId: number;
}

function ArticleNavigatorRows({
  touchControls,
  selecting,
  onClear,
  clipboard,
  onOpenAsset,
  edit,
  fileIconStyle,
  dropTarget,
  onCancelEdit,
  onCommitEdit,
  onFinishEdit,
  onOpenBackgroundArticle,
  onKeepArticle,
  onOpenArticle,
  onToggleDirectory,
  rows,
  rowIndexes,
  selection,
  onSelectRows,
  onDelete,
  onDuplicate,
  onRename,
}: ArticleNavigatorRowsProps) {
  const { t } = useLocalization();
  const [rowTooltip] = useState(() => createTooltipHandle<string>());
  const virtualListRef = useRef<VirtualListHandle>(null);
  const revealPath = useArticleNavigatorStore((state) => state.revealPath);
  const revealRequestId = useArticleNavigatorStore((state) => state.revealRequestId);
  const focusRequestPath = useArticleNavigatorStore((state) => state.focusPath);
  const focusRequestId = useArticleNavigatorStore((state) => state.focusRequestId);
  const [focus, setFocus] = useState<ArticleNavigatorFocus>({ path: null, requestId: 0 });
  const rowElementsRef = useRef(new PathMap<HTMLLIElement>());
  const hasRowFocusRef = useRef(false);
  const typeaheadRef = useRef({ buffer: "", lastKeyAtMs: 0 });

  const focusedIndex = getArticleNavigatorFocusedIndex({
    focusedPath: focus.path,
    rowIndexes,
    rows,
  });
  const focusedRowPath = rows[focusedIndex]?.path;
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
    if (revealRowPath === null) {
      return;
    }

    useArticleNavigatorStore.getState().clearRevealRequest(revealRequestId);
    virtualListRef.current?.scrollToIndex(revealRowIndex, { align: "center" });
    rowElementsRef.current.get(revealRowPath)?.focus();
  }, [revealRequestId, revealRowIndex, revealRowPath]);

  // A created or renamed entry only appears once the folder refresh lands, so the request
  // waits for its row.
  useEffect(() => {
    if (focusRequestRowIndex < 0) {
      return;
    }

    const path = rows[focusRequestRowIndex].path;

    useArticleNavigatorStore.getState().clearFocusRequest(focusRequestId);
    virtualListRef.current?.scrollToIndex(focusRequestRowIndex, { align: "auto" });
    rowElementsRef.current.get(path)?.focus();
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

  const activateRow = (index: number, open = false) => {
    const row = rows[index];

    if (!row || index === editRowIndex) {
      return;
    }

    onSelectRows(
      row.kind === "unsupportedFile"
        ? singleSelection(row.path)
        : { ...singleSelection(null), anchor: row.path },
    );
    if (row.kind === "directory") {
      onToggleDirectory(row.path);
    } else if (row.kind === "file") {
      onOpenArticle(row.path);
    } else if (row.kind === "unsupportedFile") {
      if (open && row.restriction !== "possibleDrawing") onOpenAsset(row.path);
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

  const selectRange = (index: number, additive: boolean) =>
    onSelectRows(rangeSelection(selection, rows, rowIndexes, focusedIndex, index, additive));

  const handleClick = (event: MouseEvent, index: number) => {
    if (selecting || event.shiftKey || isPrimaryModifierEvent(event.nativeEvent)) {
      if (event.shiftKey) selectRange(index, isPrimaryModifierEvent(event.nativeEvent));
      else onSelectRows(toggleSelection(selection, rows[index].path));
      focusRow(index);
    } else {
      activateRow(index);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (edit || event.altKey || hasNonPrimaryModifierEvent(event.nativeEvent)) return;
    if (selecting && hasNoShortcutModifier(event.nativeEvent)) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClear();
        return;
      }
      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        if (!event.repeat) onSelectRows(toggleSelection(selection, focusedRowPath));
        return;
      }
    }
    const mod = isPrimaryModifierEvent(event.nativeEvent);
    const key = event.key.toLowerCase();
    if (clipboard && mod && !event.shiftKey && (key === "x" || key === "c" || key === "v")) {
      event.preventDefault();
      if (event.repeat) return;
      if (key === "v") {
        const target = rows[focusedIndex];
        if (
          target?.kind === "directory" &&
          !(selection.paths.size > 1 && selection.paths.has(target.path))
        )
          clipboard.paste(target.path);
      } else {
        const paths = selection.paths.size ? selection.paths : new PathSet([focusedRowPath]);
        void clipboard.write(getEntryTargets(rows, paths), key === "x");
      }
      return;
    }
    if (!mod && !event.shiftKey && event.key === "Escape" && clipboard?.cancel) {
      event.preventDefault();
      clipboard.cancel();
      return;
    }
    if (mod && !event.shiftKey && event.key.toLowerCase() === "d" && onDuplicate) {
      event.preventDefault();
      if (!event.repeat) {
        const paths = selection.paths.size ? selection.paths : new PathSet([focusedRowPath]);
        const entries = getEntryTargets(rows, paths);
        if (entries.length) onDuplicate(entries, paths.size > 1);
      }
      return;
    }
    if (mod && !event.shiftKey && event.key.toLowerCase() === "a") {
      event.preventDefault();
      onSelectRows({
        paths: new PathSet(rows.map((row) => row.path)),
        anchor: focusedRowPath,
        multiple: true,
      });
      return;
    }
    if (!mod && !event.shiftKey) {
      if (event.key === "Escape" && (selection.multiple || selection.paths.size)) {
        event.preventDefault();
        onSelectRows(singleSelection(null));
        return;
      }
      if (event.key === " " && selection.multiple) {
        event.preventDefault();
        onSelectRows(toggleSelection(selection, focusedRowPath));
        return;
      }
      if ((event.key === "F2" && onRename) || (event.key === "Delete" && onDelete)) {
        event.preventDefault();
        if (event.repeat) return;
        const paths = selection.paths.size ? selection.paths : new PathSet([focusedRowPath]);
        const entries = getEntryTargets(rows, paths);
        if (event.key === "F2") {
          if (paths.size === 1 && entries.length)
            onRename?.(rows[getRowIndex(rowIndexes, entries[0].path)]);
        } else if (entries.length) onDelete?.(entries);
        return;
      }
    }
    if (event.shiftKey && event.key.startsWith("Arrow")) {
      event.preventDefault();
      const action = getArticleNavigatorTraversalAction({ focusedIndex, key: event.key, rows });
      if (action?.type === "focusRow") {
        selectRange(action.index, mod);
        focusRow(action.index);
      }
      return;
    }
    if (isContextMenuKey(event)) {
      // Also suppresses the native contextmenu event the key would produce, which would open
      // the menu a second time at the pointer's position.
      event.preventDefault();
      const row =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>('[role="treeitem"]')
          : null;
      if (row) {
        openContextMenuAtElement(row);
      }

      return;
    }

    if (!hasNoShortcutModifier(event.nativeEvent)) {
      return;
    }

    const row = rows[focusedIndex];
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
        if (!event.repeat || row?.kind !== "unsupportedFile")
          activateRow(action.index, event.key === "Enter");
        break;
      case "focusRow":
        focusRow(action.index);
        break;
      case "toggleDirectory":
        onToggleDirectory(action.path);
        break;
    }
  };

  if (!rows.length) return null;
  return (
    <>
      <VirtualList
        key={touchControls ? "touch" : "standard"}
        className="min-h-16 flex-1"
        estimateHeight={touchControls ? TOUCH_ROW_HEIGHT : ARTICLE_NAVIGATOR_ROW_HEIGHT}
        getItemKey={(row) => row.path}
        items={rows}
        pinnedIndexes={[focusedIndex, revealRowIndex, focusRequestRowIndex, editRowIndex]}
        virtualListRef={virtualListRef}
      >
        <VirtualListContent
          aria-label={t("articleNavigator.tree.label")}
          aria-multiselectable="true"
          className="mx-1 box-content pb-24"
          onBlur={() => {
            hasRowFocusRef.current = false;
          }}
          onKeyDown={handleKeyDown}
          role="tree"
        >
          <VirtualListItems<ArticleNavigatorRow>>
            {(row, virtualRow, index) => (
              <ArticleNavigatorTreeItem
                touchControls={touchControls}
                key={row.path}
                fileIconStyle={fileIconStyle}
                dropTarget={
                  row.kind === "directory" &&
                  dropTarget !== undefined &&
                  isSamePath(row.path, dropTarget)
                }
                cut={clipboard?.cutPaths.has(row.path) ?? false}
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
                selected={selection.paths.has(row.path)}
                onActivate={(event) => handleClick(event, index)}
                onOpenBackground={
                  row.kind === "file" && onOpenBackgroundArticle
                    ? () => onOpenBackgroundArticle(row.path)
                    : undefined
                }
                onKeep={
                  row.kind === "unsupportedFile"
                    ? () => activateRow(index, true)
                    : row.kind === "file" && onKeepArticle && index !== editRowIndex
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

const registerRowElement = (
  rowElements: PathMap<HTMLLIElement>,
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
  touchControls: boolean;
  cut: boolean;
  fileIconStyle: FileIconStyle;
  dropTarget: boolean;
  isTabStop: boolean;
  nameEditor: ReactNode;
  selected: boolean;
  onActivate: (event: MouseEvent) => void;
  onFocus: () => void;
  onKeep?: () => void;
  onOpenBackground?: () => void;
  registerElement: (element: HTMLLIElement | null) => void;
  row: ArticleNavigatorRow;
  tooltip: TooltipHandle<string>;
  virtualRow: VirtualItem;
}

function ArticleNavigatorTreeItem({
  touchControls,
  cut,
  fileIconStyle,
  dropTarget,
  isTabStop,
  nameEditor,
  selected,
  onActivate,
  onFocus,
  onKeep,
  onOpenBackground,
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
    ? t(
        row.restriction === "possibleDrawing"
          ? "articleNavigator.unsupportedFile.possibleDrawing"
          : row.restriction === "unsafe"
            ? "articleNavigator.unsupportedFile.unsafe"
            : "articleNavigator.unsupportedFile.description",
      )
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
            [
              row.kind === "file" && row.isDirty
                ? t("articleNavigator.unsavedChanges")
                : unsupportedFileDescription,
              cut && t("articleNavigator.clipboard.pending"),
            ]
              .filter(Boolean)
              .join(" ") || undefined
          }
          aria-expanded={row.kind === "directory" && row.hasChildren ? row.isExpanded : undefined}
          aria-label={
            row.kind === "draft"
              ? t("articleNavigator.draftRow.label", { entryKind: row.entryKind })
              : touchControls || (row.kind === "file" && row.nameMatch)
                ? row.name
                : undefined
          }
          aria-level={row.depth + 1}
          aria-posinset={row.posInSet}
          aria-selected={row.kind === "draft" ? undefined : selected}
          aria-current={row.kind === "file" && row.isActive ? "page" : undefined}
          aria-setsize={row.setSize}
          className={cn(
            buttonVariants({ variant: "ghost" }),
            "active-item-marker h-8 w-full justify-start gap-1 rounded-md pr-2 text-[0.8125rem]/5 font-normal [--active-item-font-weight:var(--font-weight-normal)] hover:bg-muted/70 aria-expanded:bg-transparent aria-expanded:text-inherit dark:aria-expanded:bg-transparent [&[data-active=true]]:!bg-primary/15",
            touchControls && "h-11 pr-0",
            cut && "opacity-60",
            isUnsupportedFile && "text-muted-foreground hover:text-muted-foreground",
            dropTarget && "outline-2 -outline-offset-2 outline-primary outline-solid",
          )}
          data-active={row.kind === "file" ? row.isActive : undefined}
          data-navigator-path={row.kind === "draft" ? undefined : row.path}
          data-navigator-directory={row.kind === "directory" ? row.path : undefined}
          onMouseDown={(event) => {
            if (
              !nameEditor &&
              (event.button === MIDDLE_MOUSE_BUTTON ||
                (event.button === 0 &&
                  (event.shiftKey || isPrimaryModifierEvent(event.nativeEvent))))
            )
              event.preventDefault();
          }}
          onAuxClick={(event) => {
            if (!nameEditor && event.button === MIDDLE_MOUSE_BUTTON) {
              event.preventDefault();
              onOpenBackground?.();
            }
          }}
          onClick={nameEditor ? undefined : onActivate}
          onDoubleClick={
            nameEditor
              ? undefined
              : (event) => {
                  if (!event.shiftKey && hasNoShortcutModifier(event.nativeEvent)) onKeep?.();
                }
          }
          onFocus={onFocus}
          ref={registerElement}
          role="treeitem"
          style={{
            paddingLeft: `calc(${isFileRow ? 24 : 6}px + min(${row.depth * TREE_INDENT}px, ${row.depth * 5}%, 30%))`,
          }}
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
      {touchControls && row.kind !== "draft" && (
        <Button
          data-entry-menu=""
          variant="ghost"
          size="icon-lg"
          className="ml-auto size-11"
          aria-label={t("browser.actions", { name: row.name })}
          aria-haspopup="menu"
          tabIndex={-1}
          onClick={(event) => {
            event.stopPropagation();
            openContextMenuAtElement(event.currentTarget);
          }}
        >
          <EllipsisIcon />
        </Button>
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
  return (
    <>
      {row.hasChildren ? (
        <ChevronRightIcon
          className={cn(
            "size-3.5 text-muted-foreground transition-transform motion-reduce:transition-none",
            row.isExpanded && "rotate-90",
          )}
        />
      ) : (
        <span className="size-3.5 shrink-0" />
      )}
      <FolderEntryIcon appearance={fileIconStyle} open={row.isExpanded} />
      {nameEditor ?? <span className="min-w-0 truncate">{row.name}</span>}
    </>
  );
}

export function ArticleName({ name, pattern }: { name: string; pattern?: RegExp }) {
  const match = pattern?.exec(name);
  if (!match) return name;
  return (
    <>
      {name.slice(0, match.index)}
      <mark className="rounded-[0.125rem] bg-[oklch(0.88_0.12_90)] text-inherit dark:bg-[oklch(0.5_0.08_90)]">
        {match[0]}
      </mark>
      {name.slice(match.index + match[0].length)}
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
      {nameEditor ?? (
        <span className="min-w-0 truncate">
          <ArticleName name={row.name} pattern={row.kind === "file" ? row.nameMatch : undefined} />
        </span>
      )}
      {row.kind === "file" && nameEditor === null && (
        <span aria-hidden className="ml-auto grid w-4 shrink-0 place-items-center">
          {row.isDirty && <span className="size-2 rounded-full bg-primary" />}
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
        if (event.nativeEvent.isComposing) return;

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
