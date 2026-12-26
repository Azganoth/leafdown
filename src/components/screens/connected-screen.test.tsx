// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  documentProvider,
  filePlatform,
  installStorage,
  sessionPlatform,
  type ConnectedTransport,
  type DesktopConnection,
} from "@/features/storage";
import { act, renderWithUser, screen, waitFor, within } from "@/test/utils/react";

import { ConnectedScreen } from "./connected-screen";

const original = [documentProvider, filePlatform, sessionPlatform] as const;
afterEach(() => installStorage(...original));

const open = async (write: boolean) => {
  const access = {
    root: "699852df-3b5d-4197-9db2-054f7add50a3",
    name: "My books",
    permissions: { read: true, write, moveEntries: false, delete: false },
    expiresAt: 2_000_000_000,
  };
  const origin = "https://books.example.test";
  const files = ["One.md", "Two.md"].map((path) => ({ path, directory: false }));
  const request = vi.fn<ConnectedTransport["request"]>(async ({ kind, path }) => ({
    status: 200,
    paired: false,
    revision: '"' + "a".repeat(64) + '"',
    body: new TextEncoder().encode(
      kind === "session"
        ? JSON.stringify(access)
        : kind === "directories"
          ? JSON.stringify(files)
          : "---\ntitle: Original\n---\n\n# " +
            path +
            "\n\n::: details Read more\nDetails.\n:::\n\n- [ ] Task\n",
    ),
  }));
  const disconnect = vi.fn(async () => {});
  const onClose = vi.fn<DesktopConnection["onClose"]>(async () => vi.fn<() => void>());
  const connect = vi.fn<DesktopConnection["connect"]>(async () => ({
    origin,
    request,
    disconnect,
  }));
  const { user } = renderWithUser(<ConnectedScreen desktop={{ connect, onClose }} />);
  const url = origin + "/api/v1/" + access.root;
  await user.type(screen.getByLabelText("API address"), url);
  await user.type(screen.getByLabelText("Access token"), "secret");
  await user.click(screen.getByRole("button", { name: "Connect" }));
  await screen.findByText(origin);
  expect(connect).toHaveBeenCalledWith({ url, token: "secret", certificate: undefined });
  const select = async (name: string) => {
    await user.click(await screen.findByRole("treeitem", { name }));
    await screen.findByRole("heading", { name });
  };
  await select("One.md");
  return { user, request, disconnect, select, close: onClose.mock.calls[0][0] };
};

describe("connected desktop window", () => {
  it("keeps a read-only grant selectable without editing controls or save requests", async () => {
    const { user, request, disconnect, close } = await open(false);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New document" })).toBeNull();
    expect(screen.getByText("title: Original")).toBeVisible();
    expect(screen.getByDisplayValue("Read more")).toHaveAttribute("readonly");
    const task = screen.getByText("Task");
    expect(task.closest(".ProseMirror")).toHaveAttribute("contenteditable", "false");
    await user.click(task);
    await user.keyboard("wrong{Control>}s{/Control}");
    expect(screen.queryByText("Unsaved")).toBeNull();
    expect(request.mock.calls.every(([input]) => input.method === "GET")).toBe(true);
    expect(await close()).toBe(true);
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(disconnect).toHaveBeenCalledOnce();
    await screen.findByLabelText("Access token");
  });

  it("blocks reload with active and parked drafts and routes Save As to a new path", async () => {
    const { user, request, select, close } = await open(true);
    const reload = () => {
      for (const key of ["r", "F5"]) {
        const event = new KeyboardEvent("keydown", { key, ctrlKey: key === "r", cancelable: true });
        window.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
      }
    };
    await user.click(screen.getByText("Task"));
    await screen.findByText("Unsaved");
    reload();
    await select("Two.md");
    await screen.findByText("Unsaved drafts");
    reload();
    await user.keyboard("{Control>}{Shift>}s{/Shift}{/Control}");
    const dialog = within(await screen.findByRole("dialog"));
    expect(request.mock.calls.every(([input]) => input.method === "GET")).toBe(true);
    const path = dialog.getByLabelText("Relative path");
    await user.clear(path);
    await user.type(path, "Other.md");
    await user.click(dialog.getByRole("button", { name: "Save as new file" }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ method: "PUT", path: "Other.md", revision: "*" }),
      ),
    );
    let result!: Promise<boolean>;
    act(() => {
      result = close();
    });
    await user.click(await screen.findByRole("button", { name: "Discard drafts" }));
    expect(await result).toBe(true);
  });
});
