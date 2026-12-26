import { LeafIcon } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { browserSessions } from "@/features/browser";
import {
  installStorage,
  type DesktopConnection,
  type ConnectedTransport,
  type ScanMarkdownFolderResult,
} from "@/features/storage";
import { useLocalization } from "@/lib/i18n";

import { offlineData, OfflineCopy } from "../services/offline";
import { offlineCopies, openStorage } from "../services/offlineStorage";
import { connectProvider, offlineProvider, type ConnectedFolder } from "../services/provider";
import {
  connectionError,
  desktopAccess,
  pairBrowser,
  requestBrowserAccess,
  ConnectionError,
} from "../services/transport";

interface Props {
  desktop?: DesktopConnection;
  resume?: OfflineCopy;
  cancelRequest?: Ref<() => void>;
  onConnected: (connection: ConnectedFolder, folder: ScanMarkdownFolderResult) => void;
}

export function ConnectionForm({ desktop, onConnected, resume, cancelRequest }: Props) {
  const { t } = useLocalization();
  const [url, setUrl] = useState(resume ? resume.data.origin + "/api/v1/" + resume.data.root : "");
  const [keep, setKeep] = useState(false);
  const [copies, setCopies] = useState<string[]>([]);
  const [selected, setSelected] = useState("");
  const [useCode, setUseCode] = useState(false);
  const [comparison, setComparison] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const cancel = () => {
    pending.current?.abort();
    pending.current = null;
    setComparison(undefined);
    setBusy(false);
  };
  useImperativeHandle(cancelRequest, () => cancel);
  useEffect(() => {
    const onHide = () => pending.current?.abort();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      onHide();
    };
  }, []);
  const [error, setError] = useState<ConnectionError["reason"]>();
  useEffect(() => {
    if (resume || typeof indexedDB === "undefined") return;
    let disposed = false;
    void offlineCopies().then(
      (names) => {
        if (!disposed) setCopies(names);
      },
      () => {
        if (!disposed) setError("cache");
      },
    );
    return () => {
      disposed = true;
    };
  }, [resume]);
  const loopback = url.trim().startsWith("https://127.0.0.1:");
  const connect = async (form: HTMLFormElement) => {
    if (pending.current) return;
    const input = form.querySelector<HTMLInputElement>("input[name=token]");
    const token = input?.value.trim() ?? "";
    const secret = form.querySelector<HTMLInputElement>("input[name=passphrase]");
    const passphrase = secret?.value ?? "";
    if (secret) secret.value = "";
    const certificate = loopback
      ? form.querySelector<HTMLInputElement>("input[name=certificate]")?.value.trim()
      : undefined;
    if (input) input.value = "";
    setBusy(true);
    setError(undefined);
    let transport: ConnectedTransport | undefined;
    const controller = new AbortController();
    pending.current = controller;
    try {
      if (selected) {
        const copy = new OfflineCopy(await openStorage(selected, passphrase));
        const connection = offlineProvider(copy);
        installStorage(connection.provider, connection.files, browserSessions);
        onConnected(connection, copy.data.folder);
        return;
      }
      let access;
      if (desktop) {
        transport = await desktop.connect({ url: url.trim(), token, certificate });
        access = await desktopAccess(transport, url.trim());
      } else if (useCode) {
        ({ access, transport } = await pairBrowser(token));
      } else {
        ({ access, transport } = await requestBrowserAccess(controller.signal, setComparison));
        controller.signal.throwIfAborted();
        setComparison(undefined);
      }
      const connection = connectProvider(transport, access);
      if ((keep || resume) && access.offlineVersion !== 1) throw new ConnectionError("unsupported");
      if (resume) {
        resume.check(transport.origin, access.root);
        if (resume.requiresWrite && !access.permissions.write) throw new ConnectionError("denied");
      }
      const folder = await connection.scan();
      if (keep) {
        const name = form.querySelector<HTMLInputElement>("input[name=alias]")?.value.trim();
        if (!name) throw new ConnectionError("invalid");
        const data = offlineData(transport.origin, access, folder);
        connection.restore(new OfflineCopy(await openStorage(name, passphrase, data)));
      }
      if (!form.isConnected || controller.signal.aborted) {
        await transport.disconnect().catch(() => {});
        return;
      }
      if (!resume) installStorage(connection.provider, connection.files, browserSessions);
      onConnected(connection, folder);
    } catch (failure) {
      if (!controller.signal.aborted) setError(connectionError(failure).reason);
      await transport?.disconnect().catch(() => {});
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setComparison(undefined);
        setBusy(false);
      }
    }
  };
  return (
    <div className={resume ? "" : "grid min-h-dvh place-items-center bg-muted/40 p-4"}>
      <form
        className={
          resume
            ? "grid gap-4"
            : "grid w-full max-w-md gap-5 rounded-xl border bg-card p-6 shadow-sm"
        }
        onSubmit={(event) => {
          event.preventDefault();
          void connect(event.currentTarget);
        }}
      >
        {!resume && (
          <>
            <header className="flex items-center gap-2 text-sm font-medium">
              <LeafIcon className="size-5 text-primary" />
              Leafdown
            </header>
            <div className="grid gap-2">
              <h1 className="text-xl font-semibold">
                {t(desktop ? "connected.title" : "connected.pair")}
              </h1>
              {!desktop && <code className="text-sm break-all select-all">{location.origin}</code>}
              {!selected && (
                <p className="text-sm text-muted-foreground">
                  {t(desktop ? "connected.desktopHelp" : "connected.pairHelp")}
                </p>
              )}
            </div>
          </>
        )}
        {!selected && (
          <>
            {desktop && (
              <label className="grid gap-2 text-sm">
                {t("hosting.url")}
                <Input
                  type="url"
                  autoComplete="off"
                  value={url}
                  readOnly={!!resume}
                  onChange={(event) => setUrl(event.currentTarget.value)}
                  required
                  disabled={busy}
                />
              </label>
            )}
            {desktop && loopback && (
              <label className="grid gap-2 text-sm">
                {t("access.certificate")}
                <Input name="certificate" required autoComplete="off" disabled={busy} />
              </label>
            )}
            {(desktop || useCode) && (
              <label className="grid gap-2 text-sm">
                {t(desktop ? "access.token" : "access.code")}
                <Input type="password" name="token" autoComplete="off" required disabled={busy} />
              </label>
            )}
            {!resume && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={keep}
                  onChange={(event) => setKeep(event.currentTarget.checked)}
                  disabled={busy}
                />
                {t("connected.keep")}
              </label>
            )}
            {keep && (
              <label className="grid gap-2 text-sm">
                {t("connected.alias")}
                <Input name="alias" required maxLength={60} autoComplete="off" disabled={busy} />
              </label>
            )}
          </>
        )}
        {selected && <strong className="break-all">{selected}</strong>}
        {(keep || selected) && (
          <label className="grid gap-2 text-sm">
            {t("connected.passphrase")}
            <Input
              name="passphrase"
              type="password"
              required
              minLength={12}
              autoComplete="off"
              disabled={busy}
            />
            <span className="text-muted-foreground">
              {t(selected ? "connected.localOnly" : "connected.passphraseHelp")}
            </span>
          </label>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t(`connected.error.${error}`)}
          </p>
        )}
        {comparison ? (
          <>
            <div role="status" className="grid gap-2 text-center">
              <output className="font-mono text-3xl tracking-widest">{comparison}</output>
              <p className="text-sm text-muted-foreground">{t("connected.compare")}</p>
            </div>
            <Button type="button" variant="outline" onClick={cancel}>
              {t("connected.cancelRequest")}
            </Button>
          </>
        ) : (
          <>
            <Button type="submit" disabled={busy}>
              {t(
                selected
                  ? "connected.unlock"
                  : desktop
                    ? "connected.connect"
                    : useCode
                      ? "connected.pair"
                      : "connected.request",
              )}
            </Button>
            {!desktop && !selected && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setUseCode(!useCode);
                  setError(undefined);
                }}
              >
                {t(useCode ? "connected.back" : "connected.useCode")}
              </Button>
            )}
          </>
        )}
        {!!copies.length && (
          <div className="grid gap-2 border-t pt-4">
            {!selected && <span className="text-sm font-medium">{t("connected.copies")}</span>}
            {(selected ? [""] : copies).map((name) => (
              <Button
                type="button"
                key={name}
                disabled={busy}
                variant="outline"
                onClick={() => {
                  setSelected(name);
                  setKeep(false);
                  setError(undefined);
                }}
              >
                {name || t("connected.back")}
              </Button>
            ))}
          </div>
        )}
      </form>
    </div>
  );
}
