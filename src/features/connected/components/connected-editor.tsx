import { CloudIcon, CopyIcon, RefreshCwIcon } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useImperativeHandle,
  useSyncExternalStore,
  useState,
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
import { Input } from "@/components/ui/input";
import { MilkdownEditor } from "@/features/editor";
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
import { OfflineStatus } from "./offline-status";

const RETRY_INTERVAL_MS = 30_000;

export interface Workspace {
  connection: ConnectedFolder;
  folder: ScanMarkdownFolderResult;
}

interface Props extends Workspace {
  desktop?: DesktopConnection;
  actions: NavigatorCopyActions;
  onDisconnect: () => void;
  closeGuard: { current: () => Promise<boolean> };
}

export function ConnectedEditor({
  connection: initialConnection,
  folder,
  desktop,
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
  const open = (path: string, heading?: string) => session.run(() => session.open(path, heading));
  const refresh = () => void session.run(() => session.refresh());
  const save = () => void session.run(() => session.save());
  const discard = () =>
    requestConfirmation({
      title: t("connected.discard"),
      message: t("connected.unsaved"),
      confirmLabel: t("connected.leave"),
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
    const name = relative(path);
    setDestination(
      action === "move" ? name : action === "copy" ? name : directory && name ? name + "/" : "",
    );
    void session.run(() => session.prepare(action, path, directory));
  };
  const onFocus = useEffectEvent(() => {
    if (!session.pending && session.connectionState !== "reauthenticate") refresh();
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
    if (!online) return null;
    const directory = kind !== "file";
    const safe = kind !== "root" && connection.canOrganize(path, directory);
    return (
      <>
        {directory && permissions.write && (
          <>
            <ContextMenuItem disabled={busy} onClick={() => prepare("create", path, true)}>
              {t("connected.create")}
            </ContextMenuItem>
            <ContextMenuItem disabled={busy} onClick={() => prepare("folder", path, true)}>
              {t("connected.folder")}
            </ContextMenuItem>
          </>
        )}
        {safe && permissions.moveEntries && (
          <ContextMenuItem disabled={busy} onClick={() => prepare("move", path, directory)}>
            {t("connected.move")}
          </ContextMenuItem>
        )}
        {safe && permissions.delete && !(current?.paired && current.path === path) && (
          <ContextMenuItem
            disabled={busy}
            variant="destructive"
            onClick={() => prepare("remove", path, directory)}
          >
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
    <div inert={disconnecting} className="flex h-dvh flex-col gap-2 bg-muted/40 p-2">
      <header className="flex flex-wrap items-center gap-2 px-2">
        <CloudIcon className="size-5 text-primary" aria-hidden />
        <strong className="truncate">{access.name}</strong>
        <span className="mr-auto truncate text-sm text-muted-foreground select-all">
          {transport.origin}
        </span>
        {!permissions.write && <span className="text-sm">{t("hosting.readOnly")}</span>}
        <OfflineStatus desktop={desktop} snapshot={snapshot} session={session} />
        <Button
          size="sm"
          variant="ghost"
          disabled={busy || connectionState === "reauthenticate"}
          onClick={refresh}
        >
          <RefreshCwIcon />
          {t("access.refresh")}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void disconnect()}>
          {t("connected.disconnect")}
        </Button>
      </header>
      {!pending && warning}
      {!!drafts.size && (
        <div className="flex items-center gap-2 overflow-auto px-2 text-sm">
          <span>{t(snapshot.pendingCount ? "connected.localDrafts" : "connected.drafts")}</span>
          {Array.from(drafts.keys(), (path) => (
            <Button
              key={path}
              size="sm"
              variant={drafts.get(path)?.changed ? "outline" : "secondary"}
              disabled={busy}
              onClick={() => void open(path)}
            >
              {relative(path)}
              {drafts.get(path)?.changed && (
                <span className="text-destructive">{t("connected.conflicted")}</span>
              )}
            </Button>
          ))}
        </div>
      )}
      <div className="flex min-h-0 flex-1 gap-2 max-sm:flex-col">
        <aside className="flex w-64 flex-col gap-2 max-sm:h-52 max-sm:w-full">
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
          <ArticleNavigator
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
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card">
          {active && current ? (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm">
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
                    {t("browser.copyMarkdown")}
                  </Button>
                )}
                {permissions.write && !current.paired && (
                  <>
                    {online && (
                      <Button
                        disabled={busy}
                        variant="outline"
                        size="sm"
                        onClick={() => prepare("copy", current.path, false)}
                      >
                        {t("connected.copy")}
                      </Button>
                    )}
                    <Button size="sm" disabled={!canSave} onClick={save}>
                      {t("connected.save")}
                    </Button>
                  </>
                )}
              </div>
              {changed && (
                <section className="grid max-h-[40%] gap-2 overflow-auto border-b bg-muted p-3 text-sm">
                  <p role="alert">
                    {t(typeof changed === "string" ? `connected.${changed}` : "connected.conflict")}
                  </p>
                  {snapshot.cachedImages.map((path) => (
                    <Button
                      key={path}
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      className="justify-self-start"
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
                          className="justify-self-start"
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
              <div key={active.key} className="min-h-0 flex-1 overflow-auto">
                <MilkdownEditor
                  ref={editor}
                  readOnly={!permissions.write || current.paired}
                  initialMarkdown={active.initial}
                  documentPath={current.path}
                  folderContextPath={root}
                  onOpenMarkdownPath={open}
                  onContentChanged={() => session.changed()}
                  onReadMarkdownPath={async (path) =>
                    drafts.get(path)?.initial ?? (await session.readDocument(path)).content
                  }
                  wikiCompletionPaths={articles}
                />
              </div>
            </>
          ) : (
            <p className="m-auto max-w-sm p-6 text-center text-muted-foreground">
              {t("connected.select")}
            </p>
          )}
        </main>
      </div>
      {pending && (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!value && !busy) {
              session.cancel();
            }
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t(`connected.${pending.action}`)}</DialogTitle>
              <DialogDescription>
                {pending.action === "remove"
                  ? t("connected.permanent", { name: relative(pending.path) })
                  : t("connected.relative")}
              </DialogDescription>
            </DialogHeader>
            <form
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                void session.run(() => session.apply(destination));
              }}
            >
              {pending.action !== "remove" && (
                <Input
                  aria-label={t("connected.path")}
                  required
                  value={destination}
                  disabled={busy}
                  onChange={(event) => setDestination(event.currentTarget.value)}
                />
              )}
              {warning}
              <DialogFooter>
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
