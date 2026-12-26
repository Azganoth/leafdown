import { browserProvider } from "@/features/browser";
import {
  MARKDOWN_FILE_EXTENSIONS,
  type ArticleTreeNode,
  type ConnectedRequest,
  type ConnectedResponse,
  type ConnectedTransport,
  type DocumentProvider,
  type OpenMarkdownFileResult,
  type ResolveMarkdownLinkTargetArgs,
  type ResolveMarkdownLinkTargetResult,
  type ScanMarkdownFolderResult,
} from "@/features/storage";

import { decodeMarkdown, encodeMarkdown, linkedPath, relativePath, validSegment } from "./markdown";
import type { OfflineCopy } from "./offline";
import { checked, ConnectionError, type Access } from "./transport";

const MAX_ENTRIES = 10_000;
const parent = (path: string) => path.slice(0, path.lastIndexOf("/"));
const tag = ({ revision }: ConnectedResponse) => {
  if (!revision || !/^"[a-f0-9]{64}"$/iu.test(revision)) throw new ConnectionError("unsupported");
  return revision;
};
const metadata = (sizeBytes: number) => ({ sizeBytes, modifiedAtUnixMs: 0 });

export interface ConnectedDocument extends OpenMarkdownFileResult {
  paired: boolean;
}

export const connectProvider = (
  transport: ConnectedTransport,
  access: Access,
  localOnly = false,
) => {
  const cache: { copy?: OfflineCopy; online: boolean } = { online: !localOnly };
  const { permissions } = access;
  const root = "/" + access.root;
  const relative = (path: string) => relativePath(root, path);
  const call = async (input: ConnectedRequest) => {
    if (!permissions.read) throw new ConnectionError("denied");
    if (
      input.method !== "GET" &&
      !(input.method === "PUT"
        ? permissions.write
        : input.method === "POST"
          ? permissions.moveEntries
          : permissions.delete)
    )
      throw new ConnectionError("denied");
    const path = relative(input.path);
    if (!path && (input.method !== "GET" || input.kind !== "directories"))
      throw new ConnectionError("invalid");
    return checked(
      await transport.request({
        ...input,
        path,
        destination: input.destination === undefined ? undefined : relative(input.destination),
      }),
    );
  };

  const open = async (path: string): Promise<ConnectedDocument> => {
    const response = await call({ kind: "documents", path, method: "GET" });
    return {
      path,
      parentFolderPath: parent(path),
      paired: response.paired,
      metadata: metadata(response.body.length),
      fingerprint: tag(response),
      ...decodeMarkdown(response.body),
    };
  };

  const publish = async (
    path: string,
    body: Uint8Array<ArrayBuffer>,
    revision: string,
    operation?: string,
    assets?: string,
  ) => {
    const reply = await call({
      kind: "documents",
      method: "PUT",
      path,
      revision,
      body,
      operation,
      assets,
    });
    const fingerprint = tag(reply);
    if (reply.replayed && (await open(path)).fingerprint !== fingerprint)
      throw new ConnectionError("conflict");
    return fingerprint;
  };

  let entries = new Map<string, boolean>();
  let directories = new Map<string, string>();
  const scan = async (): Promise<ScanMarkdownFolderResult> => {
    const seen = new Map<string, boolean>();
    const revisions = new Map<string, string>();
    const walk = async (path: string, depth: number): Promise<ArticleTreeNode[]> => {
      if (depth > 64) throw new ConnectionError("large");
      const response = await call({ kind: "directories", path, method: "GET" });
      if (response.revision) revisions.set(path, tag(response));
      const children: { path: string; directory: boolean }[] = JSON.parse(
        new TextDecoder().decode(response.body),
      );
      if (!Array.isArray(children)) throw new ConnectionError("invalid");
      const nodes: ArticleTreeNode[] = [];
      for (const child of children) {
        const next = root + "/" + child.path;
        const name = next.slice(next.lastIndexOf("/") + 1);
        if (
          parent(next) !== path ||
          typeof child.directory !== "boolean" ||
          !validSegment(name) ||
          seen.has(next)
        )
          throw new ConnectionError("invalid");
        if (seen.size >= MAX_ENTRIES) throw new ConnectionError("large");
        seen.set(next, child.directory);
        nodes.push(
          child.directory
            ? { kind: "directory", name, path: next, children: await walk(next, depth + 1) }
            : { kind: "file", name, path: next },
        );
      }
      return nodes.toSorted(
        (a, b) =>
          Number(b.kind === "directory") - Number(a.kind === "directory") ||
          a.name.localeCompare(b.name),
      );
    };
    const children = await walk(root, 0);
    entries = seen;
    directories = revisions;
    return {
      path: root,
      isEmpty: !children.length,
      tree: { path: root, name: access.name, children },
      warnings: [],
    };
  };

  const link = async (
    args: ResolveMarkdownLinkTargetArgs,
    wiki = false,
  ): Promise<ResolveMarkdownLinkTargetResult> => {
    let path = linkedPath(root, args);
    if (!path) return { kind: "unsupportedTarget" };
    if (wiki && !entries.has(path)) {
      path =
        MARKDOWN_FILE_EXTENSIONS.map((ext) => path + "." + ext).find(
          (p) => entries.get(p) === false,
        ) ?? path;
    }
    return entries.get(path) === false
      ? { kind: "localMarkdown", path }
      : { kind: "missing", path };
  };
  const create = async (path: string, directory: boolean) => {
    await call({
      kind: directory ? "directories" : "documents",
      path,
      method: "PUT",
      revision: "*",
    });
    return { path };
  };
  const version = async (path: string) => {
    const revision = directories.get(path);
    if (!revision) throw new ConnectionError("unsupported");
    return revision;
  };
  const organize = async (
    path: string,
    directory: boolean,
    revision: string,
    destination?: string,
  ) => {
    if (!revision || destination === root) throw new ConnectionError("invalid");
    const result = await call({
      kind: directory ? "directories" : "documents",
      method: destination === undefined ? "DELETE" : "POST",
      path,
      revision,
      destination,
    });
    return !directory && destination !== undefined ? tag(result) : null;
  };
  const provider: DocumentProvider = {
    ...browserProvider,
    capabilities: { ...browserProvider.capabilities, assetReads: true, linkUpdates: false },
    openMarkdownFile: ({ path }) => open(path),
    async inspectMarkdownFile({ path, fingerprint }) {
      try {
        const doc = await open(path);
        return doc.fingerprint === fingerprint
          ? { kind: "unchanged" }
          : { kind: "contentChanged", metadata: doc.metadata, fingerprint: doc.fingerprint };
      } catch (error) {
        if (error instanceof ConnectionError && error.reason === "missing")
          return { kind: "missing" };
        throw error;
      }
    },
    async saveMarkdownFile({ path, encoding, content, capture, expectedMetadata, overwrite }) {
      const revision = capture?.expectedFingerprint;
      if (capture?.drawing || (!revision && (expectedMetadata || overwrite)))
        throw new ConnectionError("unsupported");
      const body = encodeMarkdown(content, encoding);
      const fingerprint = await publish(path, body, revision ?? "*");
      return {
        path,
        parentFolderPath: parent(path),
        metadata: metadata(body.length),
        fingerprint,
        historyWarning: false,
      };
    },
    async scanMarkdownFolder({ path }) {
      if (path !== root) throw new ConnectionError("invalid");
      return scan();
    },
    createFolderFile: ({ parentPath, name }) => create(parentPath + "/" + name, false),
    createArticleDirectory: ({ parentPath, name }) => create(parentPath + "/" + name, true),
    resolveMarkdownLinkTarget: (args) => link(args),
    resolveWikiLinkTarget: (args) => link(args, true),
    async resolveMarkdownImageTarget(args) {
      const path = linkedPath(root, args);
      return path && /\.(png|jpe?g|webp)$/iu.test(path)
        ? { kind: "renderable", path }
        : { kind: "unsupportedTarget" };
    },
    async readMarkdownImage(args) {
      const path = linkedPath(root, args);
      if (!path) throw new ConnectionError("invalid");
      const read = () => call({ kind: "assets", method: "GET", path });
      if (cache.copy && args.documentPath)
        return cache.copy.image(args.documentPath, path, cache.online, read);
      const { body } = await read();
      return body.buffer;
    },
  };
  return {
    cache,
    localOnly,
    publish,
    root,
    relative,
    provider,
    access,
    transport,
    open,
    scan,
    restore(copy: OfflineCopy) {
      copy.check(transport.origin, access.root);
      cache.copy = copy;
      if (localOnly) {
        const visit = (nodes: ArticleTreeNode[]) => {
          for (const node of nodes) {
            entries.set(node.path, node.kind === "directory");
            if (node.kind === "directory") visit(node.children);
          }
        };
        visit(copy.data.folder.tree.children);
      }
    },
    create,
    version,
    organize,
    canOrganize: (path: string, directory: boolean) => !directory || directories.has(path),
    articles: () =>
      Array.from(entries)
        .filter(([, folder]) => !folder)
        .map(([path]) => path),
  };
};
export type ConnectedFolder = ReturnType<typeof connectProvider>;

export const offlineProvider = (copy: OfflineCopy) => {
  const { origin, name, root, write } = copy.data;
  const connection = connectProvider(
    {
      origin,
      async request() {
        throw new ConnectionError("expired");
      },
      async disconnect() {},
    },
    {
      root,
      name,
      permissions: { read: true, write, moveEntries: false, delete: false },
      expiresAt: 0,
    },
    true,
  );
  connection.restore(copy);
  return connection;
};
