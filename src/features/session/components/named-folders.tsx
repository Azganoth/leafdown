import {
  PencilLineIcon,
  BookmarkIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  FileTextIcon,
  FolderIcon,
  BookmarkPlusIcon,
  EllipsisIcon,
  HistoryIcon,
  SearchIcon,
  SquareArrowOutUpRightIcon,
} from "lucide-react";
import { useRef, useState, type ComponentProps, type ReactElement } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Bookmark } from "@/features/storage";
import { handleRowContextMenuKey, openContextMenuAtElement } from "@/lib/contextMenu";
import { useLocalization } from "@/lib/i18n";
import { getPathParts, isSamePath } from "@/lib/path";
import { cn } from "@/lib/utils";

import {
  activateNamedFolder,
  keepNamedFolder,
  openFolderInNewWindow,
  removeNamedFolder,
  runNamedFolderAction,
  showNamedFolders,
  toggleFolderBookmark,
} from "../services/namedFolderWorkflows";
import { openBookmark } from "../services/openSession";
import { useNamedFoldersStore } from "../stores/namedFolders";
import { getSessionFolderPath, useSessionStore } from "../stores/session";
import { bookmarkLocations } from "../utils/bookmarkLocations";
import { NamedFolderDialog } from "./named-folder-dialog";

interface FolderShortcutMenuItemsProps {
  path: string;
}

export function FolderShortcutMenuItems({ path }: FolderShortcutMenuItemsProps) {
  const { t } = useLocalization();
  const bookmark = useNamedFoldersStore((state) =>
    state.folders.find((entry) => !entry.isFile && isSamePath(entry.path, path)),
  );
  const busy = useNamedFoldersStore((state) => state.transitioning);
  return (
    <>
      <ContextMenuItem disabled={busy} onClick={() => void openFolderInNewWindow(path)}>
        <SquareArrowOutUpRightIcon />
        {t("session.bookmarks.newWindow")}
      </ContextMenuItem>
      <ContextMenuItem disabled={busy} onClick={() => void toggleFolderBookmark(path, bookmark)}>
        <BookmarkIcon />
        {t(bookmark ? "session.bookmarks.remove" : "session.bookmarks.keep")}
      </ContextMenuItem>
    </>
  );
}

