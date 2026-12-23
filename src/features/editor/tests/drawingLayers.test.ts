// @vitest-environment happy-dom

import {
  derive,
  getDerivedProps,
  LayerManager,
  type GfxPrimitiveElementModel,
} from "@blocksuite/block-std/gfx";
import type { Doc } from "@blocksuite/store";
import { expect, it, vi } from "vitest";

it("keeps ordered layer restoration linear and inserts after equal indices", () => {
  const layers = new LayerManager({ getBlocks: () => [] } as unknown as Doc, null, {
    watch: false,
  });
  let reads = 0;
  const add = (index: string, id = index) =>
    layers.add({
      index,
      id,
      get groups() {
        reads++;
        return [];
      },
    } as unknown as GfxPrimitiveElementModel);
  for (let n = 0; n < 1000; n++) add(String(n + 1000));
  expect(reads).toBeLessThan(20000);
  add("0999");
  add("1500", "second");
  add("1500a");
  expect(layers.blocks[0].id).toBe("0999");
  expect(layers.blocks.slice(501, 505).map((item) => item.id)).toEqual([
    "1500",
    "second",
    "1500a",
    "1501",
  ]);
  layers.dispose();
});

it("runs each distinct derived property callback once across repeated scene restores", () => {
  const first = vi.fn(() => ({ x: 1 }));
  const second = vi.fn(() => ({ y: 2 }));
  const context = { name: "points" } as ClassAccessorDecoratorContext;
  const initializers = [derive(first)(undefined, context), derive(second)(undefined, context)];
  class Stroke {
    surface = { _decoratorState: {} };
  }
  const create = () => {
    const stroke = new Stroke() as unknown as GfxPrimitiveElementModel;
    for (const decorator of initializers) decorator.init?.call(stroke, []);
    return stroke;
  };
  for (let n = 0; n < 1000; n++) create();
  expect(getDerivedProps("points", [], create())).toEqual({ x: 1, y: 2 });
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);
});
