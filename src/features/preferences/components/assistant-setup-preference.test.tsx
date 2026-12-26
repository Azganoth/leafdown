// @vitest-environment happy-dom

import { open } from "@tauri-apps/plugin-dialog";
import { describe, expect, it, vi } from "vitest";

import { renderWithUser, screen } from "@/test/utils/react";

import { AssistantSetupPreference } from "./assistant-setup-preference";

const FOLDER = "C:\\Writing Room\\Test Notes";
const EXECUTABLE = "C:\\Program Files\\Leafdown\\leafdown.exe";

describe("assistant setup", () => {
  it("copies the exact selected folder and executable as separate, read-only stdio arguments", async () => {
    vi.mocked(open).mockResolvedValue(FOLDER);
    const prepareLocal = vi.fn(async () => ({ executable: EXECUTABLE, writable: true }));
    const { user } = renderWithUser(<AssistantSetupPreference prepareLocal={prepareLocal} />);
    expect(screen.queryByRole("button", { name: "Copy configuration" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Choose assistant folder" }));
    expect(prepareLocal).toHaveBeenCalledWith(FOLDER);
    const copyConfig = async () => {
      await user.click(await screen.findByRole("button", { name: "Copy configuration" }));
      return JSON.parse(await navigator.clipboard.readText()) as unknown;
    };
    expect(await copyConfig()).toEqual({
      mcpServers: {
        leafdown: {
          type: "stdio",
          tools: ["*"],
          command: EXECUTABLE,
          args: ["--mcp-stdio", FOLDER],
        },
      },
    });
    await user.click(screen.getByRole("switch", { name: "Create new Markdown files" }));
    await user.click(
      screen.getByRole("switch", { name: "Create folders and copy Markdown files" }),
    );
    await user.click(screen.getByRole("button", { name: "Claude Desktop" }));
    expect(await copyConfig()).toEqual({
      mcpServers: {
        leafdown: { command: EXECUTABLE, args: ["--mcp-stdio", FOLDER, "--create", "--organize"] },
      },
    });
  });

  it("resets permission flags when the folder changes and explains unsupported writes", async () => {
    vi.mocked(open).mockResolvedValueOnce(FOLDER).mockResolvedValueOnce("D:\\Test Notes");
    const prepareLocal = vi
      .fn<() => Promise<{ executable: string; writable: boolean }>>()
      .mockResolvedValueOnce({ executable: EXECUTABLE, writable: true })
      .mockResolvedValueOnce({ executable: EXECUTABLE, writable: false });
    const { user } = renderWithUser(<AssistantSetupPreference prepareLocal={prepareLocal} />);
    const choose = screen.getByRole("button", { name: "Choose assistant folder" });
    await user.click(choose);
    await user.click(await screen.findByRole("switch", { name: "Edit existing Markdown files" }));
    await user.click(choose);
    expect(await screen.findByText(/Only read access is available/u)).toBeVisible();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByLabelText("Local MCP configuration")).not.toHaveTextContent("--update");
  });

  it("keeps the hosted guidance usable without contacting a host or preparing local access", async () => {
    const prepareLocal = vi.fn();
    const { user } = renderWithUser(<AssistantSetupPreference prepareLocal={prepareLocal} />);
    await user.click(screen.getByRole("button", { name: "Hosted (HTTPS)" }));
    expect(screen.getByText(/If the host is unavailable/u)).toBeVisible();
    await user.click(screen.getByText("Test access in your assistant"));
    expect(screen.getByText(/successful list and read calls/u)).toBeVisible();
    expect(prepareLocal).not.toHaveBeenCalled();
  });

  it("withholds Copilot configurations that could expand into a different path", async () => {
    vi.mocked(open).mockResolvedValue("C:\\Notes\\${USERNAME}");
    const prepareLocal = vi.fn(async () => ({ executable: EXECUTABLE, writable: true }));
    const { user } = renderWithUser(<AssistantSetupPreference prepareLocal={prepareLocal} />);
    await user.click(screen.getByRole("button", { name: "Choose assistant folder" }));
    expect(await screen.findByText(/Copilot can expand/u)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Copy configuration" })).toBeNull();
  });
});
