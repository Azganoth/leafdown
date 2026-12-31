// @vitest-environment happy-dom

import { open } from "@tauri-apps/plugin-dialog";
import { describe, expect, it, vi } from "vitest";

import { type EasyOverview, type Hosting, type HostingStatus } from "@/features/storage";
import { act, renderWithUser, screen } from "@/test/utils/react";

import { HostingPreference } from "./hosting-preference";

const status: HostingStatus = {
  host: "run",
  easyConfiguration: null,
  folder: "C:/Notes",
  url: "https://127.0.0.1:5555/api/v1/id",
  certificateSha256: "fingerprint",
  write: true,
  organize: false,
};

const overview: EasyOverview = {
  active: null,
  inactive: [],
  adapters: [
    { id: "wifi", name: "Wi-Fi", address: "192.168.1.3", suggestedPort: 5555 },
    { id: "lan", name: "Ethernet", address: "10.0.0.4", suggestedPort: 4000 },
  ],
  networkError: null,
  restartError: null,
  restartRequired: false,
};
const active = {
  id: "saved",
  hostname: "book.lancert.test",
  endpoint: { adapter: "wifi", address: "192.168.1.3", port: 8443 },
  expiresAt: 1900000000,
  retryAfter: 0,
  warning: null,
};
const running = {
  ...status,
  easyConfiguration: active.id,
  url: "https://book.lancert.test:8443/api/v1/id",
};

const host = (): Hosting => ({
  easy: vi.fn().mockResolvedValue(overview),
  onEasyProblem: vi.fn().mockResolvedValue(vi.fn()),
  status: vi.fn().mockResolvedValue(null),
  start: vi.fn().mockResolvedValue(status),
  stop: vi.fn().mockResolvedValue(undefined),
  onChanged: vi.fn().mockResolvedValue(vi.fn()),
});

