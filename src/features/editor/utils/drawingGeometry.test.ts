// @vitest-environment happy-dom
import { Bound } from "@blocksuite/affine/global/gfx";
import { Viewport } from "@blocksuite/affine/std/gfx";
import { expect, it } from "vitest";

import { emptyDrawing, type DrawingFrame } from "@/features/document";

import {
  changedCropBounds,
  DrawingHistory,
  brushPoints,
  withBounds,
  putItem,
  removedLinkedFrame,
  onlyNoteHeightChanged,
} from "./drawingGeometry";

it("uses BlockSuite viewport coordinates after fitting and panning", () => {
  const el = document.createElement("div");
  el.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 600);
  Object.defineProperty(el, "offsetWidth", { value: 1000 });
  const vp = new Viewport();
  vp.setShellElement(el);
  try {
    vp.setViewportByBound(new Bound(30, 10, 500, 300), [0, 0, 0, 0]);
    expect(vp.toModelCoord(500, 300)).toEqual([280, 160]);
    vp.setCenter(-400, 100);
    expect(vp.toModelCoord(500, 300)).toEqual([-400, 100]);
  } finally {
    vp.dispose();
  }
});
it("moves just one crop, protects links and retains isolated histories", () => {
  const first: DrawingFrame = {
    id: "a",
    title: "First",
    bounds: [0, 0, 400, 200],
    scale: 1,
    order: 0,
  };
  const before = putItem(putItem(emptyDrawing(), first), { ...first, id: "b" });
  const locked = putItem(before, { ...first, locked: true });
  expect(putItem(locked, { ...first, title: "Changed" })).toBe(locked);
  const after = putItem(before, { ...first, bounds: [10, 30, 400, 200] });
  expect(after.frames[1]).toBe(before.frames[1]);
  expect(after.frames[0].bounds).toEqual([10, 30, 400, 200]);
  expect(changedCropBounds(after, before)).toEqual([first]);
  expect(changedCropBounds(before, after)).toEqual([after.frames[0]]);
  expect(changedCropBounds(before, locked)).toBeUndefined();
  expect(changedCropBounds(before, putItem(after, { ...first, title: "New" }))).toBeUndefined();
  expect(
    changedCropBounds(before, { ...after, frames: after.frames.toReversed() }),
  ).toBeUndefined();
  const removed = { ...after, frames: [before.frames[1]] };
  expect(changedCropBounds(after, removed)).toBeUndefined();
  expect(removedLinkedFrame(after, removed, new Set(["a"]))).toBe(true);
  expect(removedLinkedFrame(after, removed, new Set())).toBe(false);
  const history = new DrawingHistory();
  history.record(before);
  expect(history.step(after, false)).toBe(before);
  expect(history.step(before, true)).toBe(after);
  expect(new DrawingHistory().canStep(false)).toBe(false);
});

it("keeps freehand paths, reversed connectors, and geometry in the saved coordinate system", async () => {
  const { newObject } = await import("./drawingTools");
  const scene = emptyDrawing();
  const stroke = withBounds(
    {
      ...newObject("highlighter", [1, 2], scene),
      pressures: [0.125, 0.75],
      bounds: [1, 2, 4, 4],
      points: [
        [1, 2],
        [5, 6],
      ],
    },
    [11, 5, 4, 4],
  );
  expect(brushPoints(stroke)).toEqual([
    [11, 5, 0.125],
    [15, 9, 0.75],
  ]);
  expect(stroke.points).toEqual([
    [11, 5],
    [15, 9],
  ]);
  const line = withBounds(
    {
      ...newObject("connector", [0, 0], scene),
      points: [
        [180, 100],
        [0, 0],
      ],
    },
    [-3, 0, 103, 70],
  );
  expect(line).toMatchObject({
    points: [
      [100, 70],
      [-3, 0],
    ],
    bounds: [-3, 0, 103, 70],
    end: "arrow",
  });
});

it("keeps prose additions across undo and discards stale redo", () => {
  const history = new DrawingHistory();
  const base = emptyDrawing();
  const first = putItem(base, {
    id: "first",
    bounds: [0, 0, 100, 100],
    order: 0,
    scale: 1,
    title: "First",
  });
  const second = putItem(first, { ...first.frames[0], id: "second" });
  history.record(base);
  history.record(first);
  history.step(second, false);
  const linked = putItem(first, { ...first.frames[0], id: "linked" });
  history.addFromProse(first, linked);
  expect(history.canStep(true)).toBe(false);
  expect(history.step(linked, false)?.frames.map((frame) => frame.id)).toEqual(["linked"]);
});

