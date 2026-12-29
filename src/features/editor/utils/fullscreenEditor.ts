import { baseKeymap } from "@milkdown/kit/prose/commands";
import { history, undo, redo } from "@milkdown/kit/prose/history";
import { keymap } from "@milkdown/kit/prose/keymap";
import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { EditorState, Plugin } from "@milkdown/kit/prose/state";
import { tableEditing } from "@milkdown/kit/prose/tables";
import { StepMap } from "@milkdown/kit/prose/transform";
import { EditorView, type NodeViewConstructor } from "@milkdown/kit/prose/view";

import { leafdownCodeHighlightPluginKey } from "../plugins/codeHighlight";
import { areCodeLineNumbersEnabled, createCodeLineNumbersPlugin } from "../plugins/codeLineNumbers";
import { SOURCE_PROJECTION_ENTRY_SUPPRESSION_META } from "../plugins/sourceProjection";
import { leafdownTableColumnsPluginKey } from "../plugins/tableColumns";
import { leafdownTableControlsPluginKey } from "../plugins/tableControls";
import { leafdownTableKeyboardPluginKey } from "../plugins/tableKeyboard";
import { leafdownTableShapeGuardPluginKey } from "../plugins/tableShape";
import { LeafdownTableNodeView } from "../plugins/tableView";

export interface FullscreenBlock {
  kind: "block";
  node: ProseMirrorNode;
  position: number;
}

export const mountFullscreenEditor = (
  host: HTMLElement,
  outer: EditorView,
  { node, position }: FullscreenBlock,
  changed: (state: EditorState) => void,
) => {
  const { state } = outer;
  const table = node.type.name === "table";
  const doc = state.schema.topNodeType.create(null, node);
  const { selection } = state;
  const plugins = table
    ? [
        leafdownTableKeyboardPluginKey.get(state),
        leafdownTableShapeGuardPluginKey.get(state),
        tableEditing(),
        leafdownTableColumnsPluginKey.get(state),
        leafdownTableControlsPluginKey.get(state),
      ]
    : [
        leafdownCodeHighlightPluginKey.get(state),
        createCodeLineNumbersPlugin(() => areCodeLineNumbersEnabled(state)),
      ];
  const nodeViews: Record<string, NodeViewConstructor> = {
    table: (initial) => new LeafdownTableNodeView(initial),
    code_block: () => {
      const dom = document.createElement("pre");
      dom.className = "leafdown-code-sample";
      return { dom, contentDOM: dom.appendChild(document.createElement("code")) };
    },
  };
  outer.someProp("nodeViews", (views) => {
    for (const type of ["image", "math_inline"]) if (views[type]) nodeViews[type] = views[type];
  });
  const inner = new EditorView(host, {
    state: EditorState.create({
      doc,
      selection:
        selection.from > position && selection.to < position + node.nodeSize
          ? selection.map(doc, StepMap.offset(-position))
          : undefined,
      plugins: [
        ...plugins.filter((plugin) => plugin !== undefined),
        history(),
        keymap({ "Mod-z": undo, "Mod-y": redo, "Shift-Mod-z": redo }),
        keymap(baseKeymap),
        new Plugin({
          filterTransaction: (tr) =>
            !tr.docChanged ||
            (outer.editable && tr.doc.childCount === 1 && tr.doc.firstChild?.type === node.type),
        }),
      ],
    }),
    editable: () => outer.editable,
    nodeViews,
    dispatchTransaction(this: EditorView, tr) {
      if (outer.isDestroyed || position >= outer.state.doc.content.size) return;
      const current = outer.state.doc.nodeAt(position);
      if (!current || !this.state.doc.firstChild?.eq(current)) return;
      const next = this.state.apply(tr);
      if (next.doc !== this.state.doc) {
        // The document owns persistence and undo. Only the isolated block can change in this view.
        const change = outer.state.tr.replaceWith(
          position,
          position + current.nodeSize,
          next.doc.firstChild!,
        );
        change.setSelection(next.selection.map(change.doc, StepMap.offset(position)));
        outer.dispatch(change.setMeta(SOURCE_PROJECTION_ENTRY_SUPPRESSION_META, true));
      }
      this.updateState(next);
      changed(next);
    },
  });
  return inner;
};
