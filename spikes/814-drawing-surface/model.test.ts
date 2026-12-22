import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import type { Surface } from "./model.ts";
import {
  fixture,
  History,
  LIMITS,
  read,
  reference,
  references,
  removeReference,
  retainUnchangedElements,
  write,
} from "./model.ts";

const element = { id: "shared", type: "rectangle", x: 250, y: 140, width: 80, height: 60 };
const source = fixture([element]);

void test("editor restore normalization does not rewrite an unchanged element", () => {
  const original = { ...element, boundElements: null, version: 1 };
  const restored = { ...original, boundElements: [], version: 2 };
  assert.equal(retainUnchangedElements([restored], [original])[0], original);
  const changed = { ...restored, x: restored.x + 1 };
  assert.equal(retainUnchangedElements([changed], [original])[0], changed);
});

void test("no-op preserves every byte, including CRLF, payload whitespace and unknown fields", () => {
  const text = source
    .replace('"version":1', '"futureMetadata":true, "version":1')
    .replaceAll("\n", "\r\n");
  assert.equal(write(read(text), read(text).surface), text);
});

void test("shared drawing and independent frame edits preserve prose and reference spelling", () => {
  const document = read(source);
  const surface = structuredClone(document.surface);
  surface.elements[0].x += 10;
  surface.frames.detail.width += 40;
  const next = read(write(document, surface));
  assert.equal(next.text.slice(0, next.range.start), source.slice(0, document.range.start));
  assert.equal(next.text.slice(next.range.end), source.slice(document.range.end));
  assert.deepEqual(next.surface.frames.overview, document.surface.frames.overview);
  assert.deepEqual(references(next.text), references(source));
  assert.equal(next.surface.elements.length, 1);
});

void test("remove either reference, undo, redo, and restore saved state without losing strokes", () => {
  const history = new History(source);
  history.commit(removeReference(source, 0));
  assert.equal(references(history.text).length, 1);
  assert.deepEqual(read(history.text).surface, read(source).surface);
  assert.equal(history.dirty, true);
  history.undo();
  assert.equal(history.text, source);
  assert.equal(history.dirty, false);
  history.redo();
  assert.equal(references(history.text).length, 1);
});

void test("duplicate references alias the same geometry", () => {
  const document = read(reference("overview") + "\n\n" + source);
  assert.equal(references(document.text).filter((ref) => ref.id === "overview").length, 2);
  assert.equal(Object.keys(document.surface.frames).length, 2);
});

void test("save and reopen actual UTF-8 file retains two frames and unrelated prose", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "leafdown-814-"));
  try {
    const document = read(source);
    const surface = structuredClone(document.surface);
    surface.frames.detail.x += 70;
    const saved = write(document, surface);
    await writeFile(path.join(dir, "drawing.md"), saved, "utf8");
    const reopened = read(await readFile(path.join(dir, "drawing.md"), "utf8"));
    assert.deepEqual(reopened.surface, surface);
    assert.equal(reopened.text, saved);
    assert.equal(references(reopened.text).length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

void test("fenced examples do not claim a drawing payload", () => {
  const example = "````markdown\n```leafdown-surface\nnot a payload\n```\n````\n\n";
  assert.equal(read(example + source).surface.version, 1);
  assert.throws(() => read(source + source), /Duplicate/u);
  assert.throws(() => read(source.slice(0, -4)), /Unclosed/u);
});

void test("reject missing, corrupt, future, oversized and active data without rewriting the source", () => {
  assert.throws(() => read("ordinary prose"), /Missing/u);
  assert.throws(() => read(source.replace('"version":1', '"version":2')), /Unsupported/u);
  assert.throws(() => read(source.replace('"version":1', "broken")), SyntaxError);
  assert.throws(() => read("x".repeat(LIMITS.file + 1)), /size limit/u);
  for (const mutate of [
    (surface: Surface) => {
      surface.elements[0].link = "https://example.com";
    },
    (surface: Surface) => {
      surface.frames.detail.width = -1;
    },
    (surface: Surface) => {
      surface.elements.push(surface.elements[0]);
    },
    (surface: Surface) => {
      surface.files.image = { dataURL: "data:image/svg+xml,unsafe" };
    },
  ]) {
    const document = read(source);
    mutate(document.surface);
    assert.throws(() => write(read(source), document.surface));
    assert.equal(read(source).text, source);
  }
});
