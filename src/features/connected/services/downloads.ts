import { readImageDestinations } from "@/features/editor";
import { encodeBase64 } from "@/lib/base64";
import {
  raceWithCancellation,
  throwIfCancelled,
  isCancellationError,
  type CancellationToken,
} from "@/lib/cancellation";

import { projectImagePath, within } from "./markdown";
import { imageChecks, type CachedDocument, type OfflineCopy, type OfflineData } from "./offline";
import type { ConnectedDocument, ConnectedFolder } from "./provider";
import { ConnectionError, connectionError } from "./transport";

const images = (root: string, documentPath: string, content: string) => {
  const paths = new Set<string>();
  let external = 0;
  let unsupported = 0;
  for (const target of readImageDestinations(content)) {
    const path = projectImagePath(root, { documentPath, target });
    if (path) paths.add(path);
    else if (/^(?:https?:|\/\/)/iu.test(target)) external++;
    else unsupported++;
  }
  return { paths, external, unsupported };
};

const inspections = new WeakMap<CachedDocument, ReturnType<typeof inspect>>();
const inspect = (root: string, doc: CachedDocument) => {
  const { base, assets, edits } = doc;
  const content = edits.at(-1)?.content ?? base.content;
  const { paths, external, unsupported } = images(root, base.path, content);
  const available = new Set([...paths].filter((path) => assets[path]));
  const missing = available.size !== paths.size;
  const limited = !base.paired && imageChecks(root.slice(1), doc, available) === false;
  const size = new TextEncoder().encode(JSON.stringify(doc)).length;
  return { missing, external, unsupported, size, limited };
};

export const downloadSummary = (
  data: OfflineData,
  articles: string[],
  scope: string,
  protectedPath: (path: string) => boolean,
) => {
  const selected = new Set(articles.filter((path) => within(path, scope)));
  const unfinished = new Set(data.unfinished);
  let ready = 0;
  let external = 0;
  let unsupported = 0;
  let paired = 0;
  let size = 0;
  let removable = 0;
  let saved = 0;
  const protectedFiles: string[] = [];
  const limitedFiles: string[] = [];
  for (const [path, doc] of Object.entries(data.documents)) {
    if (!within(path, scope)) continue;
    const details = inspections.get(doc) ?? inspect("/" + data.root, doc);
    inspections.set(doc, details);
    size += details.size;
    if (protectedPath(path) || doc.edits.length || doc.changed) protectedFiles.push(path);
    else removable++;
    if (!selected.has(path)) continue;
    if (data.write && details.limited) limitedFiles.push(path);
    saved++;
    if (!details.missing && !unfinished.has(path)) ready++;
    if (doc.base.paired) paired++;
    external += details.external;
    unsupported += details.unsupported;
  }
  return {
    total: selected.size,
    saved,
    ready,
    paired,
    external,
    unsupported,
    size,
    removable,
    protectedFiles,
    limitedFiles,
  };
};

export interface DownloadProgress {
  done: number;
  total: number;
  bytes: number;
  path: string;
  failures: { path: string; reason: ConnectionError["reason"] }[];
}

interface DownloadOptions {
  connection: ConnectedFolder;
  copy: OfflineCopy;
  paths: string[];
  token: CancellationToken;
  protectedPath: (path: string) => boolean;
  onStored: (base: ConnectedDocument, imagesChanged: boolean) => void;
  progress: (state: DownloadProgress) => void;
}

export const downloadArticles = async ({
  connection,
  copy,
  paths,
  token,
  protectedPath,
  onStored,
  progress,
}: DownloadOptions) => {
  const state: DownloadProgress = {
    done: 0,
    bytes: 0,
    total: paths.length,
    path: connection.root,
    failures: [],
  };
  const report = (path: string) => progress({ ...state, path });
  const failure = (path: string, error: unknown) => {
    if (isCancellationError(error)) throw error;
    const problem = connectionError(error);
    state.failures = [...state.failures, { path, reason: problem.reason }];
    report(path);
    if (["cache", "expired", "offline"].includes(problem.reason)) throw problem;
  };
  for (const path of paths) {
    throwIfCancelled(token);
    report(path);
    if (!protectedPath(path)) {
      try {
        const base = await connection.open(path, token);
        state.bytes += base.metadata.sizeBytes;
        const assets: CachedDocument["assets"] = {};
        const targets = images(connection.root, path, base.content);
        for (const image of targets.paths) {
          report(image);
          try {
            const { body, revision } = await raceWithCancellation(token, () =>
              connection.asset(image),
            );
            assets[image] = { revision, bytes: encodeBase64(body) };
            state.bytes += body.byteLength;
          } catch (error) {
            if (
              isCancellationError(error) ||
              ["offline", "expired"].includes(connectionError(error).reason)
            )
              throw error;
            failure(image, error);
          }
        }
        throwIfCancelled(token);
        const previous = copy.data.documents[path]?.assets ?? {};
        const imagesChanged =
          Object.keys(previous).length !== Object.keys(assets).length ||
          Object.entries(assets).some(
            ([image, asset]) => previous[image]?.revision !== asset.revision,
          );
        await copy.storeDownload(
          base,
          assets,
          Object.keys(assets).length === targets.paths.size,
          protectedPath,
        );
        onStored(base, imagesChanged);
      } catch (error) {
        failure(path, error);
      }
    }
    state.done++;
    report(path);
  }
};
