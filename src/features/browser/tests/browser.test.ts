// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";

import { getEditorCommandState, runEditorCommand } from "@/features/editor";
import { installStorage } from "@/features/storage";
import { setupMilkdownEditorMount } from "@/test/utils/milkdown";
import { getEditorTextPosition, setTextSelection } from "@/test/utils/prosemirror";

import {
  browserFiles,
  browserProvider,
  browserSessions,
  openBrowserExamples,
} from "../services/fixture";

const mountEditor = setupMilkdownEditorMount();

describe("browser examples", () => {
  it("resolves only the example articles, even when the caller permits outside links", async () => {
    const { folder, documents } = await openBrowserExamples();
    const args = {
      allowOutsideFolder: true,
      folderContextPath: folder.path,
      documentPath: documents[0].path,
    };
    await expect(
      browserProvider.resolveWikiLinkTarget({ ...args, target: "Notes.md" }),
    ).resolves.toEqual({ kind: "localMarkdown", path: documents[1].path });
    for (const target of [
      "../private.md",
      "file:///private.md",
      "https://example.org",
      "C:/Notes.md",
    ]) {
      await expect(browserProvider.resolveMarkdownLinkTarget({ ...args, target })).resolves.toEqual(
        { kind: "unsupportedTarget" },
      );
      await expect(browserProvider.openMarkdownFile({ path: target })).rejects.toThrow(
        "Unknown example document.",
      );
    }
    await expect(
      browserProvider.resolveMarkdownImageTarget({
        ...args,
        target: "https://example.org/image.png",
      }),
    ).resolves.toEqual({ kind: "unsupportedTarget" });
  });

  it("keeps link copying enabled without dispatching native editor commands", async () => {
    installStorage(browserProvider, browserFiles, browserSessions);
    const mounted = await mountEditor("See [the plan](Notes.md) now\n");
    setTextSelection(mounted.view, getEditorTextPosition(mounted, "the plan") + 1);
    const { enabledCommands } = getEditorCommandState(mounted.view);
    expect(enabledCommands["edit.copyLinkDestination"]).toBe(true);
    for (const command of [
      "edit.chooseLinkFile",
      "edit.replaceImage",
      "insert.drawing",
      "view.drawing",
    ] as const) {
      expect(enabledCommands[command]).toBe(false);
      expect(await runEditorCommand(mounted.editor, command)).toBe(false);
    }
  });
});
