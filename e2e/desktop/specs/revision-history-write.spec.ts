import { browser, expect } from "@wdio/globals";

import { editAndSave, listRevisions, readRevision } from "../support/revisionHistory.js";
import { getDesktopE2ERunContext } from "../support/runContext.js";
import { openRecentPath } from "../support/ui.js";

describe("local revision history", () => {
  it("archives the original bytes and each changed save", async () => {
    const { historyDocumentPath } = await getDesktopE2ERunContext();
    await openRecentPath(historyDocumentPath);

    expect(await listRevisions(historyDocumentPath)).toEqual([]);
    await editAndSave("First saved history text.");
    await browser.waitUntil(async () => (await listRevisions(historyDocumentPath)).length === 2);
    await editAndSave("Second saved history text.");
    await browser.waitUntil(async () => (await listRevisions(historyDocumentPath)).length === 3);

    const revisions = await listRevisions(historyDocumentPath);
    expect(await readRevision(historyDocumentPath, revisions[2].id)).toBe(
      "Original history text.\n",
    );
    expect(await readRevision(historyDocumentPath, revisions[1].id)).toContain(
      "First saved history text.",
    );
    expect(await readRevision(historyDocumentPath, revisions[0].id)).toContain(
      "Second saved history text.",
    );
  });
});
