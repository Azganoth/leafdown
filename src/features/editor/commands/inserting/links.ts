import { closeHistory } from "@milkdown/kit/prose/history";
import { Fragment } from "@milkdown/kit/prose/model";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

import {
  finalizeSourceProjection,
  getActiveSourceProjectionRange,
  SOURCE_PROJECTION_ENTRY_SUPPRESSION_META,
} from "../../plugins/sourceProjection";

export const LINK_DESTINATION_MARKER = "()";
export const EMPTY_LINK_MARKER = `[]${LINK_DESTINATION_MARKER}`;

const LINK_TEXT_CURSOR_OFFSET = EMPTY_LINK_MARKER.indexOf("]");

const getLinkDestinationCursorOffset = (marker: string) => marker.indexOf(")");

export const insertLink = (view: EditorView) => {
  const { selection } = view.state;

  if (!(selection instanceof TextSelection)) {
    return false;
  }

  if (selection.empty) {
    const position = selection.from;
    const tr = view.state.tr.insertText(EMPTY_LINK_MARKER, position, position);

    tr.setSelection(TextSelection.create(tr.doc, position + LINK_TEXT_CURSOR_OFFSET));

    view.focus();
    view.dispatch(tr.scrollIntoView());

    return true;
  }

  if (!selection.$from.sameParent(selection.$to)) {
    return false;
  }

  const selectedText = selection.content().content.textBetween(0, selection.content().content.size);
  const marker = `[${selectedText}]${LINK_DESTINATION_MARKER}`;
  const tr = view.state.tr.insertText(marker, selection.from, selection.to);

  tr.setSelection(
    TextSelection.create(tr.doc, selection.from + getLinkDestinationCursorOffset(marker)),
  );

  view.focus();
  view.dispatch(tr.scrollIntoView());

  return true;
};

export interface InsertLinkTargetOptions {
  label: string;
  target: string;
}

const getDropPoint = (view: EditorView, left: number, top: number) => {
  if (view.isDestroyed || !view.editable || view.composing) return null;
  const hit = view.dom.ownerDocument.elementFromPoint(left, top);
  if (
    !hit ||
    !view.dom.contains(hit) ||
    hit.closest('[contenteditable="false"], [inert], button, input, textarea')
  )
    return null;
  return view.posAtCoords({ left, top });
};

export const prepareLinkDrop = (view: EditorView, left: number, top: number) => {
  const point = getDropPoint(view, left, top);
  if (!point) return null;

  const { doc, schema } = view.state;
  const { pos } = point;
  const $pos = doc.resolve(pos);
  const projection = getActiveSourceProjectionRange(view.state);
  if (
    !$pos.parent.isTextblock ||
    $pos.parent.type.spec.code ||
    !$pos.parent.type.allowsMarkType(schema.marks.link) ||
    $pos.marks().some((mark) => mark.type === schema.marks.link || mark.type.spec.code) ||
    (projection && pos >= projection.from && pos <= projection.to)
  )
    return null;

  return {
    caret: view.coordsAtPos(pos, point.affinity || 1),
    insert: (links: InsertLinkTargetOptions[]) => {
      if (!links.length || view.state.doc !== doc || getDropPoint(view, left, top)?.pos !== pos)
        return false;
      let from = pos;
      if (projection) {
        if (!finalizeSourceProjection(view)) return false;
        if (pos > projection.to) from += view.state.doc.content.size - doc.content.size;
      }
      const content = Fragment.fromArray(
        links.flatMap(({ label, target }, index) => {
          const text = schema.text(label, [schema.marks.link.create({ href: target })]);
          return index ? [schema.text(" "), text] : [text];
        }),
      );
      const tr = closeHistory(view.state.tr.insert(from, content));
      tr.setSelection(TextSelection.create(tr.doc, from + content.size)).setStoredMarks([]);
      view.dispatch(tr.setMeta(SOURCE_PROJECTION_ENTRY_SUPPRESSION_META, true).scrollIntoView());
      view.dispatch(
        closeHistory(view.state.tr).setMeta(SOURCE_PROJECTION_ENTRY_SUPPRESSION_META, true),
      );
      view.focus();
      return true;
    },
  };
};

export const insertLinkTarget = (view: EditorView, { label, target }: InsertLinkTargetOptions) => {
  const { selection, schema } = view.state;

  if (!(selection instanceof TextSelection)) {
    return false;
  }

  const selectedText = selection.empty
    ? label
    : selection.content().content.textBetween(0, selection.content().content.size);

  if (!selection.empty && !selection.$from.sameParent(selection.$to)) {
    return false;
  }

  const linkMark = schema.marks.link.create({ href: target });
  const tr = view.state.tr.replaceSelectionWith(schema.text(selectedText, [linkMark]), false);

  view.focus();
  view.dispatch(tr.scrollIntoView());

  return true;
};
