// @vitest-environment happy-dom
import {
  CodeBlockSchema,
  ListBlockSchema,
  NoteBlockSchema,
  ParagraphBlockSchema,
  RootBlockSchema,
} from "@blocksuite/affine-model";
import { DocCollection, Schema, Text } from "@blocksuite/store";
import { it, expect } from "vitest";

import { emptyDrawing, type DrawingBlock } from "@/features/document";

import { readNote, restoreNote } from "./drawingNotes";
import { newObject } from "./drawingTools";

const collectionForNote = () => {
  const schema = new Schema().register([
    RootBlockSchema,
    NoteBlockSchema,
    ParagraphBlockSchema,
    ListBlockSchema,
    CodeBlockSchema,
  ]);
  const collection = new DocCollection({ schema });
  collection.meta.initialize();
  const doc = collection.createDoc();
  doc.load();
  const page = doc.addBlock("affine:page", { title: new Text("") });
  const id = doc.addBlock("affine:note", {}, page);
  return { doc, id, model: doc.getBlock(id)!.model, collection };
};

it("round-trips nested lists, marks, task state and multiline code through fresh BlockSuite documents", () => {
  const blocks: DrawingBlock[] = [
    { kind: "h2", depth: 0, runs: [{ text: "Title" }] },
    {
      kind: "text",
      depth: 0,
      runs: [{ text: "plain " }, { text: "bold", bold: true }, { text: " code", code: true }],
    },
    { kind: "bulleted", depth: 0, runs: [{ text: "parent" }] },
    {
      kind: "todo",
      depth: 1,
      checked: true,
      runs: [{ text: "child", italic: true, underline: true, strike: true }],
    },
    { kind: "code", depth: 0, language: "javascript", runs: [{ text: "let x = 1;\nx++;" }] },
  ];
  const item = { ...newObject("note", [0, 0], emptyDrawing()), blocks };
  for (let i = 0; i < 2; i++) {
    const { doc, id, model, collection } = collectionForNote();
    try {
      restoreNote(doc, id, item);
      const saved = readNote(model);
      expect(saved.blocks).toEqual(blocks);
      expect(saved.text).toContain("  - [x] child");
      Object.assign(item, JSON.parse(JSON.stringify(saved)));
    } finally {
      collection.dispose();
    }
  }
});

it("reads older text-only notes and refuses unknown rich text attributes", () => {
  const { doc, id, model, collection } = collectionForNote();
  try {
    restoreNote(doc, id, {
      ...newObject("note", [0, 0], emptyDrawing()),
      text: "# Title\n> Quote\n- [x] Done\n1. First\n- Second\n`code`",
    });
    expect(readNote(model).blocks.map((b) => b.kind)).toEqual([
      "h1",
      "quote",
      "todo",
      "numbered",
      "bulleted",
      "code",
    ]);
    doc.addBlock(
      "affine:paragraph",
      { text: new Text([{ insert: "example", attributes: { link: "file:///test" } }]) },
      id,
    );
    expect(() => readNote(model)).toThrow("Unsupported note formatting");
  } finally {
    collection.dispose();
  }
});
