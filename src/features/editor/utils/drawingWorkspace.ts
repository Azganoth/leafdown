import { StoreExtensionManager } from "@blocksuite/affine/ext-loader";
import { getInternalStoreExtensions } from "@blocksuite/affine/extensions/store";
import { NoopLogger } from "@blocksuite/affine/global/utils";
import {
  AwarenessStore,
  nanoid,
  StoreContainer,
  type Doc,
  type DocMeta,
  type GetStoreOptions,
  type RemoveStoreOptions,
  type Store,
  type Workspace,
  type WorkspaceMeta,
  type YBlock,
} from "@blocksuite/affine/store";
import { BlobEngine, MemoryBlobSource } from "@blocksuite/affine/sync";
import { Subject } from "rxjs";
import { Awareness } from "y-protocols/awareness.js";
import * as Y from "yjs";

const storeExtensions = new StoreExtensionManager(getInternalStoreExtensions()).get("store");

class DrawingMetadata implements WorkspaceMeta {
  readonly docMetas: DocMeta[] = [];
  readonly docMetaAdded = new Subject<string>();
  readonly docMetaRemoved = new Subject<string>();
  readonly docMetaUpdated = new Subject<void>();
  properties: WorkspaceMeta["properties"] = {};

  get docs() {
    return this.docMetas;
  }

  initialize() {}

  setProperties(meta: WorkspaceMeta["properties"]) {
    this.properties = meta;
  }

  getDocMeta(id: string) {
    return this.docMetas.find((entry) => entry.id === id);
  }

  addDocMeta(entry: DocMeta, index = this.docMetas.length) {
    this.docMetas.splice(index, 0, entry);
    this.docMetaAdded.next(entry.id);
    this.docMetaUpdated.next();
  }

  setDocMeta(id: string, props: Partial<DocMeta>) {
    const entry = this.getDocMeta(id);
    if (!entry) throw new Error("Unknown drawing document");
    Object.assign(entry, props);
    this.docMetaUpdated.next();
  }

  removeDocMeta(id: string) {
    const index = this.docMetas.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    this.docMetas.splice(index, 1);
    this.docMetaRemoved.next(id);
    this.docMetaUpdated.next();
  }
}

class DrawingDoc implements Doc {
  readonly spaceDoc: Y.Doc;
  readonly yBlocks: Y.Map<YBlock>;
  readonly workspace: DrawingWorkspace;
  readonly id: string;
  readonly loaded = true;
  ready = false;
  private readonly container = new StoreContainer(this);
  private readonly stores = new Set<Store>();

  constructor(workspace: DrawingWorkspace, id: string) {
    this.workspace = workspace;
    this.id = id;
    this.spaceDoc = new Y.Doc({ guid: id });
    this.yBlocks = this.spaceDoc.getMap("blocks");
    this.rootDoc.getMap("spaces").set(id, this.spaceDoc);
  }

  get meta() {
    return this.workspace.meta.getDocMeta(this.id);
  }

  get rootDoc() {
    return this.workspace.doc;
  }

  get awarenessStore() {
    return this.workspace.awarenessStore;
  }

  getStore(options: GetStoreOptions = {}) {
    const store = this.container.getStore({
      ...options,
      id: options.id ?? this.id,
      extensions: storeExtensions.concat(options.extensions ?? []),
    });
    this.stores.add(store);
    return store;
  }

  removeStore(options: RemoveStoreOptions) {
    this.container.removeStore(options);
  }

  load(initialize?: () => void) {
    if (this.ready) return;
    this.spaceDoc.load();
    initialize?.();
    this.ready = true;
  }

  clear() {
    this.yBlocks.clear();
  }

  remove() {
    this.workspace.removeDoc(this.id);
  }

  dispose() {
    for (const store of this.stores) store.dispose();
    this.stores.clear();
    this.rootDoc.getMap("spaces").delete(this.id);
  }
}

// BlockSuite needs a workspace even for one in-memory canvas. Linked cards use
// local document metadata only, never the files to which they point.
export class DrawingWorkspace implements Workspace {
  readonly idGenerator = nanoid;
  readonly id = nanoid();
  readonly doc = new Y.Doc({ guid: this.id });
  readonly docs = new Map<string, DrawingDoc>();
  readonly meta = new DrawingMetadata();
  readonly awarenessStore = new AwarenessStore(new Awareness(this.doc));
  readonly blobSync = new BlobEngine(new MemoryBlobSource(), [], new NoopLogger());
  readonly slots = { docListUpdated: new Subject<void>() };

  constructor() {
    this.meta.docMetaAdded.subscribe((id) => this.docs.set(id, new DrawingDoc(this, id)));
    this.meta.docMetaRemoved.subscribe((id) => {
      this.docs.get(id)?.dispose();
      this.docs.delete(id);
    });
    this.meta.docMetaUpdated.subscribe(() => this.slots.docListUpdated.next());
  }

  createDoc(id = nanoid()) {
    if (this.docs.has(id)) throw new Error("Duplicate drawing document");
    this.meta.addDocMeta({ id, title: "", createDate: Date.now(), tags: [] });
    return this.docs.get(id)!;
  }

  getDoc(id: string) {
    return this.docs.get(id) ?? null;
  }

  removeDoc(id: string) {
    this.meta.removeDocMeta(id);
  }

  dispose() {
    for (const doc of this.docs.values()) doc.dispose();
    this.docs.clear();
    this.meta.docMetaAdded.complete();
    this.meta.docMetaRemoved.complete();
    this.meta.docMetaUpdated.complete();
    this.slots.docListUpdated.complete();
    this.blobSync.stop();
    this.awarenessStore.destroy();
    this.doc.destroy();
  }
}
