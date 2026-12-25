import { MARKDOWN_FILE_EXTENSIONS } from "@/features/document";
import {
  type LinkDestination,
  readLinkDestinations,
  writeLinkDestination,
} from "@/features/editor";
import { documentProvider } from "@/features/storage";
import {
  getMarkdownLinkTarget,
  getPathParts,
  isPosixPath,
  isSamePath,
  PathSet,
  rebasePath,
  toFileUrl,
  toSlashPath,
} from "@/lib/path";

export interface EntryMove {
  from: string;
  to: string;
}

export const movedPath = (path: string, moves: EntryMove[]) => {
  for (const move of moves) {
    const result = rebasePath(path, move.from, move.to);
    if (result !== null) return result;
  }
  return path;
};

export interface ResolvedLink extends LinkDestination {
  path: string;
  omitted: boolean;
}

export const resolveDestination = async (
  folderContextPath: string,
  documentPath: string,
  link: LinkDestination,
) => {
  const args = {
    folderContextPath,
    documentPath,
    target: link.target,
    allowOutsideFolder: false,
  };
  return link.wiki
    ? documentProvider.resolveWikiLinkTarget(args)
    : documentProvider.resolveMarkdownLinkTarget(args);
};

const stem = (path: string) => path.slice(0, path.lastIndexOf("."));
const ambiguous = (path: string, articles: PathSet) =>
  MARKDOWN_FILE_EXTENSIONS.filter((ext) => articles.has(stem(path) + "." + ext)).length > 1;

export const collectDocumentLinks = async (
  folder: string,
  source: string,
  content: string,
  articles: PathSet,
  moves: EntryMove[],
) => {
  const links: ResolvedLink[] = [];
  const skipped: string[] = [];
  const moving = movedPath(source, moves) !== source;
  for (const link of readLinkDestinations(content)) {
    const resolved = await resolveDestination(folder, source, link);
    if (resolved.kind !== "localMarkdown" && resolved.kind !== "localFile") {
      if (moving || ("path" in resolved && movedPath(resolved.path, moves) !== resolved.path))
        skipped.push(link.raw);
      continue;
    }
    const omitted = link.wiki && getPathParts(link.target).name.lastIndexOf(".") <= 0;
    const path = resolved.path;
    if (omitted && ambiguous(path, articles)) {
      if (
        moving ||
        MARKDOWN_FILE_EXTENSIONS.some((ext) => {
          const candidate = stem(path) + "." + ext;
          return movedPath(candidate, moves) !== candidate;
        })
      )
        skipped.push(link.raw);
      continue;
    }
    if (moving || movedPath(path, moves) !== path || omitted)
      links.push({ ...link, path, omitted });
  }
  return { links, skipped };
};

export interface LinkEdit {
  link: ResolvedLink;
  target: string;
  replacement: string;
  path: string;
}

// A sibling may have been written as ../old-folder/sibling, which stops working
// after a folder rename even though the shortest relative path has not changed.
const reachesFrom = (source: string, link: ResolvedLink, path: string) => {
  if (/^(?:file:\/\/|\/|[a-z]:[\\/])/iu.test(link.target)) return true;
  let current = getPathParts(source).parent;
  const target = isPosixPath(source) ? link.target : toSlashPath(link.target);
  for (const part of target.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") current = getPathParts(current).parent || current;
    else current = current.replace(/\/$/u, "") + "/" + part;
  }
  return isSamePath(current, link.omitted ? stem(path) : path);
};

export const planLinkEdits = (
  source: string,
  links: ResolvedLink[],
  moves: EntryMove[],
  articles: PathSet,
) => {
  const nextSource = movedPath(source, moves);
  const edits: LinkEdit[] = [];
  for (const link of links) {
    const path = movedPath(link.path, moves);
    const explicit =
      link.omitted &&
      (ambiguous(path, articles) || getPathParts(stem(path)).name.lastIndexOf(".") > 0);
    if (!explicit && nextSource === source && path === link.path) continue;
    const format = (document: string, file: string) => {
      if (/^file:\/\//iu.test(link.target)) return toFileUrl(toSlashPath(file));
      if (/^(?:\/|[a-z]:[\\/])/iu.test(link.target)) return toSlashPath(file);
      const relative = getMarkdownLinkTarget(document, file);
      return link.target.startsWith("./") &&
        !relative.startsWith(".") &&
        !relative.startsWith("file:")
        ? "./" + relative
        : relative;
    };
    const destination = format(nextSource, path);
    if (
      !explicit &&
      destination === format(source, link.path) &&
      reachesFrom(nextSource, link, path)
    )
      continue;
    const target = link.omitted && !explicit ? stem(destination) : destination;
    if (target === link.target) continue;
    edits.push({ link, target, path, replacement: writeLinkDestination(link, target) });
  }
  return edits;
};

const applyLinkEdits = (source: string, edits: LinkEdit[]) => {
  let result = "";
  let cursor = 0;
  const expected = new Map<number, LinkEdit>();
  for (const edit of edits) {
    result += source.slice(cursor, edit.link.from);
    expected.set(result.length, edit);
    result += edit.replacement;
    cursor = edit.link.to;
  }
  result += source.slice(cursor);
  for (const link of readLinkDestinations(result)) {
    const edit = expected.get(link.from);
    if (
      edit &&
      edit.target === link.target &&
      edit.link.wiki === link.wiki &&
      edit.link.suffix === link.suffix &&
      edit.replacement === link.raw
    )
      expected.delete(link.from);
  }
  return { content: result, invalid: new Set(expected.values()) };
};

export const validatedEdits = (source: string, edits: LinkEdit[]) => {
  if (!edits.length) return { content: source, valid: edits };
  const { content, invalid } = applyLinkEdits(source, edits);
  if (!invalid.size) return { content, valid: edits };
  const valid = edits.filter((edit) => !invalid.has(edit));
  const retry = applyLinkEdits(source, valid);
  return retry.invalid.size ? { content: source, valid: [] } : { content: retry.content, valid };
};
