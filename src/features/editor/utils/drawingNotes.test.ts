// @vitest-environment happy-dom
import { Text } from "@blocksuite/affine/store";
import { it, expect } from "vitest";

import { emptyDrawing, type DrawingBlock } from "@/features/document";

import { readNote, restoreNote } from "./drawingNotes";
import { newObject } from "./drawingTools";
import { DrawingWorkspace } from "./drawingWorkspace";

const workspaceForNote = () => {
  const workspace = new DrawingWorkspace();
  const doc = workspace.createDoc().getStore();
  doc.load();
  const page = doc.addBlock("affine:page", { title: new Text("") });
  const id = doc.addBlock("affine:note", {}, page);
  return { doc, id, model: doc.getModelById(id)!, workspace };
};

it("round-trips nested lists, marks, task state and multiline code through fresh BlockSuite documents", () => {
  const blocks: DrawingBlock[] = [
    { kind: "h2", depth: 0, collapsed: true, runs: [{ text: "Title" }] },
    {
      kind: "text",
      depth: 0,
      runs: [{ text: "plain " }, { text: "bold", bold: true }, { text: " code", code: true }],
    },
    { kind: "bulleted", depth: 0, collapsed: true, runs: [{ text: "parent" }] },
    {
      kind: "todo",
      depth: 1,
      checked: true,
      runs: [{ text: "child", italic: true, underline: true, strike: true }],
    },
    { kind: "toggle", depth: 2, collapsed: true, runs: [{ text: "nested" }] },
    { kind: "code", depth: 0, language: "javascript", runs: [{ text: "let x = 1;\nx++;" }] },
  ];
  const item = { ...newObject("note", [0, 0], emptyDrawing()), blocks };
  for (let i = 0; i < 2; i++) {
    const { doc, id, model, workspace } = workspaceForNote();
    try {
      restoreNote(doc, id, item);
      const saved = readNote(model);
      expect(saved.blocks).toEqual(blocks);
      expect(saved.text).toContain("  - [x] child");
      Object.assign(item, JSON.parse(JSON.stringify(saved)));
    } finally {
      workspace.dispose();
    }
  }
});

it("reads older text-only notes and refuses unknown rich text attributes", () => {
  const { doc, id, model, workspace } = workspaceForNote();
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
    workspace.dispose();
  }
});
