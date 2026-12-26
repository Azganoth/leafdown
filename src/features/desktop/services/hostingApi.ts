import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import type { Hosting, HostingStatus } from "@/features/storage";

export const hosting: Hosting = {
  openConnection: () => invoke<void>("open_connected_window"),
  status: () => invoke<HostingStatus | null>("hosting_status"),
  start: (settings) => invoke<HostingStatus>("start_hosting", { settings }),
  stop: () => invoke<void>("stop_hosting"),
  onChanged: (listener) => listen("leafdown://hosting-changed", () => listener()),
};
