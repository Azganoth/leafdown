// @vitest-environment happy-dom

import { describe, expect, it, vi } from "vitest";

import type { GrantRequest, HostingAccess, HostingAccessSummary } from "@/features/storage";
import { act, renderWithUser, screen, waitFor } from "@/test/utils/react";

import { HostingAccessPreference } from "./hosting-access-preference";

const fixture = (writable = true) => {
  const current: HostingAccessSummary = {
    host: "active-host",
    origin: "https://127.0.0.1:4444",
    roots: [{ id: "books-id", name: "Books", write: writable, organize: writable }],
    certificateExpiresAt: 4102444800,
    grants: [],
    fingerprint: "fingerprint",
    certificate: "cert",
  };
  const access = {
    summary: vi.fn<HostingAccess["summary"]>(async () => current),
    grant: vi.fn(async (request: GrantRequest) => {
      const grant = {
        request,
        id: "grant-id",
        pairing: request.client === "browser",
        expiresAt: 1800000000,
      };
      current.grants.push(grant);
      return { grant, credential: "test-token" };
    }),
    revoke: vi.fn(async (id: string) => {
      current.grants = current.grants.filter((grant) => grant.id !== id);
    }),
    onChanged: vi.fn<HostingAccess["onChanged"]>(async () => vi.fn<() => void>()),
  };
  return { access, current };
};

describe("connected folder access", () => {
  it("refreshes consumed codes, logout and certificate expiry without refocusing", async () => {
    const { access, current } = fixture();
    current.roots[0].organize = false;
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const { user } = renderWithUser(<HostingAccessPreference access={access} />);
      await user.type(await screen.findByRole("textbox"), "Paired");
      expect(screen.queryByRole("switch", { name: "Delete" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Grant access" }));
      expect(await screen.findByText("test-token")).toBeVisible();
      const tick = () =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(5000);
        });
      const grant = current.grants[0];
      access.summary.mockResolvedValue({ ...current, grants: [{ ...grant, pairing: false }] });
      await tick();
      expect(screen.queryByText("Waiting for pairing")).not.toBeInTheDocument();
      expect(screen.queryByText("test-token")).not.toBeInTheDocument();
      expect(screen.getByText("Paired")).toBeVisible();
      access.summary.mockResolvedValue({ ...current, grants: [] });
      await tick();
      expect(screen.queryByText("Paired")).not.toBeInTheDocument();
      access.summary.mockResolvedValue({ ...current, certificateExpiresAt: 1 });
      await tick();
      expect(screen.getByRole("alert")).toHaveTextContent(/certificate expired/u);
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("pairs a read-only browser, hides the secret and revokes just that grant", async () => {
    const { access } = fixture();
    const { user } = renderWithUser(<HostingAccessPreference access={access} />);
    const name = await screen.findByRole("textbox", { name: "Client name" });
    const issue = screen.getByRole("button", { name: "Grant access" });
    expect(issue).toBeDisabled();
    await user.type(name, "Library");
    await user.click(issue);
    expect(await screen.findByText("test-token")).toBeVisible();
    expect(access.grant).toHaveBeenCalledWith({
      host: "active-host",
      root: "books-id",
      name: "Library",
      client: "browser",
      permissions: { read: true, write: false, moveEntries: false, delete: false },
    });
    await user.click(screen.getByRole("button", { name: "Hide credential" }));
    await user.click(screen.getByRole("button", { name: "Refresh access" }));
    expect(screen.queryByText("test-token")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Revoke access for Library" }));
    expect(access.revoke).toHaveBeenCalledWith("grant-id");
    await waitFor(() => expect(screen.queryByText("Library")).not.toBeInTheDocument());
  });

  it("separates move, delete and write access and retains failed revocations", async () => {
    const { access } = fixture();
    access.revoke.mockRejectedValueOnce(new Error("private detail"));
    const { user } = renderWithUser(<HostingAccessPreference access={access} />);
    await user.type(await screen.findByRole("textbox"), "Work");
    expect(screen.queryByRole("switch", { name: /Read documents/u })).toBeNull();
    expect(screen.getByText("Read documents, folders and images")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Desktop" }));
    expect(screen.queryByRole("switch", { name: /Read documents/u })).toBeNull();
    await user.click(screen.getByRole("switch", { name: "Move and rename" }));
    await user.click(screen.getByRole("button", { name: "Grant access" }));
    expect(await screen.findByText("Access token")).toBeVisible();
    expect(access.grant).toHaveBeenCalledWith(
      expect.objectContaining({
        client: "desktop",
        permissions: { read: true, write: false, moveEntries: true, delete: false },
      }),
    );
    await user.click(screen.getByRole("button", { name: "Revoke access for Work" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not revoke/u);
    expect(screen.queryByText("private detail")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revoke access for Work" })).toBeEnabled();
  });

  it("hides changes on read-only roots and clears credentials when hosting stops", async () => {
    const { access } = fixture(false);
    const { user } = renderWithUser(<HostingAccessPreference access={access} />);
    await user.type(await screen.findByRole("textbox"), "Tablet");
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Grant access" }));
    expect(await screen.findByText("test-token")).toBeVisible();
    access.summary.mockResolvedValue(null);
    await user.click(screen.getByRole("button", { name: "Refresh access" }));
    await waitFor(() => expect(screen.queryByText("test-token")).not.toBeInTheDocument());
  });

  it("starts assistants read-only and shows only supported tools and OAuth credentials", async () => {
    const { access } = fixture();
    const { user } = renderWithUser(<HostingAccessPreference access={access} />);
    await user.type(await screen.findByRole("textbox"), "Notes");
    await user.click(screen.getByRole("switch", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Assistant" }));
    const write = screen.getByRole("switch", { name: /Create, copy and edit/u });
    expect(write).not.toBeChecked();
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    await user.click(write);
    await user.click(screen.getByRole("button", { name: "Grant access" }));
    expect(await screen.findByText("https://127.0.0.1:4444/mcp/books-id")).toBeVisible();
    expect(screen.getByText("grant-id")).toBeVisible();
    expect(screen.getByText("OAuth client secret")).toBeVisible();
    expect(screen.getByText("test-token")).toBeVisible();
    expect(screen.queryByText("Access token")).not.toBeInTheDocument();
    expect(access.grant).toHaveBeenCalledWith(
      expect.objectContaining({
        client: "assistant",
        permissions: { read: true, write: true, moveEntries: false, delete: false },
      }),
    );
    await user.click(screen.getByRole("button", { name: "Hide credential" }));
    expect(screen.queryByText("test-token")).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Delete" })).not.toBeChecked();
  });

  it("reports stale configuration without revealing internal errors", async () => {
    const { access } = fixture();
    access.grant.mockRejectedValueOnce({ kind: "hostChanged" });
    const { user } = renderWithUser(<HostingAccessPreference access={access} />);
    await user.type(await screen.findByRole("textbox"), "Reader");
    await user.click(screen.getByRole("button", { name: "Grant access" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Hosting changed/u);
  });
});
