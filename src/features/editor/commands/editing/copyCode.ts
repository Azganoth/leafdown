import type { EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

import { copyText } from "@/lib/copyText";

import { findSelectedCodeBlockPosition } from "../../plugins/codeBlockLanguage";

export const canCopyCode = (state: EditorState) => findSelectedCodeBlockPosition(state) !== null;

export const copySelectedCode = async (view: EditorView) => {
  const position = findSelectedCodeBlockPosition(view.state);
  if (position === null) return false;
  const block = view.nodeDOM(position);
  const copied = await copyText(view.state.doc.nodeAt(position)!.textContent);
  if (copied) block?.dispatchEvent(new Event("leafdown-code-copied"));
  return copied;
};
