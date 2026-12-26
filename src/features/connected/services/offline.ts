import { readImageDestinations } from "@/features/editor";
import type { ConnectedResponse, ScanMarkdownFolderResult } from "@/features/storage";
import { encodeBase64 } from "@/lib/base64";

import { encodeMarkdown, linkedPath, relativePath, within } from "./markdown";
import type { ConnectedDocument, ConnectedFolder } from "./provider";
import { ConnectionError, connectionError, type Access } from "./transport";

const MAX_IMAGE_CHECKS = 32;
const MAX_IMAGE_HEADER = 8192;

export type Remote = ConnectedDocument | "missing" | "asset" | "unavailable";
interface Edit {
  id: string;
  order: number;
  content: string;
  expected?: string;
  after?: string;
  assets?: string;
}
interface Asset {
  revision: string;
  bytes: string;
}
export interface CachedDocument {
  base: ConnectedDocument;
  assets: Record<string, Asset>;
  edits: Edit[];
  changed?: Remote;
}

export interface OfflineData {
  deviceId?: string;
  origin: string;
  root: string;
  name: string;
  write: boolean;
  folder: ScanMarkdownFolderResult;
  sequence: number;
  documents: Record<string, CachedDocument>;
  unfinished?: string[];
}

interface Storage {
  data: OfflineData;
  persistent: boolean;
  save(next: OfflineData): Promise<void>;
}

export const offlineData = (
  origin: string,
  { root, name, permissions, device }: Access,
  folder: ScanMarkdownFolderResult,
): OfflineData => ({
  origin,
  root,
  name,
  write: permissions.write,
  deviceId: device?.id,
  folder,
  sequence: 0,
  documents: {},
});

const cached = (base: ConnectedDocument): CachedDocument => ({ base, assets: {}, edits: [] });

export const imageChecks = (root: string, doc: CachedDocument, paths: Set<string>) => {
  const checks = Array.from(paths, (path) => [
    relativePath("/" + root, path),
    doc.assets[path].revision,
  ]);
  if (!checks.length) return;
  if (checks.length > MAX_IMAGE_CHECKS) return false;
  const encoded = encodeBase64(new TextEncoder().encode(JSON.stringify(checks)));
  return encoded.length > MAX_IMAGE_HEADER ? false : encoded;
};

const checkedAssets = (root: string, doc: CachedDocument, content: string) => {
  if (!Object.keys(doc.assets).length) return;
  const paths = new Set<string>();
  for (const target of readImageDestinations(content)) {
    const path = linkedPath("/" + root, { documentPath: doc.base.path, target });
    if (path && doc.assets[path]) paths.add(path);
  }
  const result = imageChecks(root, doc, paths);
  if (result === false) throw new ConnectionError("large");
  return result;
};

const finishDownload = (data: OfflineData, path: string) => {
  if (data.unfinished?.length) data.unfinished = data.unfinished.filter((item) => item !== path);
};

export class OfflineCopy {
  data: OfflineData;
  private writes = Promise.resolve();
  constructor(private readonly storage: Storage) {
    this.data = storage.data;
  }

  get persistent() {
    return this.storage.persistent;
  }

  check(origin: string, { root, renewed, device }: Access) {
    if (
      origin !== this.data.origin ||
      root !== this.data.root ||
      (renewed && (!device || device.id !== this.data.deviceId))
    )
      throw new ConnectionError("scope");
  }

  reconnect(folder: ScanMarkdownFolderResult, access: Access) {
    return this.update((next) => {
      next.folder = folder;
      next.write = access.permissions.write;
      next.deviceId = access.device?.id;
    });
  }

  private update(change: (next: OfflineData) => void) {
    const write = this.writes.then(async () => {
      const next = { ...this.data, documents: { ...this.data.documents } };
      change(next);
      try {
        await this.storage.save(next);
      } catch {
        throw new ConnectionError("cache");
      }
      this.data = next;
    });
    this.writes = write.catch(() => {});
    return write;
  }

  get requiresWrite() {
    return (
      this.data.write || Object.values(this.data.documents).some((doc) => doc.edits.length > 0)
    );
  }

  listing(folder: ScanMarkdownFolderResult, write = this.data.write, preparing: string[] = []) {
    return this.update((next) => {
      next.folder = folder;
      next.write = write;
      if (preparing.length)
        next.unfinished = [...new Set([...(next.unfinished ?? []), ...preparing])];
    });
  }

  storeDownload(
    base: ConnectedDocument,
    assets: CachedDocument["assets"],
    complete: boolean,
    protectedPath: (path: string) => boolean,
  ) {
    return this.update((next) => {
      const old = next.documents[base.path];
      if (old?.edits.length || old?.changed || protectedPath(base.path))
        throw new ConnectionError("conflict");
      next.documents[base.path] = { ...cached(base), assets };
      if (complete) finishDownload(next, base.path);
    });
  }

  removeDownloads(scope: string, protectedPath: (path: string) => boolean) {
    return this.update((next) => {
      for (const [path, doc] of Object.entries(next.documents)) {
        if (within(path, scope) && !doc.edits.length && !doc.changed && !protectedPath(path))
          delete next.documents[path];
      }
      next.unfinished = next.unfinished?.filter(
        (path) => !within(path, scope) || protectedPath(path),
      );
    });
  }

