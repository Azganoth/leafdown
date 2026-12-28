import { $, browser, expect } from "@wdio/globals";

import { getDiagnosticsSummary } from "../support/diagnostics.js";
import { getDesktopE2ERunContext } from "../support/runContext.js";
import { titledDialog, openMenu } from "../support/ui.js";

describe("desktop diagnostics", () => {
  it("opens Diagnostics through Help and corroborates the summary through real IPC", async () => {
    await openMenu("Help");
    await $("aria/Diagnostics...").click();

    const dialog = titledDialog("Diagnostics");
    await expect(dialog).toBeDisplayed();

    await $("aria/Show summary").click();

    const summaryField = $("aria/Diagnostics summary");
    await expect(summaryField).toHaveValue(expect.stringContaining("Leafdown diagnostics"));

    const summary = await getDiagnosticsSummary();
    const { appIdentifier } = await getDesktopE2ERunContext();
    const summaryText = await summaryField.getValue();

    expect(summary.appIdentifier).toBe(appIdentifier);
    expect(summary.runId).not.toHaveLength(0);
    expect(summaryText).toContain(`Identifier: ${summary.appIdentifier}`);
    expect(summaryText).toContain(`Run: ${summary.runId}`);

    await browser.execute((runId) => {
      console.info(JSON.stringify({ event: "desktopE2eFrontendMarker", runId }));
    }, summary.runId);

    if (process.env.LEAFDOWN_E2E_FORCE_FAILURE === "1") {
      throw new Error("Forced desktop E2E failure for artifact verification.");
    }
  });
});
