import { invoke } from "@tauri-apps/api/core";

import type {
  HostingAccess,
  HostingAccessSummary,
  IssuedGrant,
  RememberedDevice,
} from "@/features/storage";

import { onWindowEvent } from "./windowEvent";

export const hostingAccess: HostingAccess = {
  devices: () => invoke<RememberedDevice[]>("remembered_browsers"),
  revokeDevice: (id) => invoke<void>("revoke_remembered_browser", { id }),
  summary: () => invoke<HostingAccessSummary | null>("hosting_access"),
  updatePairing: (host, action) => invoke<void>("update_browser_pairing", { host, action }),
  grant: (request) => invoke<IssuedGrant>("grant_hosting_access", { request }),
  revoke: (id) => invoke<void>("revoke_hosting_access", { id }),
  onChanged: onWindowEvent<void>("leafdown://hosting-changed"),
};
