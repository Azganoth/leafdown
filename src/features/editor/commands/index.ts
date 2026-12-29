import { type Editor } from "@milkdown/kit/core";
import type { EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

import { supportsNativeFiles } from "@/features/storage";

import { canMoveSelectedBlocks, moveSelectedBlocks } from "../plugins/blockSelectionOperations";
import { canToggleCodeBlockCollapse, toggleCodeBlockCollapse } from "../plugins/codeBlockCollapse";
import { requestDrawing } from "../plugins/drawing";
import { canToggleSectionFold, toggleSectionFold } from "../plugins/headingFold";
import { withEditorView } from "../utils/milkdown";
import { EDITOR_COMMAND_IDS, type EditorCommandId, type EditorCommandState } from "./contract";
import * as clipboard from "./editing/clipboard";
import { copySelectedCode, canCopyCode } from "./editing/copyCode";
import * as deletion from "./editing/deletion";
import * as history from "./editing/history";
import * as image from "./editing/image";
import * as link from "./editing/link";
import * as search from "./editing/search";
import * as selection from "./editing/selection";
import type { HeadingLevel } from "./formatting/blocks";
import * as blockFormatting from "./formatting/blocks";
import * as callouts from "./formatting/callouts";
import * as codeBlockLanguage from "./formatting/codeBlockLanguage";
import * as inlineFormatting from "./formatting/inline";
import * as tables from "./formatting/tables";
import * as blockInsertion from "./inserting/blocks";
import * as footnoteInsertion from "./inserting/footnotes";
import * as frontmatterInsertion from "./inserting/frontmatter";
import * as linkInsertion from "./inserting/links";

type EditorCommandResult = boolean | Promise<boolean>;
type EditorCommandRunner = (editor: Editor) => EditorCommandResult;
type EditorViewCommandRunner = (view: EditorView) => EditorCommandResult;
type EditorCommandAvailability = (state: EditorState) => boolean;

interface EditorCommand {
  canRun: EditorCommandAvailability;
  isChecked?: (state: EditorState) => boolean;
  run: EditorCommandRunner;
}

const alwaysEnabled = () => true;

const viewCommand = (
  run: EditorViewCommandRunner,
  canRun: EditorCommandAvailability = alwaysEnabled,
): EditorCommand => ({
  run: withEditorView(run),
  canRun,
});

const editorCommand = (
  run: EditorCommandRunner,
  canRun: EditorCommandAvailability = alwaysEnabled,
): EditorCommand => ({
  run,
  canRun,
});

const nativeFileCommand = (command: EditorCommand): EditorCommand => ({
  canRun: (state) => supportsNativeFiles() && command.canRun(state),
  run: (editor) => supportsNativeFiles() && command.run(editor),
});

const formatHeadingCommand = (level: HeadingLevel) =>
  viewCommand((view) => blockFormatting.toggleHeading(view, level));

const insertHeadingCommand = (level: HeadingLevel) =>
  viewCommand((view) => blockInsertion.insertHeading(view, level));

const tableColumnAlignmentCommand = (alignment: tables.TableColumnAlignment): EditorCommand => ({
  ...viewCommand((view) => tables.setTableColumnAlignment(view, alignment), tables.canUseTable),
  isChecked: (state) => tables.getTableColumnAlignment(state) === alignment,
});

export const EDITOR_COMMANDS = {
  "edit.undo": viewCommand(history.undo, history.canUndo),
  "edit.redo": viewCommand(history.redo, history.canRedo),

  "edit.cut": viewCommand(clipboard.cutSelection, clipboard.canCopy),
  "edit.copy": viewCommand((view) => clipboard.copySelection(view, "default"), clipboard.canCopy),
  "edit.copyAsPlainText": viewCommand(
    (view) => clipboard.copySelection(view, "plainText"),
    clipboard.canCopy,
  ),
  "edit.copyAsMarkdown": viewCommand(
    (view) => clipboard.copySelection(view, "markdown"),
    clipboard.canCopy,
  ),
  "edit.copyAsHtml": viewCommand(
    (view) => clipboard.copySelection(view, "html"),
    clipboard.canCopy,
  ),
  "edit.copyAsRichText": viewCommand(
    (view) => clipboard.copySelection(view, "richText"),
    clipboard.canCopy,
  ),
  "edit.paste": editorCommand((editor) => clipboard.paste(editor, "default")),
  "edit.pasteAsPlainText": editorCommand((editor) => clipboard.paste(editor, "plainText")),
  "edit.pasteAsMarkdown": editorCommand((editor) => clipboard.paste(editor, "markdown")),
  "edit.pasteAsRichText": editorCommand((editor) => clipboard.paste(editor, "richText")),

  "edit.delete": viewCommand(deletion.deleteForward),
  "edit.moveBlockUp": viewCommand(
    (view) => moveSelectedBlocks(view, -1),
    (state) => canMoveSelectedBlocks(state, -1),
  ),
  "edit.moveBlockDown": viewCommand(
    (view) => moveSelectedBlocks(view, 1),
    (state) => canMoveSelectedBlocks(state, 1),
  ),
  "edit.deleteSentence": viewCommand(deletion.deleteSentence, deletion.canDeleteSentence),
  "edit.deleteWordBackward": viewCommand(
    deletion.deleteWordBackward,
    deletion.canDeleteWordBackward,
  ),
  "edit.deleteWordForward": viewCommand(deletion.deleteWordForward, deletion.canDeleteWordForward),

  "edit.selectAll": viewCommand(selection.selectAll),
  "edit.selectSentence": viewCommand(selection.selectSentence, selection.canSelectSentence),
  "edit.selectWord": viewCommand(selection.selectWord, selection.canSelectWord),
  "edit.jumpToTop": viewCommand(selection.jumpToTop),
  "edit.jumpToBottom": viewCommand(selection.jumpToBottom),
  "edit.jumpToSelection": viewCommand(selection.jumpToSelection, selection.canJumpToSelection),
  "edit.jumpToLineStart": viewCommand(selection.jumpToLineStart),
  "edit.jumpToLineEnd": viewCommand(selection.jumpToLineEnd),
  "edit.jumpToFootnoteDefinition": viewCommand(
    selection.jumpToFootnoteDefinition,
    selection.canJumpToFootnoteDefinition,
  ),
  "edit.renameFootnote": viewCommand(selection.renameFootnote, selection.canRenameFootnote),
  "edit.copyCode": viewCommand(copySelectedCode, canCopyCode),
  "edit.goToLink": viewCommand(link.goToLink, link.canCopyLinkDestination),
  "edit.copyLinkDestination": viewCommand(link.copyLinkDestination, link.canCopyLinkDestination),
  "edit.removeLink": viewCommand(link.removeLink, link.canRemoveLink),
  "edit.chooseLinkFile": nativeFileCommand(
    editorCommand(link.chooseLinkFile, link.canChooseLinkFile),
  ),
  "edit.replaceImage": nativeFileCommand(editorCommand(image.replaceImage, image.canReplaceImage)),
  "edit.find": viewCommand((view) => search.openSearch(view, "find")),
  "edit.findNext": viewCommand(search.findNext, search.canFindAdjacentMatch),
  "edit.findPrevious": viewCommand(search.findPrevious, search.canFindAdjacentMatch),
  "edit.replace": viewCommand((view) => search.openSearch(view, "replace")),

  "format.paragraph": viewCommand(blockFormatting.setParagraph),
  "format.heading1": formatHeadingCommand(1),
  "format.heading2": formatHeadingCommand(2),
  "format.heading3": formatHeadingCommand(3),
  "format.heading4": formatHeadingCommand(4),
  "format.heading5": formatHeadingCommand(5),
  "format.heading6": formatHeadingCommand(6),
  "format.increaseHeading": viewCommand(blockFormatting.increaseHeadingLevel, (state) =>
    blockFormatting.canChangeHeadingLevel(state, 1),
  ),
  "format.decreaseHeading": viewCommand(blockFormatting.decreaseHeadingLevel, (state) =>
    blockFormatting.canChangeHeadingLevel(state, -1),
  ),
  "format.orderedList": viewCommand(blockFormatting.toggleOrderedList),
  "format.unorderedList": viewCommand(blockFormatting.toggleUnorderedList),
  "format.taskList": viewCommand(blockFormatting.toggleTaskList),
  "format.increaseListIndent": viewCommand(
    blockFormatting.increaseListIndent,
    blockFormatting.canIncreaseListIndent,
  ),
  "format.decreaseListIndent": viewCommand(
    blockFormatting.decreaseListIndent,
    blockFormatting.canDecreaseListIndent,
  ),
  "format.toggleTaskChecked": viewCommand(
    blockFormatting.toggleTaskChecked,
    blockFormatting.canToggleTaskChecked,
  ),
  "format.blockquote": viewCommand(blockFormatting.toggleBlockquote),
  "format.codeBlock": viewCommand(blockFormatting.toggleCodeBlock),
  "format.codeBlockLanguage": viewCommand(
    codeBlockLanguage.editCodeBlockLanguage,
    codeBlockLanguage.canEditCodeBlockLanguage,
  ),
  "format.calloutType": viewCommand(callouts.changeCalloutType, callouts.canChangeCalloutType),
  "format.calloutExpanded": {
    ...viewCommand(callouts.toggleCalloutExpanded, callouts.canToggleCalloutExpanded),
    isChecked: callouts.isCalloutExpanded,
  },
  "format.clearBlock": viewCommand(
    blockFormatting.clearBlockFormat,
    blockFormatting.canClearBlockFormat,
  ),

  "format.strong": viewCommand(inlineFormatting.toggleStrong),
  "format.emphasis": viewCommand(inlineFormatting.toggleEmphasis),
  "format.strikethrough": viewCommand(inlineFormatting.toggleStrikethrough),
  "format.inlineCode": viewCommand(inlineFormatting.toggleInlineCode),
  "format.clearInline": viewCommand(
    inlineFormatting.clearInlineFormat,
    inlineFormatting.canClearInlineFormat,
  ),

  "format.table.delete": viewCommand(tables.deleteTable, tables.canUseTable),
  "format.table.addRowAbove": viewCommand(tables.addRowAbove, tables.canAddRowAbove),
  "format.table.addRowBelow": viewCommand(tables.addRowBelow, tables.canAddRowBelow),
  "format.table.addColumnBefore": viewCommand(tables.addColumnBefore, tables.canUseTable),
  "format.table.addColumnAfter": viewCommand(tables.addColumnAfter, tables.canUseTable),
  "format.table.moveRowUp": viewCommand(tables.moveRowUp, (state) => tables.canMoveRows(state, -1)),
  "format.table.moveRowDown": viewCommand(tables.moveRowDown, (state) =>
    tables.canMoveRows(state, 1),
  ),
  "format.table.moveColumnLeft": viewCommand(tables.moveColumnLeft, (state) =>
    tables.canMoveColumns(state, -1),
  ),
  "format.table.moveColumnRight": viewCommand(tables.moveColumnRight, (state) =>
    tables.canMoveColumns(state, 1),
  ),
  "format.table.deleteRow": viewCommand(tables.deleteRows, tables.canDeleteRows),
  "format.table.deleteColumn": viewCommand(tables.deleteColumns, tables.canUseTable),
  "format.table.columnAlignment.default": tableColumnAlignmentCommand(null),
  "format.table.columnAlignment.left": tableColumnAlignmentCommand("left"),
  "format.table.columnAlignment.center": tableColumnAlignmentCommand("center"),
  "format.table.columnAlignment.right": tableColumnAlignmentCommand("right"),

  "insert.paragraph": viewCommand(blockInsertion.insertParagraph),
  "insert.heading1": insertHeadingCommand(1),
  "insert.heading2": insertHeadingCommand(2),
  "insert.heading3": insertHeadingCommand(3),
  "insert.heading4": insertHeadingCommand(4),
  "insert.heading5": insertHeadingCommand(5),
  "insert.heading6": insertHeadingCommand(6),
  "view.drawing": nativeFileCommand(viewCommand((view) => requestDrawing(view, "overview"))),
  "insert.drawing": nativeFileCommand(viewCommand((view) => requestDrawing(view, "insert"))),
  "insert.image": viewCommand(blockInsertion.insertImage),
  "insert.orderedList": viewCommand(blockInsertion.insertOrderedList),
  "insert.unorderedList": viewCommand(blockInsertion.insertUnorderedList),
  "insert.taskList": viewCommand(blockInsertion.insertTaskList),
  "insert.blockquote": viewCommand(blockInsertion.insertBlockquote),
  "insert.callout": viewCommand(callouts.insertCallout, callouts.canInsertCallout),
  "insert.codeBlock": viewCommand(blockInsertion.insertCodeBlock),
  "insert.table": viewCommand(blockInsertion.insertTable),
  "insert.horizontalRule": viewCommand(blockInsertion.insertHorizontalRule),
  "insert.link": viewCommand(linkInsertion.insertLink),
  "insert.footnote": viewCommand(
    footnoteInsertion.insertFootnote,
    footnoteInsertion.canInsertFootnote,
  ),
  "insert.frontmatter.yaml": viewCommand(
    (view) => frontmatterInsertion.insertFrontmatter(view, "yaml"),
    frontmatterInsertion.canInsertFrontmatter,
  ),
  "insert.frontmatter.toml": viewCommand(
    (view) => frontmatterInsertion.insertFrontmatter(view, "toml"),
    frontmatterInsertion.canInsertFrontmatter,
  ),
  "insert.frontmatter.json": viewCommand(
    (view) => frontmatterInsertion.insertFrontmatter(view, "json"),
    frontmatterInsertion.canInsertFrontmatter,
  ),

  // A code block lies inside any section that holds it, so it is the innermost target.
  "view.toggleSectionFold": viewCommand(
    (view) => toggleCodeBlockCollapse(view) || toggleSectionFold(view),
    (state) => canToggleCodeBlockCollapse(state) || canToggleSectionFold(state),
  ),
} satisfies Record<EditorCommandId, EditorCommand>;

export const runEditorCommand = (editor: Editor, commandId: EditorCommandId) =>
  EDITOR_COMMANDS[commandId].run(editor);

export const getEditorCommandState = (view: EditorView): EditorCommandState => ({
  checkedCommands: Object.fromEntries(
    EDITOR_COMMAND_IDS.flatMap((commandId) => {
      const { isChecked } = EDITOR_COMMANDS[commandId];

      return isChecked ? [[commandId, isChecked(view.state)]] : [];
    }),
  ),
  enabledCommands: Object.fromEntries(
    EDITOR_COMMAND_IDS.map((commandId) => [
      commandId,
      EDITOR_COMMANDS[commandId].canRun(view.state),
    ]),
  ) as Record<EditorCommandId, boolean>,
  status: "ready",
});

export {
  EDITOR_COMMAND_IDS,
  INACTIVE_EDITOR_COMMAND_STATE,
  isEditorCommandId,
  READY_DISABLED_EDITOR_COMMAND_STATE,
  type EditorCommandId,
  type EditorCommandState,
} from "./contract";
