import {
  CopyXIcon,
  FilePlusIcon,
  FileQuestionMarkIcon,
  FolderOpenIcon,
  PenToolIcon,
  PlusIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { getArticlePaths } from "@/features/folder-context";
import {
  activateDocumentTab,
  DocumentBreadcrumbs,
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
import { TAB_REORDER_DURATION_MS, useDocumentTabDrag } from "./useDocumentTabDrag";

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

interface TabReview {
  tab: DocumentTab;
  anchor: HTMLElement;
}

const MIDDLE_MOUSE_BUTTON = 1;
const TAB_FACE =
  "group/tab active-item-marker flex w-full min-w-0 items-center gap-2 rounded-md bg-[color-mix(in_oklab,var(--foreground)_5%,var(--card))] py-0 pr-1.5 pl-3 text-sm font-medium text-muted-foreground outline-none select-none [&[aria-selected=true]]:!bg-primary/15 [&[data-active=true]]:!bg-primary/15";
const TAB_MARK_SLOT = "grid size-6 shrink-0 place-items-center rounded-sm text-muted-foreground";

const getTabExternalChange = ({ document }: DocumentTab) =>
  document.status === "saved" ? document.externalChange : null;

const getTabShift = (index: number, source: number, target: number, step: number) => {
  if (target < 0 || source < 0) return 0;
  if (index >= target && index < source) return step;
  if (index <= target && index > source) return -step;
  return 0;
};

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
  const activeDocument = useSessionStore((state) => state.activeDocument);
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
  const moveTab = useSessionStore((state) => state.moveTab);
  const { drag, resetClick, start, suppressClick } = useDocumentTabDrag(moveTab);
  const stripSpaceRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<TabMenuTrigger | null>(null);
  const menuFocusRef = useRef<HTMLElement | null>(null);
  const newDocumentOnClose = useRef(false);
  const reviewOnClose = useRef<TabReview | null>(null);
  const [review, setReview] = useState<TabReview | null>(null);
  const [outlinePinned, setOutlinePinned] = useState(false);
  const [menuTabId, setMenuTabId] = useState<string | null>();
  const menuTab = tabs.find((tab) => tab.id === menuTabId);
  const labels = getTabLabels(tabs, t);
  const draggedIndex = tabs.findIndex((tab) => tab.id === drag?.tabId);
  const targetIndex = tabs.findIndex((tab) => tab.id === drag?.drop?.tabId);
  const draggedTab = tabs[draggedIndex];
  const draggedChange = draggedTab && getTabExternalChange(draggedTab);
  const reviewTab =
    review &&
    tabs.find(
      (tab) =>
        tab.id === review.tab.id && getTabExternalChange(tab) === getTabExternalChange(review.tab),
    );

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

  // The editor panels keep their DOM position when only the tab strip is reordered.
  const panels = tabs.toSorted((a, b) => a.id.localeCompare(b.id));

  return (
    <Tabs
      className="size-full min-h-0 gap-0"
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
          if (!open && reviewOnClose.current) {
            setReview(reviewOnClose.current);
            reviewOnClose.current = null;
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
          className="flex h-11 shrink-0 items-center gap-2 pb-2"
          data-external-drop-tabs=""
          onClickCapture={suppressClick}
          onPointerDownCapture={resetClick}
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
            <TabsList
              variant={null}
              aria-label={t("shell.documentTabs")}
              className="group/tab-list flex h-full min-w-0 [scrollbar-width:none] items-stretch gap-2 overflow-x-auto"
              data-reordering={drag?.phase === "dragging" ? "" : undefined}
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
                  animateShift={Boolean(drag && drag.phase !== "dropped")}
                  dragging={drag?.tabId === tab.id}
                  key={tab.id}
                  label={labels[index]}
                  onClose={() => closeTab(tab.id)}
                  onReorderStart={
                    tabs.length > 1
                      ? (event) => {
                          if (listRef.current) start(event, tab.id, listRef.current);
                        }
                      : undefined
                  }
                  reordering={Boolean(drag)}
                  shift={getTabShift(index, draggedIndex, targetIndex, drag?.step ?? 0)}
                  tab={tab}
                />
              ))}
            </TabsList>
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
              onReview={() => {
                const anchor = menuFocusRef.current;
                if (anchor) reviewOnClose.current = { tab: menuTab, anchor };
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
      {review && reviewTab && (
        <FileReview
          target={{ tab: reviewTab, anchor: review.anchor, onClose: () => setReview(null) }}
        />
      )}
      {drag &&
        draggedTab &&
        createPortal(
          <div
            aria-hidden
            data-testid="document-tab-drag-preview"
            className={cn(
              "pointer-events-none fixed top-0 left-0 z-50 rounded-md bg-background",
              drag.phase !== "dragging" &&
                "transition-[translate] ease-out motion-reduce:transition-none",
            )}
            style={{
              width: drag.width,
              height: drag.height,
              translate: `${drag.x}px ${drag.y}px`,
              transitionDuration: `${TAB_REORDER_DURATION_MS}ms`,
            }}
          >
            <div
              className={cn(
                TAB_FACE,
                "size-full bg-accent text-foreground",
                draggedTab.preview && "italic",
              )}
              data-active={draggedTab.id === activeTabId ? "true" : undefined}
            >
              <TabLabelText label={labels[draggedIndex]} warning={Boolean(draggedChange)} />
              <span className={TAB_MARK_SLOT}>
                <XIcon className="size-4 text-primary" />
              </span>
            </div>
          </div>,
          window.document.body,
        )}
      {activeTabId && activeDocument?.status === "saved" && (
        <DocumentBreadcrumbs
          key={getPathIdentityKey(activeDocument.path)}
          path={activeDocument.path}
          tabId={activeTabId}
        />
      )}
      {tabs.length === 0 && (
        <div className="min-h-0 flex-1 overflow-auto [container:placeholder/size]">{children}</div>
      )}
      {panels.map((tab) => (
        <TabsContent
          variant={null}
          className="min-h-0"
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
        </TabsContent>
      ))}
    </Tabs>
  );
}

interface DocumentTabItemProps {
  animateShift: boolean;
  dragging: boolean;
  label: TabLabel;
  onClose: () => void;
  onReorderStart?: (event: PointerEvent<HTMLElement>) => void;
  reordering: boolean;
  shift: number;
  tab: DocumentTab;
}

function DocumentTabItem({
  animateShift,
  dragging,
  label,
  onClose,
  onReorderStart,
  reordering,
  shift,
  tab,
}: DocumentTabItemProps) {
  const { t } = useLocalization();
  const { document } = tab;
  const change = getTabExternalChange(tab);
  const status = change
    ? t("statusBar.documentState", {
        state: change.kind === "missing" ? "missing" : "changedOnDisk",
      })
    : undefined;

  return (
    <div className="flex max-w-64 min-w-28 shrink" data-tab-slot={tab.id}>
      <Tooltip>
        <TooltipTrigger
          disabled={document.status !== "saved" || reordering}
          render={
            <TabsTrigger
              variant={null}
              aria-description={status}
              aria-label={t("shell.documentTabs.tab", {
                name: label.name,
                folder: label.folder ?? "none",
                unsaved: document.isDirty ? "true" : "false",
                preview: tab.preview ? "true" : "false",
              })}
              className={cn(
                TAB_FACE,
                "surface-enter hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-reduce:transition-none",
                animateShift
                  ? "transition-[color,background-color,translate] ease-out"
                  : "transition-colors",
                tab.preview && "italic",
                dragging && "opacity-0",
                onReorderStart && "cursor-grab group-data-reordering/tab-list:cursor-grabbing",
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
              onPointerDown={onReorderStart}
              onMouseDown={(event) => {
                // A middle press would otherwise start the webview's autoscroll.
                if (event.button === MIDDLE_MOUSE_BUTTON) {
                  event.preventDefault();
                }
              }}
              style={
                animateShift
                  ? {
                      translate: `${shift}px`,
                      transitionDuration: `${TAB_REORDER_DURATION_MS}ms`,
                    }
                  : undefined
              }
              value={tab.id}
            />
          }
        >
          <TabLabelText label={label} warning={Boolean(change)} />
          <span
            aria-hidden
            className={cn(
              TAB_MARK_SLOT,
              "cursor-pointer transition-colors hover:bg-foreground/10 hover:text-foreground motion-reduce:transition-none",
            )}
            data-testid="document-tab-close"
            data-unsaved={document.isDirty || undefined}
            onClick={(event) => {
              handleClosePress(event);
              onClose();
            }}
            onMouseDown={handleClosePress}
            onPointerDown={(event) => event.stopPropagation()}
          >
            {(change || document.isDirty) && (
              <span className="grid place-items-center group-hover/tab:hidden">
                <TabRestingMark change={change?.kind} dirty={document.isDirty} />
              </span>
            )}
            <XIcon
              className={cn(
                "size-4 text-primary",
                change || document.isDirty
                  ? "hidden group-hover/tab:block"
                  : "invisible group-hover/tab:visible group-data-active/tab:visible",
              )}
            />
          </span>
        </TooltipTrigger>
        {document.status === "saved" && (
          <TooltipContent side="bottom">
            {document.path}
            {status && <span className="block">{status}</span>}
          </TooltipContent>
        )}
      </Tooltip>
    </div>
  );
}

function TabLabelText({ label, warning }: { label: TabLabel; warning: boolean }) {
  return (
    // The padding lets slanted preview letters overhang without widening the tab.
    <span
      className={cn("-mx-[0.2em] min-w-0 flex-1 truncate px-[0.2em]", warning && "text-warning")}
    >
      {label.name}
      {label.folder && <span className="text-muted-foreground"> {label.folder}</span>}
    </span>
  );
}

function TabRestingMark({ change, dirty }: { change?: "missing" | "modified"; dirty: boolean }) {
  if (!change) return dirty && <span className="size-2 rounded-full bg-primary" />;
  const Icon = change === "missing" ? FileQuestionMarkIcon : RefreshCwIcon;
  return (
    <span className="relative text-warning" data-tab-warning={change}>
      <Icon className="size-4" />
      {dirty && (
        <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-primary ring-1 ring-card" />
      )}
    </span>
  );
}
