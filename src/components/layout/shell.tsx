import { useMediaQuery } from "@base-ui/react/unstable-use-media-query";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowDownAZIcon,
  BookmarkIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState, type Ref } from "react";

import {
  ARTICLE_NAVIGATOR_ENTRY_ACTIONS,
  getCommandLabelId,
  revealFileInSidebar,
  useAppCommands,
} from "@/commands";
import { AboutDialog } from "@/components/layout/about-dialog";
import { CommandMenubar } from "@/components/layout/command-menubar";
import { CommandPalette } from "@/components/layout/command-palette";
import { ConfirmationDialog } from "@/components/layout/confirmation-dialog";
import { DocumentTabs } from "@/components/layout/document-tabs";
import { KeyboardShortcutsDialog } from "@/components/layout/keyboard-shortcuts-dialog";
import { UnexpectedErrorBoundary } from "@/components/layout/unexpected-error-boundary";
import { EmptyFolderScreen } from "@/components/screens/empty-folder-screen";
import { FolderOnlyScreen } from "@/components/screens/folder-only-screen";
import { WelcomeScreen } from "@/components/screens/welcome-screen";
import { Button } from "@/components/ui/button";
import {
  ContextMenuCheckboxItem,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DiagnosticsDialog } from "@/features/diagnostics";
import { formatDocumentEncoding } from "@/features/document";
import { DocumentTypographyPreview } from "@/features/editor";
import {
  ArticleNavigator,
  ArticleNavigatorSkeleton,
  useArticleNavigatorStore,
  getArticleAncestorDirectoryPaths,
  type ArticleNavigatorHandle,
} from "@/features/folder-context";
import { FolderSearchPanel, useFolderSearchStore } from "@/features/folder-search";
import { HelpDialog } from "@/features/help";
import { PreferencesDialog, useSettingsStore } from "@/features/preferences";
import { ReleaseNotesDialog } from "@/features/release-notes";
import {
  applyFolderReplacement,
  cancelFolderSearch,
  closeFolderSearch,
  FolderShortcutMenuItems,
  getDocumentName,
  getSessionMode,
  notifyOpenMarkdownFileError,
  openFolderSearchMatch,
  openFolderSearch,
  openMarkdownFileAtPath,
  searchFolderFurther,
  submitFolderSearch,
  useDocumentWatchers,
  useDocumentNotices,
  useFolderContextWatcher,
  useFolderSearchSession,
  useSessionStore,
  useWindowDocuments,
  useFileBookmark,
  useNamedFolders,
  useNamedFoldersStore,
  NamedFolderSelector,
  NamedFoldersDialog,
} from "@/features/session";
import { handleUnexpectedError } from "@/lib/errors";
import { useLocalization } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { SearchScopeMenu } from "./search-scope-menu";
import { StatusBar } from "./status-bar";
import { Titlebar } from "./titlebar";

const DeveloperTools = import.meta.env.DEV
  ? lazy(async () => {
      const module = await import("@/components/layout/developer-tools");

      return { default: module.DeveloperTools };
    })
  : null;

const DEFAULT_WINDOW_TITLE = "Leafdown";
const STACK_PANES_QUERY = "(width < 34rem)";

const handleOpenArticle = (path: string) => {
  void openMarkdownFileAtPath(path, { preview: true }).catch((error) => {
    notifyOpenMarkdownFileError(error);
  });
};

// An ordinary open keeps the preview tab holding the article, and replaces a preview open that is
// still reading it.
const handleKeepArticle = (path: string) => {
  void openMarkdownFileAtPath(path).catch((error) => {
    notifyOpenMarkdownFileError(error);
  });
};

const handleOpenBackgroundArticle = (path: string) => {
  void openMarkdownFileAtPath(path, { activate: false }).catch((error) => {
    notifyOpenMarkdownFileError(error);
  });
};

const handleActivateFolderSearchMatch = (...args: Parameters<typeof openFolderSearchMatch>) => {
  void openFolderSearchMatch(...args).catch((error) =>
    handleUnexpectedError(error, "openFolderSearchMatch"),
  );
};

