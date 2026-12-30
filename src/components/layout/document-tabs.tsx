import { Tabs } from "@base-ui/react/tabs";
import {
  CopyXIcon,
  FilePlusIcon,
  FolderOpenIcon,
  PenToolIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

import { DocumentScreen } from "@/components/screens/document-screen";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { getArticlePaths } from "@/features/folder-context";
import {
  activateDocumentTab,
  getDocumentName,
  keepDocumentTab,
  useSessionStore,
  type DocumentTab,
} from "@/features/session";
import { isContextMenuKey, openContextMenuAtElement } from "@/lib/contextMenu";
import { useLocalization, type Translate } from "@/lib/i18n";
import { getPathIdentityKey, getPathParts } from "@/lib/path";
import { cn } from "@/lib/utils";

import { closeTab, closeTabs, DocumentTabMenu, TabMenuShortcut } from "./document-tab-menu";
import { FileReview } from "./file-review";

interface DocumentTabsProps {
  children?: ReactNode;
  drawingEnabled: boolean;
  onOpenDrawing: () => void;
  onOpenDocument: () => void;
  newDocumentLabel: string;
  onNewDocument: () => void;
}

interface TabLabel {
  name: string;
  /** The parent folder's name, shown only while another tab has the same name. */
  folder: string | null;
}

interface TabMenuTrigger {
  tabId: string | null;
  focusElement: HTMLElement | null;
}

const MIDDLE_MOUSE_BUTTON = 1;

const getTabLabels = (tabs: readonly DocumentTab[], t: Translate): TabLabel[] => {
  const names = tabs.map((tab) => getDocumentName(tab.document, t));
  const nameCounts = new Map<string, number>();

  for (const name of names) {
    const key = name.toLocaleLowerCase();
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }

  return tabs.map(({ document }, index) => {
    const name = names[index];
    const isShared = (nameCounts.get(name.toLocaleLowerCase()) ?? 0) > 1;

    return {
      name,
      folder:
        isShared && document.status === "saved"
          ? getPathParts(getPathParts(document.path).parent).name || null
          : null,
    };
  });
};

// Pressing the close mark must not select its tab before closing it.
const handleClosePress = (event: MouseEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

/** The open documents of the window: a strip of tabs above the active document's editor. */
export function DocumentTabs({
  children,
  newDocumentLabel,
  onNewDocument,
  drawingEnabled,
  onOpenDocument,
  onOpenDrawing,
}: DocumentTabsProps) {
  const { t } = useLocalization();
  const tabs = useSessionStore((state) => state.tabs);
  const activeTabId = useSessionStore((state) => state.activeTabId);
  const folderContext = useSessionStore((state) => state.folderContext);
  const wikiCompletionPaths = folderContext ? getArticlePaths(folderContext.tree) : [];
  const drawingPaths = Array.from(
    new Map(
      [
        ...wikiCompletionPaths,
        ...tabs.flatMap(({ document }) => (document.status === "saved" ? [document.path] : [])),
      ].map((path) => [getPathIdentityKey(path), path]),
    ).values(),
  );
  const listRef = useRef<HTMLDivElement>(null);
  const stripSpaceRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<TabMenuTrigger | null>(null);
  const menuFocusRef = useRef<HTMLElement | null>(null);
  const newDocumentOnClose = useRef(false);
  const [outlinePinned, setOutlinePinned] = useState(false);
  const [menuTabId, setMenuTabId] = useState<string | null>();
  const menuTab = tabs.find((tab) => tab.id === menuTabId);
  const labels = getTabLabels(tabs, t);

  const prepareMenu = (target: EventTarget) => {
    const element = target instanceof Element ? target : null;
    if (element?.closest("[data-tab-strip-control]")) {
      return false;
    }

    const tab = element?.closest<HTMLElement>("[data-document-tab-id]");
    menuTriggerRef.current = {
      tabId: tab?.dataset.documentTabId ?? null,
      focusElement: tab ?? stripSpaceRef.current,
    };
    return true;
  };

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return undefined;

    const revealTab = (tab = list.querySelector<HTMLElement>("[data-active]")) =>
      tab?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    revealTab();

    if (typeof ResizeObserver === "undefined") return undefined;
    let width = list.clientWidth;
    const observer = new ResizeObserver(() => {
      const nextWidth = list.clientWidth;
      if (nextWidth < width) {
        revealTab(list.querySelector<HTMLElement>('[role="tab"]:focus') ?? undefined);
      }
      width = nextWidth;
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [activeTabId, tabs.length]);

  return (
    <Tabs.Root
      className="flex size-full min-h-0 flex-col"
      onValueChange={(tabId: string) => activateDocumentTab(tabId)}
      value={activeTabId}
    >
      <ContextMenu
        open={menuTabId === null || menuTab !== undefined}
        onOpenChangeComplete={(open) => {
          if (!open && newDocumentOnClose.current) {
            newDocumentOnClose.current = false;
            onNewDocument();
          }
        }}
        onOpenChange={(open) => {
          const trigger = open ? menuTriggerRef.current : null;
          if (trigger) {
            menuFocusRef.current = trigger.focusElement;
          }
          setMenuTabId(trigger?.tabId);
        }}
      >
        <ContextMenuTrigger
          className="flex h-10 shrink-0 items-center gap-1 pb-1"
          data-external-drop-tabs=""
          onContextMenu={(event) => {
            if (!prepareMenu(event.target)) {
              event.preventBaseUIHandler();
            }
          }}
          onKeyDown={(event) => {
            const target = event.target;
            if (
              isContextMenuKey(event) &&
              target instanceof HTMLElement &&
              (target.dataset.documentTabId || target === stripSpaceRef.current)
            ) {
              event.preventDefault();
              event.stopPropagation();
              openContextMenuAtElement(target);
            }
          }}
          onTouchStart={(event) => {
            if (!prepareMenu(event.target)) {
              event.preventBaseUIHandler();
            }
          }}
        >
          {tabs.length > 0 && (
            <Tabs.List
              aria-label={t("shell.documentTabs")}
              className="flex h-full min-w-0 [scrollbar-width:none] items-stretch gap-1 overflow-x-auto"
              data-testid="document-tab-list"
              onWheel={(event) => {
                if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
                  event.currentTarget.scrollLeft += event.deltaY;
                }
              }}
              ref={listRef}
            >
              {tabs.map((tab, index) => (
                <DocumentTabItem
                  key={tab.id}
                  label={labels[index]}
                  onClose={() => closeTab(tab.id)}
                  tab={tab}
                />
              ))}
            </Tabs.List>
          )}
          <Button
            aria-label={newDocumentLabel}
            className="size-7 shrink-0 text-muted-foreground"
            data-tab-strip-control=""
            onClick={onNewDocument}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            <PlusIcon className="size-4" data-icon="inline-start" />
          </Button>
          <div
            aria-label={t("shell.documentTabs.strip")}
            className="h-full min-w-4 flex-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="document-tab-strip-space"
            ref={stripSpaceRef}
            role="group"
            tabIndex={0}
          />
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label={t("command.view.drawing")}
                  disabled={!drawingEnabled}
                  onClick={onOpenDrawing}
                  size="icon-xs"
                  variant="ghost"
                  className="size-7 shrink-0 text-muted-foreground"
                  data-tab-strip-control=""
                >
                  <PenToolIcon />
                </Button>
              }
            />
            <TooltipContent side="bottom">{t("command.view.drawing")}</TooltipContent>
          </Tooltip>
        </ContextMenuTrigger>
        <ContextMenuContent
          aria-label={
            menuTab
              ? t("shell.documentTabs.menu.document", {
                  name: getDocumentName(menuTab.document, t),
                })
              : t("shell.documentTabs.strip")
          }
          className="min-w-52"
          finalFocus={() => {
            const target = menuFocusRef.current;
            menuFocusRef.current = null;
            if (!target) {
              return false;
            }
            return target.isConnected
              ? target
              : (listRef.current?.querySelector<HTMLElement>("[data-active]") ??
                  stripSpaceRef.current ??
                  false);
          }}
        >
          {menuTab ? (
            <DocumentTabMenu
              activeTabId={activeTabId}
              folderContext={folderContext}
              onReveal={() => {
                menuFocusRef.current = null;
              }}
              tab={menuTab}
              tabs={tabs}
            />
          ) : (
            menuTabId === null && (
              <>
                <ContextMenuGroup>
                  <ContextMenuItem
                    onClick={() => {
                      menuFocusRef.current = null;
                      newDocumentOnClose.current = true;
                    }}
                  >
                    <FilePlusIcon />
                    {t("shell.documentTabs.menu.new")}
                    <TabMenuShortcut command="file.new" />
                  </ContextMenuItem>
                  <ContextMenuItem onClick={onOpenDocument}>
                    <FolderOpenIcon />
                    {t("command.file.open")}
                    <TabMenuShortcut command="file.open" />
                  </ContextMenuItem>
                </ContextMenuGroup>
                <ContextMenuSeparator />
                <ContextMenuGroup>
                  <ContextMenuItem
                    disabled={!tabs.length}
                    onClick={() => closeTabs(tabs.map((tab) => tab.id))}
                  >
                    <CopyXIcon />
                    {t("shell.documentTabs.menu.closeAllTabs")}
                  </ContextMenuItem>
                </ContextMenuGroup>
              </>
            )
          )}
        </ContextMenuContent>
      </ContextMenu>
      {tabs.length === 0 && (
        <div className="min-h-0 flex-1 overflow-auto [container:placeholder/size]">{children}</div>
      )}
      {tabs.map((tab) => (
        <Tabs.Panel
          className="min-h-0 flex-1 outline-none"
          data-testid="document-tab-panel"
          key={tab.id}
          keepMounted
          value={tab.id}
        >
          <DocumentScreen
            outlinePinned={outlinePinned}
            onOutlinePinnedChange={setOutlinePinned}
            active={tab.id === activeTabId}
            tab={tab}
            drawingPaths={drawingPaths}
            wikiCompletionPaths={wikiCompletionPaths}
          />
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  );
}

interface DocumentTabItemProps {
  label: TabLabel;
  onClose: () => void;
  tab: DocumentTab;
}

function DocumentTabItem({ label, onClose, tab }: DocumentTabItemProps) {
  const { t } = useLocalization();
  const { document } = tab;

  return (
    <>
      {" "}
      <Tooltip>
        <TooltipTrigger
          disabled={document.status !== "saved"}
          render={
            <Tabs.Tab
              aria-label={t("shell.documentTabs.tab", {
                name: label.name,
                folder: label.folder ?? "none",
                unsaved: document.isDirty ? "true" : "false",
                preview: tab.preview ? "true" : "false",
              })}
              className={cn(
                "group/tab active-item-marker flex max-w-64 min-w-28 shrink surface-enter items-center gap-2 rounded-md py-0 pr-1.5 pl-3 text-sm text-muted-foreground outline-none select-none",
                "transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-reduce:transition-none",
                tab.preview && "italic",
              )}
              data-preview={tab.preview || undefined}
              data-document-tab-id={tab.id}
              data-testid="document-tab"
              onAuxClick={(event) => {
                if (event.button === MIDDLE_MOUSE_BUTTON) {
                  event.preventDefault();
                  onClose();
                }
              }}
              onDoubleClick={() => keepDocumentTab(tab.id)}
              onMouseDown={(event) => {
                // A middle press would otherwise start the webview's autoscroll.
                if (event.button === MIDDLE_MOUSE_BUTTON) {
                  event.preventDefault();
                }
              }}
              value={tab.id}
            />
          }
        >
          {/* Only the hidden medium-weight copy sizes the tab, so activating it moves no tab.
            The padding, cancelled by negative margins, lets a slanted preview name's
            letters overhang their advance width without being clipped or resizing the tab. */}
          <span
            className="relative -mx-[0.2em] min-w-0 flex-1 overflow-hidden px-[0.2em] whitespace-nowrap after:invisible after:font-medium after:content-[attr(data-label)]"
            data-label={label.folder ? `${label.name} ${label.folder}` : label.name}
          >
            <span className="absolute inset-0 truncate px-[0.2em]">
              {label.name}
              {label.folder && <span className="text-muted-foreground"> {label.folder}</span>}
            </span>
          </span>
          <span
            aria-hidden
            className="grid size-6 shrink-0 place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground motion-reduce:transition-none"
            data-testid="document-tab-close"
            data-unsaved={document.isDirty || undefined}
            onClick={(event) => {
              handleClosePress(event);
              onClose();
            }}
            onMouseDown={handleClosePress}
            onPointerDown={(event) => event.stopPropagation()}
          >
            {document.isDirty && (
              <span className="size-2 rounded-full bg-current group-hover/tab:hidden" />
            )}
            <XIcon
              className={cn(
                "size-4",
                document.isDirty
                  ? "hidden group-hover/tab:block"
                  : "invisible group-hover/tab:visible group-data-active/tab:visible",
              )}
            />
          </span>
        </TooltipTrigger>
        {document.status === "saved" && (
          <TooltipContent side="bottom">{document.path}</TooltipContent>
        )}
      </Tooltip>
      {document.status === "saved" && document.externalChange && <FileReview tab={tab} />}
    </>
  );
}
