import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";

import { desktopConnection } from "./connectedApi";
import { hosting } from "./hostingApi";

it("sends the Desktop credential once, then uses a window-scoped connection handle", async () => {
  const connection = { url: "https://books.example.org/api/v1/books", token: "example" };
  const request = {
    method: "PUT" as const,
    kind: "documents" as const,
    path: "report.md",
    revision: "*",
    body: new TextEncoder().encode("Report"),
  };
  vi.mocked(invoke)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce("handle")
    .mockResolvedValueOnce({ status: 201, body: "", paired: false, revision: "new" })
    .mockResolvedValueOnce(null);
  await hosting.openConnection?.();
  const transport = await desktopConnection.connect(connection);
  const result = await transport.request(request);
  expect(result.body.byteLength).toBe(0);
  await transport.disconnect();
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["open_connected_window"],
    ["connect_folder", { connection }],
    ["connected_request", { id: "handle", request: { ...request, body: "UmVwb3J0" } }],
    ["disconnect_folder", { id: "handle" }],
  ]);
});
