import { createRef } from "react";

import { browserSessions } from "@/features/browser";
import type { HeadingTarget, MilkdownEditorBridge } from "@/features/editor";
import { installStorage, type ScanMarkdownFolderResult } from "@/features/storage";
import type { CancellationToken } from "@/lib/cancellation";

import { downloadArticles, type DownloadProgress } from "./downloads";
import { encodeMarkdown, within } from "./markdown";
import type { Remote } from "./offline";
import type { ConnectedDocument, ConnectedFolder } from "./provider";
import { ConnectionError, connectionError } from "./transport";

interface BufferState {
  base: ConnectedDocument;
  initial: string;
  dirty: boolean;
  changed?: Remote;
  queued?: boolean;
  heading?: HeadingTarget;
  key: number;
}

export type Action = "create" | "folder" | "move" | "remove" | "copy";
export interface PendingAction {
  action: Action;
  path: string;
  directory: boolean;
  revision?: string;
}

const DOWNLOAD_RELEASE_MS = 1000;
const download = (path: string, blob: Blob) => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = path.slice(path.lastIndexOf("/") + 1);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), DOWNLOAD_RELEASE_MS);
};

export class ConnectedSession {
  folder: ScanMarkdownFolderResult;
  active?: BufferState;
  readonly drafts = new Map<string, BufferState>();
  pending?: PendingAction;
  private downloadScope?: string;
  failure?: ConnectionError["reason"];
  busy = false;
  private key = 0;
  private generation = 0;
  connectionState: "online" | "offline" | "reauthenticate";
  private get copy() {
    return this.connection.cache.copy;
  }
  get pendingCount() {
    return Object.values(this.copy?.data.documents ?? {}).reduce(
      (count, doc) => count + doc.edits.length,
      0,
    );
  }

  constructor(
    public connection: ConnectedFolder,
    folder: ScanMarkdownFolderResult,
  ) {
    this.folder = folder;
    this.connectionState = connection.localOnly ? "reauthenticate" : "online";
    for (const { base, edits, changed } of Object.values(this.copy?.data.documents ?? {})) {
      const last = edits.at(-1);
      if (last)
        this.drafts.set(base.path, {
          base,
          changed,
          initial: last.content,
          queued: true,
          dirty: false,
          key: 0,
        });
    }
    this.snapshot = this.read();
  }

  readonly editor = createRef<MilkdownEditorBridge>();
  private listeners = new Set<() => void>();
  private snapshot: ReturnType<ConnectedSession["read"]>;
  private read() {
    return {
      connection: this.connection,
      connectionState: this.connectionState,
      pendingCount: this.pendingCount,
      downloadScope: this.downloadScope,
      offlineData: this.copy?.data,
      cachedImages:
        this.active?.changed === "asset"
          ? Object.keys(this.copy?.data.documents[this.active.base.path]?.assets ?? {})
          : [],
      active: this.active && { ...this.active },
      drafts: new Map(this.drafts),
      folder: this.folder,
      pending: this.pending,
      failure: this.failure,
      busy: this.busy,
      articles: this.connection.articles(),
    };
  }
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private notify() {
    this.snapshot = this.read();
    for (const listener of this.listeners) listener();
  }

  cancel() {
    this.pending = undefined;
    this.downloadScope = undefined;
    this.failure = undefined;
    this.notify();
  }

  manageDownloads(scope: string) {
    this.downloadScope = scope;
    this.failure = undefined;
    this.notify();
  }

  get dirty() {
    return !!this.active?.dirty || [...this.drafts.values()].some((draft) => draft.dirty);
  }

  private setState(state: ConnectedSession["connectionState"]) {
    this.connectionState = state;
    this.connection.cache.online = state === "online";
  }

  offline() {
    if (this.connectionState === "online") this.setState("offline");
    this.notify();
  }

  async resume(connection: ConnectedFolder, folder: ScanMarkdownFolderResult) {
    if (!this.copy) throw new ConnectionError("scope");
    if (this.copy.requiresWrite && !connection.access.permissions.write)
      throw new ConnectionError("denied");
    connection.restore(this.copy);
    try {
      await this.copy.reconnect(folder, connection.access);
    } catch (error) {
      await connection.transport.disconnect().catch(() => {});
      throw error;
    }
    installStorage(connection.provider, connection.files, browserSessions);
    this.connection = connection;
    this.folder = folder;
    this.setState("online");
    await this.sync();
    await this.revalidate();
  }

  private async sync() {
    const copy = this.copy;
    if (!copy || !this.pendingCount || this.connectionState !== "online") return;
    const nested = Object.values(copy.data.documents).some(
      (doc) =>
        doc.edits.length && !doc.changed && doc.base.parentFolderPath !== this.connection.root,
    );
    await copy.replay(this.connection, () => {
      for (const buffer of [...this.drafts.values(), this.active]) {
        if (!buffer?.queued) continue;
        const doc = copy.data.documents[buffer.base.path];
        buffer.base = doc.base;
        buffer.queued = !!doc.edits.length;
        buffer.changed = doc.changed;
        if (!buffer.queued && !buffer.dirty) this.drafts.delete(buffer.base.path);
      }
      this.notify();
    });
    if (Object.values(copy.data.documents).some((doc) => doc.changed)) this.failure = "conflict";
    const { moveEntries, delete: remove } = this.connection.access.permissions;
    if (nested && (moveEntries || remove)) this.folder = await this.connection.scan();
  }

