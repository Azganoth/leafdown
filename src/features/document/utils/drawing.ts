export type Bounds = [number, number, number, number];
export type Point = [number, number];
export type DrawingKind = "pen" | "highlighter" | "shape" | "connector" | "note" | "card" | "image";
export type Endpoint = "none" | "arrow" | "triangle" | "circle" | "diamond";
export interface DrawingBinding {
  id: string;
  position?: Point;
}

export interface DrawingLabel {
  color: string;
  family: string;
  size: number;
  weight: string;
  italic: boolean;
  align: "center" | "left" | "right";
  vertical?: "top" | "center" | "bottom";
  horizontal?: "center" | "left" | "right";
  distance?: number;
  bounds?: Bounds;
}

export interface DrawingRun {
  text: string;
  bold?: true;
  italic?: true;
  underline?: true;
  strike?: true;
  code?: true;
}

export interface DrawingBlock {
  kind:
    | "text"
    | "quote"
    | "h1"
    | "h2"
    | "h3"
    | "h4"
    | "h5"
    | "h6"
    | "bulleted"
    | "numbered"
    | "toggle"
    | "todo"
    | "code";
  depth: number;
  checked?: boolean;
  collapsed?: boolean;
  language?: string;
  runs: DrawingRun[];
}

export interface DrawingObject {
  note?: {
    radius: number;
    border: number;
    style: "solid" | "dashed" | "none";
    shadow: string;
    scale: number;
    collapsed?: boolean;
    height?: number;
  };
  rotation?: number;
  locked?: boolean;
  rough?: boolean;
  label?: DrawingLabel;
  blocks?: DrawingBlock[];
  from?: DrawingBinding;
  to?: DrawingBinding;
  id: string;
  kind: DrawingKind;
  bounds: Bounds;
  color: string;
  fill: string;
  width: number;
  style: "solid" | "dashed" | "none";
  text: string;
  variant: string;
  points: Point[];
  pressures?: number[];
  start: Endpoint;
  end: Endpoint;
  target: string;
}
export interface DrawingFrame {
  background?: string;
  locked?: boolean;
  id: string;
  bounds: Bounds;
  title: string;
  order: number;
  scale: number;
}
export interface DrawingAsset {
  pixels?: number;
  digest: string;
  mime: string;
  length: number;
  data: string;
}
export interface DrawingScene {
  format: "leafdown-drawing";
  owner: string;
  version: 1;
  id: string;
  frames: DrawingFrame[];
  objects: DrawingObject[];
  assets: DrawingAsset[];
}
export interface DrawingState {
  scene: DrawingScene | null;
  fingerprint: string | null;
  unavailable: boolean;
  dirty?: boolean;
  inkOnly?: boolean;
}

export interface DrawingChange {
  scene: DrawingScene;
  expected: string | null;
  markdown: string;
  changed: boolean;
  inkOnly: boolean;
}

export const drawingChange = (
  drawing: DrawingState | undefined,
  markdown?: string,
  overwriteText = false,
): DrawingChange | undefined =>
  drawing?.scene
    ? {
        scene: drawing.scene,
        expected: markdown ? drawing.fingerprint : null,
        markdown: markdown ?? "",
        changed: !markdown || !!drawing.dirty,
        inkOnly: !overwriteText && !!markdown && !!drawing.inkOnly,
      }
    : undefined;

export const drawingId = (scene?: DrawingScene): string => {
  const id = crypto.randomUUID();
  return scene && [...scene.frames, ...scene.objects].some((item) => item.id === id)
    ? drawingId(scene)
    : id;
};

export const emptyDrawing = (): DrawingScene => ({
  format: "leafdown-drawing",
  version: 1,
  owner: "",
  id: drawingId(),
  frames: [],
  objects: [],
  assets: [],
});

const valid = ([x, y, w, h]: Bounds) =>
  w > 0 && h > 0 && [x, y, w, h].every((v) => Math.abs(v) <= 1_000_000);
export const fitsDrawing = (scene: DrawingScene) => {
  return (
    scene.frames.length <= 128 &&
    scene.frames.every((f) => valid(f.bounds) && f.title.length <= 256) &&
    scene.objects.reduce(
      (n, o) =>
        n +
        1 +
        (o.kind === "note" ? Math.max(o.blocks?.length ?? 0, o.text.split("\n").length) : 0),
      0,
    ) <= 2000 &&
    scene.objects.reduce((n, o) => n + o.points.length, 0) <= 100_000 &&
    scene.objects.every(
      (o) =>
        valid(o.bounds) &&
        o.text.length <= 16000 &&
        (!o.blocks || (o.blocks.length <= 2000 && o.blocks.every((b) => b.depth <= 32))) &&
        (o.rotation === undefined || Number.isFinite(o.rotation)) &&
        (!o.label || (o.label.size > 0 && o.label.size <= 1000)) &&
        o.width > 0 &&
        o.width <= 64 &&
        (!o.pressures ||
          ((o.kind === "pen" || o.kind === "highlighter") &&
            o.pressures.length === o.points.length &&
            o.pressures.every((p) => p >= 0 && p <= 1))) &&
        o.points.every(([x, y]) => Math.max(Math.abs(x), Math.abs(y)) <= 1_000_000),
    ) &&
    scene.assets.reduce((n, a) => n + (a.pixels ?? 0), 0) <= 16_000_000 &&
    scene.assets.reduce((n, a) => n + a.length, 0) <= 4 * 1024 * 1024 &&
    new Blob([JSON.stringify(scene)]).size <= 8 * 1024 * 1024
  );
};
