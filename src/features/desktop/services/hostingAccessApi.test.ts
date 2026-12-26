import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";

import type { GrantRequest } from "@/features/storage";

import { hostingAccess } from "./hostingAccessApi";

it("sends scoped grant administration only through Desktop commands", async () => {
  const request: GrantRequest = {
    host: "run",
    root: "books",
    name: "Library",
    client: "browser",
    permissions: { read: true, write: false, moveEntries: false, delete: false },
  };
  vi.mocked(invoke).mockResolvedValue(null);
  await hostingAccess.summary();
  await hostingAccess.grant(request);
  await hostingAccess.revoke("grant");
  expect(invoke).toHaveBeenCalledWith("hosting_access");
  expect(invoke).toHaveBeenCalledWith("grant_hosting_access", { request });
  expect(invoke).toHaveBeenCalledWith("revoke_hosting_access", { id: "grant" });
});
