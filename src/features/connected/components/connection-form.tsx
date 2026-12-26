import { LeafIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { browserFiles, browserSessions } from "@/features/browser";
import {
  installStorage,
  type DesktopConnection,
  type ConnectedTransport,
  type ScanMarkdownFolderResult,
} from "@/features/storage";
import { useLocalization } from "@/lib/i18n";

import { connectProvider, type ConnectedFolder } from "../services/provider";
import {
  connectionError,
  desktopAccess,
  pairBrowser,
  type ConnectionError,
} from "../services/transport";

interface Props {
  desktop?: DesktopConnection;
  onConnected: (connection: ConnectedFolder, folder: ScanMarkdownFolderResult) => void;
}

export function ConnectionForm({ desktop, onConnected }: Props) {
  const { t } = useLocalization();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ConnectionError["reason"]>();
  const loopback = url.trim().startsWith("https://127.0.0.1:");
  const connect = async (form: HTMLFormElement) => {
    if (busy) return;
    const input = form.querySelector<HTMLInputElement>("input[name=token]");
    const token = input?.value.trim() ?? "";
    const certificate = loopback
      ? form.querySelector<HTMLInputElement>("input[name=certificate]")?.value.trim()
      : undefined;
    if (input) input.value = "";
    setBusy(true);
    setError(undefined);
    let transport: ConnectedTransport | undefined;
    try {
      let access;
      if (desktop) {
        transport = await desktop.connect({ url: url.trim(), token, certificate });
        access = await desktopAccess(transport, url.trim());
      } else {
        ({ access, transport } = await pairBrowser(token));
      }
      const connection = connectProvider(transport, access);
      const folder = await connection.scan();
      installStorage(connection.provider, browserFiles, browserSessions);
      onConnected(connection, folder);
    } catch (failure) {
      setError(connectionError(failure).reason);
      await transport?.disconnect().catch(() => {});
      setBusy(false);
    }
  };
  return (
    <main className="grid min-h-dvh place-items-center bg-muted/40 p-4">
      <form
        className="grid w-full max-w-md gap-5 rounded-xl border bg-card p-6 shadow-sm"
        onSubmit={(event) => {
          event.preventDefault();
          void connect(event.currentTarget);
        }}
      >
        <header className="flex items-center gap-2 text-sm font-medium">
          <LeafIcon className="size-5 text-primary" />
          Leafdown
        </header>
        <div className="grid gap-2">
          <h1 className="text-xl font-semibold">
            {t(desktop ? "connected.title" : "connected.pair")}
          </h1>
          {!desktop && <code className="text-sm break-all select-all">{location.origin}</code>}
          <p className="text-sm text-muted-foreground">
            {t(desktop ? "connected.desktopHelp" : "connected.pairHelp")}
          </p>
        </div>
        {desktop && (
          <label className="grid gap-2 text-sm">
            {t("hosting.url")}
            <Input
              type="url"
              autoComplete="off"
              value={url}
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
        <label className="grid gap-2 text-sm">
          {t(desktop ? "access.token" : "access.code")}
          <Input type="password" name="token" autoComplete="off" required disabled={busy} />
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t(`connected.error.${error}`)}
          </p>
        )}
        <Button type="submit" disabled={busy}>
          {t(desktop ? "connected.connect" : "connected.pair")}
        </Button>
      </form>
    </main>
  );
}
