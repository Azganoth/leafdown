import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldTitle } from "@/components/ui/field";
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
  const [write, setWrite] = useState(false);
  const [organize, setOrganize] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MessageId | null>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    let disposed = false;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      try {
        const current = await hosting.status();
        if (!disposed && generation === request) {
          setStatus(current);
          setRevealed(false);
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
        write,
        organize,
        openLabel: t("hosting.open"),
        stopLabel: t("hosting.stop"),
        quitLabel: t("hosting.quit"),
      }),
    );
    setFolder(null);
    setWrite(false);
    setOrganize(false);
  };

  const stop = async () => {
    await hosting.stop();
    setRevealed(false);
    setStatus(null);
  };

  return (
    <Field>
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
          {revealed && <code className="text-xs select-text">{status.token}</code>}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setRevealed(!revealed)}>
              {t(revealed ? "hosting.hide" : "hosting.reveal")}
            </Button>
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
              <Button disabled={busy} onClick={() => void run(start)}>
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
