import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ConnectedResponse, ConnectedTransport } from "@/features/storage";
import { CancellationToken, CancellationTokenSource } from "@/lib/cancellation";
import { createMilkdownEditorBridge } from "@/test/factories/editor";
import { setDefaultSettings } from "@/test/utils/appStores";

import { downloadSummary, type DownloadProgress } from "../services/downloads";
import { decodeMarkdown, encodeMarkdown } from "../services/markdown";
import { OfflineCopy, offlineData, type OfflineData } from "../services/offline";
import { offlineCopies, openStorage } from "../services/offlineStorage";
import { connectProvider, offlineProvider } from "../services/provider";
import { ConnectedSession } from "../services/session";
import {
  connectionError,
  desktopAccess,
  pairBrowser,
  requestBrowserAccess,
  type Access,
} from "../services/transport";

const access: Access = {
  root: "699852df-3b5d-4197-9db2-054f7add50a3",
  name: "Books",
  permissions: { read: true, write: true, moveEntries: true, delete: true },
  expiresAt: 2_000_000_000,
};
const root = "/" + access.root;
const path = root + "/notes/One.md";
const second = root + "/Two words.md";
const origin = "https://books.example.test";
const first = '"' + "1".repeat(64) + '"';
const newer = '"' + "2".repeat(64) + '"';
const reply = (
  content: string,
  revision: string | null = first,
  status = 200,
): ConnectedResponse => ({
  body: new TextEncoder().encode(content),
  status,
  revision,
  paired: false,
});
const setup = async (grant = access) => {
  const request = vi.fn<ConnectedTransport["request"]>(async (input) => {
    if (input.kind === "session") return reply(JSON.stringify(grant));
    if (input.method !== "GET") return reply("", newer, 204);
    if (input.kind === "directories")
      return reply(
        JSON.stringify(
          input.path
            ? [{ path: "notes/One.md", directory: false }]
            : [
                { path: "Two words.md", directory: false },
                { path: "notes", directory: true },
              ],
        ),
      );
    return reply("saved\r\n");
  });
  const transport = {
    request,
    origin,
    disconnect: vi.fn<ConnectedTransport["disconnect"]>().mockResolvedValue(undefined),
  };
  const connected = connectProvider(transport, grant);
  const folder = await connected.scan();
  const session = new ConnectedSession(connected, folder);
  session.editor.current = createMilkdownEditorBridge({ getMarkdown: () => "draft\n" });
  return { request, transport, connected, folder, session, provider: connected.provider };
};

afterEach(() => vi.unstubAllGlobals());

