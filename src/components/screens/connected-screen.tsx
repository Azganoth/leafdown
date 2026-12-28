import { useEffect, useRef, useState } from "react";

import { ConfirmationDialog } from "@/components/layout/confirmation-dialog";
import { LicensesDialog } from "@/components/layout/licenses-dialog";
import { Toaster } from "@/components/ui/toast";
import { browserProvider, browserFiles, browserSessions } from "@/features/browser";
import { ConnectedEditor, ConnectionForm, type Workspace } from "@/features/connected";
import { installStorage, type DesktopConnection } from "@/features/storage";

import { COPY_ACTIONS } from "./browser-screen";

export function ConnectedScreen({ desktop }: { desktop?: DesktopConnection }) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const headerAction = <LicensesDialog compact desktop={!!desktop} />;
  const closeGuard = useRef(async () => true);
  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    const stop = desktop
      .onClose(async () => closeGuard.current?.() ?? true)
      .then((unsubscribe) => {
        if (disposed) unsubscribe();
        else return unsubscribe;
      });
    return () => {
      disposed = true;
      void stop.then((unsubscribe) => unsubscribe?.());
    };
  }, [desktop]);
  return (
    <>
      {workspace ? (
        <ConnectedEditor
          {...workspace}
          headerAction={headerAction}
          actions={COPY_ACTIONS}
          desktop={desktop}
          closeGuard={closeGuard}
          onDisconnect={() => {
            installStorage(browserProvider, browserFiles, browserSessions);
            setWorkspace(undefined);
          }}
        />
      ) : (
        <ConnectionForm
          headerAction={headerAction}
          desktop={desktop}
          onConnected={(connection, folder) => setWorkspace({ connection, folder })}
        />
      )}
      <ConfirmationDialog />
      <Toaster />
    </>
  );
}