  changed() {
    if (!this.active) return;
    this.generation++;
    if (!this.active.dirty) {
      this.active.dirty = true;
      this.notify();
    }
  }

  private text() {
    const editor = this.editor.current;
    const value = editor?.getSettledMarkdown ? editor.getSettledMarkdown() : editor?.getMarkdown();
    if (value == null) throw new ConnectionError("busy");
    return value;
  }

  async exportDraft() {
    if (!this.active) return;
    const { base } = this.active;
    const content = this.text().replace(/\r\n?|\n/gu, base.lineEnding === "crlf" ? "\r\n" : "\n");
    download(
      base.path,
      new Blob([encodeMarkdown(content, base.encoding)], { type: "text/markdown" }),
    );
  }

  async exportImage(path: string) {
    if (!this.active || !this.copy) return;
    const bytes = this.copy.data.documents[this.active.base.path]?.assets[path]?.bytes;
    if (!bytes) throw new ConnectionError("uncached");
    download(path, new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))]));
  }

  private show(base: ConnectedDocument, heading?: HeadingTarget) {
    this.active = { base, dirty: false, initial: base.content, key: ++this.key, heading };
  }

  async run(task: () => Promise<void>) {
    if (this.busy) return false;
    this.busy = true;
    this.failure = undefined;
    this.notify();
    try {
      await task();
      return true;
    } catch (error) {
      this.failure = connectionError(error).reason;
      if (this.failure === "offline" && this.connectionState !== "reauthenticate")
        this.setState("offline");
      if (this.failure === "expired") this.setState("reauthenticate");
      return false;
    } finally {
      this.busy = false;
      this.notify();
    }
  }

  async readDocument(path: string) {
    const copy = this.copy;
    if (copy && this.connectionState !== "online") {
      const cached = copy.data.documents[path];
      if (!cached) throw new ConnectionError("uncached");
      return cached.base;
    }
    try {
      const doc = await this.connection.open(path);
      await copy?.remember(doc);
      return doc;
    } catch (error) {
      const reason = connectionError(error).reason;
      if (!copy || (reason !== "offline" && reason !== "expired")) throw error;
      this.setState(reason === "expired" ? "reauthenticate" : "offline");
      const cached = copy.data.documents[path];
      if (!cached) throw error;
      return cached.base;
    }
  }

  async open(path: string, heading?: HeadingTarget) {
    if (this.active?.base.path === path) {
      if (heading) this.editor.current?.navigateToHeading?.(heading);
      else await this.revalidate();
      return;
    }
    const draft = this.drafts.get(path);
    const next = draft?.base ?? (await this.readDocument(path));
    if (this.active?.dirty || this.active?.queued) {
      this.drafts.set(this.active.base.path, { ...this.active, initial: this.text() });
    }
    if (draft) {
      this.active = { ...draft, key: draft.key || ++this.key, heading };
      this.drafts.delete(path);
      this.notify();
      await this.revalidate();
    } else this.show(next, heading);
  }

  async revalidate() {
    const active = this.active;
    if (!active || active.queued || (this.copy && this.connectionState !== "online")) return;
    try {
      const latest = await this.connection.open(active.base.path);
      if (latest.fingerprint === active.base.fingerprint && latest.paired === active.base.paired)
        active.changed = undefined;
      else if (active.dirty) active.changed = latest;
      else {
        await this.copy?.remember(latest);
        if (active.dirty) active.changed = latest;
        else this.show(latest);
      }
    } catch (error) {
      if (connectionError(error).reason === "missing") active.changed = "missing";
      else throw error;
    }
  }

  async refresh() {
    if (this.connectionState === "reauthenticate") throw new ConnectionError("expired");
    this.folder = await this.connection.scan();
    this.setState("online");
    await this.copy?.listing(this.folder);
    await this.sync();
    await this.revalidate();
  }

  protectedPath = (path: string) => {
    const buffer = this.active?.base.path === path ? this.active : this.drafts.get(path);
    const doc = this.copy?.data.documents[path];
    return !!(
      buffer?.dirty ||
      buffer?.queued ||
      buffer?.changed ||
      doc?.edits.length ||
      doc?.changed
    );
  };

  async download(
    scope: string,
    token: CancellationToken,
    progress: (state: DownloadProgress) => void,
  ) {
    const copy = this.copy;
    if (!copy || this.connectionState !== "online") throw new ConnectionError("offline");
    const folder = await this.connection.scan(token);
    this.folder = folder;
    const paths = this.connection.articles().filter((path) => within(path, scope));
    await copy.listing(
      folder,
      copy.data.write,
      paths.filter((path) => !this.protectedPath(path)),
    );
    await downloadArticles({
      connection: this.connection,
      copy,
      paths,
      token,
      progress,
      protectedPath: this.protectedPath,
      onStored: (base, imagesChanged) => {
        const current = this.active?.base;
        if (
          current?.path === base.path &&
          !this.protectedPath(base.path) &&
          (imagesChanged ||
            base.fingerprint !== current.fingerprint ||
            base.paired !== current.paired)
        )
          this.show(base);
      },
    });
  }

  async removeDownloads(scope: string) {
    const copy = this.copy;
    if (!copy) return;
    await copy.removeDownloads(scope, this.protectedPath);
    const path = this.active?.base.path;
    if (path && within(path, scope) && !copy.data.documents[path] && !this.protectedPath(path))
      this.active = undefined;
  }

  async save(reviewed?: ConnectedDocument, copy?: string) {
    const active = this.active;
    if (!active) return;
    const source = reviewed ?? active.base;
    const path = copy ?? source.path;
    if (!copy && (source.paired || (active.changed && active.changed !== reviewed)))
      throw new ConnectionError("conflict");
    if (copy && (this.drafts.has(copy) || copy === active.base.path))
      throw new ConnectionError("conflict");
    const content = this.text().replace(/\r\n?|\n/gu, source.lineEnding === "crlf" ? "\r\n" : "\n");
    const generation = this.generation;
    if (this.copy && !copy) {
      if (!this.connection.access.permissions.write) throw new ConnectionError("denied");
      await this.copy.enqueue(source, content, !!reviewed);
      active.base = source;
      active.queued = true;
      active.changed = undefined;
      active.dirty = this.generation !== generation;
      this.notify();
      await this.sync();
      return;
    }
    try {
      const result = await this.connection.provider.saveMarkdownFile({
        path,
        content,
        encoding: source.encoding,
        expectedMetadata: copy ? null : source.metadata,
        overwrite: false,
        capture: copy ? undefined : { expectedFingerprint: source.fingerprint },
      });
      const base = { ...source, ...result, content, paired: false };
      if (this.copy) {
        if (active.queued) await this.copy.reorganize(active.base.path, base);
        else await this.copy.remember(base);
      }
      active.base = base;
      active.queued = false;
      active.dirty = this.generation !== generation;
      active.changed = undefined;
      if (copy) this.pending = undefined;
    } catch (error) {
      if (!copy && ["conflict", "missing"].includes(connectionError(error).reason)) {
        await this.revalidate();
      }
      throw error;
    }
    if (
      copy ||
      (source.parentFolderPath !== this.connection.root &&
        (this.connection.access.permissions.moveEntries ||
          this.connection.access.permissions.delete))
    ) {
      this.notify();
      this.folder = await this.connection.scan();
      await this.copy?.listing(this.folder);
    }
  }

  async prepare(action: Action, path: string, directory: boolean) {
    if (this.connectionState !== "online") throw new ConnectionError("offline");
    let revision: string | undefined;
    if (action === "move" || action === "remove") {
      if (directory) revision = await this.connection.version(path);
      else {
        const doc =
          this.active?.base.path === path
            ? this.active.base
            : (this.drafts.get(path)?.base ?? (await this.connection.open(path)));
        if (action === "remove" && doc.paired) throw new ConnectionError("unsupported");
        revision = doc.fingerprint;
      }
    }
    this.pending = { action, path, directory, revision };
  }

  async apply(destination: string) {
    if (!this.pending) return;
    if (this.connectionState !== "online") throw new ConnectionError("offline");
    const { action, path, directory, revision } = this.pending;
    const target = this.connection.root + "/" + destination;
    if (action === "copy") return this.save(undefined, target);
    if (action === "create" || action === "folder") {
      if (this.drafts.has(target) || this.active?.base.path === target)
        throw new ConnectionError("conflict");
      await this.connection.create(target, action === "folder");
      this.pending = undefined;
      if (action === "create") await this.open(target);
    } else {
      if (!revision) throw new ConnectionError("unsupported");
      const buffer = this.active;
      const affected = buffer && within(buffer.base.path, path);
      const removing = action === "remove";
      if (
        [...this.drafts.keys()].some(
          (key) => within(key, path) || (!removing && within(key, target)),
        ) ||
        (!removing && buffer && within(buffer.base.path, target)) ||
        (affected && (buffer.queued || (buffer.dirty && (removing || directory))))
      )
        throw new ConnectionError("conflict");
      const next = await this.connection.organize(
        path,
        directory,
        revision,
        removing ? undefined : target,
      );
      this.pending = undefined;
      if (affected) {
        if (removing) {
          if (buffer.dirty) buffer.changed = "missing";
          else this.active = undefined;
        } else {
          const moved = target + buffer.base.path.slice(path.length);
          buffer.base = {
            ...buffer.base,
            path: moved,
            parentFolderPath: moved.slice(0, moved.lastIndexOf("/")),
            fingerprint: next ?? buffer.base.fingerprint,
          };
          if (!next) await this.revalidate();
        }
      }
      await this.copy?.reorganize(path, affected && !removing ? buffer.base : undefined);
    }
    this.notify();
    this.folder = await this.connection.scan();
    await this.copy?.listing(this.folder);
  }
}
