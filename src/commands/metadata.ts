import {
  hasNonPrimaryModifierEvent,
  isPrimaryModifierEvent,
  normalizeKeyboardKey,
} from "@/lib/input";
import {
  getShortcutKeys,
  presentKeyboardKeys,
  type KeyboardShortcut,
} from "@/lib/keyboardShortcut";
import { isTruthy } from "@/lib/predicates";

import { APPLICATION_COMMAND_IDS } from "./application";
import type { AppCommandId } from "./dispatch";

export type CommandMenuId = "file" | "edit" | "insert" | "format" | "view" | "help";

export type CommandShortcut = KeyboardShortcut;
export { getShortcutKeys } from "@/lib/keyboardShortcut";

export interface CommandDefinition {
  shortcuts?: CommandShortcut[];
}

const commandDef = (...shortcuts: CommandShortcut[]): CommandDefinition =>
  shortcuts.length > 0 ? { shortcuts } : {};

export const getCommandLabelId = (commandId: AppCommandId) => `command.${commandId}` as const;

export const getCommandMenuLabelId = (menuId: CommandMenuId) => `menu.${menuId}` as const;

export const COMMAND_DEFINITIONS: Record<AppCommandId, CommandDefinition> = {
  "file.new": commandDef({ key: "n", mod: true }),
  "file.newWindow": commandDef({ key: "n", mod: true, shift: true }),
  "file.open": commandDef({ key: "o", mod: true }),
  "file.openFolder": commandDef({ key: "o", mod: true, shift: true }),
  "file.namedFolders": commandDef(),
  "file.clearRecentItems": commandDef(),
  "file.save": commandDef({ key: "s", mod: true }),
  "file.saveAs": commandDef({ key: "s", mod: true, shift: true }),
  "file.saveCopy": commandDef(),
  "file.exportHtml": commandDef(),
  "file.openLocation": commandDef(),
  "file.revealInSidebar": commandDef(),
  "file.preferences": commandDef({ key: ",", mod: true }),
  "file.closeDocument": commandDef({ key: "w", mod: true }),
  "file.reopenClosedTab": commandDef({ key: "t", mod: true, shift: true }),
  "file.closeFolder": commandDef(),
  "file.parkFolder": commandDef(),
  "file.closeWindow": commandDef({ key: "F4", alt: true }),
  "file.quit": commandDef({ key: "q", mod: true }),
  "edit.undo": commandDef({ key: "z", mod: true }),
  "edit.redo": commandDef({ key: "y", mod: true }, { key: "z", mod: true, shift: true }),
  "edit.cut": commandDef({ key: "x", mod: true }),
  "edit.copy": commandDef({ key: "c", mod: true }),
  "edit.copyAsPlainText": commandDef(),
  "edit.copyAsMarkdown": commandDef(),
  "edit.copyAsHtml": commandDef(),
  "edit.copyAsRichText": commandDef(),
  "edit.paste": commandDef({ key: "v", mod: true }),
  "edit.pasteAsPlainText": commandDef({
    key: "v",
    mod: true,
    shift: true,
  }),
  "edit.pasteAsMarkdown": commandDef(),
  "edit.pasteAsRichText": commandDef(),
  "edit.delete": commandDef({ key: "Delete" }),
  "edit.moveBlockUp": commandDef({ key: "ArrowUp", alt: true }),
  "edit.moveBlockDown": commandDef({ key: "ArrowDown", alt: true }),
  "edit.deleteSentence": commandDef(),
  "edit.deleteWordBackward": commandDef({
    key: "Backspace",
    mod: true,
  }),
  "edit.deleteWordForward": commandDef({
    key: "Delete",
    mod: true,
  }),
  "edit.selectAll": commandDef({ key: "a", mod: true }),
  "edit.selectSentence": commandDef(),
  "edit.selectWord": commandDef(),
  "edit.jumpBack": commandDef({ key: "ArrowLeft", alt: true }),
  "edit.jumpForward": commandDef({ key: "ArrowRight", alt: true }),
  "edit.jumpToTop": commandDef({ key: "Home", mod: true }),
  "edit.jumpToBottom": commandDef({ key: "End", mod: true }),
  "edit.jumpToSelection": commandDef(),
  "edit.jumpToLineStart": commandDef({ key: "Home" }),
  "edit.jumpToLineEnd": commandDef({ key: "End" }),
  "edit.jumpToFootnoteDefinition": commandDef(),
  "edit.renameFootnote": commandDef(),
  "edit.copyCode": commandDef(),
  "edit.goToLink": commandDef({ key: "F12" }),
  "edit.copyLinkDestination": commandDef(),
  "edit.removeLink": commandDef(),
  "edit.chooseLinkFile": commandDef(),
  "edit.replaceImage": commandDef(),
  "edit.lineEnding.crlf": commandDef(),
  "edit.lineEnding.lf": commandDef(),
  "edit.insertFinalNewline": commandDef(),
  "edit.encoding.file": commandDef(),
  "edit.encoding.utf8": commandDef(),
  "edit.encoding.utf8Bom": commandDef(),
  "edit.find": commandDef({ key: "f", mod: true }),
  "edit.findNext": commandDef({ key: "F3" }),
  "edit.findPrevious": commandDef({ key: "F3", shift: true }),
  "edit.replace": commandDef({ key: "h", mod: true }),
  "edit.findInFolder": commandDef({ key: "f", mod: true, shift: true }),
  "edit.replaceInFolder": commandDef({ key: "h", mod: true, shift: true }),
  "insert.paragraph": commandDef(),
  "insert.heading1": commandDef(),
  "insert.heading2": commandDef(),
  "insert.heading3": commandDef(),
  "insert.heading4": commandDef(),
  "insert.heading5": commandDef(),
  "insert.heading6": commandDef(),
  "insert.link": commandDef({ key: "k", mod: true }),
  "insert.footnote": commandDef(),
  "insert.image": commandDef(),
  "insert.drawing": commandDef(),
  "view.drawing": commandDef(),
  "insert.orderedList": commandDef(),
  "insert.unorderedList": commandDef(),
  "insert.taskList": commandDef(),
  "insert.blockquote": commandDef(),
  "insert.callout": commandDef(),
  "insert.codeBlock": commandDef(),
  "insert.table": commandDef(),
  "insert.horizontalRule": commandDef(),
  "insert.frontmatter.yaml": commandDef(),
  "insert.frontmatter.toml": commandDef(),
  "insert.frontmatter.json": commandDef(),
  "format.strong": commandDef({ key: "b", mod: true }),
  "format.emphasis": commandDef({ key: "i", mod: true }),
  "format.strikethrough": commandDef({
    key: "x",
    mod: true,
    alt: true,
  }),
  "format.inlineCode": commandDef({ key: "e", mod: true }),
  "format.clearInline": commandDef({ key: "\\", mod: true }),
  "format.paragraph": commandDef({
    key: "0",
    mod: true,
    alt: true,
  }),
  "format.heading1": commandDef({ key: "1", mod: true, alt: true }),
  "format.heading2": commandDef({ key: "2", mod: true, alt: true }),
  "format.heading3": commandDef({ key: "3", mod: true, alt: true }),
  "format.heading4": commandDef({ key: "4", mod: true, alt: true }),
  "format.heading5": commandDef({ key: "5", mod: true, alt: true }),
  "format.heading6": commandDef({ key: "6", mod: true, alt: true }),
  "format.increaseHeading": commandDef(),
  "format.decreaseHeading": commandDef(),
  "format.orderedList": commandDef({
    key: "7",
    mod: true,
    alt: true,
  }),
  "format.unorderedList": commandDef({
    key: "8",
    mod: true,
    alt: true,
  }),
  "format.taskList": commandDef({
    key: "9",
    mod: true,
    alt: true,
  }),
  "format.increaseListIndent": commandDef({ key: "Tab" }),
  "format.decreaseListIndent": commandDef({
    key: "Tab",
    shift: true,
  }),
  "format.toggleTaskChecked": commandDef({
    key: "Enter",
    mod: true,
  }),
  "format.blockquote": commandDef({
    key: "b",
    mod: true,
    shift: true,
  }),
  "format.codeBlock": commandDef({ key: "c", mod: true, alt: true }),
  "format.codeBlockLanguage": commandDef(),
  "format.calloutType": commandDef(),
  "format.calloutExpanded": commandDef(),
  "format.table.delete": commandDef(),
  "format.table.addRowAbove": commandDef(),
  "format.table.addRowBelow": commandDef(),
  "format.table.addColumnBefore": commandDef(),
  "format.table.addColumnAfter": commandDef(),
  "format.table.moveRowUp": commandDef(),
  "format.table.moveRowDown": commandDef(),
  "format.table.moveColumnLeft": commandDef(),
  "format.table.moveColumnRight": commandDef(),
  "format.table.deleteRow": commandDef(),
  "format.table.deleteColumn": commandDef(),
  "format.table.columnAlignment.default": commandDef(),
  "format.table.columnAlignment.left": commandDef(),
  "format.table.columnAlignment.center": commandDef(),
  "format.table.columnAlignment.right": commandDef(),
  "format.clearBlock": commandDef(),
  "view.commandPalette": commandDef({ key: "p", mod: true, shift: true }),
  "view.nextTab": commandDef({ key: "Tab", mod: true }, { key: "PageDown", mod: true }),
  "view.previousTab": commandDef(
    { key: "Tab", mod: true, shift: true },
    { key: "PageUp", mod: true },
  ),
  "view.keepTab": commandDef({ key: "k", mod: true, shift: true }),
  "view.tab1": commandDef({ key: "1", mod: true }),
  "view.tab2": commandDef({ key: "2", mod: true }),
  "view.tab3": commandDef({ key: "3", mod: true }),
  "view.tab4": commandDef({ key: "4", mod: true }),
  "view.tab5": commandDef({ key: "5", mod: true }),
  "view.tab6": commandDef({ key: "6", mod: true }),
  "view.tab7": commandDef({ key: "7", mod: true }),
  "view.tab8": commandDef({ key: "8", mod: true }),
  "view.lastTab": commandDef({ key: "9", mod: true }),
  "view.toggleSidebar": commandDef({ key: "e", mod: true, shift: true }),
  "view.toggleStatusBar": commandDef(),
  "view.zoomIn": commandDef({ key: "=", mod: true }),
  "view.zoomOut": commandDef({ key: "-", mod: true }),
  "view.resetZoom": commandDef({ key: "0", mod: true }),
  "view.fullWidth": commandDef(),
  "view.alwaysOnTop": commandDef(),
  "view.fullscreen": commandDef({ key: "F11" }),
  "view.appearance.system": commandDef(),
  "view.appearance.light": commandDef(),
  "view.appearance.dark": commandDef(),
  "view.sort.name": commandDef(),
  "view.sort.modifiedDate": commandDef(),
  "view.sort.type": commandDef(),
  "view.toggleSectionFold": commandDef({ key: ".", mod: true }),
  "view.showAllFiles": commandDef(),
  "view.collapseAllFolders": commandDef(),
  "view.expandAllFolders": commandDef(),
  "help.whatsNew": commandDef(),
  "help.keyboardShortcuts": commandDef({ key: "/", mod: true }),
  "help.gettingStarted": commandDef(),
  "help.markdownReference": commandDef(),
  "help.fileAndFolderWorkflows": commandDef(),
  "help.settingsReference": commandDef(),
  "help.reportIssue": commandDef(),
  "help.requestFeature": commandDef(),
  "help.changelog": commandDef(),
  "help.checkForUpdates": commandDef(),
  "help.openDevTools": commandDef(),
  "help.diagnostics": commandDef(),
  "help.about": commandDef(),
};

