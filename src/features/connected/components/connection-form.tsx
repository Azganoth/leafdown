import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { rememberedBrowsers, type RememberedBrowser } from "../services/rememberedBrowser";
import {
  connectionError,
  desktopAccess,
  forgetBrowser,
  pairBrowser,
  renewBrowser,
  requestBrowserAccess,
  ConnectionError,
} from "../services/transport";

interface Props {
  desktop?: DesktopConnection;
  headerAction?: ReactNode;
  resume?: OfflineCopy;
  cancelRequest?: Ref<() => void>;
  onConnected: (connection: ConnectedFolder, folder: ScanMarkdownFolderResult) => void;
}

export function ConnectionForm({
  desktop,
  headerAction,
  onConnected,
  resume,
  cancelRequest,
}: Props) {
  const { t, locale } = useLocalization();
  const [remember, setRemember] = useState(false);
  const [devices, setDevices] = useState<RememberedBrowser[]>([]);
  const [forgotLocally, setForgotLocally] = useState(false);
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
    if (desktop || typeof indexedDB === "undefined") return;
    let disposed = false;
    void rememberedBrowsers().then(
      (items) => {
        if (!disposed)
          setDevices(items.filter((item) => !resume || item.id === resume.data.deviceId));
      },
      () => {},
    );
    return () => {
      disposed = true;
    };
  }, [desktop, resume]);
  const forget = async (id: string) => {
    setBusy(true);
    setError(undefined);
    try {
      const revoked = await forgetBrowser(id);
      setDevices((items) => items.filter((item) => item.id !== id));
      setForgotLocally(!revoked);
    } catch (failure) {
      setError(connectionError(failure).reason);
    } finally {
      setBusy(false);
    }
  };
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
  const connect = async (form: HTMLFormElement, deviceId?: string) => {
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
    setForgotLocally(false);
    let transport: ConnectedTransport | undefined;
    let enrollment: string | undefined;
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
      } else if (deviceId) {
        ({ access, transport } = await renewBrowser(deviceId));
        controller.signal.throwIfAborted();
      } else if (useCode) {
        ({ access, transport } = await pairBrowser(token));
      } else {
        ({ access, transport } = await requestBrowserAccess(
          controller.signal,
          setComparison,
          remember,
        ));
        enrollment = access.device?.id;
        controller.signal.throwIfAborted();
        setComparison(undefined);
      }
      const connection = connectProvider(transport, access);
      if ((keep || resume) && access.offlineVersion !== 1) throw new ConnectionError("unsupported");
      if (resume) {
        resume.check(transport.origin, access);
        if (resume.requiresWrite && !access.permissions.write) throw new ConnectionError("denied");
      }
      const folder = await connection.scan();
      if (keep) {
        const name = form.querySelector<HTMLInputElement>("input[name=alias]")?.value.trim();
        if (!name) throw new ConnectionError("invalid");
        const data = offlineData(transport.origin, access, folder);
        connection.restore(new OfflineCopy(await openStorage(name, passphrase, data)));
      }
      if (!form.isConnected || controller.signal.aborted) throw new ConnectionError("offline");
      if (!resume) installStorage(connection.provider, connection.files, browserSessions);
      onConnected(connection, folder);
    } catch (failure) {
      const disconnect = transport?.disconnect().catch(() => {});
      let reason = connectionError(failure).reason;
      if (enrollment) {
        try {
          const revoked = await forgetBrowser(enrollment);
          if (!controller.signal.aborted) setForgotLocally(!revoked);
        } catch {
          reason = "forget";
        }
      }
      await disconnect;
      if (!controller.signal.aborted) setError(reason);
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
            : "grid w-full max-w-md gap-3 rounded-xl border bg-card p-5 shadow-sm"
        }
        onSubmit={(event) => {
          event.preventDefault();
          void connect(event.currentTarget);
        }}
      >
        {!resume && (
          <>
            <header className="flex items-center gap-2 text-sm font-medium">
              <img
                src={desktop ? "/app-icon.svg" : "/assets/app-icon.svg"}
                alt=""
                className="size-7"
              />
              Leafdown
              {headerAction}
            </header>
            <div className="grid gap-2">
              <h1 className="text-xl font-semibold">
                {t(desktop ? "connected.title" : "connected.pair")}
              </h1>
              {!desktop && (
                <code className="rounded-md bg-muted px-3 py-2 text-sm break-all select-all">
                  {location.origin}
                </code>
              )}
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
            {!desktop &&
              !useCode &&
              !comparison &&
              devices.map((device) => (
                <div key={device.id} className="grid gap-2 rounded-lg border p-3 text-sm">
                  <strong className="break-words">{device.name}</strong>
                  <span className="break-words">{device.folder}</span>
                  <span className="text-muted-foreground">
                    {t("access.expires", {
                      date: new Date(device.expiresAt * 1000).toLocaleString(locale),
                    })}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      disabled={busy}
                      onClick={(event) => {
                        const form = event.currentTarget.closest("form");
                        if (form?.reportValidity()) void connect(form, device.id);
                      }}
                    >
                      {t("connected.useDevice")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void forget(device.id)}
                    >
                      {t("connected.forget")}
                    </Button>
                  </div>
                </div>
              ))}
            {forgotLocally && (
              <p role="status" className="text-sm">
                {t("connected.forgotLocally")}
              </p>
            )}
            {desktop && (
              <Label className="grid gap-2 leading-normal font-normal">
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
              </Label>
            )}
            {desktop && loopback && (
              <Label className="grid gap-2 leading-normal font-normal">
                {t("access.certificate")}
                <Input name="certificate" required autoComplete="off" disabled={busy} />
              </Label>
            )}
            {(desktop || useCode) && (
              <Label className="grid gap-2 leading-normal font-normal">
                {t(desktop ? "access.token" : "access.code")}
                <Input type="password" name="token" autoComplete="off" required disabled={busy} />
              </Label>
            )}
            {!desktop && !useCode && (
              <Label className="min-h-11 leading-normal font-normal">
                <Checkbox checked={remember} disabled={busy} onCheckedChange={setRemember} />
                {t("connected.remember")}
              </Label>
            )}
            {!resume && (
              <Label className="min-h-11 leading-normal font-normal">
                <Checkbox checked={keep} onCheckedChange={setKeep} disabled={busy} />
                {t("connected.keep")}
              </Label>
            )}
            {keep && (
              <Label className="grid gap-2 leading-normal font-normal">
                {t("connected.alias")}
                <Input name="alias" required maxLength={60} autoComplete="off" disabled={busy} />
              </Label>
            )}
          </>
        )}
        {selected && <strong className="break-all">{selected}</strong>}
        {(keep || selected) && (
          <Label className="grid gap-2 leading-normal font-normal">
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
          </Label>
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
                  setRemember(false);
                  setKeep(false);
                  setError(undefined);
                }}
              >
                {name || t("connected.back")}
              </Button>
            ))}
          </div>
        )}
        {!desktop && !resume && !selected && !comparison && (
          <p className="text-sm text-muted-foreground">{t("connected.install")}</p>
        )}
      </form>
    </div>
  );
}
