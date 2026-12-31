// @vitest-environment happy-dom

import { IDBFactory } from "fake-indexeddb";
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
afterEach(() => {
  installStorage(...original);
  vi.unstubAllGlobals();
});

const phrase = "local travel passphrase";
const open = async (write: boolean, keep = false) => {
  const access = {
    offlineVersion: 1,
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
  await user.click(screen.getByLabelText("API address"));
  await user.paste(url);
  await user.type(screen.getByLabelText("Access token"), "secret");
  if (keep) {
    const keepOffline = screen.getByRole("checkbox", {
      name: "Keep an offline copy on this device",
    });
    await user.click(keepOffline);
    expect(keepOffline).toBeChecked();
    await user.type(screen.getByLabelText(/Local name/u), "Travel");
    await user.click(screen.getByLabelText(/Offline passphrase/u));
    await user.paste(phrase);
  }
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

it("reads hosted licenses without submitting the pairing form or requesting access", async () => {
  const fetch = vi.fn(async (url: string) => new Response(url));
  vi.stubGlobal("fetch", fetch);
  const { user } = renderWithUser(<ConnectedScreen />);
  await user.click(screen.getByRole("button", { name: "Use a one-time code" }));
  const code = screen.getByLabelText("One-time pairing code");
  await user.type(code, "123456");
  const trigger = screen.getByRole("button", { name: "Licenses" });
  await user.click(trigger);
  expect(await screen.findByText("/assets/leafdown-license.txt")).toBeVisible();
  expect(screen.queryByRole("tab", { name: "Cargo" })).toBeNull();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(code).toHaveValue("123456");
  expect(fetch).toHaveBeenCalledTimes(1);
});

describe("connected desktop window", () => {
  it("keeps the local desktop licenses available while connected", async () => {
    const { user, request } = await open(false);
    const fetch = vi.fn(async (url: string) => new Response(url));
    vi.stubGlobal("fetch", fetch);
    request.mockClear();
    await user.click(screen.getByRole("button", { name: "Licenses" }));
    await user.click(await screen.findByRole("tab", { name: "Cargo" }));
    expect(await screen.findByText("/assets/cargo-notices.txt")).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });

  it("cancels, retries and removes a read-only project download without changing the host", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const { user, request, select } = await open(false, true);
    await user.click(screen.getByRole("button", { name: "Offline access" }));
    const dialog = within(await screen.findByRole("dialog"));
    const click = async (name: string) => user.click(await dialog.findByRole("button", { name }));
    expect(dialog.getByText(/1 of 2 documents available offline/u)).toBeVisible();
    const delayed = Promise.withResolvers<Awaited<ReturnType<ConnectedTransport["request"]>>>();
    const respond = request.getMockImplementation()!;
    request.mockImplementation((input) =>
      input.kind === "documents" ? delayed.promise : respond(input),
    );
    await click("Refresh downloads");
    const progress = await dialog.findByRole("progressbar", { name: "Checked 0 of 2 documents" });
    expect(progress).toHaveAttribute("aria-valuenow", "0");
    expect(progress).toHaveAttribute("aria-valuemax", "2");
    await click("Cancel download");
    expect(dialog.queryByRole("progressbar")).toBeNull();
    expect(await dialog.findByText(/Download cancelled/u)).toBeVisible();
    request.mockImplementation(respond);
    delayed.reject(new Error("disconnected"));
    await click("Retry download");
    expect(await dialog.findByText("2 documents available offline")).toBeVisible();
    await click("Remove downloads");
    await click("Cancel");
    await click("Remove downloads");
    await click("Remove from device");
    expect(await dialog.findByText(/0 of 2 documents available offline/u)).toBeVisible();
    await click("Download");
    await dialog.findByText("2 documents available offline");
    await click("Close");
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    await select("Two.md");
    expect(request.mock.calls.every(([input]) => input.method === "GET")).toBe(true);
  });
  it("unlocks pending work after disconnect without restoring host access and syncs only with a new grant", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const { user, request, close } = await open(true, true);
    const click = async (name: string) => user.click(await screen.findByRole("button", { name }));
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.queryByRole("button", { name: "New document" })).toBeNull();
    await user.click(screen.getByText("Task"));
    await user.keyboard("{Control>}s{/Control}");
    await screen.findByText("Saved on this device");
    expect(await close()).toBe(true);
    request.mockClear();
    await click("Disconnect");
    await click("Travel");
    await click("Back to connection options");
    await click("Travel");
    await user.type(screen.getByLabelText(/Offline passphrase/u), phrase);
    await click("Open offline copy");
    await screen.findByText("1 pending save");
    await click("One.md");
    await screen.findByText("Task");
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(request).not.toHaveBeenCalled();
    await click("Reconnect");
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByLabelText("Access token"), "fresh");
    await user.click(dialog.getByRole("button", { name: "Connect" }));
    await screen.findByText("Synced");
    expect(request.mock.calls.filter(([input]) => input.method === "PUT")).toEqual([
      [
        expect.objectContaining({
          path: "One.md",
          operation: expect.any(String),
          revision: '"' + "a".repeat(64) + '"',
        }),
      ],
    ]);
  });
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
  it("keeps both Save and its shortcut inactive offline without a local copy", async () => {
    const { user, request } = await open(true);
    await user.click(screen.getByText("Task"));
    await screen.findByText("Unsaved");
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    request.mockClear();
    await user.keyboard("{Control>}s{/Control}");
    expect(request).not.toHaveBeenCalled();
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
    expect(path).toHaveAttribute("aria-invalid", "true");
    expect(dialog.getByRole("alert")).toHaveTextContent("original file");
    await user.clear(path);
    await user.type(path, "Other.md");
    expect(dialog.queryByRole("alert")).toBeNull();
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
    const keep = await screen.findByRole("button", { name: "Keep editing" });
    await waitFor(() => expect(keep).toHaveFocus());
    await user.click(await screen.findByRole("button", { name: "Discard drafts" }));
    expect(await result).toBe(true);
  });
});
