// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithUser, screen, waitFor } from "@/test/utils/react";

import { LicensesDialog } from "./licenses-dialog";

describe("Licenses and source", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("does not direct an untagged build to an older release", async () => {
    vi.stubEnv("VITE_LEAFDOWN_VERSION", "");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("License")),
    );
    const { user } = renderWithUser(<LicensesDialog />);
    await user.click(screen.getByRole("button", { name: "Licenses" }));
    expect(await screen.findByText(/no release source link/u)).toBeVisible();
    expect(screen.queryByText(/releases\/tag/u)).toBeNull();
  });

  it("reads the web notices as text, with keyboard navigation and a copyable source release", async () => {
    vi.stubEnv("VITE_LEAFDOWN_VERSION", "1.2.3");
    const fetch = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(
      async (url) => new Response(`<a>${url}</a>`),
    );
    vi.stubGlobal("fetch", fetch);
    const { user } = renderWithUser(<LicensesDialog compact />);
    await user.tab();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("<a>/assets/leafdown-license.txt</a>")).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("tab", { name: "Cargo" })).toBeNull();
    await waitFor(() => expect(screen.getByRole("tab", { name: "Leafdown" })).toHaveFocus());
    await user.keyboard("{ArrowRight}{Enter}");
    expect(await screen.findByText("<a>/assets/npm-notices.txt</a>")).toBeVisible();
    await user.keyboard("{ArrowRight}{Enter}");
    expect(await screen.findByText("<a>/assets/blocksuite-notices.txt</a>")).toBeVisible();
    await user.tab();
    expect(screen.getByRole("tabpanel", { name: "BlockSuite" })).toHaveFocus();
    expect(screen.getByText(/Leafdown-1\.2\.3-source\.tar\.gz/u)).toBeVisible();
    const release = "https://github.com/Azganoth/leafdown/releases/tag/v1.2.3";
    expect(screen.getByText(release)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Copy release link" }));
    expect(await navigator.clipboard.readText()).toBe(release);
    expect(fetch).toHaveBeenCalledTimes(3);
    for (const [, options] of fetch.mock.calls) {
      expect(options).toMatchObject({ credentials: "omit", redirect: "error" });
    }
  });

  it("cancels pending requests and allows a missing notice to be retried", async () => {
    const fetch = vi
      .fn<typeof window.fetch>()
      .mockReturnValueOnce(Promise.withResolvers<Response>().promise)
      .mockResolvedValueOnce(new Response("Missing", { status: 404 }))
      .mockRejectedValueOnce(new TypeError("Offline"))
      .mockResolvedValueOnce(new Response("Recovered"));
    vi.stubGlobal("fetch", fetch);
    const { user } = renderWithUser(<LicensesDialog />);
    await user.click(screen.getByRole("button", { name: "Licenses" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Loading license text");
    const first = fetch.mock.calls[0][1]?.signal;
    await user.click(screen.getByRole("tab", { name: "npm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load this notice");
    await waitFor(() => expect(first?.aborted).toBe(true));
    await user.click(screen.getByRole("tab", { name: "Leafdown" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load this notice");
    await user.click(screen.getByRole("tab", { name: "npm" }));
    expect(await screen.findByText("Recovered")).toBeVisible();
  });
});
