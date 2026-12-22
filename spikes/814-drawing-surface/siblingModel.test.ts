import assert from "node:assert/strict";
import test from "node:test";

import { fixture, read } from "./model.ts";
import { decodePair, encodePair, PairHistory } from "./siblingModel.ts";

void test("drawing changes preserve clean Markdown byte for byte and reopen both frames", () => {
  const source = read(fixture([]));
  const markdown = source.text.slice(0, source.text.indexOf("```leafdown-surface"));
  const original = { markdown, drawing: source.surface };
  const history = new PairHistory(original);
  const next = structuredClone(original);
  next.drawing.frames.detail.x += 70;
  history.commit(next);
  const saved = encodePair(history.pair);
  assert.equal(saved.markdown, markdown);
  assert.ok(!saved.markdown.includes('"elements"'));
  assert.deepEqual(decodePair(saved.markdown, saved.drawing), next);
  history.undo();
  assert.deepEqual(history.pair, original);
  assert.equal(history.dirty, false);
  history.redo();
  assert.deepEqual(history.pair, next);
  assert.equal(history.dirty, true);
});
void test("missing, corrupt and future companions fail without a replacement scene", () => {
  assert.throws(() => decodePair("prose", ""), SyntaxError);
  assert.throws(() => decodePair("prose", "{broken"), SyntaxError);
  const surface = read(fixture([])).surface;
  assert.throws(
    () => decodePair("prose", JSON.stringify({ ...surface, version: 99 })),
    /Unsupported/u,
  );
});

void test("sibling image bytes survive reopen and remote assets are rejected", () => {
  const drawing = read(fixture([])).surface;
  drawing.files = {
    image: {
      id: "image",
      dataURL: "data:image/png;base64,iVBORw0KGgo=",
      mimeType: "image/png",
      created: 1,
    },
  };
  const encoded = encodePair({ markdown: "# Media\n", drawing });
  assert.deepEqual(decodePair(encoded.markdown, encoded.drawing).drawing.files, drawing.files);
  drawing.files = { image: { dataURL: "https://example.com/image.png" } };
  assert.throws(() => decodePair("", JSON.stringify(drawing)), /Unsupported image asset/u);
});
