import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";

import { hosting } from "./hostingApi";

it("keeps hosting controls in the desktop adapter", async () => {
  vi.mocked(invoke).mockResolvedValue(null);
  const settings = {
    folder: "C:/Notes",
    write: false,
    organize: false,
    openLabel: "Open",
    stopLabel: "Stop",
    quitLabel: "Quit",
  };
  await hosting.status();
  await hosting.start(settings);
  await hosting.stop();
  expect(invoke).toHaveBeenCalledWith("hosting_status");
  expect(invoke).toHaveBeenCalledWith("start_hosting", { settings });
  expect(invoke).toHaveBeenCalledWith("stop_hosting");
});
