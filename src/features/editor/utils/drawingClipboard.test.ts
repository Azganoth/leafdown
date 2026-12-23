// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";

import { emptyDrawing } from "@/features/document";

import { captureSelection, pasteSelection, writeSelection } from "./drawingClipboard";
import { DrawingHistory } from "./drawingGeometry";
import { newObject } from "./drawingTools";

afterEach(() => vi.unstubAllGlobals());

it("cuts only after a successful write with the selection still unchanged", async () => {
  const scene = emptyDrawing();
  scene.objects.push(newObject("shape", [1, 2], scene));
  const clip = captureSelection(scene, [scene.objects[0].id])!;
  const write = Promise.withResolvers<void>();
  const writeText = vi.fn().mockReturnValue(write.promise);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const remove = vi.fn();
  let selected = true;
  const cut = () => writeSelection(clip, true, () => selected, remove);
  const pending = cut();
  expect(writeText).toHaveBeenCalledWith(clip.token);
  expect(remove).not.toHaveBeenCalled();
  selected = false;
  write.resolve();
  await pending;
  selected = true;
  writeText.mockRejectedValueOnce(new Error("denied"));
  await expect(cut()).rejects.toThrow("denied");
  await writeSelection(clip, false, () => true, remove);
  expect(remove).not.toHaveBeenCalled();
  await cut();
  expect(remove).toHaveBeenCalledOnce();
});

it("remaps internal bindings on paste, detaches external ones and keeps the clipboard per tab", () => {
  const scene = emptyDrawing();
  const shape = newObject("shape", [1, 2], scene);
  const other = newObject("shape", [300, 2], scene);
  const edge = newObject("connector", [1, 2], scene);
  edge.from = { id: shape.id, position: [1, 0.5] };
  edge.to = { id: other.id };
  scene.objects.push(shape, edge, other);
  const history = new DrawingHistory();
  history.remember(captureSelection(scene, [shape.id, edge.id])!);
  expect(new DrawingHistory().clip).toBeUndefined();
  expect(pasteSelection(emptyDrawing(), history.clip!)).toBeUndefined();
  const copy = pasteSelection(scene, history.clip!)!;
  const [pasted, line] = copy.scene.objects.slice(-2);
  expect(pasted.id).not.toBe(shape.id);
  expect(line.from).toEqual({ id: pasted.id, position: [1, 0.5] });
  expect(line.to).toBeUndefined();
  expect(line.points[0]).toEqual([25, 26]);
  expect(edge.points[0]).toEqual([1, 2]);
});