const handleApplyFolderReplacement = () => {
  void applyFolderReplacement().catch((error) =>
    handleUnexpectedError(error, "applyFolderReplacement"),
  );
};

interface ShellProps {
  importTarget?: string;
  navigatorRef?: Ref<ArticleNavigatorHandle>;
  sessionRestored?: boolean;
}

export function Shell({ importTarget, navigatorRef, sessionRestored = true }: ShellProps) {
  useNamedFolders();
  const contextTransitioning = useNamedFoldersStore((state) => state.transitioning);
  useFolderContextWatcher();
  useDocumentWatchers();
  useDocumentNotices();
  useWindowDocuments(sessionRestored);
  useFolderSearchSession();

  const localization = useLocalization();
  const { t } = localization;
  const [simulatedRenderFailureId, setSimulatedRenderFailureId] = useState(0);
  const commands = useAppCommands();
  const sessionMode = useSessionStore(getSessionMode);
  const activeDocument = useSessionStore((state) => state.activeDocument);
  const tabs = useSessionStore((state) => state.tabs);
  const folderContext = useSessionStore((state) => state.folderContext);
  const folderContextLoadPath = useSessionStore((state) => state.folderContextLoad?.path ?? null);
  const sidebarVisible = useSettingsStore((state) => state.sidebarVisible);
  const showAllFiles = useSettingsStore((state) => state.showAllFiles);
  const fileIconStyle = useSettingsStore((state) => state.fileIconStyle);
  const folderSearchOpen = useFolderSearchStore((state) => state.open);
  const statusBarVisible = useSettingsStore((state) => state.statusBarVisible);
  const activeArticlePath = activeDocument?.status === "saved" ? activeDocument.path : null;
  const unsavedArticlePaths = tabs.flatMap(({ document }) =>
    document.status === "saved" && document.isDirty ? [document.path] : [],
  );
  const sidebarAvailable = commands.commandState("view.toggleSidebar").enabled;
  const sidebarShown = sidebarAvailable && sidebarVisible;
  const stackPanes = useMediaQuery(STACK_PANES_QUERY, { noSsr: true });
  const articleNavigatorShown = Boolean(folderContext || folderContextLoadPath) && sidebarVisible;
  const filterInputRef = useRef<HTMLInputElement>(null);
  const returningToFilter = useRef(false);
  const visibleFolderPath = sidebarVisible ? folderContext?.path : undefined;
  useEffect(() => {
    if (visibleFolderPath) return () => useArticleNavigatorStore.getState().setFilterQuery("");
  }, [visibleFolderPath]);
  useEffect(() => {
    if (!folderSearchOpen && returningToFilter.current) {
      returningToFilter.current = false;
      filterInputRef.current?.focus();
    }
  }, [folderSearchOpen]);
  const scopeMenu = (
    <SearchScopeMenu
      text={folderSearchOpen}
      onSwitch={() => {
        const search = useFolderSearchStore.getState();
        if (folderSearchOpen) {
          returningToFilter.current = true;
          search.closeFolderSearch();
        } else {
          const { filterQuery } = useArticleNavigatorStore.getState();
          if (filterQuery.trim()) search.setQuery(filterQuery);
          openFolderSearch();
        }
      }}
    />
  );
  const welcomeGlowShown = sessionMode === "welcome" && !articleNavigatorShown;
  const statusBarShown = activeDocument !== null && statusBarVisible;
  const windowTitle = activeDocument
    ? t("shell.windowTitle", { name: getDocumentName(activeDocument, t) })
    : DEFAULT_WINDOW_TITLE;

  useEffect(() => {
    void getCurrentWindow()
      .setTitle(windowTitle)
      .catch((error) => handleUnexpectedError(error, "setWindowTitle"));
  }, [windowTitle]);

  return (
    <>
      <Titlebar
        actions={
          <>
            {DeveloperTools && (
              <Suspense fallback={null}>
                <DeveloperTools
                  onSimulateRenderFailure={() =>
                    setSimulatedRenderFailureId((failureId) => failureId + 1)
                  }
                />
              </Suspense>
            )}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={t(sidebarShown ? "shell.sidebar.hide" : "shell.sidebar.show")}
                    aria-pressed={sidebarShown}
                    disabled={!sidebarAvailable}
                    focusableWhenDisabled
                    onClick={() => commands.executeCommand("view.toggleSidebar")}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                    className="text-muted-foreground aria-disabled:opacity-50"
                  />
                }
              >
                {sidebarShown ? (
                  <PanelLeftCloseIcon data-icon="inline-start" />
                ) : (
                  <PanelLeftOpenIcon data-icon="inline-start" />
                )}
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {t(
                  sidebarAvailable
                    ? sidebarShown
                      ? "shell.sidebar.hide"
                      : "shell.sidebar.show"
                    : "shell.sidebar.unavailable",
                )}
              </TooltipContent>
            </Tooltip>
          </>
        }
      >
        <div
          data-testid="menu-bar-host"
          className="flex h-8 min-w-0 [scrollbar-width:none] items-center max-[36rem]:order-last max-[36rem]:basis-full max-[36rem]:overflow-x-auto max-[36rem]:px-2"
        >
          <CommandMenubar
            calloutTypes={commands.calloutTypes}
            commandState={commands.commandState}
            fileEncodingLabel={
              activeDocument?.status === "saved"
                ? formatDocumentEncoding(activeDocument.fileEncoding, localization)
                : null
            }
            onExecute={commands.executeCommand}
            onOpenRecentFile={commands.openRecentFile}
            onOpenRecentFolder={commands.openRecentFolder}
            recentFiles={commands.recentItems.recentFiles}
            recentFolders={commands.recentItems.recentFolders}
            reopenWithEncoding={commands.reopenWithEncoding}
          />
        </div>
      </Titlebar>
      <div className="relative flex min-h-0 flex-1 flex-col" data-session-mode={sessionMode}>
        {/* Scoped below the titlebar so a surface crash leaves the window draggable and the
            developer tools reachable. */}
        <UnexpectedErrorBoundary>
          <div
            data-testid="document-workspace-host"
            inert={contextTransitioning}
            className={cn(
              "flex min-h-0 flex-1 overflow-y-auto px-3 pt-1",
              statusBarShown ? "pb-0" : "pb-3",
              welcomeGlowShown && "welcome-glow",
            )}
          >
            <ResizablePanelGroup
              className={cn(
                "flex-1",
                stackPanes && articleNavigatorShown ? "min-h-[22rem]" : "min-h-0",
              )}
              orientation={stackPanes ? "vertical" : "horizontal"}
            >
              {articleNavigatorShown && (
                <>
                  <ResizablePanel
                    defaultSize={stackPanes ? "42%" : 256}
                    groupResizeBehavior={
                      stackPanes ? "preserve-relative-size" : "preserve-pixel-size"
                    }
                    id="article-navigator"
                    maxSize={stackPanes ? "65%" : 480}
                    minSize={stackPanes ? "8rem" : 192}
                  >
                    <aside
                      aria-label={t(
                        folderSearchOpen ? "shell.folderSearch" : "shell.articleNavigator",
                      )}
                      data-testid="article-navigator-host"
                      data-external-drop-navigator=""
                      className="flex size-full min-h-0 min-w-0 surface-enter flex-col"
                    >
                      {!folderContext ? (
                        folderContextLoadPath && (
                          <ArticleNavigatorSkeleton folderPath={folderContextLoadPath} />
                        )
                      ) : folderSearchOpen ? (
                        <FolderSearchPanel
                          scopeMenu={scopeMenu}
                          folderSelector={<NamedFolderSelector />}
                          folderName={folderContext.tree.name}
                          folderPath={folderContext.path}
                          actions={{
                            openFile: handleKeepArticle,
                            openBackground: handleOpenBackgroundArticle,
                            openMatch: handleActivateFolderSearchMatch,
                            reveal: (path) => {
                              const ancestors = getArticleAncestorDirectoryPaths(
                                folderContext.tree,
                                path,
                              );
                              return ancestors && (() => revealFileInSidebar(path, ancestors));
                            },
                            openLocation: ARTICLE_NAVIGATOR_ENTRY_ACTIONS.revealEntry,
                            copyPath: ARTICLE_NAVIGATOR_ENTRY_ACTIONS.copyPath,
                            copyMatch: ARTICLE_NAVIGATOR_ENTRY_ACTIONS.copyText,
                          }}
                          onApply={handleApplyFolderReplacement}
                          onCancel={cancelFolderSearch}
                          onClose={closeFolderSearch}
                          onSearchFurther={searchFolderFurther}
                          onSubmit={submitFolderSearch}
                        />
                      ) : (
                        <ArticleNavigator
                          filterInputRef={filterInputRef}
                          scopeMenu={scopeMenu}
                          fileBookmarkItem={renderFileBookmarkItem}
                          folderShortcutItems={renderFolderShortcutItems}
                          folderSelector={<NamedFolderSelector />}
                          actions={ARTICLE_NAVIGATOR_ENTRY_ACTIONS}
                          activeArticlePath={activeArticlePath}
                          fileIconStyle={fileIconStyle}
                          folderContext={folderContext}
                          importTarget={importTarget}
                          ref={navigatorRef}
                          viewMenu={<NavigatorViewMenu commands={commands} />}
                          onOpenBackgroundArticle={handleOpenBackgroundArticle}
                          onKeepArticle={handleKeepArticle}
                          onOpenArticle={handleOpenArticle}
                          showAllFiles={showAllFiles}
                          unsavedArticlePaths={unsavedArticlePaths}
                        />
                      )}
                    </aside>
                  </ResizablePanel>
                  <ResizableHandle aria-label={t("shell.resizeArticleNavigator")} withHandle />
                </>
              )}

              <ResizablePanel
                className="min-w-0"
                id="document-surface"
                minSize={stackPanes ? "13rem" : 320}
              >
                <main
                  aria-label={t("shell.documentSurface")}
                  data-testid="document-surface-host"
                  data-external-drop-welcome={sessionMode === "welcome" ? "" : undefined}
                  className={cn("size-full min-w-0", !welcomeGlowShown && "bg-background")}
                >
                  {sessionMode === "welcome" && <WelcomeScreen />}
                  {sessionMode !== "welcome" && (
                    <DocumentTabs
                      drawingEnabled={commands.commandState("view.drawing").enabled}
                      onOpenDocument={() => commands.executeCommand("file.open")}
                      onOpenDrawing={() => commands.executeCommand("view.drawing")}
                      newDocumentLabel={t(getCommandLabelId("file.new"))}
                      onNewDocument={() => commands.executeCommand("file.new")}
                    >
                      {sessionMode === "folder-only" &&
                        folderContext &&
                        (folderContext.isEmpty ? (
                          <EmptyFolderScreen
                            onNewDocument={() => commands.executeCommand("file.new")}
                            onOpenFolder={() => commands.executeCommand("file.openFolder")}
                          />
                        ) : (
                          <FolderOnlyScreen
                            onNewDocument={() => commands.executeCommand("file.new")}
                            onShowSidebar={() => commands.executeCommand("view.toggleSidebar")}
                            sidebarShown={sidebarShown}
                          />
                        ))}
                    </DocumentTabs>
                  )}
                </main>
              </ResizablePanel>
            </ResizablePanelGroup>
          </div>
          {statusBarShown && (
            <StatusBar
              activeDocument={activeDocument}
              commandState={commands.commandState}
              onExecute={commands.executeCommand}
              reopenWithEncoding={commands.reopenWithEncoding}
            />
          )}
          {simulatedRenderFailureId > 0 && (
            <DeveloperRenderFailure key={simulatedRenderFailureId} />
          )}
        </UnexpectedErrorBoundary>

        <div
          id="modal-layer"
          data-testid="modal-layer-host"
          className="pointer-events-none absolute inset-0 z-80"
        />
        <PreferencesDialog
          open={commands.preferencesOpen}
          onOpenChange={commands.setPreferencesOpen}
          renderTypographyPreview={(typography) => <DocumentTypographyPreview {...typography} />}
        />
        <CommandPalette
          commandState={commands.commandState}
          onExecute={commands.executeCommand}
          onOpenChange={commands.setCommandPaletteOpen}
          open={commands.commandPaletteOpen}
        />
        <DiagnosticsDialog
          open={commands.diagnosticsOpen}
          onOpenChange={commands.setDiagnosticsOpen}
        />
        <AboutDialog open={commands.aboutOpen} onOpenChange={commands.setAboutOpen} />
        <HelpDialog page={commands.helpPage} onPageChange={commands.setHelpPage} />
        <ReleaseNotesDialog />
        <KeyboardShortcutsDialog
          open={commands.keyboardShortcutsOpen}
          onOpenChange={commands.setKeyboardShortcutsOpen}
        />
        <ConfirmationDialog />
        <NamedFoldersDialog />
      </div>
    </>
  );
}