describe("connected documents", () => {
  it.each(["UTF-8", "UTF-16LE", "UTF-16BE"] as const)(
    "preserves %s BOM, CRLF and Unicode",
    (name) => {
      const content = "# Café ✏️\r\n";
      const encoding = { name, bom: true };
      expect(decodeMarkdown(encodeMarkdown(content, encoding))).toEqual({
        content,
        lineEnding: "crlf",
        encoding,
      });
      expect(() => decodeMarkdown(new Uint8Array([0xff]))).toThrow("unsupported");
      expect(() => encodeMarkdown("\0", encoding)).toThrow("unsupported");
    },
  );

  it("only resolves paths inside this root and requests assets without credentials in the URL", async () => {
    const { connected, provider, request, folder, transport } = await setup();
    expect(await desktopAccess(transport, origin + "/api/v1/" + access.root)).toEqual(access);
    await expect(desktopAccess(transport, origin + "/api/v1/elsewhere")).rejects.toThrow("invalid");
    expect(folder.tree.children[0]).toMatchObject({ name: "notes", children: [{ path }] });
    expect(connected.articles()).toEqual([second, path]);
    const args = { allowOutsideFolder: true, documentPath: path, folderContextPath: root };
    for (const target of [
      "../../private.md",
      "%2e%2e/%2E%2E/private.md",
      "/Books/one.md",
      "file:///notes.md",
      "C:\\notes.md",
      "https://example.test/one.md",
      "%zz",
    ]) {
      await expect(provider.resolveMarkdownLinkTarget({ ...args, target })).resolves.toEqual({
        kind: "unsupportedTarget",
      });
    }
    await expect(
      provider.resolveMarkdownLinkTarget({ ...args, target: "../Two%20words.md#heading" }),
    ).resolves.toEqual({ kind: "localMarkdown", path: second });
    await expect(provider.resolveWikiLinkTarget({ ...args, target: "./One" })).resolves.toEqual({
      kind: "localMarkdown",
      path,
    });
    await expect(
      provider.resolveMarkdownLinkTarget({ ...args, target: "lost.md" }),
    ).resolves.toMatchObject({ kind: "missing" });
    const image = { ...args, target: "../images/flower.png" };
    await expect(provider.resolveMarkdownImageTarget(image)).resolves.toMatchObject({
      kind: "renderable",
    });
    await provider.readMarkdownImage(image);
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ path: "images/flower.png", kind: "assets", method: "GET" }),
    );
    await expect(
      provider.readMarkdownImage({ ...args, target: "../../outside.jpg" }),
    ).rejects.toThrow("invalid");
    await expect(connected.open("/other/One.md")).rejects.toThrow("invalid");
    await expect(connected.organize(path, false, first, root + "/../other.md")).rejects.toThrow(
      "invalid",
    );
  });

  it("prefers a literal percent filename in both link syntaxes and falls back to a decoded match", async () => {
    const { connected, provider, request } = await setup();
    const args = { allowOutsideFolder: false, documentPath: second, folderContextPath: root };
    const files = ["A%20B.md", "A B.md", "100%.md", "C D.md"].map((name) => ({
      path: name,
      directory: false,
    }));
    request.mockResolvedValueOnce(reply(JSON.stringify(files)));
    await connected.scan();
    for (const resolve of [provider.resolveMarkdownLinkTarget, provider.resolveWikiLinkTarget]) {
      for (const [target, file] of [
        ["A%20B.md", "A%20B.md"],
        ["A B.md", "A B.md"],
        ["100%.md", "100%.md"],
        ["C%20D.md", "C D.md"],
      ]) {
        await expect(resolve({ ...args, target })).resolves.toEqual({
          kind: "localMarkdown",
          path: root + "/" + file,
        });
      }
    }
    await expect(
      provider.resolveWikiLinkTarget({ ...args, target: "A%20B" }),
    ).resolves.toMatchObject({ path: root + "/A%20B.md" });
  });

  it("shows paired capabilities from the listing before opening the document", async () => {
    const { connected, request, session } = await setup();
    request.mockResolvedValueOnce(
      reply(JSON.stringify([{ path: "Two words.md", directory: false, paired: true }])),
    );
    await connected.scan();
    expect(connected.isPaired(second)).toBe(true);
    request.mockResolvedValueOnce({ ...reply("paired"), paired: true });
    await session.open(second);
    await session.open(path);
    expect(connected.isPaired(second)).toBe(true);
  });

  it("only requests external image bytes on demand and within the document grant", async () => {
    const { connected, request, provider } = await setup({
      ...access,
      permissions: { ...access.permissions, write: false, moveEntries: false },
    });
    request.mockClear();
    const target = "https://images.example.test/map.png";
    const args = { target, documentPath: path, folderContextPath: root, allowOutsideFolder: false };
    await expect(provider.resolveMarkdownImageTarget(args)).resolves.toEqual({
      kind: "remoteBlocked",
      host: "images.example.test",
    });
    for (const url of [
      "http://example.test/map.png",
      "//example.test/map.png",
      "https://user@example.test/map.png",
    ]) {
      await expect(provider.resolveMarkdownImageTarget({ ...args, target: url })).resolves.toEqual({
        kind: "remoteBlocked",
        host: null,
      });
    }
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(reply("image"));
    const data = await connected.files.fetchRemoteImage(args);
    expect(new TextDecoder().decode(data)).toBe("image");
    expect(request).toHaveBeenCalledWith({
      kind: "remote-images",
      method: "POST",
      path: "notes/One.md",
      body: new TextEncoder().encode(target),
    });
    request.mockResolvedValueOnce(reply("", null, 422));
    await expect(connected.files.fetchRemoteImage(args)).rejects.toMatchObject({
      kind: "unsavedImage",
    });
    connected.cache.online = false;
    await expect(connected.files.fetchRemoteImage(args)).rejects.toMatchObject({ kind: "network" });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each([
    [401, "expired"],
    [403, "denied"],
    [404, "missing"],
    [413, "large"],
    [415, "unsupported"],
    [503, "offline"],
  ] as const)("protects a dirty editor after HTTP %i", async (status, reason) => {
    const { request, session } = await setup();
    await session.open(path);
    session.changed();
    request.mockResolvedValueOnce(reply("", null, status));
    if (status === 404) request.mockResolvedValueOnce(reply("", null, status));
    expect(await session.run(() => session.save())).toBe(false);
    expect(session.getSnapshot().failure).toBe(reason);
    expect(session.active?.base.fingerprint).toBe(first);
    expect(session.dirty).toBe(true);
    expect(session.active?.changed).toBe(status === 404 ? "missing" : undefined);
    await session.open(second);
    expect(session.drafts.get(path)?.initial).toBe("draft\n");
    request.mockRejectedValueOnce(new Error("disconnected"));
    await session.run(() => session.open(path));
    expect(session.active).toMatchObject({ dirty: true, initial: "draft\n" });
    expect(session.failure).toBe("offline");
  });

  it("only replaces a reviewed revision, never a later change or an edit made while saving", async () => {
    const { session, request } = await setup();
    await session.open(path);
    const key = session.active?.key;
    session.changed();
    request
      .mockResolvedValueOnce(reply("", null, 412))
      .mockResolvedValueOnce(reply("from desktop", newer));
    await session.run(() => session.save());
    expect(session.active).toMatchObject({ key, dirty: true, base: { fingerprint: first } });
    const reviewed = session.active?.changed;
    if (!reviewed || typeof reviewed === "string") throw new Error("Expected conflict");
    expect(reviewed.content).toBe("from desktop");
    await expect(session.save()).rejects.toThrow("conflict");
    request
      .mockResolvedValueOnce(reply("", null, 412))
      .mockResolvedValueOnce(reply("changed again", '"' + "3".repeat(64) + '"'));
    await expect(session.save(reviewed)).rejects.toThrow("conflict");
    expect(request.mock.calls.at(-2)?.[0].revision).toBe(newer);
    await expect(session.save(reviewed)).rejects.toThrow("conflict");
    await session.prepare("copy", path, false);
    request.mockImplementationOnce(async (input) => {
      expect(input.revision).toBe("*");
      expect(input.path).toBe("Other.md");
      session.changed();
      return reply("", newer, 201);
    });
    await session.apply("Other.md");
    expect(session.active).toMatchObject({
      key,
      dirty: true,
      base: { path: root + "/Other.md", fingerprint: newer },
    });
  });

  it("revalidates clean documents and uses the observed directory revision for a move or removal", async () => {
    const { session, request, connected } = await setup();
    await session.open(path);
    request.mockResolvedValueOnce(reply("now", newer));
    await session.revalidate();
    expect(session.active?.initial).toBe("now");
    await session.prepare("move", root + "/notes", true);
    await session.apply("archive");
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "directories",
        method: "POST",
        revision: first,
        path: "notes",
        destination: "archive",
      }),
    );
    expect(session.active?.base.path).toBe(root + "/archive/One.md");
    await session.prepare("remove", second, false);
    await session.apply("");
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ method: "DELETE", revision: first, path: "Two words.md" }),
    );
    await connected.create(root + "/more", true);
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "directories", method: "PUT", revision: "*" }),
    );
  });

  it("keeps authored links and the draft when a paired document moves with Always selected", async () => {
    setDefaultSettings({ updateLinksOnMove: "always" });
    const { session, request, provider } = await setup();
    request.mockResolvedValueOnce({ ...reply("[link](notes.md)"), paired: true });
    await session.open(path);
    session.changed();
    expect(provider.capabilities.linkUpdates).toBe(false);
    await expect(session.prepare("remove", path, false)).rejects.toThrow("unsupported");
    await session.prepare("move", path, false);
    await session.apply("new.md");
    expect(session.active).toMatchObject({
      dirty: true,
      base: {
        paired: true,
        path: root + "/new.md",
        fingerprint: newer,
        content: "[link](notes.md)",
      },
    });
    expect(request.mock.calls.filter(([r]) => r.method !== "GET")).toEqual([
      [
        {
          kind: "documents",
          method: "POST",
          path: "notes/One.md",
          destination: "new.md",
          revision: first,
        },
      ],
    ]);
    await expect(session.save()).rejects.toThrow("conflict");
  });

  it("enforces a read-only grant before dispatch and rejects malformed listings", async () => {
    const { request, connected } = await setup({
      ...access,
      permissions: { read: true, write: false, moveEntries: false, delete: false },
    });
    request.mockClear();
    await expect(connected.create(path, false)).rejects.toThrow("denied");
    await expect(connected.organize(path, false, first, second)).rejects.toThrow("denied");
    await expect(connected.organize(path, false, first)).rejects.toThrow("denied");
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(reply('[{"path":"C:/private.md","directory":false}]'));
    await expect(connected.scan()).rejects.toThrow("invalid");
    expect(connectionError({ kind: "storage" }).reason).toBe("storage");
  });

  it("polls with a private request token and switches to the session proof for reads", async () => {
    vi.stubGlobal("location", { origin, protocol: "https:" });
    const ticket = { token: "A".repeat(43), comparison: "003127" };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(ticket))
      .mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ ...access, csrf: "proof" }))
      .mockResolvedValueOnce(new Response("text"));
    vi.stubGlobal("fetch", fetcher);
    const show = vi.fn();
    vi.useFakeTimers();
    try {
      const pending = requestBrowserAccess(new AbortController().signal, show);
      await vi.advanceTimersByTimeAsync(3200);
      const paired = await pending;
      expect(show).toHaveBeenCalledExactlyOnceWith("003127");
      expect(paired.access).toEqual(access);
      await paired.transport.request({ kind: "documents", method: "GET", path: "One.md" });
      expect(
        fetcher.mock.calls.map(([url, options]) => [url, options?.method, options?.headers]),
      ).toEqual([
        ["/auth/requests", "POST", { "X-Leafdown-CSRF": "request" }],
        ...Array.from({ length: 2 }, () => [
          "/auth/requests",
          "PUT",
          { "X-Leafdown-CSRF": "request", Authorization: "Bearer " + ticket.token },
        ]),
        [
          "/api/v1/" + access.root + "/documents?path=One.md",
          "GET",
          new Headers({ "X-Leafdown-CSRF": "proof" }),
        ],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("withdraws a late request when the form closed before its number arrived", async () => {
    vi.stubGlobal("location", { origin, protocol: "https:" });
    const controller = new AbortController();
    const token = "x".repeat(43);
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ token, comparison: "123456" }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetcher);
    const show = vi.fn();
    const pending = requestBrowserAccess(controller.signal, show);
    controller.abort();
    await expect(pending).rejects.toBe(controller.signal.reason);
    expect(show).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenLastCalledWith(
      "/auth/requests",
      expect.objectContaining({
        method: "DELETE",
        headers: { "X-Leafdown-CSRF": "request", Authorization: "Bearer " + token },
        redirect: "error",
        cache: "no-store",
        mode: "same-origin",
        keepalive: true,
      }),
    );
  });

  it.each([403, 429])(
    "reports an unavailable pairing window (%i) without starting a poll",
    async (status) => {
      vi.stubGlobal("location", { origin, protocol: "https:" });
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
      vi.stubGlobal("fetch", fetcher);
      await expect(requestBrowserAccess(new AbortController().signal, vi.fn())).rejects.toThrow(
        "pairingClosed",
      );
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it("forgets the pairing proof locally even if sign-out cannot reach the host", async () => {
    vi.stubGlobal("location", { origin, protocol: "https:" });
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...access, csrf: "proof" }))
      .mockRejectedValueOnce(new Error("disconnected"));
    vi.stubGlobal("fetch", fetcher);
    const paired = await pairBrowser("code");
    expect(paired.access).not.toHaveProperty("csrf");
    await expect(paired.transport.disconnect()).rejects.toThrow("disconnected");
    await expect(
      paired.transport.request({ kind: "documents", path: "one.md", method: "GET" }),
    ).rejects.toThrow("expired");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("pairs only over HTTPS, keeps proof in headers for reads, writes and logout", async () => {
    vi.stubGlobal("location", { origin, protocol: "http:" });
    await expect(pairBrowser("test")).rejects.toThrow("invalid");
    vi.stubGlobal("location", { origin, protocol: "https:" });
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...access, csrf: "proof" }))
      .mockResolvedValueOnce(new Response("one", { headers: { etag: first } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetcher);
    const { transport } = await pairBrowser("code");
    expect(fetcher).toHaveBeenCalledWith(
      "/auth/session",
      expect.objectContaining({
        method: "POST",
        headers: { Authorization: "Bearer code", "X-Leafdown-CSRF": "pair" },
      }),
    );
    await transport.request({ kind: "assets", method: "GET", path: "x & y.png" });
    await transport.request({ kind: "documents", method: "PUT", path: "two.md", revision: first });
    await transport.disconnect();
    for (const [url, init] of fetcher.mock.calls.slice(1)) {
      expect(url).not.toMatch(/proof|code/u);
      expect(new Headers(init?.headers).get("X-Leafdown-CSRF")).toBe("proof");
      expect(init).toMatchObject({
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
      });
    }
    expect(new Headers(fetcher.mock.calls[2][1]?.headers).get("If-Match")).toBe(first);
  });
});

