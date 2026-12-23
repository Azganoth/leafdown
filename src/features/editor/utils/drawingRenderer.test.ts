// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";

import { emptyDrawing, type DrawingBlock } from "@/features/document";

import { drawObject } from "./drawingRenderer";
import { newObject } from "./drawingTools";

it("continues sibling numbering across nested lists and restarts it after a break", () => {
  const numbered = (depth: number): DrawingBlock => ({
    kind: "numbered",
    depth,
    runs: [{ text: "item" }],
  });
  const note = newObject("note", [0, 0], emptyDrawing());
  note.bounds = [0, 0, 300, 500];
  note.text = "list";
  note.blocks = [
    numbered(0),
    numbered(1),
    numbered(2),
    numbered(2),
    numbered(1),
    { ...numbered(0), collapsed: true },
    numbered(1),
    numbered(0),
    numbered(1),
    { kind: "text", depth: 0, runs: [{ text: "break" }] },
    numbered(0),
  ];
  const fillText = vi.fn<CanvasRenderingContext2D["fillText"]>();
  const ctx = {
    fillText,
    measureText: (text: string) => ({ width: text.length * 8 }),
    save: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    restore: vi.fn(),
    roundRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  drawObject(ctx, note);
  expect(
    fillText.mock.calls.filter(([text]) => text.endsWith(".")).map(([text, x]) => [text, x]),
  ).toEqual([
    ["1.", 12],
    ["a.", 30],
    ["I.", 48],
    ["II.", 48],
    ["b.", 30],
    ["2.", 12],
    ["3.", 12],
    ["a.", 30],
    ["1.", 12],
  ]);
});
