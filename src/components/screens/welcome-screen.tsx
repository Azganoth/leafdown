import {
  FileTextIcon,
  FolderIcon,
  CopyIcon,
  FolderOpenIcon,
  FilePlusIcon,
  ListXIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from "react";

import {
  ARTICLE_NAVIGATOR_ENTRY_ACTIONS,
  COMMAND_DEFINITIONS,
  getShortcutKeys,
  type AppCommandId,
} from "@/commands";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { ShortcutKeys } from "@/components/ui/shortcut-keys";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { getOpenMarkdownFileErrorMessage } from "@/features/document";
import {
  FileEntryIcon,
  FolderEntryIcon,
  getOpenFolderContextErrorMessage,
} from "@/features/folder-context";
import { useRecentItemsStore, type RecentItem } from "@/features/preferences";
import {
  createNewMarkdownDocument,
  notifyOpenMarkdownFileError,
  openFolderContextAtPath,
  openMarkdownFileAtPath,
  pickAndOpenFolderContext,
  pickAndOpenMarkdownFile,
  NamedFoldersList,
} from "@/features/session";
import { handleRowContextMenuKey } from "@/lib/contextMenu";
import { notifyOperationFailure } from "@/lib/errors";
import { localizer, useLocalization, type MessageId } from "@/lib/i18n";
import { getPathParts } from "@/lib/path";
import { notifyError } from "@/lib/toast";
import { cn } from "@/lib/utils";

const NOW_REFRESH_INTERVAL_MS = 60 * 1000;

type RecentItemsKind = "files" | "folders";

const RECENT_ITEMS_MESSAGE_IDS = {
  files: {
    title: "welcome.recentFiles.title",
    empty: "welcome.recentFiles.empty",
    remove: "welcome.recentFiles.remove",
    removeAction: "welcome.recentFiles.removeAction",
  },
  folders: {
    title: "welcome.recentFolders.title",
    empty: "welcome.recentFolders.empty",
    remove: "welcome.recentFolders.remove",
    removeAction: "welcome.recentFolders.removeAction",
  },
} as const satisfies Record<RecentItemsKind, Record<string, MessageId>>;

const handleNewDocument = async () => {
  try {
    await createNewMarkdownDocument();
  } catch (error) {
    notifyOperationFailure(
      localizer.current.t("welcome.createDocumentFailed"),
      error,
      "createWelcomeDocument",
    );
  }
};

const handleOpenFile = async () => {
  try {
    await pickAndOpenMarkdownFile();
  } catch (error) {
    notifyOpenMarkdownFileError(error);
  }
};

const handleOpenFolder = async () => {
  try {
    await pickAndOpenFolderContext();
  } catch (error) {
    notifyError(getOpenFolderContextErrorMessage(error));
  }
};

const handleOpenRecentFile = async (path: string) => {
  try {
    await openMarkdownFileAtPath(path);
  } catch (error) {
    notifyOpenMarkdownFileError(
      error,
      getOpenMarkdownFileErrorMessage(error, {
        title: localizer.current.t("welcome.openRecentFileFailed"),
      }),
    );
  }
};

const handleOpenRecentFolder = async (path: string) => {
  try {
    await openFolderContextAtPath(path);
  } catch (error) {
    notifyError(
      getOpenFolderContextErrorMessage(error, {
        title: localizer.current.t("welcome.openRecentFolderFailed"),
      }),
    );
  }
};

export function WelcomeScreen() {
  const { t } = useLocalization();
  const recentFiles = useRecentItemsStore((state) => state.recentFiles);
  const recentFolders = useRecentItemsStore((state) => state.recentFolders);
  const clearRecentItems = useRecentItemsStore((state) => state.clearRecentItems);
  const removeRecentFile = useRecentItemsStore((state) => state.removeRecentFile);
  const removeRecentFolder = useRecentItemsStore((state) => state.removeRecentFolder);
  const hasRecentItems = recentFiles.length > 0 || recentFolders.length > 0;
  const newButton = useRef<HTMLButtonElement>(null);
  const recentList = useRef<HTMLDivElement>(null);
  const removeItem = (item: HTMLButtonElement, remove: () => void) => {
    const buttons = Array.from(
      recentList.current?.querySelectorAll<HTMLButtonElement>("[data-remove-recent]") ?? [],
    );
    const index = buttons.indexOf(item);
    const next = buttons[index + 1] ?? buttons[index - 1] ?? newButton.current;
    remove();
    next?.focus();
  };
  const now = useNow();

  return (
    <section
      aria-labelledby="welcome-title"
      className="@container flex size-full surface-enter flex-col overflow-y-auto"
    >
      <div
        className={cn(
          "m-auto grid w-full max-w-sm grid-cols-1 items-start gap-x-8 gap-y-8 px-3 py-6 @sm:px-6 @4xl:gap-x-16 @4xl:px-10",
          hasRecentItems &&
            "@min-[40rem]:max-w-[64rem] @min-[40rem]:grid-cols-[17.5rem_minmax(0,1fr)] @4xl:grid-cols-[19rem_minmax(0,1fr)]",
        )}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <img src="/app-icon.svg" alt="" className="size-12" />
            <h2 id="welcome-title" className="font-heading text-3xl font-semibold tracking-tight">
              Leafdown
            </h2>
          </div>
          <p className="mt-3 text-sm leading-5 text-pretty text-muted-foreground">
            {t("welcome.description")}
          </p>

          <div className="mt-6 flex flex-col gap-1">
            <WelcomeAction
              commandId="file.new"
              ref={newButton}
              icon={<FilePlusIcon />}
              label={t("welcome.newDocument")}
              onClick={handleNewDocument}
              primary
            />
            <WelcomeAction
              commandId="file.open"
              icon={<FileEntryIcon kind="article" />}
              label={t("welcome.openFile")}
              onClick={handleOpenFile}
            />
            <WelcomeAction
              commandId="file.openFolder"
              icon={<FolderEntryIcon open />}
              label={t("welcome.openFolder")}
              onClick={handleOpenFolder}
            />
          </div>
          <div className="mt-3 border-t border-foreground/10 pt-3">
            <NamedFoldersList />
          </div>
        </div>

        {hasRecentItems && (
          <div
            ref={recentList}
            className="flex min-w-0 flex-col gap-5 px-1 @min-[40rem]:max-h-[clamp(16rem,calc(100dvh-7rem),38rem)] @min-[40rem]:overflow-y-auto @min-[40rem]:p-1 @min-[40rem]:pr-3"
          >
            <RecentItemsSection
              kind="files"
              titleId="recent-files-title"
              items={recentFiles}
              now={now}
              onOpenItem={handleOpenRecentFile}
              onRemoveItem={(path, button) => removeItem(button, () => removeRecentFile(path))}
            />
            <RecentItemsSection
              kind="folders"
              titleId="recent-folders-title"
              items={recentFolders}
              now={now}
              onOpenItem={handleOpenRecentFolder}
              onRemoveItem={(path, button) => removeItem(button, () => removeRecentFolder(path))}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                clearRecentItems();
                newButton.current?.focus();
              }}
              className="-mt-2 self-end text-xs text-muted-foreground hover:bg-foreground/5"
            >
              <ListXIcon data-icon="inline-start" />
              {t("welcome.clearRecentItems")}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

// A minimized window may throttle or suspend the interval, so returning to it refreshes too.
function useNow() {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const intervalId = window.setInterval(refresh, NOW_REFRESH_INTERVAL_MS);

    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return now;
}

interface WelcomeActionProps {
  ref?: Ref<HTMLButtonElement>;
  commandId: AppCommandId;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  primary?: boolean;
}

function WelcomeAction({ commandId, icon, label, onClick, primary, ref }: WelcomeActionProps) {
  const shortcut = COMMAND_DEFINITIONS[commandId].shortcuts?.[0];
  const shortcutId = useId();

  return (
    <Button
      type="button"
      aria-label={label}
      aria-describedby={shortcut ? shortcutId : undefined}
      ref={ref}
      variant={primary ? "default" : "ghost"}
      size="lg"
      onClick={onClick}
      className={cn(
        "h-11 justify-start gap-3 px-3 @max-[20rem]:gap-1.5 @max-[20rem]:px-2",
        !primary && "hover:bg-foreground/5",
      )}
    >
      {icon}
      {label}
      {shortcut && (
        <ShortcutKeys
          className="ml-auto"
          id={shortcutId}
          keys={getShortcutKeys(shortcut)}
          variant={primary ? "primary" : "default"}
        />
      )}
    </Button>
  );
}

interface RecentItemsSectionProps {
  items: RecentItem[];
  kind: RecentItemsKind;
  now: number;
  onOpenItem: (path: string) => void;
  onRemoveItem: (path: string, button: HTMLButtonElement) => void;
  titleId: string;
}

function RecentItemsSection({
  items,
  kind,
  now,
  onOpenItem,
  onRemoveItem,
  titleId,
}: RecentItemsSectionProps) {
  const { t } = useLocalization();
  const messageIds = RECENT_ITEMS_MESSAGE_IDS[kind];

  return (
    <section aria-labelledby={titleId} className="min-w-0">
      <h3
        id={titleId}
        className="mb-1.5 flex items-center gap-3 px-2 text-sm font-semibold after:h-px after:flex-1 after:bg-foreground/10"
      >
        {t(messageIds.title)}
      </h3>
      {items.length === 0 ? (
        <p className="px-2 text-sm text-muted-foreground">{t(messageIds.empty)}</p>
      ) : (
        <ul className="flex flex-col">
          {items.map((item) => (
            <RecentItemRow
              item={item}
              key={item.path}
              kind={kind}
              now={now}
              onOpenItem={onOpenItem}
              onRemoveItem={onRemoveItem}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

interface RecentItemRowProps {
  item: RecentItem;
  kind: RecentItemsKind;
  now: number;
  onOpenItem: (path: string) => void;
  onRemoveItem: (path: string, button: HTMLButtonElement) => void;
}

function RecentItemRow({
  item: { openedAt, path },
  kind,
  now,
  onOpenItem,
  onRemoveItem,
}: RecentItemRowProps) {
  const { formatRelativeTime, t } = useLocalization();
  const openButton = useRef<HTMLButtonElement>(null);
  const removeOnClose = useRef(false);
  const removeButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const { name, parent } = getPathParts(path);
  const messageIds = RECENT_ITEMS_MESSAGE_IDS[kind];

  return (
    <ContextMenu
      onOpenChangeComplete={(open) => {
        if (!open && removeOnClose.current && removeButton.current) {
          removeOnClose.current = false;
          onRemoveItem(path, removeButton.current);
        }
      }}
    >
      <ContextMenuTrigger
        render={<li />}
        onKeyDown={handleRowContextMenuKey}
        onContextMenu={(event) => {
          returnFocus.current = removeButton.current?.contains(event.target as Node)
            ? removeButton.current
            : openButton.current;
        }}
        className="group/recent-item relative flex min-w-0 items-center rounded-md transition-colors focus-within:bg-foreground/5 hover:bg-foreground/5 motion-reduce:transition-none"
      >
        <Tooltip>
          <TooltipTrigger
            whenCutShort
            render={
              <Button
                type="button"
                variant="ghost"
                ref={openButton}
                onClick={() => onOpenItem(path)}
                className="h-auto min-w-0 flex-1 justify-start gap-2 px-2 py-1.5 hover:bg-transparent focus-visible:ring-inset dark:hover:bg-transparent pointer-coarse:pr-10"
              />
            }
          >
            <span className="flex min-w-0 flex-1 flex-col items-start text-left">
              <span className="w-full truncate">{name}</span>
              <span className="w-full truncate text-xs font-normal text-muted-foreground">
                {parent}
              </span>
            </span>
            <span className="flex min-w-7 shrink-0 justify-end">
              {openedAt !== undefined && (
                <time
                  dateTime={new Date(openedAt).toISOString()}
                  className="text-xs font-normal text-muted-foreground transition-opacity group-hover/recent-item:opacity-0 group-has-[:focus-visible]/recent-item:opacity-0 motion-reduce:transition-none pointer-coarse:opacity-100"
                >
                  {formatRelativeTime(openedAt, now)}
                </time>
              )}
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom">{path}</TooltipContent>
        </Tooltip>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          ref={removeButton}
          data-remove-recent=""
          onClick={(event) => onRemoveItem(path, event.currentTarget)}
          aria-label={t(messageIds.remove, { name })}
          className="absolute right-1 text-muted-foreground opacity-0 group-hover/recent-item:opacity-100 group-has-[:focus-visible]/recent-item:opacity-100 hover:bg-background/70 dark:hover:bg-background/40 pointer-coarse:opacity-100"
        >
          <XIcon />
        </Button>
      </ContextMenuTrigger>
      <ContextMenuContent finalFocus={() => returnFocus.current ?? openButton.current}>
        <ContextMenuGroup>
          <ContextMenuItem onClick={() => onOpenItem(path)}>
            {kind === "files" ? <FileTextIcon /> : <FolderIcon />}
            {t("articleNavigator.menu.open")}
          </ContextMenuItem>
        </ContextMenuGroup>
        <ContextMenuSeparator />
        <ContextMenuGroup>
          <ContextMenuItem onClick={() => ARTICLE_NAVIGATOR_ENTRY_ACTIONS.revealEntry(path)}>
            <FolderOpenIcon />
            {t("articleNavigator.menu.openLocation", {
              kind: kind === "files" ? "file" : "directory",
            })}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => ARTICLE_NAVIGATOR_ENTRY_ACTIONS.copyPath(path)}>
            <CopyIcon />
            {t("articleNavigator.menu.copyPath")}
          </ContextMenuItem>
        </ContextMenuGroup>
        <ContextMenuSeparator />
        <ContextMenuGroup>
          <ContextMenuItem
            onClick={() => {
              removeOnClose.current = true;
            }}
          >
            <ListXIcon />
            {t(messageIds.removeAction)}
          </ContextMenuItem>
        </ContextMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  );
}