  remember(base: ConnectedDocument) {
    return this.update((next) => {
      const { documents } = next;
      const old = documents[base.path];
      if (old?.edits.length) return;
      finishDownload(next, base.path);
      if (old?.base.fingerprint !== base.fingerprint || old.base.paired !== base.paired)
        documents[base.path] = cached(base);
    });
  }

  reorganize(path: string, replacement?: ConnectedDocument) {
    return this.update(({ documents }) => {
      for (const key of Object.keys(documents)) {
        if (key === path || key.startsWith(path + "/")) delete documents[key];
      }
      if (replacement) documents[replacement.path] = cached(replacement);
    });
  }

  async image(
    documentPath: string,
    path: string,
    online: boolean,
    fetch: () => Promise<ConnectedResponse>,
  ) {
    const doc = this.data.documents[documentPath];
    const asset = doc?.assets[path];
    if (!online || (asset && doc.edits.length)) {
      if (!asset) throw new ConnectionError("uncached");
      return Uint8Array.from(atob(asset.bytes), (c) => c.charCodeAt(0)).buffer;
    }
    let response: ConnectedResponse;
    try {
      response = await fetch();
    } catch (error) {
      if (!asset || !["offline", "expired"].includes(connectionError(error).reason)) throw error;
      return Uint8Array.from(atob(asset.bytes), (c) => c.charCodeAt(0)).buffer;
    }
    if (doc && response.revision && /^"[a-f0-9]{64}"$/u.test(response.revision)) {
      const revision = response.revision.slice(1, -1);
      if (asset?.revision !== revision)
        await this.update(({ documents }) => {
          const current = documents[documentPath];
          if (current?.base === doc.base && !current.edits.length) {
            documents[documentPath] = {
              ...current,
              assets: {
                ...current.assets,
                [path]: { revision, bytes: encodeBase64(response.body) },
              },
            };
          }
        });
    }
    return response.body.buffer;
  }

  enqueue(base: ConnectedDocument, content: string, reviewed = false) {
    if (base.paired) throw new ConnectionError("conflict");
    return this.update((next) => {
      const previous = next.documents[base.path];
      const doc = reviewed
        ? { ...cached(base), assets: previous?.assets ?? {} }
        : (previous ?? cached(base));
      if (doc.changed || doc.base.fingerprint !== base.fingerprint)
        throw new ConnectionError("conflict");
      const predecessor = doc.edits.at(-1);
      const edit: Edit = {
        id: crypto.randomUUID(),
        order: ++next.sequence,
        content,
        ...(predecessor ? { after: predecessor.id } : { expected: base.fingerprint }),
        assets: checkedAssets(next.root, doc, content),
      };
      finishDownload(next, base.path);
      next.documents[base.path] = { ...doc, edits: [...doc.edits, edit] };
    });
  }

  private async conflict(
    connection: ConnectedFolder,
    path: string,
    reason: ConnectionError["reason"],
  ) {
    let changed: Remote;
    if (reason === "asset") changed = "asset";
    else if (reason === "denied") changed = "unavailable";
    else {
      try {
        changed = await connection.open(path);
      } catch (error) {
        const problem = connectionError(error);
        if (["expired", "offline"].includes(problem.reason)) throw problem;
        changed = problem.reason === "missing" ? "missing" : "unavailable";
      }
    }
    await this.update(({ documents }) => {
      documents[path] = { ...documents[path], changed };
    });
  }

  async replay(connection: ConnectedFolder, progress: () => void) {
    this.check(connection.transport.origin, connection.access);
    if (!connection.access.permissions.write) throw new ConnectionError("denied");
    const work = Object.values(this.data.documents)
      .flatMap((doc) => doc.edits.map((edit) => ({ path: doc.base.path, order: edit.order })))
      .toSorted((a, b) => a.order - b.order);
    for (const { path, order } of work) {
      const doc = this.data.documents[path];
      if (doc.changed) continue;
      const [edit, ...rest] = doc.edits;
      if (
        edit.order !== order ||
        edit.after ||
        edit.expected !== doc.base.fingerprint ||
        doc.base.paired
      )
        throw new ConnectionError("conflict");
      const body = encodeMarkdown(edit.content, doc.base.encoding);
      let fingerprint: string;
      try {
        fingerprint = await connection.publish(path, body, edit.expected, edit.id, edit.assets);
      } catch (error) {
        const { reason } = connectionError(error);
        if (
          !["conflict", "missing", "asset", "unsupported", "large", "invalid", "denied"].includes(
            reason,
          )
        )
          throw error;
        await this.conflict(connection, path, reason);
        progress();
        continue;
      }
      const base = {
        ...doc.base,
        content: edit.content,
        fingerprint,
        metadata: { ...doc.base.metadata, sizeBytes: body.length },
      };
      // Persist the acknowledgement and the dependent precondition in one transaction.
      await this.update(({ documents }) => {
        const edits = rest.map((item) =>
          item.after === edit.id ? { ...item, after: undefined, expected: fingerprint } : item,
        );
        documents[path] = { ...doc, base, edits };
      });
      progress();
    }
  }
}
