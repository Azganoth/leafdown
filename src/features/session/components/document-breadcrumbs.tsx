import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  FileTextIcon,
  FolderIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getScanFolderContextErrorMessage } from "@/features/folder-context";
import { useSettingsStore } from "@/features/preferences";
import {
  documentProvider,
  type ArticleDirectoryNode,
  type ArticleFileNode,
} from "@/features/storage";
import { useLocalization } from "@/lib/i18n";
import { getPathIdentityKey, getPathParts, isSamePath } from "@/lib/path";
import { cn } from "@/lib/utils";

import { followDocumentBreadcrumb, navigateHistory } from "../services/linkNavigation";
import { useSessionStore } from "../stores/session";

interface DocumentBreadcrumbsProps {
  path: string;
  tabId: string;
}

interface PathSegment {
  path: string;
  name: string;
  browsePath: string;
}

type FolderEntry = ArticleDirectoryNode | ArticleFileNode;
type FolderListing =
  | { path: string; kind: "loading" }
  | { path: string; kind: "ready"; entries: FolderEntry[] }
  | { path: string; kind: "error"; message: string };

const getSegments = (documentPath: string): PathSegment[] => {
  const segments: PathSegment[] = [];
  for (let path = documentPath; path;) {
    const { name, parent } = getPathParts(path);
    segments.push({ path, name: name.replace(/\/$/u, "") || name, browsePath: parent || path });
    path = parent;
  }
  return segments.toReversed();
};

export function DocumentBreadcrumbs({ path, tabId }: DocumentBreadcrumbsProps) {
  const { t } = useLocalization();
  const canGoBack = useSessionStore((state) => state.navigation.back.length > 0);
  const canGoForward = useSessionStore((state) => state.navigation.forward.length > 0);
  const segments = getSegments(path);

  return (
    <nav
      aria-label={t("session.breadcrumbs.label")}
      className="mb-1 flex shrink-0 items-start gap-1.5 rounded-md border bg-card px-1.5 py-1"
    >
      <div className="flex shrink-0 items-center border-r pr-1">
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={t("command.edit.jumpBack")}
          disabled={!canGoBack}
          onClick={() => void navigateHistory("back")}
        >
          <ArrowLeftIcon />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={t("command.edit.jumpForward")}
          disabled={!canGoForward}
          onClick={() => void navigateHistory("forward")}
        >
          <ArrowRightIcon />
        </Button>
      </div>
      <div className="flex min-w-0 flex-1 [scrollbar-width:none] flex-row-reverse overflow-x-auto">
        <ol className="flex min-w-full shrink-0 items-center">
          {segments.map((segment, index) => (
            <li
              key={getPathIdentityKey(segment.path)}
              className="flex max-w-full min-w-0 items-center"
            >
              {index > 0 && (
                <ChevronRightIcon
                  aria-hidden="true"
                  className="size-3 shrink-0 text-muted-foreground"
                />
              )}
              <BreadcrumbSegment
                segment={segment}
                currentDocumentPath={path}
                tabId={tabId}
                isFile={index === segments.length - 1}
              />
            </li>
          ))}
        </ol>
      </div>
    </nav>
  );
}