function DeveloperRenderFailure(): never {
  throw new Error("Developer tools simulated document surface render failure.");
}

const ARTICLE_SORT_COMMANDS = [
  "view.sort.name",
  "view.sort.modifiedDate",
  "view.sort.type",
] as const;

function NavigatorViewMenu({ commands }: { commands: ReturnType<typeof useAppCommands> }) {
  const { t } = useLocalization();
  const { commandState, executeCommand } = commands;
  const showAll = commandState("view.showAllFiles");
  const selected = ARTICLE_SORT_COMMANDS.find((id) => {
    const state = commandState(id);
    return state.enabled && state.checked;
  });

  return (
    <>
      <ContextMenuGroup>
        <ContextMenuSub>
          <ContextMenuSubTrigger
            className="gap-2"
            disabled={ARTICLE_SORT_COMMANDS.every((id) => !commandState(id).enabled)}
          >
            <ArrowDownAZIcon />
            {t("menu.view.sortArticlesBy")}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuRadioGroup
              value={selected ?? null}
              onValueChange={(id) => {
                if (id) executeCommand(id);
              }}
            >
              {ARTICLE_SORT_COMMANDS.map((id) => (
                <ContextMenuRadioItem key={id} value={id} disabled={!commandState(id).enabled}>
                  {t(getCommandLabelId(id))}
                </ContextMenuRadioItem>
              ))}
            </ContextMenuRadioGroup>
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuCheckboxItem
          checked={showAll.enabled && showAll.checked}
          disabled={!showAll.enabled}
          onCheckedChange={() => executeCommand("view.showAllFiles")}
        >
          {t(getCommandLabelId("view.showAllFiles"))}
        </ContextMenuCheckboxItem>
        <ContextMenuItem
          disabled={!commandState("view.collapseAllFolders").enabled}
          onClick={() => executeCommand("view.collapseAllFolders")}
        >
          <ChevronsDownUpIcon />
          {t(getCommandLabelId("view.collapseAllFolders"))}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!commandState("view.expandAllFolders").enabled}
          onClick={() => executeCommand("view.expandAllFolders")}
        >
          <ChevronsUpDownIcon />
          {t(getCommandLabelId("view.expandAllFolders"))}
        </ContextMenuItem>
      </ContextMenuGroup>
      <ContextMenuSeparator />
    </>
  );
}

const renderFileBookmarkItem = (path: string) => <FileBookmarkItem path={path} />;
const renderFolderShortcutItems = (path: string) => <FolderShortcutMenuItems path={path} />;

interface FileBookmarkItemProps {
  path: string;
}
function FileBookmarkItem({ path }: FileBookmarkItemProps) {
  const { t } = useLocalization();
  const { label, busy, toggle } = useFileBookmark(path);
  return (
    <ContextMenuItem disabled={busy} onClick={toggle}>
      <BookmarkIcon />
      {t(label)}
    </ContextMenuItem>
  );
}
