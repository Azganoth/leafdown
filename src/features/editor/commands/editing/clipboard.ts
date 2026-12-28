import type { Editor } from "@milkdown/kit/core";
import type { EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

import { TEXT_HTML_MIME_TYPE, TEXT_PLAIN_MIME_TYPE } from "@/lib/mime";

import {
  hasActiveSourceProjection,
  getSourceProjectionClipboardSlice,
  pasteIntoSourceProjection,
} from "../../plugins/sourceProjection";
import {
  deleteClipboardSelection,
  getDefaultClipboardPayload,
  type EditorClipboardPayload,
} from "../../utils/clipboard";
import { pasteCopiedFrame } from "../../utils/frameClipboard";
import { getEditorView } from "../../utils/milkdown";

type ClipboardPayload = Omit<EditorClipboardPayload, "html"> &
  Partial<Pick<EditorClipboardPayload, "html">>;

interface ClipboardWithRichAccess {
  read?: () => Promise<ClipboardItem[]>;
  readText: () => Promise<string>;
  write?: (data: ClipboardItem[]) => Promise<void>;
  writeText: (text: string) => Promise<void>;
}

type ClipboardCopyFormat = "default" | "markdown" | "plainText" | "html" | "richText";
type ClipboardPasteFormat = "default" | "markdown" | "plainText" | "richText";

const getClipboard = (): ClipboardWithRichAccess | null => navigator.clipboard ?? null;

const getSelectedClipboardPayload = (
  view: EditorView,
  format: ClipboardCopyFormat,
): ClipboardPayload | null => {
  if (format === "default") {
    return getDefaultClipboardPayload(view);
  }

  if (view.state.selection.empty) {
    return null;
  }

  const slice = view.state.selection.content();

  if (format === "html" || format === "richText") {
    const payload = getDefaultClipboardPayload(view);
    if (!payload) {
      return null;
    }

    const container = document.createElement("div");
    container.innerHTML = payload.html;
    for (const element of container.querySelectorAll("[data-pm-slice]")) {
      element.removeAttribute("data-pm-slice");
    }
    const html = container.innerHTML;

    if (format === "html") {
      return { text: html };
    }

    const semanticSlice = getSourceProjectionClipboardSlice(view.state) ?? slice;
    return {
      html,
      text: semanticSlice.content.textBetween(0, semanticSlice.content.size, "\n\n"),
    };
  }

  if (format === "plainText") {
    return {
      text: slice.content.textBetween(0, slice.content.size, "\n\n"),
    };
  }

  const serializedSelection = view.serializeForClipboard(slice);

  if (format === "markdown") {
    return {
      text: serializedSelection.text,
    };
  }

  return {
    text: serializedSelection.text,
  };
};

const readClipboardHtml = async () => {
  const clipboard = getClipboard();

  if (!clipboard?.read) {
    return null;
  }

  const items = await clipboard.read();

  for (const item of items) {
    if (item.types.includes(TEXT_HTML_MIME_TYPE)) {
      return (await item.getType(TEXT_HTML_MIME_TYPE)).text();
    }
  }

  return null;
};

const writeClipboardPayload = async (payload: ClipboardPayload) => {
  const clipboard = getClipboard();

  if (!clipboard) {
    return false;
  }

  if (payload.html && clipboard.write && typeof ClipboardItem !== "undefined") {
    await clipboard.write([
      new ClipboardItem({
        [TEXT_HTML_MIME_TYPE]: new Blob([payload.html], { type: TEXT_HTML_MIME_TYPE }),
        [TEXT_PLAIN_MIME_TYPE]: new Blob([payload.text], { type: TEXT_PLAIN_MIME_TYPE }),
      }),
    ]);

    return true;
  }

  await clipboard.writeText(payload.text);

  return true;
};

const readClipboardText = () => getClipboard()?.readText() ?? null;

const pasteText = async (view: EditorView) => {
  const text = await readClipboardText();

  if (text === null) {
    return false;
  }

  view.focus();
  return view.pasteText(text);
};

const pasteMarkdown = async (view: EditorView) => {
  const markdown = await readClipboardText();

  if (markdown === null) {
    return false;
  }

  // Milkdown's paste handler needs the event's text to preserve headings and fences at the edges.
  const clipboardData = new DataTransfer();
  clipboardData.setData(TEXT_PLAIN_MIME_TYPE, markdown);

  view.focus();
  return view.pasteText(markdown, new ClipboardEvent("paste", { clipboardData }));
};

const pasteRichText = async (view: EditorView) => {
  const html = await readClipboardHtml();

  if (html) {
    view.focus();
    return pasteCopiedFrame(view, html) || view.pasteHTML(html);
  }

  return pasteText(view);
};

const pasteSourceProjectionText = async (view: EditorView) => {
  const text = await readClipboardText();
  if (text === null) {
    return false;
  }

  return pasteIntoSourceProjection(view, text);
};

export const copySelection = (view: EditorView, format: ClipboardCopyFormat) => {
  const payload = getSelectedClipboardPayload(view, format);

  if (!payload) {
    return false;
  }

  return writeClipboardPayload(payload);
};

export const cutSelection = async (view: EditorView) => {
  const copiedState = view.state;
  const copiedProjectionWasActive = hasActiveSourceProjection(copiedState);
  const payload = getSelectedClipboardPayload(view, "default");

  if (!payload || !(await writeClipboardPayload(payload))) {
    return false;
  }

  const currentState = view.state;
  if (
    !currentState.doc.eq(copiedState.doc) ||
    !currentState.selection.eq(copiedState.selection) ||
    hasActiveSourceProjection(currentState) !== copiedProjectionWasActive
  ) {
    return false;
  }

  return deleteClipboardSelection(view, copiedProjectionWasActive);
};

export const paste = async (editor: Editor, format: ClipboardPasteFormat) => {
  const view = getEditorView(editor);
  if (hasActiveSourceProjection(view.state)) {
    return pasteSourceProjectionText(view);
  }

  switch (format) {
    case "plainText":
      return pasteText(view);
    case "markdown":
      return pasteMarkdown(view);
    case "richText":
      return pasteRichText(view);
    case "default": {
      const html = await readClipboardHtml();

      if (html) {
        view.focus();
        return pasteCopiedFrame(view, html) || view.pasteHTML(html);
      }

      return pasteMarkdown(view);
    }
  }
};

export const canCopy = (state: EditorState) => !state.selection.empty;
