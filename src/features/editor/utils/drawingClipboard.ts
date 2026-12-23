import {
  drawingId,
  type DrawingScene,
  type DrawingBinding,
  type Bounds,
} from "@/features/document";

import { withBounds } from "./drawingGeometry";

export const captureSelection = (scene: DrawingScene, ids: string[]) => {
  const selected = new Set(ids);
  const frames = scene.frames.filter((f) => selected.has(f.id));
  const objects = scene.objects.filter((o) => selected.has(o.id));
  if (!objects.length && !frames.length) return;
  const assets = scene.assets.filter((a) => objects.some((o) => o.target === a.digest));
  return {
    token: "leafdown-selection:" + crypto.randomUUID(),
    frames,
    objects,
    assets,
    sceneId: scene.id,
  };
};
export type DrawingClip = NonNullable<ReturnType<typeof captureSelection>>;

export const pasteSelection = (scene: DrawingScene, clip: DrawingClip, offset = 24) => {
  if (scene.id !== clip.sceneId) return;
  const ids = new Map([...clip.objects, ...clip.frames].map((item) => [item.id, drawingId(scene)]));
  const shift = ([x, y, w, h]: Bounds): Bounds => [x + offset, y + offset, w, h];
  const bind = (end?: DrawingBinding) => {
    const id = end && ids.get(end.id);
    return id ? { ...end, id } : undefined;
  };
  const objects = clip.objects.map((o) => ({
    ...withBounds(o, shift(o.bounds)),
    id: ids.get(o.id)!,
    from: bind(o.from),
    to: bind(o.to),
  }));
  const frames = clip.frames.map((f, i) => ({
    ...f,
    id: ids.get(f.id)!,
    bounds: shift(f.bounds),
    order: scene.frames.length + i,
  }));
  const assets = [
    ...scene.assets,
    ...clip.assets.filter((a) => !scene.assets.some((b) => b.digest === a.digest)),
  ];
  return {
    ids: [...ids.values()],
    scene: {
      ...scene,
      assets,
      frames: [...scene.frames, ...frames],
      objects: [...scene.objects, ...objects],
    },
  };
};

export const writeSelection = async (
  clip: DrawingClip,
  cut: boolean,
  unchanged: () => boolean,
  remove: () => void,
) => {
  await navigator.clipboard.writeText(clip.token);
  if (cut && unchanged()) remove();
};
