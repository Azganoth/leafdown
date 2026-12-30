import { beforeEach, describe, expect, it } from "vitest";

import { setDefaultSettings } from "@/test/utils/appStores";

import {
  DEFAULT_IGNORED_DIRECTORIES,
  DEFAULT_INDEX_FILE_NAMES,
  getSystemDefaultLineEnding,
  sanitizeSettingsPersistedState,
  SETTINGS_VERSION,
  useSettingsStore,
  type SettingsPersistedState,
} from "./settings";

describe("settings store", () => {
  beforeEach(() => setDefaultSettings());

  it("resets persisted settings to documented defaults", () => {
    setDefaultSettings({
      language: "de",
      theme: "dark",
      accentColor: "violet",
      fileIconStyle: "colored",
      documentFont: "system",
      textSize: 20,
      lineSpacing: "relaxed",
      recordRecentItems: false,
      sidebarVisible: false,
      showAllFiles: true,
      updateLinksOnMove: "never",
      outlineDepth: 6,
      fullWidth: true,
      alwaysOnTop: true,
      articleSortOrder: "modifiedDate",
      defaultNewDocumentExtension: ".markdown",
      defaultNewDocumentLineEnding: "lf",
      insertFinalNewline: false,
      restoreSession: false,
      indexFileNames: ["home"],
      ignoredDirectories: ["vendor"],
      whenDroppingFolder: "insertLink",
      whenDroppingMarkdownFile: "insertLink",
      autoPairBracketsAndQuotes: false,
      displayCodeBlockLineNumbers: true,
      hexColorPreview: "mixed",
      softWrapCodeBlocks: true,
    });

    useSettingsStore.getState().reset();

    expect(useSettingsStore.getState()).toMatchObject({
      language: "system",
      theme: "system",
      accentColor: "neutral",
      fileIconStyle: "neutral",
      documentFont: "inter",
      textSize: 16,
      lineSpacing: "default",
      recordRecentItems: true,
      sidebarVisible: true,
      showAllFiles: false,
      updateLinksOnMove: "ask",
      outlineDepth: 3,
      fullWidth: false,
      alwaysOnTop: false,
      articleSortOrder: "name",
      defaultNewDocumentExtension: ".md",
      defaultNewDocumentLineEnding: getSystemDefaultLineEnding(),
      insertFinalNewline: true,
      restoreSession: true,
      indexFileNames: DEFAULT_INDEX_FILE_NAMES,
      ignoredDirectories: DEFAULT_IGNORED_DIRECTORIES,
      whenDroppingFolder: "open",
      whenDroppingMarkdownFile: "open",
      autoPairBracketsAndQuotes: true,
      displayCodeBlockLineNumbers: false,
      hexColorPreview: "underline",
      softWrapCodeBlocks: false,
      version: SETTINGS_VERSION,
    });
  });

  it("updates persisted settings", () => {
    const settings = useSettingsStore.getState();

    settings.updateSetting("language", "pt-BR");
    settings.updateSetting("theme", "dark");
    settings.updateSetting("accentColor", "fuchsia");
    settings.updateSetting("fileIconStyle", "colored");
    settings.updateSetting("documentFont", "system");
    settings.updateSetting("textSize", 14);
    settings.updateSetting("lineSpacing", "compact");
    settings.updateSetting("recordRecentItems", false);
    settings.updateSetting("sidebarVisible", false);
    settings.updateSetting("showAllFiles", true);
    settings.updateSetting("updateLinksOnMove", "always");
    settings.updateSetting("outlineDepth", 2);
    settings.updateSetting("articleSortOrder", "type");
    settings.updateSetting("defaultNewDocumentExtension", ".markdown");
    settings.updateSetting("defaultNewDocumentLineEnding", "lf");
    settings.updateSetting("insertFinalNewline", false);
    settings.updateSetting("restoreSession", false);
    settings.updateSetting("indexFileNames", ["home", "index"]);
    settings.updateSetting("ignoredDirectories", [".git", "vendor"]);
    settings.updateSetting("whenDroppingFolder", "insertLink");
    settings.updateSetting("whenDroppingMarkdownFile", "insertLink");
    settings.updateSetting("autoPairBracketsAndQuotes", false);
    settings.updateSetting("displayCodeBlockLineNumbers", true);
    settings.updateSetting("hexColorPreview", "mixed");
    settings.updateSetting("softWrapCodeBlocks", true);

    expect(useSettingsStore.getState()).toMatchObject({
      language: "pt-BR",
      theme: "dark",
      accentColor: "fuchsia",
      fileIconStyle: "colored",
      documentFont: "system",
      textSize: 14,
      lineSpacing: "compact",
      recordRecentItems: false,
      sidebarVisible: false,
      showAllFiles: true,
      updateLinksOnMove: "always",
      outlineDepth: 2,
      articleSortOrder: "type",
      defaultNewDocumentExtension: ".markdown",
      defaultNewDocumentLineEnding: "lf",
      insertFinalNewline: false,
      restoreSession: false,
      indexFileNames: ["home", "index"],
      ignoredDirectories: [".git", "vendor"],
      whenDroppingFolder: "insertLink",
      whenDroppingMarkdownFile: "insertLink",
      autoPairBracketsAndQuotes: false,
      displayCodeBlockLineNumbers: true,
      hexColorPreview: "mixed",
      softWrapCodeBlocks: true,
    });
  });

  it("resets settings to the current persistence version", () => {
    useSettingsStore.setState({ version: 0 });

    useSettingsStore.getState().reset();

    expect(useSettingsStore.getState().version).toBe(SETTINGS_VERSION);
  });

  describe("sanitizeSettingsPersistedState", () => {
    it("keeps every valid persisted setting", () => {
      const persistedState: SettingsPersistedState = {
        language: "pt-BR",
        theme: "dark",
        accentColor: "violet",
        fileIconStyle: "colored",
        documentFont: "system",
        textSize: 18,
        lineSpacing: "relaxed",
        recordRecentItems: false,
        sidebarVisible: false,
        showAllFiles: true,
        updateLinksOnMove: "never",
        statusBarVisible: false,
        outlineDepth: 5,
        fullWidth: true,
        alwaysOnTop: true,
        articleSortOrder: "modifiedDate",
        defaultNewDocumentExtension: ".markdown",
        defaultNewDocumentLineEnding: "lf",
        insertFinalNewline: false,
        restoreSession: false,
        indexFileNames: ["home"],
        ignoredDirectories: ["vendor"],
        whenDroppingFolder: "insertLink",
        whenDroppingMarkdownFile: "insertLink",
        autoPairBracketsAndQuotes: false,
        displayCodeBlockLineNumbers: true,
        hexColorPreview: "mixed",
        softWrapCodeBlocks: true,
        version: SETTINGS_VERSION,
      };

      expect(sanitizeSettingsPersistedState(persistedState)).toEqual({
        changed: false,
        state: persistedState,
      });
    });

    it("drops persisted settings that fail their value contract", () => {
      const corruptState = {
        language: 42,
        theme: "midnight",
        accentColor: "teal",
        fileIconStyle: "rainbow",
        documentFont: "Georgia",
        textSize: 17,
        lineSpacing: 2,
        hexColorPreview: "invalid",
        sidebarVisible: "yes",
        showAllFiles: "no",
        restoreSession: "off",
        outlineDepth: 7,
        articleSortOrder: 3,
        defaultNewDocumentExtension: "md",
        defaultNewDocumentLineEnding: "cr",
        indexFileNames: "home",
        ignoredDirectories: ["vendor", 7],
        version: SETTINGS_VERSION,
      } as unknown as Partial<SettingsPersistedState>;

      expect(sanitizeSettingsPersistedState(corruptState)).toEqual({
        changed: true,
        state: { version: SETTINGS_VERSION },
      });
    });

    it("drops unknown keys and non-numeric versions", () => {
      const corruptState = {
        theme: "light",
        accentColor: "blue",
        injected: "value",
        version: "1",
      } as unknown as Partial<SettingsPersistedState>;

      expect(sanitizeSettingsPersistedState(corruptState)).toEqual({
        changed: true,
        state: { accentColor: "blue", theme: "light" },
      });
    });
  });
});