export const APPLICATION_SHORTCUT_COMMAND_IDS = APPLICATION_COMMAND_IDS.filter(
  (commandId) => COMMAND_DEFINITIONS[commandId].shortcuts?.length,
);

// Search belongs to the document rather than to the editor's focus, so its shortcuts are heard in
// the search surface and anywhere else in the window, not only in the text.
export const DOCUMENT_SEARCH_COMMAND_IDS = [
  "edit.find",
  "edit.findNext",
  "edit.findPrevious",
  "edit.replace",
] as const satisfies readonly AppCommandId[];

export const WINDOW_SHORTCUT_COMMAND_IDS: readonly AppCommandId[] = [
  ...APPLICATION_SHORTCUT_COMMAND_IDS,
  ...DOCUMENT_SEARCH_COMMAND_IDS,
];

export const getShortcutKeyLabels = (shortcut: CommandShortcut) =>
  presentKeyboardKeys(getShortcutKeys(shortcut)).map((key) => key.label);

export const formatShortcut = (shortcut: CommandShortcut) =>
  presentKeyboardKeys(getShortcutKeys(shortcut))
    .map((key) => key.accessible)
    .join("+");

export const getShortcutSignature = ({ alt, key, mod, shift }: CommandShortcut) =>
  [mod && "mod", alt && "alt", shift && "shift", normalizeKeyboardKey(key)]
    .filter(isTruthy)
    .join("+");

export const matchesShortcut = (event: KeyboardEvent, shortcut: CommandShortcut) =>
  normalizeKeyboardKey(event.key) === normalizeKeyboardKey(shortcut.key) &&
  Boolean(shortcut.mod) === isPrimaryModifierEvent(event) &&
  !hasNonPrimaryModifierEvent(event) &&
  Boolean(shortcut.alt) === event.altKey &&
  Boolean(shortcut.shift) === event.shiftKey;
