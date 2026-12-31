import * as edit from "./actions/edit";
import * as file from "./actions/file";
import * as help from "./actions/help";
import * as view from "./actions/view";
import type { AppCommandContext } from "./context";
import { enabled, type CommandState } from "./statePrimitives";

type AppCommandHandler = (context: AppCommandContext) => void | Promise<void>;
type AppCommandStateGetter = (context: AppCommandContext) => CommandState;

interface AppCommand {
  getState: AppCommandStateGetter;
  run: AppCommandHandler;
}

const alwaysEnabled = () => enabled();

const appCommand = (
  run: AppCommandHandler,
  getState: AppCommandStateGetter = alwaysEnabled,
): AppCommand => ({ getState, run });

export const APPLICATION_COMMANDS = {
  "file.new": appCommand(file.createUntitledDocument),
  "file.newWindow": appCommand(file.openNewWindow),
  "file.open": appCommand(file.openMarkdownFile),
  "file.openFolder": appCommand(file.openFolderContext),
  "file.namedFolders": appCommand(file.openNamedFolders),
  "file.clearRecentItems": appCommand(file.clearRecentItems, file.getClearRecentItemsState),
  "file.save": appCommand(file.saveDocument, file.getSaveDocumentState),
  "file.saveAs": appCommand(file.saveDocumentAs, file.getSaveDocumentAsState),
  "file.saveCopy": appCommand(file.saveDocumentCopy, file.getSaveDocumentAsState),
  "file.exportHtml": appCommand(file.exportDocumentAsHtml, file.getExportDocumentAsHtmlState),
  "file.openLocation": appCommand(file.openLocation, file.getOpenLocationState),
  "file.revealInSidebar": appCommand(file.revealInSidebar, file.getRevealInSidebarState),
  "file.preferences": appCommand(file.openPreferences),
  "file.closeDocument": appCommand(file.closeDocument, file.getCloseDocumentState),
  "file.reopenClosedTab": appCommand(file.reopenClosedTab, file.getReopenClosedTabState),
  "file.closeFolder": appCommand(file.closeFolderContext, file.getCloseFolderState),
  "file.parkFolder": appCommand(file.parkFolderSession, file.getParkFolderState),
  "file.closeWindow": appCommand(file.closeWindow),
  "file.quit": appCommand(file.quit),

  "edit.lineEnding.crlf": appCommand(edit.setCrlfLineEnding, edit.getCrlfLineEndingState),
  "edit.lineEnding.lf": appCommand(edit.setLfLineEnding, edit.getLfLineEndingState),
  "edit.insertFinalNewline": appCommand(edit.toggleFinalNewline, edit.getFinalNewlineState),
  "edit.encoding.utf8": appCommand(edit.setUtf8Encoding, edit.getUtf8EncodingState),
  "edit.encoding.utf8Bom": appCommand(
    edit.setUtf8WithBomEncoding,
    edit.getUtf8WithBomEncodingState,
  ),
  "edit.encoding.file": appCommand(edit.setFileEncoding, edit.getFileEncodingState),
  "edit.jumpBack": appCommand(edit.goBack, edit.getGoBackState),
  "edit.jumpForward": appCommand(edit.goForward, edit.getGoForwardState),
  "edit.findInFolder": appCommand(edit.findInFolder, edit.getFindInFolderState),
  "edit.replaceInFolder": appCommand(edit.replaceInFolder, edit.getFindInFolderState),

  "view.nextTab": appCommand(view.showNextTab, view.getSwitchTabState),
  "view.previousTab": appCommand(view.showPreviousTab, view.getSwitchTabState),
  "view.keepTab": appCommand(view.keepTab, view.getKeepTabState),
  "view.tab1": appCommand(view.showTabAt(0), view.getShowTabAtState(0)),
  "view.tab2": appCommand(view.showTabAt(1), view.getShowTabAtState(1)),
  "view.tab3": appCommand(view.showTabAt(2), view.getShowTabAtState(2)),
  "view.tab4": appCommand(view.showTabAt(3), view.getShowTabAtState(3)),
  "view.tab5": appCommand(view.showTabAt(4), view.getShowTabAtState(4)),
  "view.tab6": appCommand(view.showTabAt(5), view.getShowTabAtState(5)),
  "view.tab7": appCommand(view.showTabAt(6), view.getShowTabAtState(6)),
  "view.tab8": appCommand(view.showTabAt(7), view.getShowTabAtState(7)),
  "view.lastTab": appCommand(view.showTabAt(-1), view.getShowTabAtState(-1)),
  "view.toggleSidebar": appCommand(view.toggleSidebar, view.getToggleSidebarState),
  "view.commandPalette": appCommand(view.openCommandPalette),
  "view.toggleStatusBar": appCommand(view.toggleStatusBar, view.getToggleStatusBarState),
  "view.zoomIn": appCommand(view.zoomIn, view.getZoomInState),
  "view.zoomOut": appCommand(view.zoomOut, view.getZoomOutState),
  "view.resetZoom": appCommand(view.resetZoom, view.getResetZoomState),
  "view.fullWidth": appCommand(view.toggleFullWidth, view.getFullWidthState),
  "view.alwaysOnTop": appCommand(view.toggleAlwaysOnTop, view.getAlwaysOnTopState),
  "view.fullscreen": appCommand(view.toggleFullscreen, view.getFullscreenState),
  "view.appearance.system": appCommand(view.setSystemTheme, view.getSystemThemeState),
  "view.appearance.light": appCommand(view.setLightTheme, view.getLightThemeState),
  "view.appearance.dark": appCommand(view.setDarkTheme, view.getDarkThemeState),
  "view.sort.name": appCommand(view.sortByName, view.getSortByNameState),
  "view.sort.modifiedDate": appCommand(view.sortByModifiedDate, view.getSortByModifiedDateState),
  "view.sort.type": appCommand(view.sortByType, view.getSortByTypeState),
  "view.showAllFiles": appCommand(view.toggleShowAllFiles, view.getShowAllFilesState),
  "view.collapseAllFolders": appCommand(view.collapseAllFolders, view.getCollapseAllFoldersState),
  "view.expandAllFolders": appCommand(view.expandAllFolders, view.getExpandAllFoldersState),

  "help.gettingStarted": appCommand(help.openGettingStarted),
  "help.markdownReference": appCommand(help.openMarkdownReference),
  "help.fileAndFolderWorkflows": appCommand(help.openFileAndFolderWorkflows),
  "help.settingsReference": appCommand(help.openSettingsReference),
  "help.openDevTools": appCommand(help.openDevTools),
  "help.whatsNew": appCommand(help.openWhatsNew),
  "help.changelog": appCommand(help.openChangelog),
  "help.checkForUpdates": appCommand(help.checkForUpdates),
  "help.keyboardShortcuts": appCommand(help.openKeyboardShortcuts),
  "help.reportIssue": appCommand(help.reportIssue),
  "help.requestFeature": appCommand(help.requestFeature),
  "help.diagnostics": appCommand(help.openDiagnostics),
  "help.about": appCommand(help.openAbout),
} satisfies Record<string, AppCommand>;

export type ApplicationCommandId = keyof typeof APPLICATION_COMMANDS;

export const APPLICATION_COMMAND_IDS = Object.keys(APPLICATION_COMMANDS) as ApplicationCommandId[];

export const isApplicationCommandId = (value: string): value is ApplicationCommandId =>
  Object.hasOwn(APPLICATION_COMMANDS, value);

export const runApplicationCommand = (
  context: AppCommandContext,
  commandId: ApplicationCommandId,
) => APPLICATION_COMMANDS[commandId].run(context);
