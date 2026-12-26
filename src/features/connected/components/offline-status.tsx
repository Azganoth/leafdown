import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { DesktopConnection } from "@/features/storage";
import { useLocalization } from "@/lib/i18n";

import type { ConnectedSession } from "../services/session";
import { ConnectionForm } from "./connection-form";

interface Props {
  desktop?: DesktopConnection;
  session: ConnectedSession;
  snapshot: ReturnType<ConnectedSession["getSnapshot"]>;
}

export function OfflineStatus({ desktop, session, snapshot }: Props) {
  const { t } = useLocalization();
  const [pairing, setPairing] = useState(false);
  const cancelRequest = useRef<() => void>(null);
  const { active, connection, connectionState, pendingCount, busy } = snapshot;
  const { copy } = connection.cache;
  const needsAccess = connectionState === "reauthenticate";
  return (
    <>
      <span className="text-sm" role="status">
        {t(`connected.state.${connectionState}`)}
        {!!pendingCount && (
          <span className="ml-2">{t("connected.pending", { count: pendingCount })}</span>
        )}
      </span>
      {copy && !copy.persistent && (
        <span className="text-xs text-muted-foreground">{t("connected.eviction")}</span>
      )}
      {copy && needsAccess && (
        <>
          <Button size="sm" aria-haspopup="dialog" disabled={busy} onClick={() => setPairing(true)}>
            {t("connected.reconnect")}
          </Button>
          <Dialog
            open={pairing}
            onOpenChange={(open) => {
              if (!open) cancelRequest.current?.();
              setPairing(open);
            }}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("connected.reconnect")}</DialogTitle>
                <DialogDescription>{t("connected.renew")}</DialogDescription>
              </DialogHeader>
              <ConnectionForm
                cancelRequest={cancelRequest}
                desktop={desktop}
                resume={copy}
                onConnected={(next, folder) => {
                  setPairing(false);
                  void session.run(() => session.resume(next, folder));
                }}
              />
            </DialogContent>
          </Dialog>
        </>
      )}
      {(active?.dirty || active?.queued) && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void session.run(() => session.exportDraft())}
        >
          {t("connected.export")}
        </Button>
      )}
    </>
  );
}
