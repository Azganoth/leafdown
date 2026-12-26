import type { ConnectedResponse, ConnectedTransport, HostingPermissions } from "@/features/storage";

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_REMOTE_IMAGE_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const CSRF = "X-Leafdown-CSRF";
const SESSION = "/auth/session";
const REQUESTS = "/auth/requests";
const POLL_INTERVAL_MS = 1500;

export interface Access {
  offlineVersion?: number;
  root: string;
  name: string;
  permissions: HostingPermissions;
  expiresAt: number;
  csrf?: string;
}

export class ConnectionError extends Error {
  constructor(
    readonly reason:
      | "expired"
      | "pairingClosed"
      | "requestEnded"
      | "denied"
      | "missing"
      | "conflict"
      | "unsupported"
      | "invalid"
      | "offline"
      | "large"
      | "storage"
      | "cache"
      | "unlock"
      | "exists"
      | "asset"
      | "scope"
      | "uncached"
      | "busy",
  ) {
    super(reason);
  }
}

export const connectionError = (error: unknown) => {
  if (error instanceof ConnectionError) return error;
  if (error && typeof error === "object" && "kind" in error) {
    if (error.kind === "storage" || error.kind === "invalid")
      return new ConnectionError(error.kind);
    if (error.kind === "tooLarge") return new ConnectionError("large");
  }
  return new ConnectionError("offline");
};

const check = (status: number) => {
  if (status >= 200 && status < 300) return;
  switch (status) {
    case 401:
      throw new ConnectionError("expired");
    case 403:
      throw new ConnectionError("denied");
    case 404:
      throw new ConnectionError("missing");
    case 412:
      throw new ConnectionError("conflict");
    case 409:
      throw new ConnectionError("asset");
    case 413:
      throw new ConnectionError("large");
    case 415:
      throw new ConnectionError("unsupported");
    case 400:
    case 428:
      throw new ConnectionError("invalid");
    default:
      throw new ConnectionError("offline");
  }
};

export const checked = (response: ConnectedResponse) => {
  check(response.status);
  return response;
};

const parseAccess = (raw: unknown) => {
  if (!raw || typeof raw !== "object") throw new ConnectionError("invalid");
  const value = raw as Access;
  const { root, name, permissions, expiresAt } = value;
  if (
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(root) ||
    typeof name !== "string" ||
    !name ||
    /[\\/:]/u.test(name) ||
    !Number.isSafeInteger(expiresAt) ||
    !permissions ||
    [permissions.read, permissions.write, permissions.moveEntries, permissions.delete].some(
      (v) => typeof v !== "boolean",
    )
  ) {
    throw new ConnectionError("invalid");
  }
  if (!permissions.read) throw new ConnectionError("denied");
  return value;
};

export const desktopAccess = async (transport: ConnectedTransport, url: string) => {
  const reply = checked(await transport.request({ kind: "session", method: "GET", path: "" }));
  const access = parseAccess(JSON.parse(new TextDecoder().decode(reply.body)));
  if (url !== transport.origin + "/api/v1/" + access.root) throw new ConnectionError("invalid");
  return access;
};

const fetchHost = async (path: string, init: RequestInit, remoteImage = false) => {
  const response = await fetch(path, {
    ...init,
    mode: "same-origin",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (path === REQUESTS) {
    if (response.status === 429 || response.status === 403)
      throw new ConnectionError("pairingClosed");
    if (response.status === 401) throw new ConnectionError("requestEnded");
  }
  if (!remoteImage) check(response.status);
  if (
    Number(response.headers.get("content-length")) >
    (remoteImage ? MAX_REMOTE_IMAGE_BYTES : MAX_BYTES)
  )
    throw new ConnectionError("large");
  return response;
};

export const pairBrowser = async (token: string) => {
  if (location.protocol !== "https:") throw new ConnectionError("invalid");
  const response = await fetchHost(SESSION, {
    method: "POST",
    headers: { Authorization: "Bearer " + token, [CSRF]: "pair" },
  });
  return browserSession(response);
};

const waitForPoll = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, POLL_INTERVAL_MS);
    signal.addEventListener("abort", finish);
  });

export const requestBrowserAccess = async (
  signal: AbortSignal,
  show: (comparison: string) => void,
) => {
  if (location.protocol !== "https:") throw new ConnectionError("invalid");
  const response = await fetchHost(REQUESTS, { method: "POST", headers: { [CSRF]: "request" } });
  const { token, comparison } = await response.json();
  if (
    typeof token !== "string" ||
    !/^[\w-]{43}$/u.test(token) ||
    typeof comparison !== "string" ||
    !/^\d{6}$/u.test(comparison)
  ) {
    throw new ConnectionError("invalid");
  }
  const headers = { [CSRF]: "request", Authorization: "Bearer " + token };
  const cancel = () => {
    void fetchHost(REQUESTS, { method: "DELETE", headers, keepalive: true }).catch(() => {});
  };
  if (signal.aborted) {
    cancel();
    signal.throwIfAborted();
  }
  signal.addEventListener("abort", cancel);
  try {
    show(comparison);
    while (true) {
      await waitForPoll(signal);
      signal.throwIfAborted();
      const result = await fetchHost(REQUESTS, { method: "PUT", headers });
      if (result.status !== 202) return await browserSession(result);
      signal.throwIfAborted();
    }
  } catch (error) {
    if (!signal.aborted) cancel();
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
};

const browserSession = async (response: Response) => {
  const { csrf, ...access } = parseAccess(await response.json());
  if (typeof csrf !== "string" || !csrf) throw new ConnectionError("invalid");
  let proof = csrf;
  const transport: ConnectedTransport = {
    origin: location.origin,
    async request({ kind, path, destination, method, revision, body, operation, assets }) {
      if (!proof) throw new ConnectionError("expired");
      const query = new URLSearchParams({ path });
      if (destination) query.set("destination", destination);
      const headers = new Headers({ [CSRF]: proof });
      if (operation) headers.set("X-Leafdown-Operation", operation);
      if (assets) headers.set("X-Leafdown-Assets", assets);
      if (revision) headers.set(revision === "*" ? "If-None-Match" : "If-Match", revision);
      const target =
        kind === "session"
          ? SESSION
          : "/api/v1/" + access.root + "/" + kind + "?" + query.toString();
      const reply = await fetchHost(target, { method, headers, body }, kind === "remote-images");
      return {
        status: reply.status,
        replayed: reply.headers.get("x-leafdown-replayed") === "true",
        revision: reply.headers.get("etag"),
        paired: reply.headers.get("x-leafdown-drawing") === "paired",
        body: new Uint8Array(await reply.arrayBuffer()),
      };
    },
    async disconnect() {
      try {
        const headers = { [CSRF]: proof };
        proof = "";
        await fetchHost(SESSION, { method: "DELETE", headers });
      } catch (error) {
        if (connectionError(error).reason !== "expired") throw error;
      }
    },
  };
  return { access, transport };
};
