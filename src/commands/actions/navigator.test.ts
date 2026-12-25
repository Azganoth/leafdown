import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { describe, expect, it, vi } from "vitest";

import * as confirmation from "@/lib/confirmation";
import { toastManager } from "@/lib/toast";
import { createFolderContext } from "@/test/factories/folderContext";
import { TEST_MARKDOWN_FILE_PATH, TEST_NOTES_FOLDER_PATH } from "@/test/fixtures/paths";
import { setupClipboardMock } from "@/test/mocks/clipboard";
import { setDefaultSession } from "@/test/utils/appStores";
import { mockTauriApi } from "@/test/utils/tauriApi";

import {
  ARTICLE_NAVIGATOR_ENTRY_ACTIONS,
  copyFilePath,
  createNavigatorEntry,
  renameNavigatorEntry,
} from "./navigator";

const { clipboard } = setupClipboardMock();
const folderContext = createFolderContext();

describe("navigator actions", () => {
  it("reports a created folder as applied", async () => {
    setDefaultSession({ folderContext });
    mockTauriApi({
      createArticleDirectory: () => ({ path: `${TEST_NOTES_FOLDER_PATH}/guides` }),
      scanMarkdownFolder: () => folderContext,
    });

    await expect(
      createNavigatorEntry(TEST_NOTES_FOLDER_PATH, "directory", "guides"),
    ).resolves.toEqual({ outcome: "applied", path: `${TEST_NOTES_FOLDER_PATH}/guides` });
  });

  it("reports a refused rename with the folder entry message", async () => {
    setDefaultSession({ folderContext });
    mockTauriApi({
      renameFolderEntry: () =>
        Promise.reject({ kind: "alreadyExists", path: `${TEST_NOTES_FOLDER_PATH}/taken.md` }),
    });

    await expect(renameNavigatorEntry(TEST_MARKDOWN_FILE_PATH, "taken")).resolves.toEqual({
      outcome: "failed",
    });
    expect(toastManager.add).toHaveBeenCalledWith({
      description: `${TEST_NOTES_FOLDER_PATH}/taken.md`,
      title: "An item with that name already exists.",
      type: "error",
    });
  });

  it("reports the explicit skip, cancelled conflict and queued entry when no copy succeeded", async () => {
    setDefaultSession({ folderContext });
    const report = vi.spyOn(confirmation, "requestConfirmation").mockResolvedValue(true);
    const entries = ["one.md", "two.md", "three.md"].map((name) => ({
      kind: "file" as const,
      path: TEST_NOTES_FOLDER_PATH + "/" + name,
    }));
    mockTauriApi({
      duplicateFolderEntry: ({ request }) => ({
        kind: "conflict",
        path: "D:/other/" + request.path.split("/").at(-1),
        merge: false,
        fingerprint: null,
      }),
    });
    const resolve = vi
      .fn()
      .mockResolvedValueOnce({ choice: "skip", applyAll: false })
      .mockResolvedValueOnce({ choice: "cancel", applyAll: false });
    await ARTICLE_NAVIGATOR_ENTRY_ACTIONS.copyEntries(
      entries,
      { signal: new AbortController().signal, onProgress: vi.fn() },
      { parent: "D:/other", resolve },
    );
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Copy stopped",
        detail: entries.map(({ path }) => "Skipped " + path).join("\n\n"),
      }),
    );
  });

  it("copies the given path to the clipboard", async () => {
    await copyFilePath(TEST_MARKDOWN_FILE_PATH);

    expect(clipboard.writeText).toHaveBeenCalledWith(TEST_MARKDOWN_FILE_PATH);
    expect(toastManager.add).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Path copied.", type: "success" }),
    );
  });

  it("reports clipboard failures", async () => {
    clipboard.writeText.mockRejectedValueOnce(new Error("Clipboard write denied."));

    await copyFilePath(TEST_MARKDOWN_FILE_PATH);

    expect(toastManager.add).toHaveBeenCalledWith(
      expect.objectContaining({
        description: "Clipboard write denied.",
        title: "Could not copy path.",
        type: "error",
      }),
    );
  });

  it.each([
    ["openFailed", "Could not open the file. Check that a default app is available."],
    ["unsafeTarget", "Leafdown blocked external opening for this file."],
  ])("reports %s on an external open", async (kind, title) => {
    const path = TEST_NOTES_FOLDER_PATH + "/manual.pdf";
    mockTauriApi({ openFolderAsset: () => Promise.reject({ kind, path }) });
    ARTICLE_NAVIGATOR_ENTRY_ACTIONS.openExternally(TEST_NOTES_FOLDER_PATH, path);
    await vi.waitFor(() =>
      expect(toastManager.add).toHaveBeenCalledWith({ type: "error", title, description: path }),
    );
  });

  it("reveals the invoked entry through the system file manager", async () => {
    ARTICLE_NAVIGATOR_ENTRY_ACTIONS.revealEntry(TEST_NOTES_FOLDER_PATH);

    await vi.waitFor(() => expect(revealItemInDir).toHaveBeenCalledWith(TEST_NOTES_FOLDER_PATH));
  });
});