it("includes borders reaching into a cropped preview", async () => {
  const { paintsFrame } = await import("./drawingRenderer");
  const { newObject } = await import("./drawingTools");
  const object = newObject("shape", [101, 20], emptyDrawing());
  expect(paintsFrame({ ...object, width: 18 }, [0, 0, 100, 100])).toBe(true);
  expect(paintsFrame({ ...object, width: 1 }, [0, 0, 100, 100])).toBe(false);
});

it("keeps routed lines and labels near the crop without invalidating distant frames", async () => {
  const { paintsFrame } = await import("./drawingRenderer");
  const { newObject } = await import("./drawingTools");
  const connector = newObject("connector", [210, 0], emptyDrawing());
  for (const variant of ["elbow", "curve", "straight"]) {
    const line = { ...connector, variant };
    expect(paintsFrame(line, [290, 40, 20, 20])).toBe(true);
    expect(paintsFrame(line, [0, 0, 100, 100])).toBe(false);
    expect(paintsFrame({ ...line, end: "diamond" }, [400, 95, 10, 10])).toBe(true);
  }
});

it("retains unaffected previews but refreshes every overlapping crop when ink moves", async () => {
  const { samePreview } = await import("./drawingRenderer");
  const { newObject } = await import("./drawingTools");
  const scene = emptyDrawing();
  scene.frames = [0, 50, 400].map((x, i) => ({
    id: String(i),
    title: "Frame",
    bounds: [x, 0, 100, 100],
    scale: 1,
    order: i,
  }));
  const ink = newObject("shape", [60, 10], scene);
  const before = putItem(scene, ink);
  const after = putItem(before, { ...ink, bounds: [64, 10, 180, 100] });
  expect(scene.frames.map((f) => samePreview(before, after, f.id))).toEqual([false, false, true]);
  expect(samePreview(before, putItem(before, { ...scene.frames[0], title: "New name" }), "0")).toBe(
    true,
  );
  expect(
    samePreview(before, putItem(before, { ...scene.frames[0], bounds: [2, 0, 100, 100] }), "0"),
  ).toBe(false);
});

it("filters rebased undo states that exceed the decoded image budget", async () => {
  const { newObject } = await import("./drawingTools");
  const before = emptyDrawing();
  const asset = (digest: string, pixels: number) => ({
    digest,
    mime: "image/png",
    data: "",
    length: 10,
    pixels,
  });
  const image = { ...newObject("image", [0, 0], before), target: "new" };
  const after = { ...before, objects: [image], assets: [asset("new", 1)] };
  const history = new DrawingHistory();
  history.record(before);
  history.record({ ...before, assets: ["a", "b", "c", "d"].map((id) => asset(id, 4_000_000)) });
  history.addFromProse(before, after);
  expect(history.step(after, false)).toEqual(after);
  expect(history.canStep(false)).toBe(false);
});

it("invalidates previews when the crop background changes or rotated ink enters", async () => {
  const { newObject } = await import("./drawingTools");
  const { samePreview } = await import("./drawingRenderer");
  const scene = emptyDrawing();
  const frame: DrawingFrame = {
    id: "f",
    title: "Frame",
    bounds: [0, 0, 100, 100],
    order: 0,
    scale: 1,
  };
  scene.frames.push(frame);
  expect(samePreview(scene, putItem(scene, { ...frame, background: "#6f3232" }), "f")).toBe(false);
  const shape = newObject("shape", [110, 0], scene);
  shape.bounds = [110, 0, 10, 100];
  const before = putItem(scene, shape);
  expect(samePreview(scene, before, "f")).toBe(true);
  expect(samePreview(before, putItem(scene, { ...shape, rotation: 90 }), "f")).toBe(false);
});

it("coalesces automatic note height changes without hiding typing, resizing or movement", async () => {
  const { newObject } = await import("./drawingTools");
  const scene = emptyDrawing();
  const note = newObject("note", [0, 0], scene);
  const before = putItem(scene, note);
  const measured = withBounds(note, [0, 0, 300, 90]);
  expect(onlyNoteHeightChanged(before, putItem(before, measured))).toBe(true);
  expect(onlyNoteHeightChanged(before, putItem(before, { ...measured, text: "Updated" }))).toBe(
    false,
  );
  expect(onlyNoteHeightChanged(before, putItem(before, withBounds(note, [1, 0, 300, 90])))).toBe(
    false,
  );
  expect(onlyNoteHeightChanged(before, putItem(before, withBounds(note, [0, 0, 400, 90])))).toBe(
    false,
  );
});
