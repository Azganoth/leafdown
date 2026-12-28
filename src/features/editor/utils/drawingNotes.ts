import {
  CodeBlockModel,
  ListBlockModel,
  ParagraphBlockModel,
  type ParagraphType,
} from "@blocksuite/affine/model";
import { Text, type BlockModel, type Store } from "@blocksuite/affine/store";

import type { DrawingBlock, DrawingObject, DrawingRun } from "@/features/document";

export const restoreNote = (doc: Store, id: string, { text: markdown, blocks }: DrawingObject) => {
  if (blocks?.length) {
    const parents = [id];
    for (const { depth, kind, runs, checked, language, collapsed } of blocks) {
      const text = new Text(
        runs.map(({ text: insert, ...attributes }) => ({ insert, attributes })),
      );
      const parent = parents[depth];
      if (!parent) throw new Error("Invalid note depth");
      parents.length = depth + 1;
      parents.push(
        kind === "code"
          ? doc.addBlock("affine:code", { text, language: language ?? "plain text" }, parent)
          : kind === "todo" || kind === "bulleted" || kind === "numbered" || kind === "toggle"
            ? doc.addBlock(
                "affine:list",
                { type: kind, checked: !!checked, text, collapsed: !!collapsed },
                parent,
              )
            : doc.addBlock(
                "affine:paragraph",
                { type: kind, text, collapsed: !!collapsed },
                parent,
              ),
      );
    }
    return;
  }
  for (const line of markdown.split("\n")) {
    const heading = /^(#{1,6}) /u.exec(line);
    const task = /^- \[([ x])\] /u.exec(line);
    if (task || line.startsWith("- ") || /^\d+\. /u.test(line)) {
      doc.addBlock(
        "affine:list",
        {
          type: task ? "todo" : line.startsWith("- ") ? "bulleted" : "numbered",
          checked: task?.[1] === "x",
          text: new Text(line.replace(/^(?:- (?:\[[ x]\] )?|\d+\. )/u, "")),
        },
        id,
      );
    } else if (line.startsWith("\x60") && line.endsWith("\x60") && line.length > 1) {
      doc.addBlock("affine:code", { text: new Text(line.slice(1, -1)) }, id);
    } else {
      const type = heading
        ? (("h" + heading[1].length) as ParagraphType)
        : line.startsWith("> ")
          ? "quote"
          : "text";
      doc.addBlock(
        "affine:paragraph",
        { type, text: new Text(line.replace(/^(?:#{1,6} |> )/u, "")) },
        id,
      );
    }
  }
};

const marks = ["bold", "italic", "underline", "strike", "code"] as const;

const runsFor = (child: BlockModel) => {
  const runs: DrawingRun[] = [];
  for (const { insert, attributes } of child.text?.toDelta() ?? []) {
    if (!insert) continue;
    if (
      typeof insert !== "string" ||
      (attributes &&
        Object.keys(attributes).some((k) => attributes[k] && !marks.some((m) => m === k)))
    )
      throw new Error("Unsupported note formatting");
    const run: DrawingRun = { text: insert };
    for (const key of marks) if (attributes?.[key]) run[key] = true;
    runs.push(run);
  }
  return runs;
};

export const readNote = (model: BlockModel) => {
  const blocks: DrawingBlock[] = [];
  const visit = (parent: BlockModel, depth: number) => {
    for (const child of parent.children) {
      const runs = runsFor(child);
      if (child instanceof ParagraphBlockModel) {
        const { type, collapsed } = child.props;
        if (!/^(text|quote|h[1-6])$/u.test(type)) throw new Error("Unsupported paragraph");
        blocks.push({ depth, kind: type, runs, ...(collapsed && { collapsed: true }) });
      } else if (child instanceof ListBlockModel) {
        const { type, collapsed, checked } = child.props;
        blocks.push({
          depth,
          kind: type,
          ...(collapsed && { collapsed: true }),
          runs,
          ...(type === "todo" && { checked }),
        });
      } else if (child instanceof CodeBlockModel) {
        const { language } = child.props;
        blocks.push({
          depth,
          kind: "code",
          runs,
          ...(language && language !== "plain text" && { language }),
        });
      } else throw new Error("Unsupported note block");
      visit(child, depth + 1);
    }
  };
  visit(model, 0);
  const text = blocks
    .map(({ kind, depth, checked, runs }) => {
      const value = runs.map((r) => r.text).join("");
      const prefix =
        kind === "todo"
          ? checked
            ? "- [x] "
            : "- [ ] "
          : kind === "bulleted"
            ? "- "
            : kind === "numbered"
              ? "1. "
              : kind === "quote"
                ? "> "
                : kind.startsWith("h")
                  ? "#".repeat(Number(kind[1])) + " "
                  : "";
      return (
        "  ".repeat(depth) +
        prefix +
        (kind === "code"
          ? value
              .split("\n")
              .map((line) => "\x60" + line + "\x60")
              .join("\n")
          : value)
      );
    })
    .join("\n");
  return { text, blocks };
};
