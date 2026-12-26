import { IDBFactory } from "fake-indexeddb";
import { afterEach, expect, it, vi } from "vitest";

import * as browser from "./rememberedBrowser";
import {
  createBrowserKey,
  loadBrowser,
  rememberedBrowsers,
  saveBrowser,
  sign,
} from "./rememberedBrowser";
import { forgetBrowser, renewBrowser, requestBrowserAccess } from "./transport";

const origin = "https://books.example.org:8443";
const root = "699852df-3b5d-4197-9db2-054f7add50a3";
const permissions = { read: true, write: false, moveEntries: false, delete: false };
const setup = async () => {
  vi.stubGlobal("location", { origin, protocol: "https:" });
  vi.stubGlobal("indexedDB", new IDBFactory());
  const host = await createBrowserKey();
  const device = {
    id: crypto.randomUUID(),
    name: "Tablet",
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    installation: host.publicKey,
  };
  const access = {
    root,
    name: "Books",
    permissions,
    expiresAt: device.expiresAt,
    csrf: "proof",
    device,
  };
  const stored = { ...device, origin, root, folder: "Books", permissions };
  return { host, device, access, stored };
};

afterEach(() => vi.unstubAllGlobals());

it("removes a late enrollment and revokes the session when cancelled during persistence", async () => {
  const { access, device } = await setup();
  const controller = new AbortController();
  const persist = browser.saveBrowser;
  vi.spyOn(browser, "saveBrowser").mockImplementationOnce(async (item) => {
    const saved = await persist(item);
    controller.abort();
    return saved;
  });
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ token: "X".repeat(43), comparison: "012345" }))
    .mockResolvedValueOnce(Response.json(access))
    .mockImplementation(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(requestBrowserAccess(controller.signal, vi.fn(), true)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(await rememberedBrowsers()).toEqual([]);
  expect(fetcher).toHaveBeenCalledWith(
    "/auth/session",
    expect.objectContaining({ method: "DELETE" }),
  );
  const forget = fetcher.mock.calls.find(([url]) => url === "/auth/devices")?.[1]?.body;
  if (typeof forget !== "string") throw new Error("Missing revocation");
  expect(JSON.parse(forget)).toMatchObject({
    kind: "forget",
    id: device.id,
    signature: expect.any(String),
  });
});

it("offers temporary approval when Desktop cannot persist a device", async () => {
  await setup();
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ token: "X".repeat(43), comparison: "012345" }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(requestBrowserAccess(new AbortController().signal, vi.fn(), true)).rejects.toThrow(
    "remember",
  );
  expect(await rememberedBrowsers()).toEqual([]);
});

it("keeps the browser key nonextractable and rejects a different installation before sending proof", async () => {
  const { device, access, stored, host } = await setup();
  const replaced = await createBrowserKey();
  let signer = replaced;
  let result = access;
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    if (url === "/auth/session") return new Response(null, { status: 204 });
    if (typeof init?.body !== "string") throw new Error("Expected JSON");
    const action = JSON.parse(init.body) as { kind: string; nonce: string };
    if (action.kind === "renew") return Response.json(result);
    const challenge = "A".repeat(43);
    const run = crypto.randomUUID();
    const transcript = JSON.stringify([
      origin,
      root,
      device.id,
      device.expiresAt,
      true,
      false,
      false,
      false,
      run,
      action.nonce,
      challenge,
    ]);
    return Response.json({
      run,
      challenge,
      signature: await sign(signer.privateKey, "Leafdown host v1\n" + transcript),
    });
  });
  fetcher
    .mockResolvedValueOnce(Response.json({ token: "X".repeat(43), comparison: "003127" }))
    .mockResolvedValueOnce(Response.json(access));
  vi.stubGlobal("fetch", fetcher);
  const paired = await requestBrowserAccess(new AbortController().signal, vi.fn(), true);
  expect(paired.access.device).toEqual(device);
  expect((await loadBrowser(device.id)).privateKey.extractable).toBe(false);
  expect(await rememberedBrowsers()).toEqual([stored]);
  fetcher.mockClear();
  await expect(renewBrowser(device.id)).rejects.toThrow("device");
  expect(fetcher).toHaveBeenCalledTimes(1);
  signer = host;
  result = { ...access, permissions: { ...permissions, write: true } };
  await expect(renewBrowser(device.id)).rejects.toThrow("device");
  expect(fetcher).toHaveBeenLastCalledWith(
    "/auth/session",
    expect.objectContaining({ method: "DELETE" }),
  );
  result = access;
  const fresh = await renewBrowser(device.id);
  expect(fresh.access).toMatchObject({ device, renewed: true, permissions });
  expect(fetcher).toHaveBeenLastCalledWith(
    "/auth/devices",
    expect.objectContaining({ redirect: "error", mode: "same-origin" }),
  );
  fetcher.mockRejectedValueOnce(new Error("offline"));
  expect(await forgetBrowser(device.id)).toBe(false);
  expect(await rememberedBrowsers()).toEqual([]);
  await expect(renewBrowser(device.id)).rejects.toThrow("device");
});

it("requires fresh approval when a browser record has expired or changed origins", async () => {
  const { device, stored } = await setup();
  const { privateKey } = await createBrowserKey();
  const other = crypto.randomUUID();
  await saveBrowser({ ...stored, privateKey, expiresAt: 1 });
  await saveBrowser({ ...stored, privateKey, id: other, origin: origin + "0" });
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetcher);
  await expect(renewBrowser(device.id)).rejects.toThrow("device");
  await expect(renewBrowser(other)).rejects.toThrow("device");
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect(await forgetBrowser(device.id)).toBe(true);
  expect(await forgetBrowser(other)).toBe(false);
  expect(await rememberedBrowsers()).toEqual([]);
});
