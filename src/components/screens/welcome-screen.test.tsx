// @vitest-environment happy-dom

import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { describe, expect, it, vi } from "vitest";

import { useRecentItemsStore } from "@/features/preferences";
import { openFolderContextAtPath, openMarkdownFileAtPath } from "@/features/session";
import { setDefaultRecentItems } from "@/test/utils/appStores";
import { withMacUserAgent, withWindowsUserAgent } from "@/test/utils/platform";
import { render, renderWithUser, screen, waitFor, within } from "@/test/utils/react";

import { WelcomeScreen } from "./welcome-screen";

vi.mock("@/features/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/session")>()),
  openMarkdownFileAtPath: vi.fn(async () => true),
  openFolderContextAtPath: vi.fn(async () => true),
}));

describe("recent item menus", () => {
  it.each([
    ["file", "C:/Notes/Diary.md", openMarkdownFileAtPath],
    ["folder", "C:/Archive", openFolderContextAtPath],
  ] as const)(
    "acts on the indicated %s and removes only its history entry",
    async (kind, path, open) => {
      setDefaultRecentItems({
        recentFiles: [{ path: "C:/Notes/Diary.md" }],
        recentFolders: [{ path: "C:/Archive" }],
      });
      const { user } = renderWithUser(<WelcomeScreen />);
      const target = screen.getByText(kind === "file" ? "Diary.md" : "Archive");
      const button = target.closest("button")!;
      const location = "Open " + kind + " location";
      const remove = "Remove from recent " + kind + "s";
      await user.pointer({ target, keys: "[MouseRight]" });
      const menu = screen.getByRole("menu");
      expect(
        within(menu)
          .getAllByRole("group")
          .map((group) =>
            within(group)
              .getAllByRole("menuitem")
              .map((item) => item.textContent),
          ),
      ).toEqual([["Open"], [location, "Copy path"], [remove]]);
      expect(within(menu).getAllByRole("separator")).toHaveLength(2);
      await user.keyboard("{Escape}");
      await waitFor(() => expect(button).toHaveFocus());
      expect(open).not.toHaveBeenCalled();
      await user.keyboard("{Shift>}{F10}{/Shift}");
      await user.click(screen.getByRole("menuitem", { name: location }));
      expect(revealItemInDir).toHaveBeenCalledExactlyOnceWith(path);
      await waitFor(() => expect(button).toHaveFocus());
      await user.keyboard("{ContextMenu}");
      await user.click(screen.getByRole("menuitem", { name: "Copy path" }));
      expect(await navigator.clipboard.readText()).toBe(path);
      await waitFor(() => expect(button).toHaveFocus());
      await user.keyboard("{ContextMenu}");
      await user.click(screen.getByRole("menuitem", { name: "Open" }));
      expect(open).toHaveBeenCalledExactlyOnceWith(path);
      await waitFor(() => expect(button).toHaveFocus());
      await user.keyboard("{ContextMenu}");
      await user.click(screen.getByRole("menuitem", { name: remove }));
      await waitFor(() => expect(target).not.toBeInTheDocument());
      const state = useRecentItemsStore.getState();
      expect(state.recentFiles).toHaveLength(kind === "file" ? 0 : 1);
      expect(state.recentFolders).toHaveLength(kind === "folder" ? 0 : 1);
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /Remove .* from recent/u })).toHaveFocus(),
      );
    },
  );
});

describe("WelcomeScreen shortcuts", () => {
  it.each([
    ["Windows", withWindowsUserAgent, "Ctrl+Shift+O", ["Ctrl", "Shift", "O"]],
    ["macOS", withMacUserAgent, "Shift+Command+O", ["⇧", "⌘", "O"]],
  ] as const)("shows the Open folder shortcut on %s", async (_, platform, name, labels) => {
    await platform(() => {
      render(<WelcomeScreen />);
      const button = screen.getByRole("button", { name: "Open folder" });
      expect(button).toHaveAccessibleDescription(name);
      expect(
        [...button.querySelectorAll('[data-slot="keycap"]')].map((key) => key.textContent),
      ).toEqual(labels);
      expect(button).not.toHaveTextContent("Mod");
    });
  });
});
