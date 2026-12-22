// @vitest-environment happy-dom
import { Viewport } from "@blocksuite/block-std/gfx";
import { Bound } from "@blocksuite/global/utils";
import { expect, it } from "vitest";

import { emptyDrawing, type DrawingFrame } from "@/features/document";

import { DrawingHistory, moveItem, putItem, removeItem } from "./drawingGeometry";

it("uses BlockSuite viewport coordinates after fitting and panning", () => {
  const el = document.createElement("div");
  el.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 600);
  Object.defineProperty(el, "offsetWidth", { value: 1000 });
  const vp = new Viewport();
  vp.setViewportElement(el);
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
  const after = putItem(before, moveItem(first, 10, 30));
  expect(after.frames[1]).toBe(before.frames[1]);
  expect(after.frames[0].bounds).toEqual([10, 30, 400, 200]);
  expect(removeItem(after, "a", new Set(["a"]))).toBe(after);
  expect(removeItem(after, "a", new Set()).frames).toEqual([before.frames[1]]);
  const history = new DrawingHistory();
  history.record(before);
  expect(history.step(after, false)).toBe(before);
  expect(history.step(before, true)).toBe(after);
  expect(new DrawingHistory().canStep(false)).toBe(false);
});

it("keeps freehand paths, reversed connectors, and geometry in the saved coordinate system", async () => {
  const { newObject, extendObject } = await import("./drawingTools");
  const scene = emptyDrawing();
  const stroke = extendObject(
    { ...newObject("highlighter", [1, 2], scene), bounds: [1, 2, 1, 1] },
    [1, 2],
    [5, 6],
  );
  expect(stroke.points).toEqual([
    [1, 2],
    [5, 6],
  ]);
  expect(moveItem(stroke, 10, 3)).toMatchObject({
    points: [
      [11, 5],
      [15, 9],
    ],
  });
  const line = extendObject(newObject("connector", [100, 70], scene), [100, 70], [-3, 0]);
  expect(line).toMatchObject({
    points: [
      [100, 70],
      [-3, 0],
    ],
    bounds: [-3, 0, 103, 70],
    end: "arrow",
  });
});

it("selects ink and routed lines by their visible paths inside an overlapping crop", async () => {
  const { hit } = await import("./drawingHit");
  const { newObject } = await import("./drawingTools");
  const scene = putItem(emptyDrawing(), {
    id: "f",
    title: "Frame",
    order: 0,
    scale: 1,
    bounds: [0, 0, 200, 200],
  });
  const connector = newObject("connector", [0, 0], scene);
  for (const variant of ["elbow", "straight", "curve"]) {
    const drawing = putItem(scene, { ...connector, variant });
    expect(hit(drawing, [90, 50], 3)?.id).toBe(connector.id);
    expect(hit(drawing, [5, 85], 3)?.id).toBe("f");
  }
  const ink = putItem(scene, { ...connector, kind: "pen", variant: "" });
  expect(hit(ink, [5, 85], 3)?.id).toBe("f");
});
