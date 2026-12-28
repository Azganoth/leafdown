import { $, browser, expect } from "@wdio/globals";
import { readFile, readdir, rmdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Key } from "webdriverio";

import { editAndSave, listRevisions, readRevision } from "../support/revisionHistory.js";
import { getDesktopE2ERunContext } from "../support/runContext.js";
import { titledDialog, openRecentPath } from "../support/ui.js";

describe("local revision history after restart", () => {
  it("recovers prior saves, clears them in Preferences, and reports an unavailable store", async () => {
    const { appIdentifier, historyDocumentPath } = await getDesktopE2ERunContext();
    await openRecentPath(historyDocumentPath);
    const revisions = await listRevisions(historyDocumentPath);
    expect(revisions).toHaveLength(3);
    expect(await readRevision(historyDocumentPath, revisions[2].id)).toBe(
      "Original history text.\n",
    );
    const current = await readFile(historyDocumentPath, "utf8");

    await browser.keys([Key.Ctrl, ",", Key.NULL]);
    await $("aria/Files").click();
    const preferences = titledDialog("Preferences");
    await preferences.$("button=Clear all history").scrollIntoView();
    await preferences.$("button=Clear all history").click();
    await titledDialog("Clear all document history?").$("button=Clear all history").click();
    await expect($('[data-slot="toast"][data-type="success"]')).toHaveText(
      expect.stringContaining("Cleared local document history."),
    );
    expect(await listRevisions(historyDocumentPath)).toEqual([]);
    expect(await readFile(historyDocumentPath, "utf8")).toBe(current);
    await browser.keys(Key.Escape);

    const localData = path.join(process.env.LOCALAPPDATA!, appIdentifier);
    const storeName = (await readdir(localData)).find((name) =>
      /^revision-history(?:\.dev)?$/u.test(name),
    );
    expect(storeName).toBeDefined();
    const store = path.join(localData, storeName!);
    await rmdir(store);
    await writeFile(store, "Blocked by a file.");
    try {
      await editAndSave("Saved while history is unavailable.");
      await expect($('[data-slot="toast"][data-type="warning"]')).toHaveText(
        expect.stringContaining("Document saved, but the version was not added to local history."),
      );
      expect(await readFile(historyDocumentPath, "utf8")).toContain(
        "Saved while history is unavailable.",
      );
    } finally {
      await unlink(store);
    }
  });
});
