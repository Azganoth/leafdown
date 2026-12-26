import type { CachedDocument, OfflineData } from "./offline";
import { ConnectionError } from "./transport";

const COPIES = "copies";
const DOCUMENTS = "documents";
const ITERATIONS = 600_000;
const encoder = new TextEncoder();

interface Sealed {
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

interface RecordHeader extends Sealed {
  salt: Uint8Array<ArrayBuffer>;
  version: string;
}

interface Manifest extends Omit<OfflineData, "documents"> {
  files: Record<string, string>;
}

const failure = () => new ConnectionError("cache");

const database = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("leafdown-connected", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(COPIES);
      request.result.createObjectStore(DOCUMENTS);
    };
    request.onsuccess = () => resolve(request.result);
    request.addEventListener("error", () => reject(failure()));
  });

const transaction = async <T>(
  mode: IDBTransactionMode,
  work: (copies: IDBObjectStore, documents: IDBObjectStore, done: (result: T) => void) => void,
) => {
  try {
    const db = await database();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction([COPIES, DOCUMENTS], mode, { durability: "strict" });
        let value: T;
        tx.oncomplete = () => resolve(value);
        tx.addEventListener("abort", () => reject(failure()));
        work(tx.objectStore(COPIES), tx.objectStore(DOCUMENTS), (result) => {
          value = result;
        });
      });
    } finally {
      db.close();
    }
  } catch {
    throw failure();
  }
};

export const offlineCopies = () =>
  transaction<string[]>("readonly", (copies, _, done) => {
    const request = copies.getAllKeys();
    request.onsuccess = () => done(request.result.map(String));
  });

const keyFor = async (passphrase: string, salt: Uint8Array<ArrayBuffer>) => {
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
};

const cipher = (key: CryptoKey, name: string) => {
  const params = (iv: Uint8Array<ArrayBuffer>, id: string) => ({
    name: "AES-GCM",
    iv,
    additionalData: encoder.encode(JSON.stringify([name, id])),
  });
  const seal = async (id: string, value: unknown): Promise<Sealed> => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt(
      params(iv, id),
      key,
      encoder.encode(JSON.stringify(value)),
    );
    return { iv, data };
  };
  const read = async <T>(id: string, record: Sealed): Promise<T> => {
    try {
      const bytes = await crypto.subtle.decrypt(params(record.iv, id), key, record.data);
      return JSON.parse(new TextDecoder().decode(bytes)) as T;
    } catch {
      throw new ConnectionError("unlock");
    }
  };
  return { seal, read };
};

export const openStorage = async (name: string, passphrase: string, initial?: OfflineData) => {
  const header = await transaction<RecordHeader | undefined>("readonly", (copies, _, done) => {
    const request = copies.get(name);
    request.onsuccess = () => done(request.result as RecordHeader | undefined);
  });
  if (initial && header) throw new ConnectionError("exists");
  if (!initial && !header) throw new ConnectionError("unlock");
  const salt = header?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const { seal, read } = cipher(await keyFor(passphrase, salt), name);
  let version = header?.version;
  let files: Record<string, string> = {};
  let previous: Record<string, CachedDocument> = {};
  const load = async (saved: RecordHeader): Promise<OfflineData> => {
    const { files: index, ...manifest } = await read<Manifest>(saved.version, saved);
    const records = await transaction<Record<string, Sealed>>("readonly", (_, documents, done) => {
      const rows: Record<string, Sealed> = {};
      for (const id of Object.values(index)) {
        const request = documents.get([name, id]);
        request.onsuccess = () => {
          rows[id] = request.result;
        };
      }
      done(rows);
    });
    for (const [path, id] of Object.entries(index)) {
      previous[path] = await read<CachedDocument>(id, records[id]);
    }
    files = index;
    return { ...manifest, documents: previous };
  };
  const data = header ? await load(header) : initial;
  if (!data) throw failure();

  const save = async ({ documents, ...manifest }: OfflineData) => {
    const next = crypto.randomUUID();
    const index: Record<string, string> = {};
    const writes = new Map<string, Sealed>();
    for (const [path, doc] of Object.entries(documents)) {
      if (previous[path] === doc) index[path] = files[path];
      else {
        const id = crypto.randomUUID();
        index[path] = id;
        writes.set(id, await seal(id, doc));
      }
    }
    const record = { salt, version: next, ...(await seal(next, { ...manifest, files: index })) };
    await transaction<void>("readwrite", (copies, entries) => {
      const request = copies.get(name);
      request.onsuccess = () => {
        // Do not let a stale tab replace a newer queue, even after eviction and recreation.
        if ((request.result as RecordHeader | undefined)?.version !== version) {
          copies.transaction.abort();
          return;
        }
        for (const [path, id] of Object.entries(files)) {
          if (index[path] !== id) entries.delete([name, id]);
        }
        for (const [id, value] of writes) entries.put(value, [name, id]);
        copies.put(record, name);
      };
    });
    version = next;
    files = index;
    previous = documents;
  };
  if (initial) await save(data);
  const persistent = (await navigator.storage?.persist?.().catch(() => false)) ?? false;
  return { data, save, persistent };
};
