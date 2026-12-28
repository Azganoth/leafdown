// @vitest-environment happy-dom
import { FrameBlockModel } from "@blocksuite/affine/model";
import { ToolbarContext, ToolbarRegistryIdentifier } from "@blocksuite/affine/shared/services";
import { InteractivityIdentifier } from "@blocksuite/affine/std/gfx";
import {
  QuickToolIdentifier,
  SeniorToolIdentifier,
} from "@blocksuite/affine/widgets/edgeless-toolbar";
import { expect, it } from "vitest";

import { emptyDrawing, type DrawingLabel, type DrawingObject } from "@/features/document";

import { newObject } from "../utils/drawingTools";
import { EdgelessScene } from "../utils/edgelessScene";

const LABEL: DrawingLabel = {
  color: "#d35059",
  family: "Kalam",
  size: 18,
  weight: "700",
  italic: true,
  align: "left",
  horizontal: "left",
  vertical: "top",
};

it("round-trips drawing layers, notes and linked cards through a fresh BlockSuite store", async () => {
  const scene = emptyDrawing();
  scene.frames.push({
    id: "frame",
    title: "First",
    bounds: [10, 20, 400, 180],
    scale: 1,
    order: 0,
    background: "#512c82",
    locked: true,
  });
  const shape: DrawingObject = {
    ...newObject("shape", [15, 40], scene),
    label: LABEL,
    text: "Hello",
    rough: true,
    variant: "rounded",
    style: "dashed",
    rotation: 15,
    locked: true,
  };
  const card = { ...newObject("card", [220, 240], scene), text: "Page", target: "local.md" };
  const note = { ...newObject("note", [220, 10], scene), text: "Notes" };
  const marker: DrawingObject = {
    ...newObject("highlighter", [5, 5], scene),
    points: [
      [5, 5],
      [35, 60],
      [80, 95],
    ],
    pressures: [0.25, 0.5, 0.75],
  };
  scene.objects.push(shape, card, note, marker);
  const runtime = new EdgelessScene((id) => id);
  try {
    await runtime.restore(scene, new AbortController().signal);
    const restored = runtime.read(scene);
    expect(restored.frames).toEqual(scene.frames);
    expect(restored.objects.map((o) => o.id)).toEqual(scene.objects.map((o) => o.id));
    expect(restored.objects[0]).toEqual(shape);
    expect(restored.objects[1]).toEqual(card);
    expect(restored.objects[2]).toMatchObject({
      text: note.text,
      blocks: [{ kind: "text", runs: [{ text: "Notes" }] }],
    });
    expect(restored.objects[3]).toMatchObject({
      kind: "highlighter",
      color: marker.color,
      points: marker.points,
      pressures: marker.pressures,
    });
    const unchanged = runtime.read(restored);
    expect(unchanged.frames[0]).toBe(restored.frames[0]);
    expect(unchanged.objects[0]).toBe(restored.objects[0]);
  } finally {
    runtime.dispose();
  }
  expect(runtime.collection.doc.isDestroyed).toBe(true);
});

