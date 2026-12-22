export interface DrawingElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle?: number;
  points?: readonly (readonly [number, number])[];
  link?: string | null;
  frameId?: string | null;
  boundElements?: unknown;
  backgroundColor?: string;
}
export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom: number;
  z: number;
}
export interface Surface {
  version: number;
  engine: string;
  elements: DrawingElement[];
  files: Record<string, unknown>;
  frames: Record<string, Frame>;
}
export interface DrawingDocument {
  text: string;
  range: { start: number; end: number };
  surface: Surface;
}
export const LIMITS = {
  file: 5 * 1024 * 1024,
  payload: 2 * 1024 * 1024,
  elements: 1000,
  frames: 20,
  points: 100000,
};
export const bytes = (text: string) => new TextEncoder().encode(text).length;
export const reference = (id: string, label = "Drawing") => `![${label}](leafdown-frame:${id})`;
export const references = (text: string) =>
  [...text.matchAll(/^!\[([^\]\r\n]*)\]\(leafdown-frame:([a-zA-Z0-9-]+)\)[ \t]*\r?$/gmu)].map(
    (match) => ({
      label: match[1],
      id: match[2],
      start: match.index,
      end: match.index + match[0].length,
    }),
  );

const elementKey = (element: DrawingElement) =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries({ ...element, boundElements: element.boundElements ?? [] })
        .filter(([name]) => !["version", "versionNonce", "updated"].includes(name))
        .toSorted(([a], [b]) => a.localeCompare(b)),
    ),
  );
export function retainUnchangedElements(elements: DrawingElement[], previous: DrawingElement[]) {
  const byId = new Map(previous.map((element) => [element.id, element]));
  return elements.map((element) => {
    const original = byId.get(element.id);
    return original && elementKey(original) === elementKey(element) ? original : element;
  });
}

