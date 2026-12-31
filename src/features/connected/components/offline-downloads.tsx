import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { NativeDisclosure } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress, ProgressLabel } from "@/components/ui/progress";
import { CancellationTokenSource, isCancellationError } from "@/lib/cancellation";
import { formatFileSize } from "@/lib/formatFileSize";
import { useLocalization } from "@/lib/i18n";

import { downloadSummary, type DownloadProgress } from "../services/downloads";
import type { ConnectedSession } from "../services/session";

interface Props {
  session: ConnectedSession;
  snapshot: ReturnType<ConnectedSession["getSnapshot"]>;
  scope: string;
}

export function OfflineDownloads({ session, snapshot, scope }: Props) {
  const localization = useLocalization();
  const { t } = localization;
  const { connection, busy, connectionState, articles, offlineData, failure } = snapshot;
  const { relative } = connection;
  const [source, setSource] = useState<CancellationTokenSource>();
  const [progress, setProgress] = useState<DownloadProgress>();
  const [result, setResult] = useState<"cancelled" | "removed">();
  const [confirm, setConfirm] = useState(false);
  useEffect(() => () => source?.dispose(), [source]);
  if (!offlineData) return null;
  const summary = downloadSummary(offlineData, articles, scope, session.protectedPath);
  const { total, saved, ready, size, external, unsupported, paired, protectedFiles, removable } =
    summary;
  const start = async () => {
    const job = new CancellationTokenSource();
    setSource(job);
    setResult(undefined);
    setProgress(undefined);
    await session.run(async () => {
      try {
        await session.download(scope, job.token, setProgress);
      } catch (error) {
        if (!isCancellationError(error)) throw error;
        setResult("cancelled");
      }
    });
    setSource(undefined);
  };
  const remove = async () => {
    setConfirm(false);
    setProgress(undefined);
    setResult(undefined);
    if (await session.run(() => session.removeDownloads(scope))) setResult("removed");
  };
  const failures = progress?.failures ?? [];
  const incomplete = ready < total || !!failures.length || !!failure || result === "cancelled";
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !busy) session.cancel();
      }}
    >
      <DialogContent className="gap-4 wrap-anywhere" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{t("connected.downloads")}</DialogTitle>
          <DialogDescription>{relative(scope) || connection.access.name}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1" role="status">
          {source ? (
            progress ? (
              <>
                <Progress className="gap-1" value={progress.done} max={Math.max(1, progress.total)}>
                  <ProgressLabel className="w-full font-normal">
                    {t("connected.downloading", { done: progress.done, total: progress.total })}
                  </ProgressLabel>
                </Progress>
                <span>
                  {t("connected.received", { size: formatFileSize(progress.bytes, localization) })}
                </span>
                <span className="text-muted-foreground">{relative(progress.path)}</span>
              </>
            ) : (
              <span>{t("connected.scanning")}</span>
            )
          ) : (
            <>
              <strong>
                {!total
                  ? t("connected.noFiles")
                  : t(incomplete ? "connected.incomplete" : "connected.available", {
                      ready,
                      total,
                    })}
              </strong>
              <span>
                {t("connected.downloadSize", { size: formatFileSize(size, localization) })}
              </span>
              {saved < total && <span>{t("connected.unknownSize")}</span>}
              {result === "cancelled" && <span>{t("connected.cancelled")}</span>}
              {result === "removed" && <span>{t("connected.removed")}</span>}
            </>
          )}
        </div>
        {!source && (
          <div className="grid gap-2 text-muted-foreground">
            <p>{t("connected.included")}</p>
            {!!(external || unsupported || paired) && (
              <p>{t("connected.exclusions", { external, unsupported, paired })}</p>
            )}
            {!!summary.limitedFiles.length && (
              <div className="text-destructive">
                <p>{t("connected.imageLimit")}</p>
                {summary.limitedFiles.map((path) => (
                  <p key={path}>{relative(path)}</p>
                ))}
              </div>
            )}
            {!!protectedFiles.length && (
              <NativeDisclosure
                summaryClassName="text-foreground"
                summary={t("connected.protected", { count: protectedFiles.length })}
              >
                <p>{t("connected.recover")}</p>
                {protectedFiles.map((path) => (
                  <p key={path}>{relative(path)}</p>
                ))}
              </NativeDisclosure>
            )}
            <p>{t("connected.limits")}</p>
            {connectionState !== "online" && (
              <p>
                {t(
                  connectionState === "reauthenticate"
                    ? "connected.needGrant"
                    : "connected.needRefresh",
                )}
              </p>
            )}
          </div>
        )}
        {!!failures.length && (
          <NativeDisclosure
            open
            className="text-destructive"
            summary={t("connected.failedItems", { count: failures.length })}
          >
            <ul className="mt-1 grid max-h-32 gap-2 overflow-auto">
              {failures.map(({ path, reason }, index) => (
                <li key={index}>
                  <strong>{relative(path)}</strong> {t(`connected.error.${reason}`)}
                </li>
              ))}
            </ul>
          </NativeDisclosure>
        )}
        {failure && !failures.length && (
          <p role="alert" className="text-destructive">
            {t(`connected.error.${failure}`)}
          </p>
        )}
        {confirm && <p>{t("connected.removeNotice", { count: removable })}</p>}
        <DialogFooter className="sm:flex-wrap">
          {source ? (
            <Button onClick={() => source.cancel()}>{t("connected.stop")}</Button>
          ) : confirm ? (
            <>
              <Button variant="outline" onClick={() => setConfirm(false)}>
                {t("browser.cancel")}
              </Button>
              <Button variant="destructive" disabled={busy} onClick={() => void remove()}>
                {t("connected.confirmRemoval")}
              </Button>
            </>
          ) : (
            <>
              {!!removable && (
                <Button variant="outline" disabled={busy} onClick={() => setConfirm(true)}>
                  {t("connected.removeDownloads")}
                </Button>
              )}
              {connectionState === "online" && !!total && (
                <Button disabled={busy} onClick={() => void start()}>
                  {t(
                    failures.length || result === "cancelled" || failure
                      ? "connected.retryDownload"
                      : saved
                        ? "connected.refreshDownloads"
                        : "connected.download",
                  )}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
