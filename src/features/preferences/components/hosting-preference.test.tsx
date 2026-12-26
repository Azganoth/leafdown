// @vitest-environment happy-dom

import { open } from "@tauri-apps/plugin-dialog";
import { describe, expect, it, vi } from "vitest";

import { type Hosting, type HostingStatus } from "@/features/storage";
import { renderWithUser, screen } from "@/test/utils/react";

import { HostingPreference } from "./hosting-preference";

const status: HostingStatus = {
  folder: "C:/Notes",
  url: "https://127.0.0.1:5555/api/v1/id",
  certificateSha256: "fingerprint",
  write: true,
  organize: false,
};

const host = (): Hosting => ({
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
    expect(screen.getByRole("button", { name: "Start hosting" })).toBeDisabled();
    await user.type(screen.getByLabelText("HTTPS hostname"), "books.example.org");
    await user.type(screen.getByLabelText("Private IPv4 address"), "10.0.0.3");
    await click("Choose certificate chain");
    await click("Choose private key");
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
