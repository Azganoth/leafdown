import { invoke } from "@tauri-apps/api/core";

import type { EasyOverview, EasyProblem, Hosting, HostingStatus } from "@/features/storage";

import { onWindowEvent } from "./windowEvent";

export const hosting: Hosting = {
  easy: (action) => invoke<EasyOverview>("easy_hosting", { action }),
  onEasyProblem: onWindowEvent<EasyProblem>("leafdown://easy-hosting-problem"),
  openConnection: () => invoke<void>("open_connected_window"),
  status: () => invoke<HostingStatus | null>("hosting_status"),
  start: (settings) => invoke<HostingStatus>("start_hosting", { settings }),
  stop: () => invoke<void>("stop_hosting"),
  onChanged: onWindowEvent<void>("leafdown://hosting-changed"),
};