function BreadcrumbSegment({
  segment,
  currentDocumentPath,
  tabId,
  isFile,
}: {
  segment: PathSegment;
  currentDocumentPath: string;
  tabId: string;
  isFile: boolean;
}) {
  const { t } = useLocalization();
  const [open, setOpen] = useState(false);
  const [listing, setListing] = useState<FolderListing | null>(null);
  const requestId = useRef(0);
  const popupRef = useRef<HTMLDivElement>(null);
  const goUpRef = useRef<HTMLDivElement>(null);
  const parent = listing ? getPathParts(listing.path).parent : "";

  const browse = async (path: string, moveFocus = false) => {
    if (moveFocus) {
      if (getPathParts(path).parent) goUpRef.current?.focus();
      else popupRef.current?.focus();
    }
    const id = ++requestId.current;
    setListing({ path, kind: "loading" });
    try {
      const { ignoredDirectories } = useSettingsStore.getState();
      const { tree } = await documentProvider.scanMarkdownFolder({
        path,
        ignoredDirectories,
        sortOrder: "name",
        shallow: true,
      });
      if (id !== requestId.current) return;
      setListing({
        path,
        kind: "ready",
        entries: tree.children.filter((node) => node.kind !== "unsupportedFile"),
      });
    } catch (error) {
      if (id !== requestId.current) return;
      setListing({ path, kind: "error", message: getScanFolderContextErrorMessage(error).title });
    }
  };

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (next) void browse(segment.browsePath);
    else requestId.current += 1;
  };

  const openEntry = (path: string, newTab = false) => {
    changeOpen(false);
    if (!isSamePath(path, currentDocumentPath)) {
      void followDocumentBreadcrumb(path, tabId, newTab);
    }
  };

  return (
    <DropdownMenu open={open} onOpenChange={changeOpen}>
      <DropdownMenuTrigger
        render={<Button size="xs" variant="ghost" />}
        aria-current={isFile ? "page" : undefined}
        className={cn("max-w-full min-w-0 px-1.5", !isFile && "text-muted-foreground")}
        title={segment.path}
      >
        <span className="truncate">{segment.name}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent ref={popupRef} className="w-72">
        {listing && (
          <DropdownMenuGroup>
            <div className="flex min-w-0 items-center">
              <DropdownMenuItem
                ref={goUpRef}
                disabled={!parent}
                closeOnClick={false}
                aria-label={t("session.breadcrumbs.up")}
                onClick={() => void browse(parent, true)}
              >
                <ArrowUpIcon />
              </DropdownMenuItem>
              <DropdownMenuLabel className="truncate" title={listing.path}>
                {getPathParts(listing.path).name}
              </DropdownMenuLabel>
            </div>
            <DropdownMenuSeparator />
            {listing.kind === "loading" ? (
              <DropdownMenuLabel role="status">
                {t("session.breadcrumbs.loading")}
              </DropdownMenuLabel>
            ) : listing.kind === "error" ? (
              <DropdownMenuLabel role="status">{listing.message}</DropdownMenuLabel>
            ) : listing.entries.length === 0 ? (
              <DropdownMenuLabel>{t("session.breadcrumbs.empty")}</DropdownMenuLabel>
            ) : (
              listing.entries.map((entry) => {
                const current = isSamePath(entry.path, currentDocumentPath);
                return (
                  <DropdownMenuItem
                    key={getPathIdentityKey(entry.path)}
                    label={entry.name}
                    aria-current={current ? "page" : undefined}
                    className={cn(current && "aria-[current=page]:bg-accent")}
                    closeOnClick={false}
                    onClick={() =>
                      entry.kind === "directory"
                        ? void browse(entry.path, true)
                        : openEntry(entry.path)
                    }
                    onMouseDown={(event) => {
                      if (event.button === 1) event.preventDefault();
                    }}
                    onAuxClick={(event) => {
                      if (event.button !== 1 || entry.kind !== "file") return;
                      event.preventDefault();
                      openEntry(entry.path, true);
                    }}
                  >
                    {entry.kind === "directory" ? <FolderIcon /> : <FileTextIcon />}
                    <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                    {entry.kind === "directory" && (
                      <ChevronRightIcon
                        aria-hidden="true"
                        className="size-3 text-muted-foreground"
                      />
                    )}
                    {current && (
                      <span className="text-xs text-muted-foreground">
                        {t("session.breadcrumbs.current")}
                      </span>
                    )}
                  </DropdownMenuItem>
                );
              })
            )}
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t("session.breadcrumbs.replaceHint")}</DropdownMenuLabel>
          </DropdownMenuGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
