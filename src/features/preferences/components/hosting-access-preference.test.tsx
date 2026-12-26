// @vitest-environment happy-dom

import { QRCodeSVG } from "qrcode.react";
import { describe, expect, it, vi } from "vitest";

import type { GrantRequest, HostingAccess, HostingAccessSummary } from "@/features/storage";
import { act, renderWithUser, screen, waitFor, within } from "@/test/utils/react";

import { HostingAccessPreference } from "./hosting-access-preference";

const fixture = (writable = true) => {
  const current: HostingAccessSummary = {
    host: "active-host",
    easyConfiguration: null,
    origin: "https://127.0.0.1:4444",
    roots: [{ id: "books-id", name: "Books", write: writable, organize: writable }],
    certificateExpiresAt: 4102444800,
    grants: [],
    pairing: null,
    fingerprint: "fingerprint",
    certificate: "cert",
  };
  const access = {
    devices: vi.fn<HostingAccess["devices"]>(async () => []),
    revokeDevice: vi.fn<HostingAccess["revokeDevice"]>(async () => {}),
    updatePairing: vi.fn<HostingAccess["updatePairing"]>(async () => {}),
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
  it("requires a personal browser request, a separate opt-in and a device name", async () => {
    const { access, current } = fixture();
    current.pairing = {
      id: "window",
      root: "books-id",
      expiresAt: 4102444800,
      requests: [{ id: "request", comparison: "001122", approved: null, canRemember: true }],
    };
    const { user } = renderWithUser(<HostingAccessPreference access={access} />);
    const remember = await screen.findByRole("switch", {
      name: "Remember this device for 30 days",
    });
    expect(remember).not.toBeChecked();
    const approve = screen.getByRole("button", { name: "Approve 001122" });
    expect(approve).toBeEnabled();
    await user.click(remember);
    expect(approve).toBeDisabled();
    await user.type(screen.getByLabelText("Device name"), "Personal tablet");
    await user.click(approve);
    expect(access.updatePairing).toHaveBeenCalledWith("active-host", {
      kind: "remember",
      request: "request",
      name: "Personal tablet",
      permissions: { read: true, write: false, moveEntries: false, delete: false },
    });
  });

  it("shows remembered permissions and revokes the lost device with hosting off", async () => {
    const { access } = fixture();
    access.summary.mockResolvedValue(null);
    access.devices.mockResolvedValue([
      {
        id: "device",
        name: "Tablet",
        folder: "Books",
        root: "books-id",
        easyConfiguration: null,
        origin: "https://books.example.org",
        expiresAt: 4102444800,
        permissions: { read: true, write: false, moveEntries: false, delete: false },
      },
    ]);
    const { user } = renderWithUser(<HostingAccessPreference access={access} />);
    expect(await screen.findByText("Tablet")).toBeVisible();
    expect(screen.getByText("Books")).toBeVisible();
    expect(screen.getByText("Read documents, folders and images")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open browser pairing" })).toBeNull();
    access.revokeDevice.mockRejectedValueOnce(new Error("unavailable"));
    await user.click(screen.getByRole("button", { name: "Revoke device Tablet" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("It may still reconnect");
    access.devices.mockResolvedValue([]);
    await user.click(screen.getByRole("button", { name: "Revoke device Tablet" }));
    expect(access.revokeDevice).toHaveBeenCalledWith("device");
    expect(access.revoke).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("Tablet")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ends only the browser session and leaves the device and assistant settings intact", async () => {
    const { access, current } = fixture();
    current.easyConfiguration = "easy-id";
    current.origin = "https://books.example.org:8443";
    const permissions = { read: true, write: false, moveEntries: false, delete: false };
    const request = { host: current.host, root: "books-id", permissions };
    const session = { pairing: false, expiresAt: 4102444800 };
    current.grants = [
      {
        ...session,
        id: "browser",
        device: "device",
        request: { ...request, client: "browser", name: "Tablet" },
      },
      { ...session, id: "assistant", request: { ...request, client: "assistant", name: "Notes" } },
    ];
    access.devices.mockResolvedValue([
      {
        id: "device",
        name: "Tablet",
        folder: "Books",
        root: request.root,
        easyConfiguration: current.easyConfiguration,
        origin: current.origin,
        expiresAt: session.expiresAt,
        permissions,
      },
    ]);
    const { user } = renderWithUser(<HostingAccessPreference access={access} />);
    await user.click(await screen.findByText("Assistant connection settings"));
    await user.click(screen.getByRole("button", { name: "End session for Tablet" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "End session for Tablet" })).toBeNull(),
    );
    expect(access.revoke).toHaveBeenCalledWith("browser");
    expect(access.revokeDevice).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Revoke device Tablet" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Revoke access for Notes" })).toBeVisible();
    expect(screen.getByText("https://books.example.org:8443/mcp/books-id")).toBeVisible();
    expect(screen.queryByText("OAuth client secret")).toBeNull();
  });

  it("shares only the address and approves the matching request with its own permissions", async () => {
    const { access, current } = fixture();
    current.origin = "https://books.example.org:8443";
    access.updatePairing.mockImplementation(async (_, action) => {
      if (action.kind === "open") {
        current.pairing = {
          id: "window",
          root: action.root,
          expiresAt: 4102444800,
          requests: [
            { id: "first", comparison: "012345", approved: null },
            { id: "second", comparison: "678910", approved: null },
          ],
        };
      } else if (action.kind === "close") current.pairing = null;
      else if (current.pairing) {
        const requests = current.pairing.requests;
        if (action.kind === "deny")
          current.pairing.requests = requests.filter((item) => item.id !== action.request);
        else {
          const request = requests.find((item) => item.id === action.request);
          if (request) request.approved = action.permissions;
        }
      }
    });
    const { user } = renderWithUser(
      <>
        <HostingAccessPreference access={access} />
        <QRCodeSVG aria-label="Expected" value="https://books.example.org:8443/" marginSize={4} />
      </>,
    );
    const button = (name: string) => screen.getByRole("button", { name });
    await user.click(await screen.findByRole("button", { name: "Open browser pairing" }));
    expect(access.updatePairing).toHaveBeenCalledWith("active-host", {
      kind: "open",
      root: "books-id",
    });
    expect(screen.getByText("https://books.example.org:8443/")).toBeVisible();
    expect(screen.getByRole("img", { name: "QR code for the HTTPS address" }).innerHTML).toEqual(
      screen.getByRole("img", { name: "Expected" }).innerHTML,
    );
    const first = within(screen.getByRole("group", { name: /012345/u }));
    const second = within(screen.getByRole("group", { name: /678910/u }));
    for (const toggle of first.getAllByRole("switch")) expect(toggle).not.toBeChecked();
    await user.click(first.getByRole("switch", { name: "Create folders and write documents" }));
    for (const toggle of second.getAllByRole("switch")) expect(toggle).not.toBeChecked();
    await user.click(button("Approve 012345"));
    expect(access.updatePairing).toHaveBeenCalledWith("active-host", {
      kind: "approve",
      request: "first",
      permissions: { read: true, write: true, moveEntries: false, delete: false },
    });
    expect(first.getByText(/Waiting for the browser/u)).toBeVisible();
    await user.click(button("Deny 678910"));
    expect(access.updatePairing).toHaveBeenCalledWith("active-host", {
      kind: "deny",
      request: "second",
    });
    expect(screen.queryByText("678910")).toBeNull();
    await user.click(button("Close pairing"));
    expect(access.updatePairing).toHaveBeenCalledWith("active-host", {
      kind: "close",
      window: "window",
    });
    expect(screen.queryByText("012345")).toBeNull();
    expect(access.grant).not.toHaveBeenCalled();
  });

  it("keeps loopback pairing local and reports stale approvals", async () => {
    const { access, current } = fixture(false);
    current.pairing = {
      id: "window",
      root: "books-id",
      expiresAt: 4102444800,
      requests: [{ id: "request", comparison: "001122", approved: null }],
    };
    access.updatePairing.mockRejectedValueOnce({ kind: "pairingChanged" });
    const { user } = renderWithUser(<HostingAccessPreference access={access} />);
    await user.click(await screen.findByRole("button", { name: "Approve 001122" }));
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(access.updatePairing).toHaveBeenCalledWith("active-host", {
      kind: "approve",
      request: "request",
      permissions: { read: true, write: false, moveEntries: false, delete: false },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/Pairing changed/u);
  });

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
    expect(screen.getByText("Expected OAuth issuer")).toBeVisible();
    expect(screen.getByText("read write")).toBeVisible();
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
    await user.click(screen.getByText("Assistant connection settings"));
    expect(screen.getByText("https://127.0.0.1:4444/mcp/books-id")).toBeVisible();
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
