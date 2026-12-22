import type { Bounds, DrawingScene, DrawingFrame, DrawingObject, Point } from "@/features/document";

export type Item = DrawingFrame | DrawingObject;
export const moveItem = (item: Item, dx: number, dy: number): Item => {
  const [x, y, w, h] = item.bounds;
  const bounds: Bounds = [x + dx, y + dy, w, h];
  if ("kind" in item)
    return { ...item, bounds, points: item.points.map(([a, b]) => [a + dx, b + dy]) };
  return { ...item, bounds };
};
const put = <T extends Item>(items: T[], value: T) =>
  items.some((i) => i.id === value.id)
    ? items.map((i) => (i.id === value.id ? value : i))
    : [...items, value];
export const putItem = (scene: DrawingScene, item: Item): DrawingScene => {
  return "kind" in item
    ? { ...scene, objects: put(scene.objects, item) }
    : { ...scene, frames: put(scene.frames, item) };
};
export const removeItem = (scene: DrawingScene, id: string, linked: Set<string>) => {
  if (linked.has(id)) return scene;
  const objects = scene.objects.filter((item) => item.id !== id);
  return {
    ...scene,
    objects,
    frames: scene.frames.filter((item) => item.id !== id),
    assets: scene.assets.filter((asset) => objects.some((o) => o.target === asset.digest)),
  };
};
export const hit = (scene: DrawingScene, [a, b]: Point, pad: number) => {
  const inside = ({ bounds: [x, y, w, h] }: Item) =>
    a >= x - pad && a <= x + w + pad && b >= y - pad && b <= y + h + pad;
  return scene.objects.findLast(inside) ?? scene.frames.findLast(inside);
};
export const box = ([x, y]: Point, [a, b]: Point): Bounds => [
  Math.min(x, a),
  Math.min(y, b),
  Math.max(1, Math.abs(a - x)),
  Math.max(1, Math.abs(b - y)),
];

export class DrawingHistory {
  private undo: DrawingScene[] = [];
  private redo: DrawingScene[] = [];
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
