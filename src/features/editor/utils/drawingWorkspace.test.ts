// @vitest-environment happy-dom
import { Text } from "@blocksuite/affine/store";
import { expect, it, vi } from "vitest";

import { DrawingWorkspace } from "./drawingWorkspace";

it("isolates linked card metadata and reuses only stores belonging to the same drawing", () => {
  const drawing = new DrawingWorkspace();
  const other = new DrawingWorkspace();
  const changed = vi.fn();
  const closed = vi.fn();
  drawing.slots.docListUpdated.subscribe({ next: changed, complete: closed });
  try {
    const page = drawing.createDoc("canvas");
    const card = drawing.createDoc("local-card");
    const store = page.getStore();
    const initialize = vi.fn(() => store.addBlock("affine:page", { title: new Text("Canvas") }));
    store.load(initialize);
    store.load(initialize);
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(store.root?.flavour).toBe("affine:page");
    expect(page.getStore()).toBe(store);
    expect(page.getStore({ readonly: true })).not.toBe(store);
    expect(other.createDoc("canvas").getStore()).not.toBe(store);
    expect(() => drawing.createDoc(page.id)).toThrow("Duplicate drawing document");
    expect(drawing.getDoc(card.id)).toBe(card);
    changed.mockClear();
    drawing.meta.setDocMeta(card.id, { title: "Notes" });
    expect(card.meta?.title).toBe("Notes");
    expect(drawing.meta.docs.map(({ title }) => title)).toEqual(["Canvas", "Notes"]);
    expect(other.getDoc(card.id)).toBeNull();
    expect(changed).toHaveBeenCalledOnce();
    card.remove();
    expect(drawing.getDoc(card.id)).toBeNull();
    expect(card.spaceDoc.isDestroyed).toBe(true);
    expect(drawing.meta.getDocMeta(card.id)).toBeUndefined();
    expect(() => drawing.meta.setDocMeta(card.id, { title: "stale" })).toThrow(
      "Unknown drawing document",
    );
    expect(store.root?.flavour).toBe("affine:page");
  } finally {
    drawing.dispose();
    other.dispose();
  }
  expect(closed).toHaveBeenCalledOnce();
  expect(drawing.doc.isDestroyed).toBe(true);
  expect(drawing.docs.size).toBe(0);
});

it("clears document contents and releases a named store without removing the document", () => {
  const drawing = new DrawingWorkspace();
  try {
    const doc = drawing.createDoc();
    const store = doc.getStore({ id: "view" });
    store.load();
    store.addBlock("affine:page", { title: new Text("Title") });
    doc.clear();
    expect(store.root).toBeNull();
    doc.removeStore({ id: "view" });
    expect(doc.getStore({ id: "view" })).not.toBe(store);
    expect(drawing.getDoc(doc.id)).toBe(doc);
  } finally {
    drawing.dispose();
  }
});
