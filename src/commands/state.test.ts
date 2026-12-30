import { describe, expect, it } from "vitest";

import { createAppCommandContext } from "@/test/factories/commands";
import { createSavedDocument, createUntitledDocument } from "@/test/factories/document";
import { createEditorCommandState } from "@/test/factories/editor";
import { createFolderContext } from "@/test/factories/folderContext";

import { getCommandState } from "./state";

describe("command state", () => {
  it("disables document commands without an active document", () => {
    const context = createAppCommandContext();

    expect(getCommandState("file.save", context)).toMatchObject({ enabled: false });
    expect(getCommandState("file.saveAs", context)).toMatchObject({ enabled: false });
    expect(getCommandState("file.saveCopy", context)).toMatchObject({ enabled: false });
    expect(getCommandState("file.closeFolder", context)).toMatchObject({ enabled: false });
    expect(getCommandState("edit.undo", context)).toMatchObject({ enabled: false });
    expect(getCommandState("insert.table", context)).toMatchObject({ enabled: false });
  });

  it("offers HTML export for any open document, clean, dirty, or untitled", () => {
    expect(getCommandState("file.exportHtml", createAppCommandContext())).toMatchObject({
      enabled: false,
    });

    for (const activeDocument of [
      createSavedDocument(),
      createSavedDocument({ isDirty: true }),
      createUntitledDocument(),
    ]) {
      expect(
        getCommandState("file.exportHtml", createAppCommandContext({ activeDocument })),
      ).toMatchObject({ enabled: true });
    }
  });

  it("enables Close folder when a folder context is open", () => {
    expect(
      getCommandState(
        "file.closeFolder",
        createAppCommandContext({
          folderContext: createFolderContext(),
        }),
      ),
    ).toMatchObject({ enabled: true });
  });

  it("enables Save only for dirty saved documents, untitled documents, or a preview to keep", () => {
    expect(
      getCommandState(
        "file.save",
        createAppCommandContext({ activeDocument: createSavedDocument() }),
      ),
    ).toMatchObject({
      enabled: false,
    });

    expect(
      getCommandState(
        "file.save",
        createAppCommandContext({
          activeDocument: createSavedDocument({ isDirty: true }),
        }),
      ),
    ).toMatchObject({ enabled: true });

    expect(
      getCommandState("file.save", {
        ...createAppCommandContext(),
        activeDocument: createUntitledDocument(),
      }),
    ).toMatchObject({ enabled: true });

    expect(
      getCommandState("file.save", {
        ...createAppCommandContext({ activeDocument: createSavedDocument() }),
        tabs: { count: 1, activeIndex: 0, activePreview: true },
      }),
    ).toMatchObject({ enabled: true });
  });

  it("carries an editor command's checked state only while the command is available", () => {
    const stateWith = (enabled: boolean, checked: boolean) =>
      getCommandState(
        "format.calloutExpanded",
        createAppCommandContext({
          activeDocument: createSavedDocument(),
          editor: createEditorCommandState({
            checkedCommands: { "format.calloutExpanded": checked },
            enabledCommandIds: enabled ? ["format.calloutExpanded"] : [],
            status: "ready",
          }),
        }),
      );

    expect(stateWith(true, true)).toEqual({ enabled: true, checked: true });
    expect(stateWith(true, false)).toEqual({ enabled: true, checked: false });
    expect(stateWith(false, true)).toMatchObject({ enabled: false });
    expect(
      getCommandState(
        "format.calloutType",
        createAppCommandContext({
          activeDocument: createSavedDocument(),
          editor: createEditorCommandState({
            enabledCommandIds: ["format.calloutType"],
            status: "ready",
          }),
        }),
      ),
    ).toEqual({ enabled: true });
  });

  it("reflects boolean and radio command state", () => {
    const context = createAppCommandContext({
      activeDocument: createSavedDocument(),
      settings: {
        fullWidth: true,
        alwaysOnTop: true,
        articleSortOrder: "type",
        insertFinalNewline: false,
        sidebarVisible: false,
        statusBarVisible: false,
        theme: "dark",
      },
      ui: {
        fullscreen: true,
      },
    });

    expect(getCommandState("edit.lineEnding.lf", context)).toMatchObject({
      checked: true,
      enabled: true,
    });
    expect(getCommandState("edit.insertFinalNewline", context)).toMatchObject({
      checked: false,
      enabled: true,
    });
    expect(getCommandState("view.toggleSidebar", context)).toMatchObject({ enabled: false });
    expect(
      getCommandState("view.toggleSidebar", {
        ...context,
        folderContext: createFolderContext(),
      }),
    ).toMatchObject({
      checked: false,
      enabled: true,
    });
    expect(
      getCommandState("view.toggleSidebar", { ...context, folderContextLoading: true }),
    ).toMatchObject({ enabled: true });
    expect(
      getCommandState("edit.findInFolder", { ...context, folderContextLoading: true }),
    ).toMatchObject({ enabled: false });
    expect(
      getCommandState("view.toggleStatusBar", { ...context, activeDocument: null }),
    ).toMatchObject({
      checked: false,
      enabled: true,
    });
    expect(getCommandState("view.fullWidth", context)).toMatchObject({
      checked: true,
      enabled: true,
    });
    expect(getCommandState("view.alwaysOnTop", context)).toMatchObject({
      checked: true,
      enabled: true,
    });
    expect(getCommandState("view.fullscreen", context)).toMatchObject({
      checked: true,
      enabled: true,
    });
    expect(getCommandState("view.appearance.dark", context)).toMatchObject({
      checked: true,
      enabled: true,
    });
    expect(
      getCommandState("view.sort.type", {
        ...context,
        folderContext: createFolderContext(),
      }),
    ).toMatchObject({
      checked: true,
      enabled: true,
    });
  });

  it("reflects zoom command bounds", () => {
    expect(
      getCommandState(
        "view.zoomIn",
        createAppCommandContext({
          ui: { zoom: 2 },
        }),
      ),
    ).toMatchObject({ enabled: false, reason: "Zoom is already at maximum." });
    expect(
      getCommandState(
        "view.zoomOut",
        createAppCommandContext({
          ui: { zoom: 0.5 },
        }),
      ),
    ).toMatchObject({ enabled: false, reason: "Zoom is already at minimum." });
    expect(
      getCommandState(
        "view.resetZoom",
        createAppCommandContext({
          ui: { zoom: 1 },
        }),
      ),
    ).toMatchObject({ enabled: false, reason: "Zoom is already reset." });
    expect(
      getCommandState(
        "view.resetZoom",
        createAppCommandContext({
          ui: { zoom: 1.25 },
        }),
      ),
    ).toMatchObject({ enabled: true });
  });

  it("uses editor readiness and command state for editor-owned commands", () => {
    const context = createAppCommandContext({
      activeDocument: createSavedDocument(),
      editor: createEditorCommandState({
        enabledCommandIds: ["edit.copy", "edit.copyAsMarkdown", "format.table.deleteRow"],
        status: "ready",
      }),
    });

    expect(getCommandState("edit.copy", context)).toMatchObject({ enabled: true });
    expect(getCommandState("edit.copyAsMarkdown", context)).toMatchObject({ enabled: true });
    expect(getCommandState("format.table.deleteRow", context)).toMatchObject({
      enabled: true,
    });

    expect(
      getCommandState("edit.redo", {
        ...context,
      }),
    ).toMatchObject({ enabled: false });

    expect(
      getCommandState("edit.copy", {
        ...context,
        editor: { ...context.editor, status: "inactive" },
      }),
    ).toMatchObject({
      enabled: false,
      reason: "The editor is not ready.",
    });
  });
});