const offlineSetup = async (initial = access) => {
  const setupState = await setup(initial);
  const { connected, session, folder, request } = setupState;
  let durable = offlineData(origin, { ...initial, csrf: "private" }, folder);
  const save = vi.fn(async (next: OfflineData) => {
    durable = structuredClone(next);
  });
  const load = () => new OfflineCopy({ data: structuredClone(durable), save, persistent: true });
  const copy = load();
  connected.restore(copy);
  await session.open(path);
  const edit = async (text: string, target = session) => {
    target.editor.current = createMilkdownEditorBridge({ getMarkdown: () => text });
    target.changed();
    return target.run(() => target.save());
  };
  const restart = async () => {
    const local = offlineProvider(load());
    const next = new ConnectedSession(local, durable.folder);
    await next.run(() => next.open(path));
    return next;
  };
  const renew = (target: ConnectedSession, grant = access) =>
    target.run(() => target.resume(connectProvider(setupState.transport, grant), folder));
  const writes = () =>
    request.mock.calls.map(([input]) => input).filter((input) => input.method === "PUT");
  return { ...setupState, save, copy, edit, restart, renew, writes, stored: () => durable };
};

describe("offline downloads", () => {
  it("reloads the clean editor when only the image changes or disappears, and closes it on removal", async () => {
    const { session, request, stored } = await offlineSetup();
    const read = request.getMockImplementation()!;
    let image = reply("original");
    request.mockImplementation(async (input) => {
      if (input.kind === "documents") return reply("![Map](../map.png)", newer);
      if (input.kind === "assets") return image;
      return read(input);
    });
    const refresh = () => session.download(path, CancellationToken.None, vi.fn());
    await refresh();
    const original = session.active?.key;
    await refresh();
    expect(session.active?.key).toBe(original);
    image = reply("replaced", newer);
    await refresh();
    const replaced = session.active?.key;
    expect(replaced).not.toBe(original);
    expect(stored().documents[path].assets[root + "/map.png"].revision).toBe(newer.slice(1, -1));
    image = reply("", null, 404);
    await refresh();
    expect(session.active?.key).not.toBe(replaced);
    expect(stored().unfinished).toEqual([path]);
    await session.removeDownloads(path);
    expect(session.active).toBeUndefined();
  });

  it("clears an interrupted download after opening normally, with readiness gated on the actual image", async () => {
    const { session, copy, request, connected, stored, folder, provider } = await offlineSetup();
    await copy.listing(folder, true, [second]);
    request.mockResolvedValueOnce(reply("![Map](map.png)"));
    await session.open(second);
    const ready = () =>
      downloadSummary(stored(), connected.articles(), second, session.protectedPath).ready;
    expect(ready()).toBe(0);
    await provider.readMarkdownImage({
      documentPath: second,
      folderContextPath: root,
      target: "map.png",
      allowOutsideFolder: false,
    });
    expect(ready()).toBe(1);
    expect(stored().unfinished).toEqual([]);
  });

  it("flags documents that can be read offline but exceed the host image check budget", async () => {
    const { session, request, connected, stored, edit } = await offlineSetup();
    const read = request.getMockImplementation()!;
    const text = Array.from({ length: 33 }, (_, index) => "![Picture](" + index + ".png)").join(
      "\n",
    );
    request.mockImplementation(async (input) =>
      input.kind === "documents" ? reply(text, newer) : read(input),
    );
    await session.download(path, CancellationToken.None, vi.fn());
    expect(
      downloadSummary(stored(), connected.articles(), path, session.protectedPath),
    ).toMatchObject({ ready: 1, limitedFiles: [path] });
    expect(await edit(text + "\nA change")).toBe(false);
    expect(session.failure).toBe("large");
    expect(session.active?.dirty).toBe(true);
  });

  it("prepares unvisited Markdown and reference images only inside the project, including read-only pairs", async () => {
    const { request, connected, folder } = await setup();
    const read = request.getMockImplementation()!;
    request.mockImplementation(async (input) => {
      if (input.kind === "documents")
        return {
          ...reply(
            "![A][ref]\n\n[ref]: ../map%201.png\n\n![B](../map%201.png) ![C](https://other.test/a.png) ![D](../../a.jpg) ![E](clip.svg)",
          ),
          paired: true,
        };
      if (input.kind === "assets") return reply("pixels");
      return read(input);
    });
    vi.stubGlobal("indexedDB", new IDBFactory());
    const initial = offlineData(origin, access, folder);
    const copy = new OfflineCopy(await openStorage("trip", "offline for travel", initial));
    connected.restore(copy);
    const session = new ConnectedSession(connected, folder);
    const progress = vi.fn<(state: DownloadProgress) => void>();
    await session.download(root + "/notes", CancellationToken.None, progress);
    expect(progress).toHaveBeenLastCalledWith({
      done: 1,
      bytes: copy.data.documents[path].base.metadata.sizeBytes + 6,
      total: 1,
      failures: [],
      path,
    });
    expect(
      request.mock.calls
        .filter(([input]) => input.kind !== "directories")
        .map(([input]) => input.path),
    ).toEqual(["notes/One.md", "map 1.png"]);
    const restored = new OfflineCopy(await openStorage("trip", "offline for travel"));
    const local = offlineProvider(restored);
    const next = new ConnectedSession(local, restored.data.folder);
    expect(
      downloadSummary(restored.data, local.articles(), root, next.protectedPath),
    ).toMatchObject({
      total: 2,
      ready: 1,
      saved: 1,
      paired: 1,
      external: 1,
      unsupported: 2,
    });
    await next.open(path);
    expect(next.active?.base.paired).toBe(true);
    await expect(next.save()).rejects.toThrow("conflict");
    await expect(next.open(second)).rejects.toThrow("uncached");
    const bytes = await local.provider.readMarkdownImage({
      documentPath: path,
      folderContextPath: root,
      allowOutsideFolder: false,
      target: "../map%201.png",
    });
    expect(new TextDecoder().decode(bytes)).toBe("pixels");
    await next.removeDownloads(root + "/notes");
    expect((await openStorage("trip", "offline for travel")).data.documents).toEqual({});
  });

  it("reports denied files and missing images, then retries without treating a partial folder as complete", async () => {
    const { session, connected, request, stored } = await offlineSetup();
    const read = request.getMockImplementation()!;
    request.mockImplementation(async (input) => {
      if (input.kind === "documents")
        return input.path === "Two words.md"
          ? reply("", null, 403)
          : reply("![Map](../map.jpg)", newer);
      if (input.kind === "assets") return reply("", null, 404);
      return read(input);
    });
    const progress = vi.fn<(state: DownloadProgress) => void>();
    await session.download(root, CancellationToken.None, progress);
    expect(progress.mock.calls.at(-1)?.[0].failures).toEqual([
      { path: second, reason: "denied" },
      { path: root + "/map.jpg", reason: "missing" },
    ]);
    const summary = () =>
      downloadSummary(stored(), connected.articles(), root, session.protectedPath);
    expect(summary()).toMatchObject({ ready: 0, saved: 1, total: 2 });
    expect(session.active?.base.fingerprint).toBe(newer);
    request.mockImplementation(read);
    await session.download(root, CancellationToken.None, progress);
    expect(summary()).toMatchObject({ ready: 2, saved: 2 });
    expect(request.mock.calls.every(([input]) => input.method === "GET")).toBe(true);
  });

  it("preserves finished records and ignores a late response after cancellation", async () => {
    const { session, request, stored } = await offlineSetup();
    const read = request.getMockImplementation()!;
    const source = new CancellationTokenSource();
    const delayed = Promise.withResolvers<ConnectedResponse>();
    request.mockImplementation(async (input) => {
      if (input.path === "notes/One.md") {
        source.cancel();
        return delayed.promise;
      }
      return read(input);
    });
    await expect(session.download(root, source.token, vi.fn())).rejects.toThrow("cancelled");
    delayed.resolve(reply("stale", newer));
    expect(stored().documents[second]).toBeDefined();
    expect(stored().documents[path].base.fingerprint).toBe(first);
    expect(stored().unfinished).toEqual([path]);
    await session.download(path, CancellationToken.None, vi.fn());
    expect(stored().unfinished).toEqual([]);
    expect(stored().documents[path].base.fingerprint).toBe(newer);
  });

  it("preserves conflicts and dirty buffers during a failed download, refresh and scoped removal", async () => {
    const { session, request, edit, stored, save, writes } = await offlineSetup();
    request.mockResolvedValueOnce(reply("", null, 412)).mockResolvedValueOnce(reply("host", newer));
    await edit("keep this");
    const before = stored().documents[path];
    expect(before.changed).toMatchObject({ content: "host" });
    const persist = save.getMockImplementation()!;
    save.mockImplementationOnce(persist).mockRejectedValueOnce(new Error("quota"));
    expect(await session.run(() => session.download(root, CancellationToken.None, vi.fn()))).toBe(
      false,
    );
    expect(session.failure).toBe("cache");
    expect(stored().documents[second]).toBeUndefined();
    await session.download(root, CancellationToken.None, vi.fn());
    await session.open(second);
    session.changed();
    await session.removeDownloads(root);
    expect(stored().documents[second]).toBeDefined();
    expect(stored().documents[path]).toEqual(before);
    expect(writes()).toHaveLength(1);
  });

  it("keeps pending saves through loss of access, interrupted refresh and local removal", async () => {
    const { session, request, copy, stored, writes } = await offlineSetup();
    await copy.enqueue(stored().documents[path].base, "pending");
    const before = stored().documents[path];
    const read = request.getMockImplementation()!;
    request.mockImplementation(async (input) => {
      if (input.kind === "documents") throw new Error("lost");
      return read(input);
    });
    await expect(session.download(root, CancellationToken.None, vi.fn())).rejects.toThrow(
      "offline",
    );
    await session.removeDownloads(root);
    expect(stored().documents[path]).toEqual(before);
    expect(writes()).toHaveLength(0);
  });
});

