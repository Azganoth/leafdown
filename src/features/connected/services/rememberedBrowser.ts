import type { HostingPermissions } from "@/features/storage";
import { encodeBase64 } from "@/lib/base64";

const STORE = "devices";
const CURVE = { name: "ECDSA", namedCurve: "P-256" };
const ALGORITHM = { name: "ECDSA", hash: "SHA-256" };
const encoder = new TextEncoder();

export interface Receipt {
  id: string;
  name: string;
  expiresAt: number;
  installation: string;
}

export interface RememberedBrowser extends Receipt {
  origin: string;
  root: string;
  folder: string;
  permissions: HostingPermissions;
}

interface Enrollment extends RememberedBrowser {
  privateKey: CryptoKey;
}

const transaction = async <T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
) => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("leafdown-browser-keys", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.addEventListener("error", () => reject(request.error));
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode, { durability: "strict" });
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.addEventListener("abort", () => reject(tx.error));
    });
  } finally {
    db.close();
  }
};

export const rememberedBrowsers = async (): Promise<RememberedBrowser[]> => {
  const records: Enrollment[] = await transaction("readonly", (store) => store.getAll());
  return records.map(({ privateKey, ...info }) => {
    if (privateKey.extractable) throw new Error("Invalid enrollment");
    return info;
  });
};

export const loadBrowser = async (id: string): Promise<Enrollment> => {
  const item: Enrollment | undefined = await transaction("readonly", (store) => store.get(id));
  if (!item || item.id !== id || item.origin !== location.origin || item.privateKey.extractable)
    throw new Error("Invalid enrollment");
  return item;
};

export const saveBrowser = (item: Enrollment) =>
  transaction("readwrite", (store) => store.add(item));

export const removeBrowser = (id: string) => transaction("readwrite", (store) => store.delete(id));

export const createBrowserKey = async () => {
  const { privateKey, publicKey } = await crypto.subtle.generateKey(CURVE, false, [
    "sign",
    "verify",
  ]);
  return { privateKey, publicKey: encodeBase64(await crypto.subtle.exportKey("raw", publicKey)) };
};

export const sign = async (key: CryptoKey, message: string) =>
  encodeBase64(await crypto.subtle.sign(ALGORITHM, key, encoder.encode(message)));

const decode = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

export const validReceipt = (item: Receipt) =>
  uuid.test(item.id) &&
  typeof item.name === "string" &&
  !!item.name &&
  Number.isSafeInteger(item.expiresAt) &&
  item.expiresAt * 1000 > Date.now() &&
  typeof item.installation === "string" &&
  decode(item.installation).length === 65;

export const answerChallenge = async (item: Enrollment, nonce: string, response: unknown) => {
  if (!response || typeof response !== "object") throw new Error("Invalid challenge");
  const { run, challenge, signature } = response as Record<string, unknown>;
  if (typeof run !== "string" || typeof challenge !== "string" || typeof signature !== "string")
    throw new Error("Invalid challenge");
  if (!validReceipt(item) || !uuid.test(run) || !/^[\w-]{43}$/u.test(challenge))
    throw new Error("Invalid challenge");
  const key = await crypto.subtle.importKey("raw", decode(item.installation), CURVE, false, [
    "verify",
  ]);
  const p = item.permissions;
  const transcript = JSON.stringify([
    item.origin,
    item.root,
    item.id,
    item.expiresAt,
    p.read,
    p.write,
    p.moveEntries,
    p.delete,
    run,
    nonce,
    challenge,
  ]);
  const verified = await crypto.subtle.verify(
    ALGORITHM,
    key,
    decode(signature),
    encoder.encode("Leafdown host v1\n" + transcript),
  );
  if (!verified) throw new Error("Unknown installation");
  return {
    kind: "renew",
    challenge,
    signature: await sign(item.privateKey, "Leafdown browser v1\n" + transcript),
  };
};