export function NamedFolderSelector() {
  const { t } = useLocalization();
  const folders = useNamedFoldersStore((state) => state.folders);
  const activeId = useNamedFoldersStore((state) => state.activeId);
  const path = useSessionStore(getSessionFolderPath);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button variant="ghost" size="sm" className="min-w-0 flex-1 justify-start" />}
      >
        <span className="min-w-0 flex-1 truncate text-left">
          {folders.find((folder) => !folder.isFile && folder.contextId === activeId)?.name ??
            (path ? getPathParts(path).name : t("session.bookmarks.title"))}
        </span>
        <ChevronsUpDownIcon />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-[var(--available-height)] w-80 max-w-[calc(100vw-2rem)] gap-0 p-2"
        aria-label={t("session.bookmarks.title")}
      >
        <FolderPicker onSelected={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

const WELCOME_BOOKMARK_LIMIT = 5;

const matchesQuery = ({ name, path }: { name: string; path: string }, query: string) =>
  `${name} ${path}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());

interface FolderChoice {
  location: string;
  name: string;
  path: string;
  folder: Bookmark | null;
  current: boolean;
}
interface FolderEditorState {
  folder: Bookmark | null;
}
interface FolderPickerProps {
  onSelected: () => void;
}
function FolderPicker({ onSelected }: FolderPickerProps) {
  const { t } = useLocalization();
  const folders = useNamedFoldersStore((state) => state.folders);
  const activeId = useNamedFoldersStore((state) => state.activeId);
  const busy = useNamedFoldersStore((state) => state.transitioning);
  const path = useSessionStore(getSessionFolderPath);
  const sessions = useNamedFoldersStore((state) => state.sessions);
  const recoverable = sessions.filter(
    (session) => session.hasUnsavedDrafts && !session.windowLabel,
  );
  const recoveryLocations = bookmarkLocations(recoverable);
  const [recovering, setRecovering] = useState(false);
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<FolderEditorState | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement>(null);
  const current = folders.find(
    (folder) =>
      !folder.isFile &&
      (folder.contextId === activeId || (!activeId && path && isSamePath(folder.path, path))),
  );
  const ordered: (Bookmark | { name: string; path: string })[] = folders.filter(
    (folder) => folder !== current,
  );
  if (current) ordered.unshift(current);
  else if (path) ordered.unshift({ name: getPathParts(path).name, path });
  const locations = bookmarkLocations(ordered);
  const choices: FolderChoice[] = ordered.map((entry, index) => ({
    location: locations[index],
    name: entry.name,
    path: entry.path,
    folder: "id" in entry ? entry : null,
    current: entry === current || !("id" in entry),
  }));
  const visible = choices.filter((choice) => matchesQuery(choice, query));
  const revealSaved = (id: string) => {
    const saved = useNamedFoldersStore.getState().folders.find((item) => item.id === id);
    // The dialog resolves its focus target during unmount, before a batched filter change would reveal the row.
    if (saved && !matchesQuery(saved, query)) flushSync(() => setQuery(""));
    const row = Array.from(
      rowsRef.current?.querySelectorAll<HTMLButtonElement>("[data-folder-choice]") ?? [],
    ).find((button) => button.dataset.folderChoice === id);
    row?.scrollIntoView({ block: "nearest" });
    returnFocus.current = row ?? searchRef.current;
  };
  const focusRow = (index: number) => {
    const buttons = rowsRef.current?.querySelectorAll<HTMLButtonElement>("[data-folder-choice]");
    if (!buttons?.length) return;
    const button = buttons[(index + buttons.length) % buttons.length];
    button.focus();
    button.scrollIntoView({ block: "nearest" });
  };
  return (
    <>
      <div aria-busy={busy} inert={busy} className="flex min-h-0 flex-col gap-2">
        <InputGroup className="h-8 border-transparent bg-muted/50 shadow-none dark:bg-muted/50">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            ref={searchRef}
            aria-label={t("session.bookmarks.search")}
            placeholder={t("session.bookmarks.search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                focusRow(event.key === "ArrowDown" ? 0 : -1);
              }
            }}
          />
        </InputGroup>
        <ScrollArea className="mt-2 min-h-0 px-1" viewportClassName="max-h-64 overscroll-contain">
          <div
            ref={rowsRef}
            onKeyDown={(event) => {
              if (
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                !rowsRef.current?.contains(event.target as Node)
              )
                return;
              const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
              if (!keys.includes(event.key)) return;
              const buttons = Array.from(rowsRef.current.querySelectorAll("[data-folder-choice]"));
              const button = (event.target as HTMLElement)
                .closest("[data-folder-row]")
                ?.querySelector("[data-folder-choice]");
              if (!button) return;
              event.preventDefault();
              focusRow(
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? -1
                    : buttons.indexOf(button) + (event.key === "ArrowDown" ? 1 : -1),
              );
            }}
          >
            {visible.map((choice) => (
              <FolderRow
                key={choice.current ? "current" : choice.folder?.id}
                choice={choice}
                onSelected={onSelected}
                onRemoved={() => searchRef.current?.focus()}
                onEdit={(element) => {
                  returnFocus.current = element;
                  setEditor({ folder: choice.folder });
                }}
              />
            ))}
            {!visible.length && (
              <p role="status" className="p-3 text-sm text-muted-foreground">
                {t(query.trim() ? "session.bookmarks.empty" : "session.bookmarks.first")}
              </p>
            )}
          </div>
        </ScrollArea>
        <Separator />
        <Button
          variant="ghost"
          size="sm"
          className="justify-start"
          onClick={(event) => {
            returnFocus.current = event.currentTarget;
            setEditor({ folder: null });
          }}
        >
          <BookmarkPlusIcon />
          {t("session.bookmarks.add")}
        </Button>
        {recoverable.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="justify-start"
            onClick={(event) => {
              returnFocus.current = event.currentTarget;
              setRecovering(true);
            }}
          >
            <HistoryIcon />
            {t("session.bookmarks.recover")}
          </Button>
        )}
      </div>
      <Dialog
        open={recovering}
        onOpenChange={(open) => {
          if (!busy) setRecovering(open);
        }}
      >
        <DialogContent
          finalFocus={returnFocus}
          aria-describedby={undefined}
          showCloseButton={!busy}
        >
          <DialogHeader>
            <DialogTitle>{t("session.bookmarks.recoveryTitle")}</DialogTitle>
          </DialogHeader>
          <ScrollArea viewportClassName="max-h-64">
            <div className="flex flex-col gap-1" inert={busy}>
              {recoverable.map((session, index) => (
                <FolderTooltip key={session.id} content={session.path}>
                  <Button
                    variant="ghost"
                    aria-label={session.name}
                    aria-description={
                      session.tabCount
                        ? [
                            session.path,
                            t("session.bookmarks.tabs", { count: session.tabCount }),
                          ].join("\n")
                        : session.path
                    }
                    className="h-auto w-full justify-start py-1.5 text-[0.8125rem]/5 font-normal"
                    onClick={() =>
                      void runNamedFolderAction(async () => {
                        if (await activateNamedFolder(session.id, false, undefined, true)) {
                          setRecovering(false);
                          onSelected();
                        }
                      })
                    }
                  >
                    <BookmarkLabel name={session.name} location={recoveryLocations[index]} />
                    {!!session.tabCount && (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t("session.bookmarks.tabs", { count: session.tabCount })}
                      </span>
                    )}
                  </Button>
                </FolderTooltip>
              ))}
            </div>
          </ScrollArea>
        </DialogContent>
      </Dialog>
      {editor && (
        <NamedFolderDialog
          folder={editor.folder}
          returnFocus={() =>
            returnFocus.current?.isConnected ? returnFocus.current : searchRef.current
          }
          onSaved={revealSaved}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
}

interface FolderRowProps {
  showResume?: boolean;
  onRemoved: () => void;
  choice: FolderChoice;
  onSelected?: () => void;
  onEdit: (element: HTMLElement | null) => void;
}
function FolderRow({
  showResume,
  choice: { name, path, location, folder, current },
  onSelected,
  onEdit,
  onRemoved,
}: FolderRowProps) {
  const { t } = useLocalization();
  const [menuOpen, setMenuOpen] = useState(false);
  const count =
    !current && folder && !folder.isFile && !folder.windowLabel ? folder.tabCount : null;
  const resume = count
    ? t(showResume ? "session.bookmarks.resume" : "session.bookmarks.tabs", { count })
    : null;
  const actionsLabel = t("session.bookmarks.actions", { name });
  const rowButton = useRef<HTMLButtonElement>(null);
  const editing = useRef(false);
  const menuFocus = useRef<HTMLElement | null>(null);
  const bookmarkLabel = t(folder ? "session.bookmarks.remove" : "session.bookmarks.keep");
  const toggleBookmark = () => {
    void runNamedFolderAction(async () => {
      if (folder) {
        await removeNamedFolder(folder);
        if (current) rowButton.current?.focus();
        else onRemoved();
      } else await keepNamedFolder(name);
    });
  };
  return (
    <ContextMenu
      onOpenChange={(open) => {
        setMenuOpen(open);
        if (open) editing.current = false;
      }}
    >
      <ContextMenuTrigger
        render={<div />}
        onKeyDown={handleRowContextMenuKey}
        onContextMenu={(event) => {
          menuFocus.current =
            event.target instanceof Element ? event.target.closest("button") : null;
        }}
        data-folder-row
        data-active={current}
        className="group/folder relative flex min-w-0 items-center rounded-md px-1 before:pointer-events-none before:absolute before:top-1/2 before:left-[3px] before:h-3 before:w-[3px] before:-translate-y-1/2 before:rounded-full hover:bg-muted data-[active=true]:before:bg-primary dark:hover:bg-muted/50"
      >
        <FolderTooltip
          content={path}
          anchor={() => {
            const button = rowButton.current;
            const popover = button?.closest('[data-slot="popover-content"]');
            if (!button || !popover) return button;
            return {
              contextElement: button,
              getBoundingClientRect: () => {
                const row = button.getBoundingClientRect();
                const panel = popover.getBoundingClientRect();
                return new DOMRect(panel.x, row.y, panel.width, row.height);
              },
            };
          }}
        >
          <Button
            ref={rowButton}
            data-folder-choice={folder?.id ?? ""}
            variant="ghost"
            size="default"
            aria-current={current ? "true" : undefined}
            aria-label={name}
            aria-description={resume ? [path, resume].join("\n") : path}
            className={cn(
              "h-auto min-w-0 flex-1 justify-start py-1.5 text-[0.8125rem]/5 font-normal hover:bg-transparent dark:hover:bg-transparent",
              folder && !resume && !current && "pr-9",
            )}
            onClick={() =>
              void runNamedFolderAction(async () => {
                if (!folder || (await openBookmark(folder))) onSelected?.();
              })
            }
          >
            <BookmarkLabel name={name} location={location} isFile={folder?.isFile} />
            {(current || resume) && (
              <span
                className={cn(
                  "shrink-0 text-xs text-muted-foreground",
                  folder &&
                    "group-focus-within/folder:invisible group-hover/folder:invisible [@media(hover:none)]:invisible",
                  folder && menuOpen && "invisible",
                )}
              >
                {current ? t("session.bookmarks.current") : resume}
              </span>
            )}
          </Button>
        </FolderTooltip>
        {folder ? (
          <FolderTooltip content={actionsLabel}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={actionsLabel}
              aria-description={path}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className="absolute right-1 opacity-0 group-focus-within/folder:opacity-100 group-hover/folder:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100"
              onClick={(event) => openContextMenuAtElement(event.currentTarget)}
            >
              <EllipsisIcon />
            </Button>
          </FolderTooltip>
        ) : (
          <FolderTooltip content={bookmarkLabel}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={bookmarkLabel}
              onClick={toggleBookmark}
            >
              <BookmarkIcon />
            </Button>
          </FolderTooltip>
        )}
      </ContextMenuTrigger>
      <ContextMenuContent
        finalFocus={() => (editing.current ? false : (menuFocus.current ?? rowButton.current))}
      >
        <ContextMenuGroup>
          {folder && (
            <ContextMenuItem
              onClick={() => {
                editing.current = true;
                onEdit(rowButton.current);
              }}
            >
              <PencilLineIcon />
              {t("session.bookmarks.editAction")}
            </ContextMenuItem>
          )}
          <ContextMenuItem onClick={toggleBookmark}>
            <BookmarkIcon />
            {bookmarkLabel}
          </ContextMenuItem>
        </ContextMenuGroup>
        {folder && (
          <>
            <ContextMenuSeparator />
            <ContextMenuGroup>
              <ContextMenuItem
                onClick={() => void runNamedFolderAction(() => openBookmark(folder, true))}
              >
                <SquareArrowOutUpRightIcon />
                {t("session.bookmarks.newWindow")}
              </ContextMenuItem>
            </ContextMenuGroup>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

interface BookmarkLabelProps {
  name: string;
  location: string;
  isFile?: boolean;
}
function BookmarkLabel({ name, location, isFile }: BookmarkLabelProps) {
  return (
    <>
      {isFile ? <FileTextIcon /> : <FolderIcon />}
      <span className="flex min-w-0 flex-1 flex-col text-left">
        <span className="truncate">{name}</span>
        <span className="truncate text-xs text-muted-foreground">{location}</span>
      </span>
    </>
  );
}

export function NamedFoldersList() {
  const { t } = useLocalization();
  const folders = useNamedFoldersStore((state) => state.folders);
  const [editor, setEditor] = useState<Bookmark | null>(null);
  const returnFocus = useRef<HTMLElement>(null);
  const bookmarksButton = useRef<HTMLButtonElement>(null);
  const preview = folders.slice(0, WELCOME_BOOKMARK_LIMIT);
  const locations = bookmarkLocations(preview);
  return (
    <section aria-label={t("session.bookmarks.title")} className="flex min-w-0 flex-col">
      <Button
        variant="ghost"
        className="h-8 justify-start gap-2 px-3 text-[0.8125rem]/5 hover:bg-foreground/5"
        ref={bookmarksButton}
        onClick={showNamedFolders}
      >
        <BookmarkIcon />
        {t("session.bookmarks.title")}
        <ChevronRightIcon className="ml-auto text-muted-foreground" />
      </Button>
      {preview.map((folder, index) => (
        <FolderRow
          showResume
          key={folder.id}
          choice={{
            name: folder.name,
            path: folder.path,
            location: locations[index],
            folder,
            current: false,
          }}
          onEdit={(element) => {
            returnFocus.current = element;
            setEditor(folder);
          }}
          onRemoved={() => bookmarksButton.current?.focus()}
        />
      ))}
      {folders.length > WELCOME_BOOKMARK_LIMIT && (
        <Button
          variant="ghost"
          size="sm"
          className="justify-start px-3 text-muted-foreground"
          onClick={showNamedFolders}
        >
          {t("session.bookmarks.all")}
          <ChevronRightIcon className="ml-auto" />
        </Button>
      )}
      {editor && (
        <NamedFolderDialog
          folder={editor}
          returnFocus={() =>
            returnFocus.current?.isConnected ? returnFocus.current : bookmarksButton.current
          }
          onClose={() => setEditor(null)}
        />
      )}
    </section>
  );
}
export function NamedFoldersDialog() {
  const { t } = useLocalization();
  const open = useNamedFoldersStore((state) => state.dialogOpen);
  const busy = useNamedFoldersStore((state) => state.transitioning);
  return (
    <Dialog
      open={open}
      onOpenChange={(dialogOpen) => {
        if (!busy) useNamedFoldersStore.setState({ dialogOpen });
      }}
    >
      <DialogContent showCloseButton={!busy} aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t("session.bookmarks.title")}</DialogTitle>
        </DialogHeader>
        <FolderPicker onSelected={() => useNamedFoldersStore.setState({ dialogOpen: false })} />
      </DialogContent>
    </Dialog>
  );
}
interface FolderTooltipProps {
  content: string;
  children: ReactElement;
  anchor?: ComponentProps<typeof TooltipContent>["anchor"];
}
function FolderTooltip({ content, children, anchor }: FolderTooltipProps) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side="right" anchor={anchor}>
        {content}
      </TooltipContent>
    </Tooltip>
  );
}
