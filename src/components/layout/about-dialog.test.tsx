// @vitest-environment happy-dom

import { openUrl } from "@tauri-apps/plugin-opener";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithUser, screen, waitFor, within } from "@/test/utils/react";

import { AboutDialog } from "./about-dialog";

describe("about-dialog", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the app version", async () => {
    renderWithUser(<AboutDialog open onOpenChange={vi.fn()} />);

    expect(screen.getByRole("dialog", { name: "Leafdown" })).toBeInTheDocument();
    expect(await screen.findByText("0.0.0-test")).toBeInTheDocument();
    expect(screen.getByText("GPL-3.0-or-later")).toBeInTheDocument();
  });

  it("opens the repository and the license externally", async () => {
    const { user } = renderWithUser(<AboutDialog open onOpenChange={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Repository" }));
    await user.click(screen.getByRole("button", { name: "GPL-3.0-or-later" }));

    expect(vi.mocked(openUrl)).toHaveBeenCalledWith("https://github.com/Azganoth/leafdown");
    expect(vi.mocked(openUrl)).toHaveBeenCalledWith("https://www.gnu.org/licenses/gpl-3.0.html");
  });

  it("opens the bundled desktop notices and returns focus to About", async () => {
    const fetch = vi.fn(async (url: string) => new Response(url));
    vi.stubGlobal("fetch", fetch);
    const { user } = renderWithUser(<AboutDialog open onOpenChange={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: "Licenses" });
    expect(fetch).not.toHaveBeenCalled();
    await user.click(trigger);
    const dialog = within(await screen.findByRole("dialog", { name: "Licenses and source" }));
    await dialog.findByText("/assets/leafdown-license.txt");
    await user.click(dialog.getByRole("tab", { name: "Cargo" }));
    expect(await dialog.findByText("/assets/cargo-notices.txt")).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.getByRole("dialog", { name: "Leafdown" })).toBeVisible();
  });
});
