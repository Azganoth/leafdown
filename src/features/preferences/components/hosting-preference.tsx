import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { filePlatform, type Hosting, type HostingStatus } from "@/features/storage";
import { useLocalization, type MessageId } from "@/lib/i18n";

import { PreferenceSwitch } from "./preference-controls";

const failureMessage = (error: unknown): MessageId => {
  const kind = typeof error === "object" && error && "kind" in error ? error.kind : null;
  switch (kind) {
    case "invalidRoot":
    case "tray":
    case "transport":
    case "listener":
    case "alreadyRunning":
      return `hosting.${kind}`;
    default:
      return "hosting.failed";
  }
};

export function HostingPreference({ hosting }: { hosting: Hosting }) {
  const { t } = useLocalization();
  const [status, setStatus] = useState<HostingStatus | null>();
  const [folder, setFolder] = useState<string | null>(null);
  const [remote, setRemote] = useState(false);
  const [hostname, setHostname] = useState("");
  const [address, setAddress] = useState("");
  const [port, setPort] = useState("8443");
  const [chain, setChain] = useState("");
  const [key, setKey] = useState("");
  const [write, setWrite] = useState(false);
  const [organize, setOrganize] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MessageId | null>(null);

  useEffect(() => {
    let disposed = false;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      try {
        const current = await hosting.status();
        if (!disposed && generation === request) {
          setStatus(current);
        }
      } catch {
        if (!disposed) setFailure("hosting.statusFailed");
      }
    };
    const subscription = hosting
      .onChanged(() => void refresh())
      .then((unsubscribe) => {
        if (disposed) unsubscribe();
        else return unsubscribe;
      })
      .catch(() => {
        if (!disposed) setFailure("hosting.statusFailed");
      });
    void refresh();
    return () => {
      disposed = true;
      void subscription.then((unsubscribe) => unsubscribe?.());
    };
  }, [hosting]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(failureMessage(error));
      setStatus(await hosting.status().catch(() => undefined));
    } finally {
      setBusy(false);
    }
  };

  const pickFolder = async () => {
    const chosen = await filePlatform.pickPath({ directory: true, title: t("hosting.pick") });
    if (chosen) setFolder(chosen);
  };

  const start = async () => {
    if (!folder) return;
    setStatus(
      await hosting.start({
        folder,
        ...(remote
          ? {
              remote: {
                hostname: hostname.trim(),
                address: address.trim(),
                port: Number(port),
                chain,
                key,
              },
            }
          : {}),
        write,
        organize,
        openLabel: t("hosting.open"),
        stopLabel: t("hosting.stop"),
        quitLabel: t("hosting.quit"),
      }),
    );
    setFolder(null);
    setRemote(false);
    setKey("");
    setChain("");
    setWrite(false);
    setOrganize(false);
  };

  const stop = async () => {
    await hosting.stop();
    setStatus(null);
  };

  return (
    <Field>
      {hosting.openConnection && (
        <FieldContent>
          <FieldTitle>{t("connected.title")}</FieldTitle>
          <FieldDescription>{t("connected.description")}</FieldDescription>
          <Button
            variant="outline"
            className="self-start"
            onClick={() => void run(async () => hosting.openConnection?.())}
          >
            {t("connected.open")}
          </Button>
        </FieldContent>
      )}
      <FieldContent>
        <FieldTitle>{t("hosting.title")}</FieldTitle>
        <FieldDescription>{status ? t("hosting.active") : t("hosting.off")}</FieldDescription>
      </FieldContent>
      {status ? (
        <>
          <div className="grid gap-1 text-sm">
            <span className="select-text">{status.folder}</span>
            {!status.write && !status.organize && <span>{t("hosting.readOnly")}</span>}
            {status.write && <span>{t("hosting.write")}</span>}
            {status.organize && <span>{t("hosting.organize")}</span>}
          </div>
          <dl className="grid gap-1 text-xs">
            <dt className="text-muted-foreground">{t("hosting.url")}</dt>
            <dd className="font-mono select-text">{status.url}</dd>
            <dt className="text-muted-foreground">{t("hosting.pin")}</dt>
            <dd className="font-mono select-text">{status.certificateSha256}</dd>
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void run(stop)}>
              {t("hosting.stop")}
            </Button>
          </div>
        </>
      ) : status === null ? (
        <>
          {folder && (
            <>
              <span className="text-sm">{folder}</span>
              <PreferenceSwitch
                label={t("hosting.remote")}
                checked={remote}
                onCheckedChange={setRemote}
              />
              {remote && (
                <fieldset disabled={busy} className="grid gap-3 rounded-lg border p-3 text-sm">
                  <FieldDescription>{t("hosting.remoteHelp")}</FieldDescription>
                  <label>
                    {t("hosting.hostname")}
                    <Input
                      placeholder="books.example.org"
                      value={hostname}
                      onChange={(event) => setHostname(event.currentTarget.value)}
                    />
                  </label>
                  <div className="flex gap-3">
                    <label className="flex-1">
                      {t("hosting.address")}
                      <Input
                        placeholder="192.168.1.10"
                        value={address}
                        onChange={(event) => setAddress(event.currentTarget.value)}
                      />
                    </label>
                    <label className="w-24">
                      {t("hosting.port")}
                      <Input
                        type="number"
                        min={1}
                        max={65535}
                        value={port}
                        onChange={(event) => setPort(event.currentTarget.value)}
                      />
                    </label>
                  </div>
                  {(["chain", "key"] as const).map((kind) => (
                    <div key={kind} className="grid gap-1">
                      <Button
                        variant="outline"
                        onClick={() =>
                          void run(async () => {
                            const file = await filePlatform.pickPath({
                              directory: false,
                              title: t(`hosting.${kind}`),
                            });
                            if (file) (kind === "chain" ? setChain : setKey)(file);
                          })
                        }
                      >
                        {t(`hosting.${kind}`)}
                      </Button>
                      <span className="text-xs break-all">{kind === "chain" ? chain : key}</span>
                    </div>
                  ))}
                </fieldset>
              )}
              <PreferenceSwitch
                label={t("hosting.write")}
                checked={write}
                onCheckedChange={setWrite}
              />
              <PreferenceSwitch
                label={t("hosting.organize")}
                description={t("hosting.warning")}
                checked={organize}
                onCheckedChange={setOrganize}
              />
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={() => void run(pickFolder)}>
              {t("hosting.pick")}
            </Button>
            {folder && (
              <Button
                disabled={
                  busy ||
                  (remote &&
                    (!address ||
                      !hostname ||
                      !key ||
                      !chain ||
                      !Number.isInteger(Number(port)) ||
                      Number(port) < 1 ||
                      Number(port) > 65535))
                }
                onClick={() => void run(start)}
              >
                {t("hosting.start")}
              </Button>
            )}
          </div>
        </>
      ) : null}
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {t(failure)}
        </p>
      )}
    </Field>
  );
}
