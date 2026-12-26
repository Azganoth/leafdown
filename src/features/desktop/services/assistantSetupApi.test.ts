import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";

import { prepareLocalAssistant } from "./assistantSetupApi";

it("requests local assistant capabilities with the folder path unchanged", async () => {
  const folder = "C:\\Writing Room\\Test Notes";
  const setup = { executable: "C:\\Program Files\\Leafdown\\leafdown.exe", writable: true };
  vi.mocked(invoke).mockResolvedValueOnce(setup);

  await expect(prepareLocalAssistant(folder)).resolves.toEqual(setup);
  expect(invoke).toHaveBeenCalledWith("local_assistant_setup", { folder });
});
