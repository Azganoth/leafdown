import { schemaCtx, serializerCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { isTextOnlySlice } from "@milkdown/kit/prose";
import { NodeSelection } from "@milkdown/kit/prose/state";
import type { EditorProps, EditorView } from "@milkdown/kit/prose/view";

import { deleteSelectedBlocks } from "../plugins/blockSelectionOperations";
import { FRONTMATTER_NODE_NAME, serializeFrontmatter } from "../plugins/frontmatter";
import {
  deleteSourceProjectionSelection,
  getSourceProjectionClipboardSlice,
  hasActiveSourceProjection,
} from "../plugins/sourceProjection";
import { tagCopiedFrame } from "./frameClipboard";

export interface EditorClipboardPayload {
  html: string;
  text: string;
}

const TRAILING_NEWLINE_PATTERN = /\n$/u;

// Milkdown copies unmarked text without Markdown escaping and trims the final newline from
// formatted paragraphs. Keep the save path's escapes and the newline for formatted content.
export const createClipboardTextSerializer =
  (ctx: Ctx): NonNullable<EditorProps["clipboardTextSerializer"]> =>
  (slice, view) => {
    const plainText = isTextOnlySlice(slice);
    const paragraph =
      slice.content.childCount === 1 && slice.content.firstChild?.type.name === "paragraph";
    if ((!plainText && !paragraph) || hasActiveSourceProjection(view.state)) {
      return "";
    }

    const doc = ctx.get(schemaCtx).topNodeType.createAndFill(undefined, slice.content);
    const markdown = doc ? ctx.get(serializerCtx)(doc) : "";

    return plainText ? markdown.replace(TRAILING_NEWLINE_PATTERN, "") : markdown;
  };

export const getDefaultClipboardPayload = (view: EditorView): EditorClipboardPayload | null => {
  if (view.state.selection.empty) {
    return null;
  }

  const serializedSelection = view.serializeForClipboard(view.state.selection.content());
  const semanticSlice = getSourceProjectionClipboardSlice(view.state);
  const serializedHtml = semanticSlice
    ? view.serializeForClipboard(semanticSlice)
    : serializedSelection;
  const selectedNode =
    view.state.selection instanceof NodeSelection ? view.state.selection.node : null;
  tagCopiedFrame(view, serializedHtml.dom);
  const frontmatterText =
    selectedNode?.type.name === FRONTMATTER_NODE_NAME
      ? serializeFrontmatter({ ...selectedNode.attrs, value: selectedNode.textContent })
      : null;

  return {
    html: serializedHtml.dom.innerHTML,
    text:
      selectedNode?.type.name === "drawing_frame"
        ? String(selectedNode.attrs.source)
        : (frontmatterText ?? serializedSelection.text),
  };
};

export const deleteClipboardSelection = (
  view: EditorView,
  sourceProjectionWasActive = hasActiveSourceProjection(view.state),
) => {
  if (sourceProjectionWasActive) {
    return deleteSourceProjectionSelection(view);
  }

  if (deleteSelectedBlocks(view)) {
    return true;
  }

  if (view.state.selection.empty) {
    return false;
  }

  view.focus();
  view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta("uiEvent", "cut"));

  return true;
};