export function payloadRange(text: string) {
  let active: { marker: string; length: number; start: number; surface: boolean } | null = null;
  const found = [];
  for (const match of text.matchAll(/[^\n]*(?:\n|$)/gu)) {
    const line = match[0].replace(/\r?\n$/u, "");
    if (!active) {
      const opening = /^(| {1,3})(`{3,}|~{3,})(.*)$/u.exec(line);
      if (opening)
        active = {
          marker: opening[2][0],
          length: opening[2].length,
          start: match.index + match[0].length,
          surface: opening[1] === "" && opening[3].trim() === "leafdown-surface",
        };
    } else if (new RegExp(`^ {0,3}${active.marker}{${active.length},}[ \\t]*$`, "u").test(line)) {
      if (active.surface) found.push({ start: active.start, end: match.index });
      active = null;
    }
  }
  if (active?.surface) throw new Error("Unclosed drawing payload");
  if (found.length !== 1)
    throw new Error(found.length ? "Duplicate drawing payload" : "Missing drawing payload");
  return found[0];
}

const finite = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1000000;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export function validate(value: unknown, allowAssets = false): Surface {
  if (
    !record(value) ||
    !record(value.frames) ||
    !record(value.files) ||
    !Array.isArray(value.elements)
  )
    throw new Error("Invalid drawing envelope");
  const surface = value as unknown as Surface;
  if (surface?.version !== 1 || surface?.engine !== "excalidraw@0.18.1")
    throw new Error("Unsupported drawing version");
  const frames = Object.values(surface.frames ?? {});
  if (
    !Array.isArray(surface.elements) ||
    surface.elements.length > LIMITS.elements ||
    frames.length > LIMITS.frames
  )
    throw new Error("Drawing count limit");
  if (!allowAssets && Object.keys(surface.files ?? {}).length)
    throw new Error("Assets are deferred");
  if (allowAssets)
    for (const asset of Object.values(surface.files)) {
      if (
        !record(asset) ||
        typeof asset.dataURL !== "string" ||
        !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/u.test(asset.dataURL) ||
        asset.dataURL.length > 4000000
      )
        throw new Error("Unsupported image asset");
    }
  const types = new Set(["rectangle", "ellipse", "diamond", "line", "arrow", "freedraw", "text"]);
  if (allowAssets) types.add("image");
  const ids = new Set();
  let points = 0;
  for (const element of surface.elements) {
    if (!record(element)) throw new Error("Invalid element");
    if (
      !types.has(element.type) ||
      element.link ||
      element.frameId ||
      !element.id ||
      ids.has(element.id)
    )
      throw new Error("Unsupported or duplicate drawing element");
    ids.add(element.id);
    if (![element.x, element.y, element.width, element.height, element.angle ?? 0].every(finite))
      throw new Error("Invalid element geometry");
    if (element.points !== undefined && !Array.isArray(element.points))
      throw new Error("Invalid stroke points");
    for (const point of element.points ?? []) {
      points++;
      if (!Array.isArray(point) || point.length !== 2 || !point.every(finite))
        throw new Error("Invalid stroke point");
    }
  }
  if (points > LIMITS.points) throw new Error("Stroke point limit");
  for (const [id, frame] of Object.entries(surface.frames)) {
    if (!record(frame)) throw new Error("Invalid frame");
    if (
      !/^[a-zA-Z0-9-]{1,64}$/u.test(id) ||
      ![frame.x, frame.y, frame.width, frame.height, frame.zoom, frame.z].every(finite) ||
      frame.width <= 0 ||
      frame.height <= 0 ||
      frame.zoom <= 0
    )
      throw new Error("Invalid frame geometry");
  }
  return surface;
}

export function read(text: string): DrawingDocument {
  if (bytes(text) > LIMITS.file) throw new Error("Document size limit");
  const range = payloadRange(text);
  const raw = text.slice(range.start, range.end);
  if (bytes(raw) > LIMITS.payload) throw new Error("Drawing payload limit");
  return { text, range, surface: validate(JSON.parse(raw)) };
}

export function write(document: DrawingDocument, surface: Surface) {
  validate(surface);
  if (JSON.stringify(document.surface) === JSON.stringify(surface)) return document.text;
  const newline = document.text.includes("\r\n") ? "\r\n" : "\n";
  const raw =
    JSON.stringify(surface).replace(/[\u007f-\u{10ffff}]/gu, (char) =>
      char
        .split("")
        .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
        .join(""),
    ) + newline;
  if (bytes(raw) > LIMITS.payload) throw new Error("Drawing payload limit");
  const text =
    document.text.slice(0, document.range.start) + raw + document.text.slice(document.range.end);
  if (bytes(text) > LIMITS.file) throw new Error("Document size limit");
  return text;
}

export function removeReference(text: string, index: number) {
  const ref = references(text)[index];
  return ref ? text.slice(0, ref.start) + text.slice(ref.end) : text;
}

export function fixture(elements: DrawingElement[]) {
  const surface = {
    version: 1,
    engine: "excalidraw@0.18.1",
    elements,
    files: {},
    frames: {
      overview: { x: 0, y: 0, width: 420, height: 280, zoom: 1, z: 0 },
      detail: { x: 200, y: 100, width: 300, height: 240, zoom: 1, z: 1 },
    },
  };
  return `# One surface, two views\n\nThe blue shape crosses the overlap. Both views show the same object.\n\n${reference("overview", "Overview")}\n\nMove the detail outline without moving the drawing.\n\n${reference("detail", "Detail")}\n\nUnrelated prose keeps **its exact spelling**, spaces  \nand final newline.\n\n\`\`\`leafdown-surface\n${JSON.stringify(surface)}\n\`\`\`\n`;
}

export class History {
  states: string[];
  index: number;
  saved: string;
  constructor(text: string) {
    this.states = [text];
    this.index = 0;
    this.saved = text;
  }
  get text() {
    return this.states[this.index];
  }
  get dirty() {
    return this.text !== this.saved;
  }
  commit(text: string) {
    if (text === this.text) return;
    this.states.splice(++this.index);
    this.states.push(text);
  }
  undo() {
    if (this.index) this.index--;
  }
  redo() {
    if (this.index < this.states.length - 1) this.index++;
  }
}
