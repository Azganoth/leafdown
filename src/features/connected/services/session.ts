import { createRef } from "react";

import type { MilkdownEditorBridge } from "@/features/editor";
import type { ScanMarkdownFolderResult } from "@/features/storage";

import type { ConnectedDocument, ConnectedFolder } from "./provider";
import { ConnectionError, connectionError } from "./transport";

interface BufferState {
  base: ConnectedDocument;
  initial: string;
  dirty: boolean;
  changed?: ConnectedDocument | "missing";
  heading?: string;
  key: number;
}

export type Action = "create" | "folder" | "move" | "remove" | "copy";
export interface PendingAction {
  action: Action;
  path: string;
  directory: boolean;
  revision?: string;
}

const within = (path: string, entry: string) => path === entry || path.startsWith(entry + "/");

export class ConnectedSession {
  folder: ScanMarkdownFolderResult;
  active?: BufferState;
  readonly drafts = new Map<string, BufferState>();
  pending?: PendingAction;
  failure?: ConnectionError["reason"];
  busy = false;
  private key = 0;
  private generation = 0;

  constructor(
    readonly connection: ConnectedFolder,
    folder: ScanMarkdownFolderResult,
  ) {
    this.folder = folder;
    this.snapshot = this.read();
  }

  readonly editor = createRef<MilkdownEditorBridge>();
  private listeners = new Set<() => void>();
  private snapshot: ReturnType<ConnectedSession["read"]>;
  private read() {
    return {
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
    this.failure = undefined;
    this.notify();
  }

  get dirty() {
    return !!this.active?.dirty || this.drafts.size > 0;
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
    const value = this.editor.current?.getMarkdown();
    if (value == null) throw new ConnectionError("busy");
    return value;
  }

  private show(base: ConnectedDocument, heading?: string) {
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
      return false;
    } finally {
      this.busy = false;
      this.notify();
    }
  }

  async open(path: string, heading?: string) {
    if (this.active?.base.path === path) {
      if (heading) this.editor.current?.navigateToHeading?.(heading);
      else await this.revalidate();
      return;
    }
    const draft = this.drafts.get(path);
    const next = draft?.base ?? (await this.connection.open(path));
    if (this.active?.dirty) {
      this.drafts.set(this.active.base.path, { ...this.active, initial: this.text() });
    }
    if (draft) {
      this.active = { ...draft, key: ++this.key, heading };
      this.drafts.delete(path);
      this.notify();
      await this.revalidate();
    } else this.show(next, heading);
  }

  async revalidate() {
    const active = this.active;
    if (!active) return;
    try {
      const latest = await this.connection.open(active.base.path);
      if (latest.fingerprint === active.base.fingerprint) active.changed = undefined;
      else if (active.dirty) active.changed = latest;
      else this.show(latest);
    } catch (error) {
      if (connectionError(error).reason === "missing") active.changed = "missing";
      else throw error;
    }
  }

  async refresh() {
    this.folder = await this.connection.scan();
    await this.revalidate();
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
    try {
      const result = await this.connection.provider.saveMarkdownFile({
        path,
        content,
        encoding: source.encoding,
        expectedMetadata: copy ? null : source.metadata,
        overwrite: false,
        capture: copy ? undefined : { expectedFingerprint: source.fingerprint },
      });
      active.base = { ...source, ...result, content, paired: false };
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
    }
  }

  async prepare(action: Action, path: string, directory: boolean) {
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
        (affected && buffer.dirty && (removing || directory))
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
    }
    this.notify();
    this.folder = await this.connection.scan();
  }
}