describe("offline connected documents", () => {
  it("binds a pending save to its original enrollment even at the same origin and root", async () => {
    const device = {
      id: "first",
      name: "Tablet",
      expiresAt: access.expiresAt,
      installation: "key",
    };
    const { copy, stored, restart, renew, writes } = await offlineSetup({ ...access, device });
    await copy.enqueue(stored().documents[path].base, "pending");
    const next = await restart();
    expect(
      await renew(next, { ...access, renewed: true, device: { ...device, id: "second" } }),
    ).toBe(false);
    expect(next.failure).toBe("scope");
    expect(writes()).toHaveLength(0);
    expect(stored().documents[path].edits[0].content).toBe("pending");
    expect(await renew(next, { ...access, renewed: true, device })).toBe(true);
    expect(writes()).toHaveLength(1);
    expect(stored().documents[path].edits).toHaveLength(0);
  });

  it("unlocks an encrypted copy without credentials, fails closed in another tab and never replaces a saved queue", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const { folder, connected } = await setup();
    const data = offlineData(origin, { ...access, csrf: "secret" }, folder);
    const alias = "Travel";
    const phrase = "local phrase only";
    const original = new OfflineCopy(await openStorage(alias, phrase, data));
    expect(await offlineCopies()).toEqual([alias]);
    expect(original.persistent).toBe(false);
    const base = await connected.open(path);
    await original.remember(base);
    const stale = new OfflineCopy(await openStorage(alias, phrase));
    await original.enqueue(base, "retained");
    await expect(stale.enqueue(base, "stale")).rejects.toThrow("cache");
    await expect(openStorage(alias, phrase, data)).rejects.toThrow("exists");
    await expect(openStorage(alias, "wrong")).rejects.toThrow("unlock");
    await expect(openStorage("other", phrase)).rejects.toThrow("unlock");
    const restored = new OfflineCopy(await openStorage(alias, phrase));
    expect(restored.data.documents[path].edits[0].content).toBe("retained");
    expect(JSON.stringify(restored.data)).not.toMatch(/secret|csrf|expiresAt|local phrase only/u);
    const other = new ConnectedSession(offlineProvider(original), folder);
    await restored.reorganize(path);
    expect((await openStorage(alias, phrase)).data.documents).toEqual({});
    const publish = vi.spyOn(connected, "publish");
    expect(await other.run(() => other.resume(connected, folder))).toBe(false);
    expect(other.failure).toBe("cache");
    expect(publish).not.toHaveBeenCalled();
  });
  it("saves twice offline across restart and uses the first receipt as the second precondition", async () => {
    const { session, edit, restart, renew, writes, stored, request } = await offlineSetup();
    session.offline();
    await edit("A\n");
    expect(session.getSnapshot()).toMatchObject({
      pendingCount: 1,
      active: { queued: true, dirty: false },
    });
    expect(session.dirty).toBe(false);
    request.mockClear();
    const next = await restart();
    expect(next.getSnapshot()).toMatchObject({
      connectionState: "reauthenticate",
      active: { initial: "A\r\n", queued: true },
    });
    expect(next.connection.articles()).toContain(second);
    await expect(next.open(second)).rejects.toThrow("uncached");
    await expect(next.prepare("move", path, false)).rejects.toThrow("offline");
    await expect(next.refresh()).rejects.toThrow("expired");
    await edit("B\n", next);
    const [one, two] = stored().documents[path].edits;
    expect(two.after).toBe(one.id);
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(reply("", newer)).mockResolvedValueOnce(reply("", newer));
    await renew(next);
    expect(writes()).toMatchObject([
      { revision: first, operation: one.id },
      { revision: newer, operation: two.id },
    ]);
    expect(writes().map((input) => new TextDecoder().decode(input.body))).toEqual([
      "A\r\n",
      "B\r\n",
    ]);
    expect(next.pendingCount).toBe(0);
    expect(stored().documents[path].edits).toEqual([]);
  });
  it("retries an interrupted upload with the same ID and leaves a keystroke made in flight dirty", async () => {
    const { session, edit, restart, renew, writes, request } = await offlineSetup();
    request.mockRejectedValueOnce(new Error("connection lost"));
    await edit("text");
    expect(session.getSnapshot()).toMatchObject({ connectionState: "offline", pendingCount: 1 });
    const next = await restart();
    request.mockImplementationOnce(async () => {
      next.changed();
      return reply("", newer);
    });
    await renew(next);
    expect(writes()[1]).toEqual(writes()[0]);
    expect(next.active).toMatchObject({
      dirty: true,
      queued: false,
      base: { content: "text", fingerprint: newer },
    });
    expect(next.active?.changed).toMatchObject({ fingerprint: first });
  });
  it("pauses on an intervening edit but continues an independent save and persists both versions", async () => {
    const { session, edit, restart, renew, writes, request, stored } = await offlineSetup();
    await session.open(second);
    await session.open(path);
    session.offline();
    await edit("one");
    await edit("two");
    await edit("three");
    await session.open(second);
    await edit("independent");
    const next = await restart();
    request
      .mockResolvedValueOnce(reply("", newer))
      .mockResolvedValueOnce(reply("", null, 412))
      .mockResolvedValueOnce(reply("another client", first));
    await renew(next);
    expect(writes().map((input) => input.path)).toEqual([
      "notes/One.md",
      "notes/One.md",
      "Two words.md",
    ]);
    expect(next.pendingCount).toBe(2);
    expect(stored().documents[path].edits[0]).toMatchObject({ expected: newer, content: "two" });
    const again = await restart();
    expect(again.active).toMatchObject({
      initial: "three",
      changed: { content: "another client" },
    });
    await renew(again);
    expect(writes()).toHaveLength(3);
    const reviewed = again.active?.changed;
    if (!reviewed || typeof reviewed === "string") throw new Error("Expected comparison");
    again.editor.current = createMilkdownEditorBridge({ getMarkdown: () => "resolved" });
    await again.save(reviewed);
    expect(writes().at(-1)).toMatchObject({ revision: first });
    expect(again.pendingCount).toBe(0);
  });
  it.each(["moved", "deleted", "drawing"] as const)(
    "preserves a draft after a remote %s change",
    async (kind) => {
      const { session, edit, restart, renew, request, writes } = await offlineSetup();
      session.offline();
      await edit("local only");
      const next = await restart();
      request
        .mockResolvedValueOnce(reply("", null, 412))
        .mockResolvedValueOnce(
          kind === "drawing" ? { ...reply("remote", newer), paired: true } : reply("", null, 404),
        );
      await renew(next);
      const recovered = await restart();
      expect(recovered.active?.initial).toBe("local only");
      const pair = expect.objectContaining({ paired: true, fingerprint: newer });
      expect(recovered.active?.changed).toEqual(kind === "drawing" ? pair : "missing");
      await expect(recovered.save()).rejects.toThrow("conflict");
      expect(writes()).toHaveLength(1);
      await renew(recovered);
      recovered.editor.current = createMilkdownEditorBridge({ getMarkdown: () => "local only" });
      await recovered.prepare("copy", path, false);
      await recovered.apply("Recovered.md");
      expect(writes().at(-1)).toMatchObject({ revision: "*", path: "Recovered.md" });
      expect(recovered.pendingCount).toBe(0);
    },
  );
  it("keeps the offline session when persisting a grant upgrade fails", async () => {
    const reader = { ...access, permissions: { ...access.permissions, write: false } };
    const { restart, renew, save, transport, stored } = await offlineSetup(reader);
    const next = await restart();
    save.mockRejectedValueOnce(new Error("Quota exceeded"));
    expect(await renew(next)).toBe(false);
    expect(next.connectionState).toBe("reauthenticate");
    expect(next.connection.access.permissions.write).toBe(false);
    expect(next.failure).toBe("cache");
    expect(stored().write).toBe(false);
    expect(transport.disconnect).toHaveBeenCalledOnce();
  });

  it("persists a renewed writable copy and refuses read-only replay even for older copies", async () => {
    const reader = { ...access, permissions: { ...access.permissions, write: false } };
    const { restart, renew, edit, stored, writes } = await offlineSetup(reader);
    const firstSession = await restart();
    expect(firstSession.connection.access.permissions.write).toBe(false);
    expect(await renew(firstSession)).toBe(true);
    firstSession.offline();
    await edit("pending", firstSession);
    const next = await restart();
    expect(next.connection.access.permissions.write).toBe(true);
    expect(next.active?.initial).toContain("pending");
    expect(await renew(next, reader)).toBe(false);
    stored().write = false;
    const legacy = await restart();
    expect(legacy.connection.access.permissions.write).toBe(true);
    expect(await renew(legacy, reader)).toBe(false);
    expect(writes()).toHaveLength(0);
    expect(await renew(legacy)).toBe(true);
    expect(writes()).toHaveLength(1);
  });

  it("checks only images referenced by each queued snapshot, including reference definitions", async () => {
    const { session, edit, restart, renew, writes, provider } = await offlineSetup();
    const args = {
      documentPath: path,
      folderContextPath: root,
      allowOutsideFolder: false,
      target: "../map.png",
    };
    await provider.readMarkdownImage(args);
    session.offline();
    await edit("![Map][m]\n\n[m]: ../map.png");
    await edit("No image\n\n[m]: ../map.png");
    const next = await restart();
    await renew(next);
    expect(JSON.parse(atob(writes()[0].assets ?? ""))).toEqual([["map.png", first.slice(1, -1)]]);
    expect(writes()[1].assets).toBeUndefined();
    await edit("Text only", next);
    expect(writes()[2].assets).toBeUndefined();
  });

  it("retains the image used offline when the host rejects its changed or missing revision", async () => {
    const { session, edit, restart, renew, request, writes, provider } = await offlineSetup();
    const args = {
      documentPath: path,
      folderContextPath: root,
      allowOutsideFolder: false,
      target: "../map.png",
    };
    const image = await provider.readMarkdownImage(args);
    session.offline();
    await edit("![Map](../map.png)");
    const next = await restart();
    expect(await next.connection.provider.readMarkdownImage(args)).toEqual(image);
    await expect(
      next.connection.provider.readMarkdownImage({ ...args, target: "other.jpg" }),
    ).rejects.toThrow("uncached");
    request.mockResolvedValueOnce(reply("", null, 409));
    await renew(next);
    expect(JSON.parse(atob(writes()[0].assets ?? ""))).toEqual([["map.png", first.slice(1, -1)]]);
    expect(next.active?.changed).toBe("asset");
    expect((await restart()).active?.changed).toBe("asset");
  });
  it("keeps the draft's image preconditions when replacing reviewed Markdown", async () => {
    const { session, edit, request, writes, provider, restart } = await offlineSetup();
    const args = {
      documentPath: path,
      folderContextPath: root,
      allowOutsideFolder: false,
      target: "../map.png",
    };
    const image = await provider.readMarkdownImage(args);
    request
      .mockResolvedValueOnce(reply("", null, 412))
      .mockResolvedValueOnce(reply("other", newer));
    await edit("draft ![Map](../map.png)");
    const reviewed = session.active?.changed;
    if (!reviewed || typeof reviewed === "string") throw new Error("Expected comparison");
    request.mockResolvedValueOnce(reply("", null, 409));
    await session.run(() => session.save(reviewed));
    expect(writes()[1]).toMatchObject({ revision: newer, assets: writes()[0].assets });
    expect(session.getSnapshot().cachedImages).toEqual([root + "/map.png"]);
    const next = await restart();
    expect(await next.connection.provider.readMarkdownImage(args)).toEqual(image);
  });
  it("does not dispatch on storage failure or another root, and pauses after expiry", async () => {
    const { session, save, request, edit, copy, stored, restart, renew, writes } =
      await offlineSetup();
    save.mockRejectedValueOnce(new Error("quota"));
    expect(await edit("first")).toBe(false);
    expect(session.failure).toBe("cache");
    expect(session.pendingCount).toBe(0);
    expect(session.dirty).toBe(true);
    expect(writes()).toHaveLength(0);
    request.mockResolvedValueOnce(reply("", null, 401));
    await edit("first");
    expect(session.connectionState).toBe("reauthenticate");
    expect(stored().documents[path].edits).toHaveLength(1);
    expect(() => copy.check("https://other.test", access)).toThrow("scope");
    const next = await restart();
    expect(await renew(next, { ...access, root: "other" })).toBe(false);
    expect(
      await renew(next, { ...access, permissions: { ...access.permissions, write: false } }),
    ).toBe(false);
    expect(writes()).toHaveLength(1);
    expect(next.pendingCount).toBe(1);
  });
  it("isolates a path-specific denial from later independent uploads", async () => {
    const { session, edit, request, writes, stored, restart, renew } = await offlineSetup();
    await session.open(second);
    session.offline();
    await edit("denied");
    await session.open(path);
    await edit("other");
    const next = await restart();
    request.mockResolvedValueOnce(reply("", null, 403));
    await renew(next);
    expect(writes().map((input) => input.path)).toEqual(["Two words.md", "notes/One.md"]);
    expect(stored().documents[second]).toMatchObject({
      changed: "unavailable",
      edits: [{ content: "denied" }],
    });
    expect(stored().documents[path].edits).toEqual([]);
  });
  it("keeps an unacknowledged payload when storage fails during acknowledgement", async () => {
    const { session, edit, save, restart, renew, writes, request } = await offlineSetup();
    session.offline();
    await edit("one");
    await edit("two");
    const send = request.getMockImplementation();
    if (!send) throw new Error("Expected transport");
    request.mockImplementation(async (input) => {
      if (input.method === "PUT") {
        save.mockRejectedValueOnce(new Error("quota"));
        request.mockImplementation(send);
      }
      return send(input);
    });
    await session.run(() => session.refresh());
    expect(session.failure).toBe("cache");
    const next = await restart();
    expect(next.pendingCount).toBe(2);
    await renew(next);
    expect(writes()[1]).toEqual(writes()[0]);
    expect(writes()[2].revision).toBe(newer);
  });
  it("does not retire the last pending draft if a lost receipt predates another edit", async () => {
    const { edit, restart, renew, request } = await offlineSetup();
    request.mockRejectedValueOnce(new Error("lost acknowledgement"));
    await edit("mine");
    const next = await restart();
    request.mockResolvedValueOnce({ ...reply("", newer, 204), replayed: true });
    await renew(next);
    expect(next.pendingCount).toBe(1);
    expect((await restart()).active).toMatchObject({
      initial: "mine",
      changed: { content: "saved\r\n" },
    });
  });
});
