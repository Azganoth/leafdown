import { $, browser, expect } from "@wdio/globals";

import { ACTIVE_EDITOR, chooseNamedFolder } from "../support/namedFolders.js";
import { countDocumentTabs } from "../support/ui.js";

describe("desktop named folders after restart", () => {
  it("reopens the window left at quit and restores a parked folder only when selected", async () => {
    await expect($(ACTIVE_EDITOR)).toHaveText(expect.stringContaining("Studies draft marker"));
    expect(await browser.getWindowHandles()).toHaveLength(1);
    expect(await countDocumentTabs()).toBe(1);
    await chooseNamedFolder("Personal notes");
    expect(await countDocumentTabs()).toBe(1);
    await expect($(ACTIVE_EDITOR)).toHaveText(
      expect.stringContaining("Personal untitled draft marker"),
    );
  });
});
