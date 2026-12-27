import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";

import { getWindowListenHandler } from "@/test/utils/tauri";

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
  await hosting.easy({ kind: "inspect" });
  const report = vi.fn();
  await hosting.onEasyProblem(report);
  expect(invoke).toHaveBeenCalledWith("easy_hosting", { action: { kind: "inspect" } });
  const problem = { host: "run", easyConfiguration: "saved", reason: { kind: "dns" } };
  getWindowListenHandler("leafdown://easy-hosting-problem")({ payload: problem });
  expect(report).toHaveBeenCalledWith(problem);
  await hosting.start(settings);
  await hosting.stop();
  expect(invoke).toHaveBeenCalledWith("hosting_status");
  expect(invoke).toHaveBeenCalledWith("start_hosting", { settings });
  expect(invoke).toHaveBeenCalledWith("stop_hosting");
});