it("keeps highlighter identity and crop layering when Alt-dragging a selection", async () => {
  const scene = emptyDrawing();
  scene.frames.push({
    id: "frame",
    title: "Crop",
    bounds: [0, 0, 100, 100],
    scale: 1,
    order: 0,
  });
  for (const kind of ["highlighter", "pen"] as const) {
    scene.objects.push({
      ...newObject(kind, [5, 5], scene),
      points: [
        [5, 5],
        [20, 25],
        [30, 40],
      ],
    });
  }
  const runtime = new EdgelessScene((id) => id);
  try {
    await runtime.restore(scene, new AbortController().signal);
    const interactivity = runtime.std.get(InteractivityIdentifier);
    const surface = document.createElement("affine-surface");
    surface.store = runtime.doc;
    surface.std = runtime.std;
    surface.dataset.blockId = runtime.surface.id;
    runtime.std.view.setBlock(surface);
    runtime.gfx.layer.mounted();
    interactivity.interactExtensions.get("alt-clone")!.mounted();
    const clone = await interactivity.requestElementClone({ elements: runtime.gfx.gfxElements });
    expect(clone?.elements).toHaveLength(3);
    const copied = runtime.read(scene);
    expect(copied.objects.map((object) => object.kind)).toEqual([
      "highlighter",
      "pen",
      "highlighter",
      "pen",
    ]);
    expect(copied.frames).toHaveLength(2);
    const sorted = runtime.gfx.gfxElements.toSorted(runtime.gfx.layer.compare);
    expect(sorted.slice(0, 2).every((element) => element instanceof FrameBlockModel)).toBe(true);
    const [frame, , first, second, , last] = sorted;
    const layers = runtime.gfx.layer;
    expect(layers.getReorderedIndex(frame, "front")).toBe(frame.index);
    expect(layers.getReorderedIndex(first, "backward")).toBe(first.index);
    for (const index of [
      layers.getReorderedIndex(second, "backward"),
      layers.getReorderedIndex(last, "back"),
    ]) {
      expect(sorted[1].index < index && index < first.index).toBe(true);
    }
  } finally {
    runtime.gfx.layer.unmounted();
    runtime.dispose();
  }
});

it("keeps native connector endpoints attached to the drawing’s stable shape IDs", async () => {
  const scene = emptyDrawing();
  const shape = newObject("shape", [10, 20], scene);
  const connector: DrawingObject = {
    ...newObject("connector", [190, 70], scene),
    points: [
      [190, 70],
      [310, 115],
    ],
    from: { id: shape.id, position: [1, 0.5] },
    variant: "straight",
  };
  scene.objects.push(connector, shape);
  const runtime = new EdgelessScene((id) => id);
  try {
    await runtime.restore(scene, new AbortController().signal);
    expect(runtime.id(runtime.native(shape.id))).toBe(shape.id);
    const moved = runtime.reflowConnections(scene, { ...shape, bounds: [25, 55, 120, 90] });
    expect(moved.objects[0].points).toEqual([
      [145, 100],
      [310, 115],
    ]);
    expect(runtime.read(moved).objects.find((o) => o.id === connector.id)?.from).toEqual(
      connector.from,
    );
  } finally {
    runtime.dispose();
  }
});

it("refuses missing or unknown image assets", async () => {
  const runtime = new EdgelessScene((id) => id);
  const scene = emptyDrawing();
  const image = { ...newObject("image", [0, 0], scene), target: "missing" };
  scene.objects.push(image);
  try {
    await expect(runtime.restore(scene, new AbortController().signal)).rejects.toThrow(
      "Missing asset",
    );
    runtime.addImage(image, "unknown", "a1");
    expect(() => runtime.read(scene)).toThrow("Unvalidated image");
  } finally {
    runtime.dispose();
  }
});

it("keeps one copy of a referenced image and drops it after the last object is removed", async () => {
  const scene = emptyDrawing();
  const asset = {
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    digest: "sample",
    mime: "image/png",
    length: 68,
  };
  scene.assets.push(asset);
  const left = { ...newObject("image", [30, 5], scene), target: asset.digest };
  const right = { ...newObject("image", [245, 5], scene), target: asset.digest };
  scene.objects.push(left, right);
  const runtime = new EdgelessScene((id) => id);
  try {
    await runtime.restore(scene, new AbortController().signal);
    const restored = runtime.read(scene);
    expect(restored.objects).toEqual([left, right]);
    expect(restored.assets).toEqual([asset]);
    runtime.gfx.deleteElement(runtime.native(left.id));
    expect(runtime.read(scene).assets).toEqual([asset]);
    runtime.gfx.deleteElement(runtime.native(right.id));
    expect(runtime.read(scene).assets).toEqual([]);
  } finally {
    runtime.dispose();
  }
});

