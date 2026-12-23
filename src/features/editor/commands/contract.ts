// Keep command metadata available without loading Milkdown and Shiki through the feature root.
export const EDITOR_COMMAND_IDS = [
  "edit.undo",
  "edit.redo",
  "edit.cut",
  "edit.copy",
  "edit.copyAsPlainText",
  "edit.copyAsMarkdown",
  "edit.copyAsHtml",
  "edit.copyAsRichText",
  "edit.paste",
  "edit.pasteAsPlainText",
  "edit.pasteAsMarkdown",
  "edit.pasteAsRichText",
  "edit.delete",
  "edit.moveBlockUp",
  "edit.moveBlockDown",
  "edit.deleteSentence",
  "edit.deleteWordBackward",
  "edit.deleteWordForward",
  "edit.selectAll",
  "edit.selectSentence",
  "edit.selectWord",
  "edit.jumpToTop",
  "edit.jumpToBottom",
  "edit.jumpToSelection",
  "edit.jumpToLineStart",
  "edit.jumpToLineEnd",
  "edit.jumpToFootnoteDefinition",
  "edit.renameFootnote",
  "edit.copyLinkDestination",
  "edit.removeLink",
  "edit.chooseLinkFile",
  "edit.replaceImage",
  "edit.find",
  "edit.findNext",
  "edit.findPrevious",
  "edit.replace",
  "format.paragraph",
  "format.heading1",
  "format.heading2",
  "format.heading3",
  "format.heading4",
  "format.heading5",
  "format.heading6",
  "format.increaseHeading",
  "format.decreaseHeading",
  "format.orderedList",
  "format.unorderedList",
  "format.taskList",
  "format.increaseListIndent",
  "format.decreaseListIndent",
  "format.toggleTaskChecked",
  "format.blockquote",
  "format.codeBlock",
  "format.codeBlockLanguage",
  "format.calloutType",
  "format.calloutExpanded",
  "format.clearBlock",
  "format.strong",
  "format.emphasis",
  "format.strikethrough",
  "format.inlineCode",
  "format.clearInline",
  "format.table.delete",
  "format.table.addRowAbove",
  "format.table.addRowBelow",
  "format.table.addColumnBefore",
  "format.table.addColumnAfter",
  "format.table.moveRowUp",
  "format.table.moveRowDown",
  "format.table.moveColumnLeft",
  "format.table.moveColumnRight",
  "format.table.deleteRow",
  "format.table.deleteColumn",
  "format.table.columnAlignment.default",
  "format.table.columnAlignment.left",
  "format.table.columnAlignment.center",
  "format.table.columnAlignment.right",
  "insert.paragraph",
  "insert.heading1",
  "insert.heading2",
  "insert.heading3",
  "insert.heading4",
  "insert.heading5",
  "insert.heading6",
  "insert.image",
  "insert.drawing",
  "view.drawing",
  "insert.orderedList",
  "insert.unorderedList",
  "insert.taskList",
  "insert.blockquote",
  "insert.callout",
  "insert.codeBlock",
  "insert.table",
  "insert.horizontalRule",
  "insert.link",
  "insert.footnote",
  "insert.frontmatter.yaml",
  "insert.frontmatter.toml",
  "insert.frontmatter.json",
  "view.toggleSectionFold",
] as const;

export type EditorCommandId = (typeof EDITOR_COMMAND_IDS)[number];

export interface EditorCommandState {
  /** Present only for the commands that toggle a state of the selection. */
  checkedCommands: Partial<Record<EditorCommandId, boolean>>;
  enabledCommands: Record<EditorCommandId, boolean>;
  status: "inactive" | "ready";
}

export const isEditorCommandId = (value: string): value is EditorCommandId =>
  (EDITOR_COMMAND_IDS as readonly string[]).includes(value);

const createEditorCommandEnabledRecord = (enabled: boolean) =>
  Object.fromEntries(EDITOR_COMMAND_IDS.map((commandId) => [commandId, enabled])) as Record<
    EditorCommandId,
    boolean
  >;

export const INACTIVE_EDITOR_COMMAND_STATE: EditorCommandState = {
  checkedCommands: {},
  enabledCommands: createEditorCommandEnabledRecord(false),
  status: "inactive",
};

export const READY_DISABLED_EDITOR_COMMAND_STATE: EditorCommandState = {
  checkedCommands: {},
  enabledCommands: createEditorCommandEnabledRecord(false),
  status: "ready",
};
