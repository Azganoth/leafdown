import { afterEach, describe, expect, it, vi } from "vitest";

import type { ConnectedResponse, ConnectedTransport } from "@/features/storage";
import { createMilkdownEditorBridge } from "@/test/factories/editor";
import { setDefaultSettings } from "@/test/utils/appStores";

import { decodeMarkdown, encodeMarkdown } from "../services/markdown";
import { connectProvider } from "../services/provider";
import { ConnectedSession } from "../services/session";
import { connectionError, desktopAccess, pairBrowser, type Access } from "../services/transport";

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
  const transport = { request, origin, disconnect: vi.fn() };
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
    if (!reviewed || reviewed === "missing") throw new Error("Expected conflict");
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
