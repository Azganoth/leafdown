import type { DocumentEncoding } from "@/features/document";
import type { ResolveMarkdownLinkTargetArgs } from "@/features/storage";

import { ConnectionError } from "./transport";

export const decodeMarkdown = (bytes: Uint8Array) => {
  const le = bytes[0] === 255 && bytes[1] === 254;
  const be = bytes[0] === 254 && bytes[1] === 255;
  const bom = le || be || (bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191);
  const encoding: DocumentEncoding = { name: le ? "UTF-16LE" : be ? "UTF-16BE" : "UTF-8", bom };
  try {
    const content = new TextDecoder(encoding.name, { fatal: true }).decode(bytes);
    if (content.includes("\0")) throw new ConnectionError("unsupported");
    const newline = content.match(/\r?\n/u)?.[0];
    const lineEnding =
      newline === undefined ? null : newline === "\r\n" ? ("crlf" as const) : ("lf" as const);
    return { content, encoding, lineEnding };
  } catch {
    throw new ConnectionError("unsupported");
  }
};

export const encodeMarkdown = (content: string, encoding: DocumentEncoding) => {
  if (!content.isWellFormed() || content.includes("\0")) throw new ConnectionError("unsupported");
  if (encoding.name === "UTF-8")
    return new TextEncoder().encode((encoding.bom ? "\ufeff" : "") + content);
  if (!encoding.bom || (encoding.name !== "UTF-16LE" && encoding.name !== "UTF-16BE"))
    throw new ConnectionError("unsupported");
  const bytes = new Uint8Array((content.length + 1) * 2);
  const view = new DataView(bytes.buffer);
  const little = encoding.name === "UTF-16LE";
  view.setUint16(0, 0xfeff, little);
  for (let i = 0; i < content.length; i++) view.setUint16(2 + i * 2, content.charCodeAt(i), little);
  return bytes;
};

export const validSegment = (name: string) =>
  name.length > 0 &&
  name !== "." &&
  name !== ".." &&
  !/[\\/:]/u.test(name) &&
  !/\p{Cc}/u.test(name);

export const within = (path: string, scope: string) =>
  path === scope || path.startsWith(scope + "/");

export const relativePath = (root: string, path: string) => {
  if (root === path) return "";
  if (!path.startsWith(root + "/")) throw new ConnectionError("invalid");
  const relative = path.slice(root.length + 1);
  if (!relative.split("/").every(validSegment)) throw new ConnectionError("invalid");
  return relative;
};

export const linkedPath = (
  root: string,
  { documentPath, target }: Pick<ResolveMarkdownLinkTargetArgs, "documentPath" | "target">,
  literal = false,
) => {
  if (!documentPath || !documentPath.startsWith(root + "/")) return null;
  const segments = documentPath.slice(root.length + 1).split("/");
  segments.pop();
  try {
    const path = target.split(/[?#]/u)[0];
    const destination = literal ? path : decodeURIComponent(path);
    for (const part of destination.split("/")) {
      if (part === ".") continue;
      if (part === "..") {
        if (!segments.pop()) return null;
      } else if (validSegment(part)) segments.push(part);
      else return null;
    }
    return segments.length ? root + "/" + segments.join("/") : null;
  } catch {
    return null;
  }
};

export const projectImagePath = (
  root: string,
  args: Pick<ResolveMarkdownLinkTargetArgs, "documentPath" | "target">,
) => {
  const path = linkedPath(root, args);
  return path && /\.(png|jpe?g|webp)$/iu.test(path) ? path : null;
};
