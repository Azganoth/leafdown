import {
  DownloadIcon,
  FilePlusIcon,
  FolderInputIcon,
  FolderPlusIcon,
  Trash2Icon,
  ArrowLeftIcon,
  CloudIcon,
  CopyIcon,
  FilePlus2Icon,
  PanelLeftIcon,
  RefreshCwIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useId,
  useEffectEvent,
  useLayoutEffect,
  useImperativeHandle,
  useSyncExternalStore,
  useState,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";
import { ContextMenuItem } from "@/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Field, FieldLabel, FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useBrowserLayout } from "@/features/browser";
import { type HeadingTarget, MilkdownEditor } from "@/features/editor";
import { ArticleNavigator, type NavigatorCopyActions } from "@/features/folder-context";
import type { DesktopConnection, ScanMarkdownFolderResult } from "@/features/storage";
import { requestConfirmation } from "@/lib/confirmation";
import { useLocalization } from "@/lib/i18n";
import {
  hasNonPrimaryModifierEvent,
  isPrimaryModifierEvent,
  isSuppressedWebviewShortcut,
} from "@/lib/input";
import { notifyWarning } from "@/lib/toast";

import type { ConnectedFolder } from "../services/provider";
import { ConnectedSession, type Action } from "../services/session";
import { DestinationFolder } from "./destination-folder";
import { OfflineDownloads } from "./offline-downloads";
import { OfflineStatus } from "./offline-status";

const RETRY_INTERVAL_MS = 30_000;

export interface Workspace {
  connection: ConnectedFolder;
  folder: ScanMarkdownFolderResult;
}

interface Props extends Workspace {
  desktop?: DesktopConnection;
  headerAction: ReactNode;
  actions: NavigatorCopyActions;
  onDisconnect: () => void;
  closeGuard: { current: () => Promise<boolean> };
}

export function ConnectedEditor({
  connection: initialConnection,
  folder,
  desktop,
  headerAction,
  actions,
  onDisconnect,
  closeGuard,
}: Props) {
  const { t } = useLocalization();
  const [session] = useState(() => new ConnectedSession(initialConnection, folder));
  const { editor } = session;
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const {
    connection,
    connectionState,
    active,
    failure,
    busy,
    pending,
    downloadScope: scope,
    drafts,
    folder: listing,
    articles,
  } = snapshot;
  const online = connectionState === "online";
  const { access, transport, relative, root } = connection;
  const { permissions } = access;
  const [destination, setDestination] = useState("");
  const [disconnecting, setDisconnecting] = useState(false);
  const changed = active?.changed;
  const current = active?.base;
  const canSave = active?.dirty && !changed && !busy && (online || !!connection.cache.copy);
  const layout = useBrowserLayout(!!current, !!desktop);
  const pathId = useId();
  const pathInput = useRef<HTMLInputElement>(null);
  const [failedCopy, setFailedCopy] = useState<string>();
  const copying = pending?.action === "copy";
  const samePath = copying && destination === relative(pending.path);
  const copyError = samePath
    ? t("connected.samePath")
    : copying && failure === "conflict" && failedCopy === destination
      ? t("connected.copyConflict")
      : null;
  const panes = useRef<HTMLDivElement>(null);
  const wasBrowsing = useRef(layout.browsing);
  useLayoutEffect(() => {
    const switched = wasBrowsing.current !== layout.browsing;
    wasBrowsing.current = layout.browsing;
    if (!switched || !layout.narrow) return;
    const pane = panes.current;
    const target = layout.browsing
      ? (pane?.querySelector<HTMLElement>(
          'aside [role="treeitem"][tabindex="0"], aside [role="tree"][tabindex="0"]',
        ) ?? pane?.querySelector<HTMLElement>("aside button:enabled"))
      : pane?.querySelector<HTMLElement>("main .web-tools button");
    target?.focus({ preventScroll: true });
  }, [layout.browsing, layout.narrow]);
  const open = async (path: string, heading?: HeadingTarget) => {
    const opened = await session.run(() => session.open(path, heading));
    if (layout.browsing && (opened || session.active?.base.path === path)) layout.edit();
    return opened;
  };
  const refresh = () => void session.run(() => session.refresh());
  const save = () => void session.run(() => session.save());
  const discard = () =>
    requestConfirmation({
      title: t("connected.discard"),
      message: t("connected.unsaved"),
      confirmLabel: t("connected.leave"),
      cancelLabel: t("session.unsavedChanges.cancel"),
    });
  useImperativeHandle(closeGuard, () => async () => !session.dirty || (await discard()));
  const disconnect = async () => {
    if (session.dirty && !(await discard())) return;
    await session.run(async () => {
      setDisconnecting(true);
      try {
        await transport.disconnect();
      } catch (error) {
        if (desktop) throw error;
        notifyWarning(t("connected.unconfirmed"));
      } finally {
        setDisconnecting(false);
      }
      onDisconnect();
    });
  };
  const prepare = (action: Action, path: string, directory: boolean) => {
    setFailedCopy(undefined);
    const name = relative(path);
    setDestination(
      action === "move" ? name : action === "copy" ? name : directory && name ? name + "/" : "",
    );
    void session.run(() => session.prepare(action, path, directory));
  };
  const onFocus = useEffectEvent(() => {
    if (!scope && !session.pending && session.connectionState !== "reauthenticate") refresh();
  });
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (desktop && isSuppressedWebviewShortcut(event)) {
      event.preventDefault();
      return;
    }
    if (!isPrimaryModifierEvent(event) || event.key.toLowerCase() !== "s") return;
    event.preventDefault();
    if (
      event.altKey ||
      hasNonPrimaryModifierEvent(event) ||
      !current ||
      scope ||
      pending ||
      busy ||
      !permissions.write ||
      current.paired
    )
      return;
    if (event.shiftKey) {
      if (online) prepare("copy", current.path, false);
    } else if (canSave) save();
  });
  useEffect(() => {
    const focus = () => onFocus();
    const offline = () => session.offline();
    const retry = window.setInterval(() => {
      if (session.connectionState === "offline" && navigator.onLine) onFocus();
    }, RETRY_INTERVAL_MS);
    const key = (event: KeyboardEvent) => onKey(event);
    const unload = (event: BeforeUnloadEvent) => {
      if (session.dirty) {
        event.preventDefault();
      }
    };
    window.addEventListener("focus", focus);
    window.addEventListener("online", focus);
    window.addEventListener("offline", offline);
    window.addEventListener("keydown", key, true);
    if (!desktop) window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("online", focus);
      window.removeEventListener("offline", offline);
      window.clearInterval(retry);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("beforeunload", unload);
    };
  }, [session, desktop]);
  useLayoutEffect(() => {
    if (active?.heading) editor.current?.navigateToHeading?.(active.heading);
  }, [active?.heading, active?.key, editor]);
  const entryMenu = (path: string, kind: "root" | "directory" | "file") => {
    const downloads = connection.cache.copy && (
      <ContextMenuItem disabled={busy} onClick={() => session.manageDownloads(path)}>
        <DownloadIcon />
        {t("connected.downloads")}
      </ContextMenuItem>
    );
    if (!online) return downloads;
    const directory = kind !== "file";
    const safe = kind !== "root" && connection.canOrganize(path, directory);
    return (
      <>
        {downloads}
        {directory && permissions.write && (
          <>
            <ContextMenuItem disabled={busy} onClick={() => prepare("create", path, true)}>
              <FilePlusIcon />
              {t("connected.create")}
            </ContextMenuItem>
            <ContextMenuItem disabled={busy} onClick={() => prepare("folder", path, true)}>
              <FolderPlusIcon />
              {t("connected.folder")}
            </ContextMenuItem>
          </>
        )}
        {safe && permissions.moveEntries && (
          <ContextMenuItem disabled={busy} onClick={() => prepare("move", path, directory)}>
            <FolderInputIcon />
            {t("connected.move")}
          </ContextMenuItem>
        )}
        {safe &&
          permissions.delete &&
          !connection.isPaired(path) &&
          !(current?.paired && current.path === path) && (
            <ContextMenuItem
              disabled={busy}
              variant="destructive"
              onClick={() => prepare("remove", path, directory)}
            >
              <Trash2Icon />
              {t("connected.remove")}
            </ContextMenuItem>
          )}
      </>
    );
  };
  const warning = failure && (
    <p role="alert" className="px-2 text-sm text-destructive">
      {t(`connected.error.${failure}`)}
    </p>
  );
  return (
    <div
      inert={disconnecting}
      data-browsing={layout.browsing}
      className="web-workspace flex h-dvh flex-col gap-2 bg-muted/40 p-2"
    >
      <div className="web-status contents">
        <header
          data-compact={permissions.write && !connection.cache.copy}
          className="flex flex-wrap items-center gap-2 px-2"
        >
          <CloudIcon className="size-5 text-primary" aria-hidden />
          <strong className="truncate">{access.name}</strong>
          <span className="mr-auto truncate text-sm text-muted-foreground select-all">
            {transport.origin}
          </span>
          {!permissions.write && <span className="text-sm">{t("hosting.readOnly")}</span>}
          <OfflineStatus desktop={desktop} snapshot={snapshot} session={session} />
          {connection.cache.copy && (
            <Button
              size="sm"
              variant="outline"
              aria-haspopup="dialog"
              disabled={busy}
              onClick={() => session.manageDownloads(root)}
            >
              {t("connected.downloads")}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy || connectionState === "reauthenticate"}
            className="web-connection-action"
            onClick={refresh}
          >
            <RefreshCwIcon />
            {t("access.refresh")}
          </Button>
          <Button
            className="web-connection-action"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void disconnect()}
          >
            {t("connected.disconnect")}
          </Button>
          {headerAction}
        </header>
        {!scope && !pending && !(changed && failure === "conflict") && warning}
        {!!drafts.size && (
          <div className="web-drafts flex items-center gap-2 overflow-auto px-2 text-sm">
            <span>{t(snapshot.pendingCount ? "connected.localDrafts" : "connected.drafts")}</span>
            {Array.from(drafts.keys(), (path) => (
              <Tooltip key={path}>
                <TooltipTrigger
                  whenCutShort
                  render={
                    <Button
                      size="sm"
                      variant={drafts.get(path)?.changed ? "outline" : "secondary"}
                      disabled={busy}
                      onClick={() => void open(path)}
                    >
                      <span className="web-draft-path">{relative(path)}</span>
                      {drafts.get(path)?.changed && (
                        <span className="shrink-0 text-destructive">
                          {t("connected.conflicted")}
                        </span>
                      )}
                    </Button>
                  }
                />
                <TooltipContent>{relative(path)}</TooltipContent>
              </Tooltip>
            ))}
          </div>
        )}
      </div>
      <div ref={panes} className="web-panes flex min-h-0 flex-1 gap-2 max-sm:flex-col">
        <aside
          inert={layout.narrow && !layout.browsing}
          className="flex w-64 flex-col gap-2 max-sm:h-52 max-sm:w-full"
        >
          {online && permissions.write && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => prepare("create", root, true)}
              >
                {t("connected.create")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => prepare("folder", root, true)}
              >
                {t("connected.folder")}
              </Button>
            </div>
          )}
          {layout.narrow && current && (
            <Button variant="ghost" onClick={layout.edit}>
              <ArrowLeftIcon />
              {t("browser.back")}
            </Button>
          )}
          <ArticleNavigator
            touchControls={layout.touchControls}
            onReturnToArticle={layout.narrow ? layout.edit : undefined}
            actions={actions}
            entryMenu={entryMenu}
            folderContext={listing}
            activeArticlePath={current?.path ?? null}
            onOpenArticle={(path) => void open(path)}
            unsavedArticlePaths={[
              ...drafts.keys(),
              ...(active?.dirty || active?.queued ? [active.base.path] : []),
            ]}
          />
        </aside>
        <main
          inert={layout.narrow && layout.browsing}
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card"
        >
          {active && current ? (
            <>
              <div className="web-tools flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm">
                {layout.narrow && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("shell.articleNavigator")}
                    onClick={layout.browse}
                  >
                    <PanelLeftIcon />
                  </Button>
                )}
                <span className="mr-auto truncate font-medium">{relative(current.path)}</span>
                {active.dirty && <span>{t("connected.dirty")}</span>}
                {active.queued && (
                  <span>{t(changed ? "connected.conflicted" : "connected.queued")}</span>
                )}
                {online && !active.dirty && !active.queued && !changed && (
                  <span>{t("connected.synced")}</span>
                )}
                {current.paired && <span>{t("connected.paired")}</span>}
                {typeof navigator.clipboard?.writeText === "function" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      const text = editor.current?.getSettledMarkdown?.();
                      if (text != null) actions.copyText(text);
                    }}
                  >
                    <CopyIcon />
                    <span className="web-action-name">{t("browser.copyMarkdown")}</span>
                  </Button>
                )}
                {permissions.write && !current.paired && (
                  <>
                    {online && !changed && (
                      <Button
                        disabled={busy}
                        variant="outline"
                        size="sm"
                        onClick={() => prepare("copy", current.path, false)}
                      >
                        <FilePlus2Icon className="web-copy-icon hidden" />
                        <span className="web-copy-name">{t("connected.copy")}</span>
                      </Button>
                    )}
                    <Button size="sm" disabled={!canSave} onClick={save}>
                      {t("connected.save")}
                    </Button>
                  </>
                )}
              </div>
              {changed && (
                <section className="web-comparison grid max-h-[40%] min-h-0 grid-cols-1 gap-2 overflow-auto border-b bg-muted p-3 text-sm">
                  <p role="alert">
                    {t(typeof changed === "string" ? `connected.${changed}` : "connected.conflict")}
                  </p>
                  {online && permissions.write && !current.paired && (
                    <Button
                      className="justify-self-start"
                      variant="outline"
                      disabled={busy}
                      onClick={() => prepare("copy", current.path, false)}
                    >
                      {t("connected.copy")}
                    </Button>
                  )}
                  {snapshot.cachedImages.map((path) => (
                    <Button
                      key={path}
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      className="h-auto max-w-full justify-self-start [overflow-wrap:anywhere] whitespace-normal"
                      onClick={() => void session.run(() => session.exportImage(path))}
                    >
                      {t("connected.exportImage", { path: relative(path) })}
                    </Button>
                  ))}
                  {typeof changed !== "string" && (
                    <>
                      <pre className="max-h-40 overflow-auto rounded bg-card p-3 whitespace-pre-wrap select-text">
                        {changed.content}
                      </pre>
                      {online && permissions.write && !changed.paired && !current.paired && (
                        <Button
                          variant="outline"
                          className="h-auto max-w-full justify-self-start [overflow-wrap:anywhere] whitespace-normal"
                          size="sm"
                          disabled={busy}
                          onClick={() => void session.run(() => session.save(changed))}
                        >
                          {t("connected.replace")}
                        </Button>
                      )}
                    </>
                  )}
                </section>
              )}
            </>
          ) : (
            <p className="m-auto max-w-sm p-6 text-center text-muted-foreground">
              {t("connected.select")}
            </p>
          )}
          {[
            ...(active ? [active] : []),
            ...Array.from(drafts.values()).filter((draft) => draft.key),
          ].map((buffer) => (
            <div
              key={buffer.key}
              hidden={buffer !== active}
              className="web-page min-h-0 flex-1 overflow-auto"
            >
              <MilkdownEditor
                ref={buffer === active ? editor : undefined}
                readOnly={!permissions.write || buffer.base.paired}
                initialMarkdown={buffer.initial}
                documentPath={buffer.base.path}
                folderContextPath={root}
                onOpenMarkdownPath={open}
                onContentChanged={() => {
                  if (session.active?.key === buffer.key) session.changed();
                }}
                onReadMarkdownPath={async (path) =>
                  drafts.get(path)?.initial ?? (await session.readDocument(path)).content
                }
                wikiCompletionPaths={articles}
              />
            </div>
          ))}
        </main>
      </div>
      {scope && <OfflineDownloads session={session} snapshot={snapshot} scope={scope} />}
      {pending && (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!value && !busy) {
              session.cancel();
            }
          }}
        >
          <DialogContent initialFocus={copying ? pathInput : undefined}>
            <DialogHeader>
              <DialogTitle>{t(`connected.${pending.action}`)}</DialogTitle>
              <DialogDescription>
                {pending.action === "remove"
                  ? t("connected.permanent", { name: relative(pending.path) })
                  : t(copying ? "connected.copyHelp" : "connected.relative")}
              </DialogDescription>
            </DialogHeader>
            <form
              className="grid min-w-0 grid-cols-1 gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (samePath) {
                  pathInput.current?.focus();
                  return;
                }
                if (copying) setFailedCopy(destination);
                void session
                  .run(() => session.apply(destination))
                  .then((applied) => {
                    if (applied && (pending.action === "create" || pending.action === "copy"))
                      layout.edit();
                  });
              }}
            >
              {pending.action !== "remove" && (
                <>
                  {layout.touchControls && (
                    <DestinationFolder
                      connection={connection}
                      folder={listing}
                      pending={pending}
                      value={destination}
                      disabled={busy}
                      onChange={setDestination}
                    />
                  )}
                  <Field>
                    <FieldLabel htmlFor={pathId}>{t("connected.path")}</FieldLabel>
                    <Input
                      id={pathId}
                      ref={pathInput}
                      aria-invalid={!!copyError}
                      aria-describedby={copyError ? pathId + "-error" : undefined}
                      onFocus={(event) => {
                        if (!samePath) return;
                        const start = destination.lastIndexOf("/") + 1;
                        const dot = destination.lastIndexOf(".");
                        event.currentTarget.setSelectionRange(
                          start,
                          dot > start ? dot : destination.length,
                        );
                      }}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      required
                      value={destination}
                      disabled={busy}
                      onChange={(event) => setDestination(event.currentTarget.value)}
                    />
                    {copyError && <FieldError id={pathId + "-error"}>{copyError}</FieldError>}
                  </Field>
                </>
              )}
              {!(copying && failure === "conflict") && warning}
              <DialogFooter>
                {layout.touchControls && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => session.cancel()}
                  >
                    {t("browser.cancel")}
                  </Button>
                )}
                <Button
                  type="submit"
                  variant={pending.action === "remove" ? "destructive" : "default"}
                  disabled={busy}
                >
                  {t(`connected.${pending.action}`)}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