describe("hosting controls", () => {
  it("opens an independent client and requires explicit HTTPS settings before private hosting", async () => {
    const hosting = { ...host(), openConnection: vi.fn(async () => {}) };
    vi.mocked(open)
      .mockResolvedValueOnce(status.folder)
      .mockResolvedValueOnce("D:/cert.pem")
      .mockResolvedValueOnce("D:/private.pem");
    const { user } = renderWithUser(<HostingPreference hosting={hosting} />);
    const click = async (name: string) => user.click(await screen.findByRole("button", { name }));
    await click("Connect to another host");
    expect(hosting.openConnection).toHaveBeenCalledOnce();
    expect(hosting.start).not.toHaveBeenCalled();
    await click("Choose folder");
    const toggle = screen.getByRole("switch", { name: "Allow other devices on a private network" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await user.click(screen.getByRole("button", { name: "Manual setup" }));
    expect(screen.getByRole("button", { name: "Start hosting" })).toBeDisabled();
    await user.type(screen.getByLabelText("HTTPS hostname"), "books.example.org");
    await user.type(screen.getByLabelText("Private IPv4 address"), "10.0.0.3");
    await click("Choose certificate chain");
    await click("Choose private key");
    await click("Easy setup");
    await click("Review setup");
    expect(screen.getByText(/Moving from another address/u)).toHaveTextContent(
      "export each pending draft",
    );
    await user.click(toggle);
    await user.click(toggle);
    await click("Manual setup");
    expect(screen.getByLabelText("HTTPS hostname")).toHaveValue("books.example.org");
    expect(screen.getByText("D:/private.pem")).toBeVisible();
    expect(hosting.start).not.toHaveBeenCalled();
    await click("Start hosting");
    expect(hosting.start).toHaveBeenCalledWith(
      expect.objectContaining({
        remote: {
          chain: "D:/cert.pem",
          key: "D:/private.pem",
          hostname: "books.example.org",
          port: 8443,
          address: "10.0.0.3",
        },
      }),
    );
  });
  it("starts only after folder selection and explicit consent, keeps credentials out of status and stops", async () => {
    const hosting = host();
    vi.mocked(open).mockResolvedValue(status.folder);
    const { user } = renderWithUser(<HostingPreference hosting={hosting} />);
    await user.click(await screen.findByRole("button", { name: "Choose folder" }));
    expect(hosting.start).not.toHaveBeenCalled();
    expect(screen.getByRole("switch", { name: "Allow moves and deletion" })).not.toBeChecked();
    await user.click(screen.getByRole("switch", { name: "Allow creating and editing" }));
    await user.click(screen.getByRole("button", { name: "Start hosting" }));
    expect(hosting.start).toHaveBeenCalledWith({
      folder: status.folder,
      write: true,
      organize: false,
      openLabel: "Open Leafdown",
      stopLabel: "Stop hosting",
      quitLabel: "Quit Leafdown",
    });
    expect(await screen.findByText(status.url)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Show access token" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Stop hosting" }));
    expect(hosting.stop).toHaveBeenCalledOnce();
    expect(await screen.findByRole("button", { name: "Choose folder" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Show access token" })).toBeNull();
  });

  it("keeps the selected folder after a failed start and refreshes on a tray action", async () => {
    const hosting = host();
    vi.mocked(open).mockResolvedValue(status.folder);
    vi.mocked(hosting.start).mockRejectedValue({ kind: "listener" });
    const { user } = renderWithUser(<HostingPreference hosting={hosting} />);
    await user.click(await screen.findByRole("button", { name: "Choose folder" }));
    await user.click(screen.getByRole("button", { name: "Start hosting" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t open a local port");
    expect(screen.getByText(status.folder)).toBeVisible();
    vi.mocked(hosting.status).mockResolvedValue(status);
    vi.mocked(hosting.onChanged).mock.calls[0][0]();
    expect(await screen.findByText(status.url)).toBeVisible();
  });
});

const setup = async (hosting = host()) => {
  vi.mocked(open).mockResolvedValue(status.folder);
  const { user } = renderWithUser(<HostingPreference hosting={hosting} />);
  const click = async (name: string) => user.click(await screen.findByRole("button", { name }));
  const toggle = (name: RegExp) => user.click(screen.getByRole("switch", { name }));
  const consent = async () => {
    await click("Review setup");
    await toggle(/Allow Lancert/u);
    await toggle(/I accept/u);
  };
  await click("Choose folder");
  expect(hosting.easy).not.toHaveBeenCalled();
  await toggle(/Allow other devices/u);
  return { hosting, user, click, toggle, consent };
};

describe("Easy setup", () => {
  it("clears consent and resets the permission limits when the folder changes", async () => {
    const { hosting, click, consent, toggle } = await setup();
    await toggle(/Allow creating/u);
    await toggle(/Allow moves/u);
    await consent();
    vi.mocked(open).mockResolvedValueOnce("C:/Other");
    await click("Choose folder");
    expect(screen.getByRole("switch", { name: /Allow creating/u })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: /Allow moves/u })).not.toBeChecked();
    await click("Review setup");
    expect(screen.getByRole("button", { name: "Register address" })).toBeDisabled();
    expect(vi.mocked(hosting.easy).mock.calls.every(([action]) => action.kind === "inspect")).toBe(
      true,
    );
  });

  it("shows retry guidance for a failed renewal without replacing a usable certificate", async () => {
    const hosting = host();
    vi.mocked(hosting.status).mockResolvedValue(running);
    vi.mocked(hosting.easy).mockResolvedValue({
      ...overview,
      active: { ...active, warning: { kind: "provider" }, retryAfter: 1890000000 },
    });
    renderWithUser(<HostingPreference hosting={hosting} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("last verified certificate");
    expect(screen.getByText(/issuer may be unavailable/u)).toBeVisible();
    expect(screen.queryByText(/renewed certificate is ready/u)).toBeNull();
    expect(hosting.stop).not.toHaveBeenCalled();
  });

  it("discloses only after review and both choices, then waits for a separate read-only start", async () => {
    const { hosting, user, click, toggle, consent } = await setup();
    const port = screen.getByLabelText("Port");
    expect(port).toHaveValue(5555);
    await click("Review setup");
    expect(screen.getByText(/Public certificate logs/u)).toHaveTextContent("192.168.1.3");
    await toggle(/I accept/u);
    expect(screen.getByRole("button", { name: "Register address" })).toBeDisabled();
    await click("Cancel");
    await consent();
    const network = screen.getByRole("combobox", { name: "Network and private address" });
    await user.click(network);
    await screen.findByRole("option", { name: "Ethernet (10.0.0.4)" });
    await user.keyboard("{Escape}");
    expect(network).toHaveFocus();
    expect(network).toHaveTextContent("Wi-Fi (192.168.1.3)");
    expect(screen.getByRole("button", { name: "Register address" })).toBeVisible();
    await user.keyboard("{ArrowDown}{End}{Enter}");
    expect(network).toHaveTextContent("Ethernet (10.0.0.4)");
    expect(screen.queryByRole("button", { name: "Register address" })).toBeNull();
    await user.clear(port);
    await user.type(port, "8443");
    await click("Review setup");
    expect(screen.getByRole("switch", { name: /I accept/u })).not.toBeChecked();
    await toggle(/Allow Lancert to publish the name and 10.0.0.4/u);
    expect(screen.getByRole("button", { name: "Register address" })).toBeDisabled();
    await toggle(/I accept/u);
    expect(vi.mocked(hosting.easy).mock.calls).toEqual([[{ kind: "inspect" }]]);
    vi.mocked(hosting.easy).mockResolvedValue({
      ...overview,
      active: { ...active, endpoint: { adapter: "lan", address: "10.0.0.4", port: 8443 } },
    });
    await click("Register address");
    expect(hosting.easy).toHaveBeenCalledWith({
      kind: "prepare",
      folder: status.folder,
      endpoint: { adapter: "lan", address: "10.0.0.4", port: 8443 },
      replace: null,
      publishAddress: true,
      acceptTerms: true,
    });
    expect(await screen.findByText("https://book.lancert.test:8443")).toBeVisible();
    expect(hosting.start).not.toHaveBeenCalled();
    vi.mocked(hosting.start).mockResolvedValue({ ...running, write: false });
    await click("Start hosting");
    expect(hosting.start).toHaveBeenCalledWith(
      expect.objectContaining({
        folder: status.folder,
        easyConfiguration: "saved",
        write: false,
        organize: false,
      }),
    );
    expect(await screen.findByText(/Use remembered access/u)).toBeVisible();
    expect(screen.getByText(/Use remembered access/u)).toHaveTextContent(
      "Unlock the original offline copy and choose Reconnect",
    );
    expect(screen.getByText(/Browser code/u)).toBeVisible();
  });

  it("keeps Manual available during an outage and requires fresh consent after a failed registration", async () => {
    const { hosting, click, consent } = await setup();
    await consent();
    vi.mocked(hosting.easy).mockRejectedValueOnce({ kind: "provider" });
    await click("Register address");
    expect(await screen.findByRole("alert")).toHaveTextContent("issuer may be unavailable");
    await click("Review setup");
    expect(screen.getByRole("button", { name: "Register address" })).toBeDisabled();
    await click("Manual setup");
    expect(screen.getByLabelText("HTTPS hostname")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(hosting.start).not.toHaveBeenCalled();
  });

  it("keeps the original setup on cancellation and requires separate replacement and retirement", async () => {
    const hosting = host();
    const changed: EasyOverview = {
      ...overview,
      active,
      adapters: [overview.adapters[1]],
      networkError: { kind: "addressChanged" },
    };
    vi.mocked(hosting.easy).mockResolvedValue(changed);
    const { click, consent } = await setup(hosting);
    expect(screen.getByRole("button", { name: "Start hosting" })).toBeDisabled();
    await click("Change address");
    expect(screen.getByText(/Desktop can’t see drafts/u)).toHaveTextContent("linked images");
    expect(screen.getByLabelText("Port")).toHaveValue(8443);
    await consent();
    await click("Keep saved address");
    expect(hosting.easy).toHaveBeenCalledTimes(1);
    await click("Change address");
    await consent();
    const next = {
      ...overview,
      active: { ...active, id: "new", hostname: "new.lancert.test" },
      inactive: [active],
    };
    vi.mocked(hosting.easy).mockResolvedValue(next);
    await click("Register replacement");
    expect(hosting.easy).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "prepare", replace: "saved" }),
    );
    await click("Disable name…");
    expect(screen.getByText(/Only continue if you still control book.lancert.test/u)).toBeVisible();
    await click("Cancel");
    expect(hosting.easy).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "retire" }));
    await click("Disable name…");
    vi.mocked(hosting.easy).mockResolvedValue({ ...next, inactive: [] });
    await click("Permanently disable");
    expect(hosting.easy).toHaveBeenCalledWith({
      kind: "retire",
      configuration: "saved",
      confirm: true,
    });
    expect(hosting.start).not.toHaveBeenCalled();
  });

  it("waits for verified renewal and explicitly restarts at the saved address without carrying permissions forward", async () => {
    const hosting = host();
    vi.mocked(hosting.status).mockResolvedValue(running);
    vi.mocked(hosting.easy).mockResolvedValue({
      ...overview,
      active,
      restartError: { kind: "dns" },
    });
    const { user } = renderWithUser(<HostingPreference hosting={hosting} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Keep hosting running");
    expect(screen.getByText(/Keep DNS protections/u)).toBeVisible();
    vi.mocked(hosting.easy).mockResolvedValue({ ...overview, active, restartRequired: true });
    await act(async () => vi.mocked(hosting.onChanged).mock.calls[0][0]());
    expect(await screen.findByText(/renewed certificate is ready/u)).toBeVisible();
    expect(hosting.stop).not.toHaveBeenCalled();
    vi.mocked(hosting.easy).mockResolvedValue({ ...overview, active });
    await user.click(screen.getByRole("button", { name: "Stop hosting" }));
    expect(hosting.start).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Start hosting" }));
    expect(hosting.start).toHaveBeenCalledWith(
      expect.objectContaining({
        folder: running.folder,
        easyConfiguration: "saved",
        write: false,
        organize: false,
      }),
    );
    expect(vi.mocked(hosting.easy).mock.calls.every(([action]) => action.kind === "inspect")).toBe(
      true,
    );
  });

  it("keeps a DNS warning until inspection verifies the running name again", async () => {
    const hosting = host();
    vi.mocked(hosting.status).mockResolvedValue(running);
    vi.mocked(hosting.easy).mockResolvedValue({ ...overview, active });
    const { user } = renderWithUser(<HostingPreference hosting={hosting} />);
    await screen.findByText(/Browser code/u);
    vi.mocked(hosting.easy).mockResolvedValue({
      ...overview,
      active,
      networkError: { kind: "dns" },
    });
    await act(async () =>
      vi.mocked(hosting.onEasyProblem).mock.calls[0][0]({
        host: running.host,
        easyConfiguration: active.id,
        reason: { kind: "dns" },
      }),
    );
    const retry = screen.getByRole("button", { name: "Check again" });
    expect(screen.getByRole("alert")).toHaveTextContent("DNS protections");
    vi.mocked(hosting.easy).mockResolvedValue({ ...overview, active });
    await act(async () => vi.mocked(hosting.onChanged).mock.calls[0][0]());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(/Browser code/u)).toBeVisible();
    vi.mocked(hosting.easy).mockResolvedValue({
      ...overview,
      active,
      networkError: { kind: "dns" },
    });
    await user.click(retry);
    expect(screen.getByRole("alert")).toHaveTextContent("DNS protections");
    expect(screen.queryByText(/Browser code/u)).toBeNull();
    vi.mocked(hosting.easy).mockResolvedValue({ ...overview, active });
    await user.click(retry);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(/Browser code/u)).toBeVisible();
    expect(hosting.stop).not.toHaveBeenCalled();
  });

  it("ignores stale events and recovers from a disconnected adapter without registering or restarting", async () => {
    const hosting = host();
    vi.mocked(hosting.status).mockResolvedValue(running);
    vi.mocked(hosting.easy).mockResolvedValue({ ...overview, active });
    const { user } = renderWithUser(<HostingPreference hosting={hosting} />);
    await screen.findByText(running.url);
    const problem = vi.mocked(hosting.onEasyProblem).mock.calls[0][0];
    const event = {
      host: running.host,
      easyConfiguration: active.id,
      reason: { kind: "disconnected" },
    } as const;
    await act(async () => problem({ ...event, host: "stale" }));
    expect(screen.queryByRole("alert")).toBeNull();
    vi.mocked(hosting.status).mockResolvedValue(null);
    vi.mocked(hosting.easy).mockResolvedValue({ ...overview, active, networkError: event.reason });
    await act(async () => problem(event));
    expect(await screen.findByRole("button", { name: "Start hosting" })).toBeDisabled();
    vi.mocked(hosting.easy).mockResolvedValue({ ...overview, active });
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(screen.getByRole("button", { name: "Start hosting" })).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(hosting.start).not.toHaveBeenCalled();
    expect(vi.mocked(hosting.easy).mock.calls.every(([action]) => action.kind === "inspect")).toBe(
      true,
    );
  });
  it.each([
    [{ kind: "easy", reason: { kind: "certificate" } }, "certificate warning"],
    [{ kind: "easy", reason: { kind: "dns" } }, "DNS protections"],
    [{ kind: "listener" }, "Free it and retry"],
  ])("keeps the address on failed start %j", async (error, copy) => {
    const hosting = host();
    vi.mocked(hosting.easy).mockResolvedValue({ ...overview, active });
    vi.mocked(hosting.start).mockRejectedValue(error);
    const { click } = await setup(hosting);
    await click("Start hosting");
    expect(await screen.findByRole("alert")).toHaveTextContent(copy);
    expect(screen.getByText("https://book.lancert.test:8443")).toBeVisible();
    expect(screen.getByRole("button", { name: "Manual setup" })).toBeEnabled();
  });
});
