import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type { ConnectedResponse, DesktopConnection } from "@/features/storage";
import { encodeBase64 } from "@/lib/base64";

import { desktopSessions } from "./desktopSessions";

interface Reply extends Omit<ConnectedResponse, "body"> {
  body: string;
}

export const desktopConnection: DesktopConnection = {
  async connect(connection) {
    const id = await invoke<string>("connect_folder", { connection });
    return {
      origin: new URL(connection.url).origin,
      async request(request) {
        const reply = await invoke<Reply>("connected_request", {
          id,
          request: { ...request, body: request.body ? encodeBase64(request.body) : undefined },
        });
        return { ...reply, body: Uint8Array.from(atob(reply.body), (c) => c.charCodeAt(0)) };
      },
      disconnect: () => invoke<void>("disconnect_folder", { id }),
    };
  },
  async onClose(handler) {
    const window = getCurrentWindow();
    const stop = await desktopSessions.onCloseRequested(async () => {
      if (await handler()) void window.destroy();
      else void desktopSessions.declineWindowClose();
    });
    await window.show();
    return stop;
  },
};
