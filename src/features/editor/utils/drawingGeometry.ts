import { fitsDrawing } from "@/features/document";
import type { Point, Bounds, DrawingScene, DrawingFrame, DrawingObject } from "@/features/document";

import type { DrawingClip } from "./drawingClipboard";

export type Item = DrawingFrame | DrawingObject;
export const brushPoints = ({ points, pressures }: DrawingObject) =>
  points.map(([x, y], i): Point | [number, number, number] =>
    pressures ? [x, y, pressures[i]] : [x, y],
  );

export const withBounds = (item: DrawingObject, bounds: Bounds): DrawingObject => {
  const [x, y, w, h] = item.bounds;
  return {
    ...item,
    ...(item.label?.bounds && {
      label: {
        ...item.label,
        bounds: [
          item.label.bounds[0] + bounds[0] - x,
          item.label.bounds[1] + bounds[1] - y,
          item.label.bounds[2],
          item.label.bounds[3],
        ] as Bounds,
      },
    }),
    bounds,
    points: item.points.map(([a, b]) => [
      bounds[0] + ((a - x) * bounds[2]) / w,
      bounds[1] + ((b - y) * bounds[3]) / h,
    ]),
  };
};
export const changedCropBounds = (before: DrawingScene, after: DrawingScene) => {
  if (
    before.id !== after.id ||
    before.frames.length !== after.frames.length ||
    before.objects.length !== after.objects.length ||
    before.assets.length !== after.assets.length ||
    before.objects.some((object, i) => object !== after.objects[i]) ||
    before.assets.some((asset, i) => asset !== after.assets[i])
  )
    return;
  const changes: DrawingFrame[] = [];
  for (const [i, frame] of after.frames.entries()) {
    const prior = before.frames[i];
    if (frame === prior) continue;
    if (
      frame.id !== prior.id ||
      frame.title !== prior.title ||
      frame.scale !== prior.scale ||
      frame.order !== prior.order ||
      frame.locked !== prior.locked ||
      frame.background !== prior.background
    )
      return;
    changes.push(frame);
  }
  return changes.length ? changes : undefined;
};

export const removedLinkedFrame = (
  before: DrawingScene,
  after: DrawingScene,
  linked: Set<string>,
) =>
  before.frames.some((f) => linked.has(f.id) && !after.frames.some((frame) => frame.id === f.id));

const put = <T extends Item>(items: T[], value: T) =>
  items.some((i) => i.id === value.id)
    ? items.map((i) => (i.id === value.id ? value : i))
    : [...items, value];
export const putItem = (scene: DrawingScene, item: Item): DrawingScene => {
  const previous = [...scene.frames, ...scene.objects].find((i) => i.id === item.id);
  if (previous?.locked) return scene;
  return "kind" in item
    ? { ...scene, objects: put(scene.objects, item) }
    : { ...scene, frames: put(scene.frames, item) };
};

// Edgeless measures note content asynchronously after a text transaction.
export const onlyNoteHeightChanged = (before: DrawingScene, after: DrawingScene) =>
  before.frames.length === after.frames.length &&
  before.frames.every((frame, i) => frame === after.frames[i]) &&
  before.objects.length === after.objects.length &&
  before.objects.every((item, i) => {
    const next = after.objects[i];
    if (item === next) return true;
    if (
      item.kind !== "note" ||
      next.kind !== "note" ||
      item.note?.collapsed ||
      next.note?.collapsed
    )
      return false;
    const [x, y, w] = next.bounds;
    return JSON.stringify(item) === JSON.stringify({ ...next, bounds: [x, y, w, item.bounds[3]] });
  });

export class DrawingHistory {
  clip?: DrawingClip;
  remember(clip: DrawingClip) {
    this.clip = clip;
  }
  private undo: DrawingScene[] = [];
  private redo: DrawingScene[] = [];
  addFromProse(before: DrawingScene, after: DrawingScene) {
    const frames = after.frames.slice(before.frames.length);
    const objects = after.objects.slice(before.objects.length);
    this.redo = [];
    this.undo = this.undo
      .filter((scene) => scene.id === before.id)
      .map((scene) => ({
        ...scene,
        frames: [...scene.frames, ...frames],
        objects: [...scene.objects, ...objects],
        assets: [
          ...scene.assets,
          ...after.assets.filter(
            (a) =>
              objects.some((o) => o.target === a.digest) &&
              !scene.assets.some((b) => b.digest === a.digest),
          ),
        ],
      }))
      .filter(
        (scene) =>
          fitsDrawing(scene) &&
          (scene.assets.reduce((sum, asset) => sum + (asset.pixels ?? 4_000_000), 0) <=
            16_000_000 ||
            scene.assets.every((a) => after.assets.some((b) => b.digest === a.digest))),
      );
  }
  record(scene: DrawingScene) {
    this.undo.push(scene);
    if (this.undo.length > 64) this.undo.shift();
    this.redo = [];
  }
  step(scene: DrawingScene, forward: boolean) {
    const next = (forward ? this.redo : this.undo).pop();
    if (next) (forward ? this.undo : this.redo).push(scene);
    return next;
  }
  canStep(forward: boolean) {
    return (forward ? this.redo : this.undo).length > 0;
  }
}