it("sends single-frame insert, delete and clipboard requests to Leafdown without mutating the canvas", async () => {
  const runtime = new EdgelessScene((key) => key);
  try {
    const scene = emptyDrawing();
    scene.frames.push({
      id: "frame",
      title: "Crop",
      bounds: [10, 10, 400, 300],
      scale: 1,
      order: 0,
    });
    await runtime.restore(scene, new AbortController().signal);
    const frame = runtime.doc.getModelById("frame");
    if (!(frame instanceof FrameBlockModel)) throw new Error("Missing crop");
    const ctx = new ToolbarContext(runtime.std);
    const registry = runtime.std.get(ToolbarRegistryIdentifier);
    ctx.flavour$.value = "affine:surface:frame";
    ctx.elementsMap$.value = new Map([[ctx.flavour$.value, [frame]]]);
    runtime.gfx.selection.set({ elements: [frame.id] });
    const frameActions = registry.getModuleBy("affine:surface:frame")!.actions;
    const common = registry.getModuleBy("affine:surface:*")!.actions;
    const clipboard = common.find((action) => action.id === "a.clipboard");
    if (!clipboard || !("actions" in clipboard)) throw new Error("Missing clipboard actions");
    const events: [string, unknown][] = [];
    for (const name of [
      "leafdown-insert",
      "leafdown-copy",
      "leafdown-duplicate",
      "leafdown-delete-frame",
    ]) {
      runtime.std.host.addEventListener(name, (event) =>
        events.push([event.type, (event as CustomEvent).detail]),
      );
    }
    const actions = [...frameActions, ...common, ...clipboard.actions];
    for (const id of ["a.insert-into-page", "copy", "duplicate", "e.delete"]) {
      const action = actions.find((item) => item.id === id);
      if (!action || !("run" in action) || !action.run) throw new Error("Missing action " + id);
      action.run(ctx);
    }
    expect(events).toEqual([
      ["leafdown-insert", frame.id],
      ["leafdown-copy", null],
      ["leafdown-duplicate", null],
      ["leafdown-delete-frame", frame.id],
    ]);
    expect(runtime.read(scene).frames).toEqual(scene.frames);
    expect(runtime.doc.getAllModels().map((m) => m.flavour)).toEqual([
      "affine:page",
      "affine:surface",
      "affine:frame",
    ]);
    const reorder = common.find((item) => item.id === "Z.b.reordering");
    if (!reorder || !("actions" in reorder)) throw new Error("Missing reorder actions");
    expect(reorder.actions).toHaveLength(4);
    for (const action of reorder.actions) {
      expect(typeof action.when === "function" ? action.when(ctx) : action.when).toBe(false);
    }
    const connect = common.find((item) => item.id === "a.draw-connector");
    expect(typeof connect?.when === "function" && connect.when(ctx)).toBe(false);
    expect(clipboard.actions.map((a) => a.id)).toEqual(["copy", "duplicate"]);
    expect(actions.map((a) => a.id)).not.toContain("b.ungroup");
    expect(actions.map((a) => a.id)).not.toContain("c.add-group");
    expect(actions.map((a) => a.id)).not.toContain("d.conversions");
  } finally {
    runtime.dispose();
  }
});

it("keeps only supported drawing tools and persistent card, image and note properties", () => {
  const runtime = new EdgelessScene((key) => key);
  try {
    const { provider } = runtime.std;
    const { interactExtensions } = runtime.std.get(InteractivityIdentifier);
    expect(interactExtensions.has("dbl-click-add-edgeless-text")).toBe(false);
    expect([...provider.getAll(SeniorToolIdentifier).keys()]).toEqual([
      "note",
      "pen",
      "shape",
      "image",
    ]);
    expect(provider.getAll(QuickToolIdentifier).has("link")).toBe(true);
    const registry = runtime.std.get(ToolbarRegistryIdentifier);
    const actions = (type: string) =>
      registry.getModuleBy("affine:surface:" + type)?.actions.map((action) => action.id);
    expect(actions("embed-linked-doc")).toEqual(["e.scale"]);
    expect(actions("image")).toEqual(["a.download"]);
    expect(actions("note")).toEqual(["d.style", "f.auto-height", "g.scale"]);
  } finally {
    runtime.dispose();
  }
});
