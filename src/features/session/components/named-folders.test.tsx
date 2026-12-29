// @vitest-environment happy-dom

import { describe, expect, it, vi } from "vitest";

import { selectFolderContextPath } from "@/features/folder-context";
import { createFolderContext } from "@/test/factories/folderContext";
import { setDefaultSession } from "@/test/utils/appStores";
import { renderWithUser, screen, waitFor, within } from "@/test/utils/react";

import { addNamedFolder, updateNamedFolder } from "../services/namedFolderForms";
import {
  activateNamedFolder,
  createFileBookmark,
  keepNamedFolder,
  removeNamedFolder,
} from "../services/namedFolderWorkflows";
import { useNamedFoldersStore } from "../stores/namedFolders";
import { NamedFolderSelector, NamedFoldersDialog, NamedFoldersList } from "./named-folders";

vi.mock("../services/namedFolderWorkflows", () => ({
  showNamedFolders: () => useNamedFoldersStore.setState({ dialogOpen: true }),
  runNamedFolderAction: async (action: () => Promise<unknown>) => action(),
  createFileBookmark: vi.fn(async () => "file"),
  activateNamedFolder: vi.fn(async () => true),
  keepNamedFolder: vi.fn(async () => true),
  renameNamedFolder: vi.fn(async () => undefined),
  locateNamedFolder: vi.fn(async () => undefined),
  removeNamedFolder: vi.fn(async () => undefined),
}));

vi.mock("../services/namedFolderForms", () => ({
  addNamedFolder: vi.fn(async () => "new"),
  updateNamedFolder: vi.fn(async (entry: { id: string }) => entry.id),
}));
vi.mock("@/features/folder-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/folder-context")>()),
  selectFolderContextPath: vi.fn(async () => "C:/Picked"),
}));

const folder = {
  id: "personal",
  name: "Personal notes",
  path: "C:/Notes",
  windowLabel: null,
  contextId: "personal",
  hasUnsavedDrafts: true,
};

describe("named folder controls", () => {
  it("shows resumable tabs only on parked folders on Welcome", () => {
    useNamedFoldersStore.setState({
      folders: [
        { ...folder, tabCount: 2 },
        { ...folder, id: "single", name: "Single", tabCount: 1 },
        { ...folder, id: "empty", name: "Empty", tabCount: 0 },
        { ...folder, id: "open", name: "Open", windowLabel: "other", tabCount: 3 },
        { ...folder, id: "file", name: "Note", isFile: true, contextId: null },
      ],
    });
    renderWithUser(<NamedFoldersList />);
    expect(screen.getAllByText(/^Resume /u)).toHaveLength(2);
    expect(screen.getByText("Resume 1 tab")).toBeVisible();
    expect(screen.getByText("Resume 2 tabs")).toBeVisible();
  });
  it("limits Welcome to five shortcuts and offers the complete list", async () => {
    useNamedFoldersStore.setState({
      folders: Array.from({ length: 6 }, (_, index) => ({
        ...folder,
        id: String(index),
        name: "Folder " + index,
        path: "C:/Folder " + index,
      })),
    });
    const { user } = renderWithUser(
      <>
        <NamedFoldersList />
        <NamedFoldersDialog />
      </>,
    );
    expect(screen.getByRole("button", { name: "Folder 4" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Folder 5" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "View all bookmarks" }));
    expect(screen.getByRole("button", { name: "Folder 5" })).toBeVisible();
  });
  it("keeps the current folder first and distinguishes parked folders by path and tab count", async () => {
    const folders = [
      { ...folder, path: "C:/Team/North/Notes", tabCount: 3 },
      {
        ...folder,
        id: "active",
        contextId: "active",
        name: "Work",
        path: "C:/Team/Work",
        tabCount: 1,
      },
      { ...folder, id: "south", contextId: "south", path: "C:/Team/South/Notes", tabCount: 2 },
    ];
    useNamedFoldersStore.setState({
      folders,
      activeId: "active",
      dialogOpen: true,
      sessions: [folders[0], folders[2]],
    });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    await user.click(screen.getByRole("textbox", { name: "Search bookmarks…" }));
    await user.keyboard("{ArrowDown}");
    const row = screen.getByRole("button", { name: "Work" });
    expect(row).toHaveFocus();
    expect(row).toHaveTextContent("Current");
    expect(screen.queryByText("1 tab")).toBeNull();
    for (const label of ["North / Notes", "South / Notes", "3 tabs", "2 tabs"]) {
      expect(screen.getByText(label)).toBeVisible();
    }
    await user.click(screen.getByRole("button", { name: "Recover drafts…" }));
    const recovery = within(screen.getByRole("dialog", { name: "Recover drafts" }));
    expect(recovery.getByText("South / Notes")).toBeVisible();
    expect(recovery.getByText("2 tabs")).toBeVisible();
  });
  it("finds and focuses a newly saved bookmark outside the previous filter", async () => {
    useNamedFoldersStore.setState({ folders: [folder], dialogOpen: true });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    const search = screen.getByRole("textbox", { name: "Search bookmarks…" });
    await user.type(search, "Personal");
    await user.click(screen.getByRole("button", { name: "Add bookmark…" }));
    await user.click(screen.getByRole("button", { name: "Select folder" }));
    vi.mocked(addNamedFolder).mockImplementationOnce(async () => {
      const id = crypto.randomUUID();
      useNamedFoldersStore.setState({
        folders: [folder, { ...folder, id, contextId: "new", name: "Picked", path: "C:/Picked" }],
      });
      return id;
    });
    await user.click(screen.getByRole("button", { name: "Add bookmark" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Picked" })).toHaveFocus());
    expect(search).toHaveValue("");
    expect(activateNamedFolder).not.toHaveBeenCalled();
  });
  it.each(["Personal", "Notes"])(
    "keeps a matching filter and reveals a renamed row for %s",
    async (query) => {
      useNamedFoldersStore.setState({ folders: [folder], dialogOpen: true });
      const { user } = renderWithUser(<NamedFoldersDialog />);
      const search = screen.getByRole("textbox", { name: "Search bookmarks…" });
      await user.type(search, query);
      await user.click(screen.getByRole("button", { name: "Actions for Personal notes" }));
      await user.click(screen.getByRole("menuitem", { name: "Edit" }));
      const name = screen.getByRole("textbox", { name: "Name" });
      await user.clear(name);
      await user.type(name, "Writing");
      vi.mocked(updateNamedFolder).mockImplementationOnce(async () => {
        useNamedFoldersStore.setState({ folders: [{ ...folder, name: "Writing" }] });
        return folder.id;
      });
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Writing" })).toHaveFocus());
      expect(search).toHaveValue(query === "Personal" ? "" : query);
    },
  );
  it("defaults a pasted file path to its filename and accepts a custom name", async () => {
    useNamedFoldersStore.setState({ dialogOpen: true });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    await user.click(screen.getByRole("button", { name: "Add bookmark…" }));
    await user.click(screen.getByRole("radio", { name: "File" }));
    await user.click(screen.getByRole("textbox", { name: "File" }));
    await user.paste("C:/Outside/Review.md");
    const name = screen.getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Review.md");
    await user.clear(name);
    await user.type(name, "Queue");
    await user.click(screen.getByRole("button", { name: "Add bookmark" }));
    expect(createFileBookmark).toHaveBeenCalledWith("Queue", "C:/Outside/Review.md");
  });
  it("disambiguates a file and folder with the same label by path", async () => {
    const file = {
      ...folder,
      id: "file",
      isFile: true as const,
      contextId: null,
      path: "C:/Outside/Review.md",
    };
    useNamedFoldersStore.setState({ dialogOpen: true, folders: [folder, file] });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    expect(screen.getByText(folder.path)).toBeVisible();
    expect(screen.getByText("Outside / Review.md")).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "Search bookmarks…" }), "review.md");
    await user.click(screen.getByRole("button", { name: "Actions for Personal notes" }));
    await user.click(screen.getByRole("menuitem", { name: "Remove bookmark" }));
    expect(removeNamedFolder).toHaveBeenCalledWith(file);
  });
  it("opens accessible selection from the navigator and selects a parked folder", async () => {
    useNamedFoldersStore.setState({ folders: [folder] });
    const { user } = renderWithUser(
      <>
        <NamedFolderSelector />
        <NamedFoldersDialog />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Bookmarks" }));
    const dialog = screen.getByRole("dialog", { name: "Bookmarks" });
    await user.click(within(dialog).getByRole("button", { name: "Personal notes" }));
    expect(activateNamedFolder).toHaveBeenCalledWith(folder.id);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("offers named folders on welcome independently of recent history", async () => {
    useNamedFoldersStore.setState({ folders: [folder] });
    const { user } = renderWithUser(<NamedFoldersList />);
    await user.click(screen.getByRole("button", { name: "Personal notes" }));
    expect(activateNamedFolder).toHaveBeenCalledWith(folder.id);
  });

  it.each(["welcome", "picker", "dialog"])(
    "shares bookmark actions and returns focus on %s",
    async (surface) => {
      useNamedFoldersStore.setState({ folders: [folder], dialogOpen: surface === "dialog" });
      const { user } = renderWithUser(
        surface === "welcome" ? (
          <NamedFoldersList />
        ) : surface === "picker" ? (
          <NamedFolderSelector />
        ) : (
          <NamedFoldersDialog />
        ),
      );
      if (surface === "picker") await user.click(screen.getByRole("button", { name: "Bookmarks" }));
      const row = screen.getByRole("button", { name: folder.name });
      if (surface === "welcome") row.focus();
      else {
        await user.click(screen.getByRole("textbox", { name: "Search bookmarks…" }));
        await user.keyboard("{ArrowDown}");
      }
      expect(row).toHaveFocus();
      await user.keyboard("{Shift>}{F10}{/Shift}");
      expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
        "Edit",
        "Remove bookmark",
        "Open in new window",
      ]);
      await user.keyboard("{Escape}");
      await waitFor(() => expect(row).toHaveFocus());
      expect(activateNamedFolder).not.toHaveBeenCalled();
      await user.keyboard("{ContextMenu}");
      await user.click(screen.getByRole("menuitem", { name: "Edit" }));
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(folder.name);
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(row).toHaveFocus());
      await user.pointer({ target: row, keys: "[MouseRight]" });
      await user.click(screen.getByRole("menuitem", { name: "Open in new window" }));
      expect(activateNamedFolder).toHaveBeenCalledExactlyOnceWith(folder.id, true);
      await waitFor(() => expect(row).toHaveFocus());
      await user.keyboard("{ContextMenu}");
      await user.click(screen.getByRole("menuitem", { name: "Remove bookmark" }));
      expect(removeNamedFolder).toHaveBeenCalledExactlyOnceWith(folder);
    },
  );

  it("remembers the current folder directly from its row", async () => {
    setDefaultSession({ folderContext: createFolderContext({ path: "C:/Notes" }) });
    useNamedFoldersStore.setState({ dialogOpen: true });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    expect(screen.getByRole("button", { name: "Notes" })).toHaveAttribute("aria-current", "true");
    await user.pointer({
      target: screen.getByRole("button", { name: "Notes" }),
      keys: "[MouseRight]",
    });
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Bookmark folder",
    ]);
    expect(within(screen.getByRole("menu")).queryByRole("separator")).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Bookmark folder" }));
    expect(keepNamedFolder).toHaveBeenCalledWith("Notes");
  });

  it("filters by name and path while retaining the bottom action", async () => {
    useNamedFoldersStore.setState({
      folders: [folder, { ...folder, id: "work", name: "Work", path: "C:/Office" }],
      dialogOpen: true,
    });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    const search = screen.getByRole("textbox", { name: "Search bookmarks…" });
    await user.type(search, "office");
    expect(screen.getByRole("button", { name: "Work" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Personal notes" })).not.toBeInTheDocument();
    await user.clear(search);
    await user.type(search, "no match");
    expect(screen.getByText("No bookmarks found.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add bookmark…" })).toBeInTheDocument();
  });

  it("edits a bookmark even while its folder is active", async () => {
    useNamedFoldersStore.setState({
      folders: [{ ...folder, windowLabel: "main" }],
      activeId: folder.id,
      dialogOpen: true,
    });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    expect(screen.getByRole("button", { name: "Actions for Personal notes" })).toBeEnabled();
    await user.pointer({
      target: screen.getByRole("button", { name: "Personal notes" }),
      keys: "[MouseRight]",
    });
    expect(screen.queryByRole("menuitem", { name: /Close|Park/u })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(screen.getByRole("button", { name: "Select folder" })).toBeEnabled();
    expect(screen.getByRole("textbox", { name: "Folder" })).toBeEnabled();
    const name = screen.getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Writing");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(updateNamedFolder).toHaveBeenCalledWith(
      { ...folder, windowLabel: "main" },
      "Writing",
      folder.path,
    );
    expect(removeNamedFolder).not.toHaveBeenCalled();
  });
  it("stages a selected folder until Add and leaves the session alone on Cancel", async () => {
    useNamedFoldersStore.setState({ dialogOpen: true });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    await user.click(screen.getByRole("button", { name: "Add bookmark…" }));
    await user.click(screen.getByRole("button", { name: "Select folder" }));
    expect(selectFolderContextPath).toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Folder" })).toHaveValue("C:/Picked");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Picked");
    expect(addNamedFolder).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(addNamedFolder).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Add bookmark…" }));
    await user.click(screen.getByRole("button", { name: "Select folder" }));
    await user.click(screen.getByRole("button", { name: "Add bookmark" }));
    expect(addNamedFolder).toHaveBeenCalledWith("Picked", "C:/Picked");
  });

  it("moves focus from search through matching rows with arrow keys", async () => {
    useNamedFoldersStore.setState({
      folders: [folder, { ...folder, id: "work", name: "Work" }],
      dialogOpen: true,
    });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    await user.click(screen.getByRole("textbox", { name: "Search bookmarks…" }));
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: "Personal notes" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: "Work" })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(screen.getByRole("button", { name: "Personal notes" })).toHaveFocus();
  });

  it("edits a closed folder location through the shared picker and returns focus", async () => {
    useNamedFoldersStore.setState({ folders: [folder], dialogOpen: true });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    const row = screen.getByRole("button", { name: folder.name });
    await user.pointer({ target: row, keys: "[MouseRight]" });
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Select folder" }));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(folder.name);
    expect(screen.getByRole("textbox", { name: "Folder" })).toHaveValue("C:/Picked");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(updateNamedFolder).toHaveBeenCalledWith(folder, folder.name, "C:/Picked");
    await waitFor(() => expect(row).toHaveFocus());
  });

  it("opens a folder in a new window from its context menu", async () => {
    useNamedFoldersStore.setState({ folders: [folder], dialogOpen: true });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    await user.pointer({
      target: screen.getByRole("button", { name: folder.name }),
      keys: "[MouseRight]",
    });
    await user.click(screen.getByRole("menuitem", { name: "Open in new window" }));
    expect(activateNamedFolder).toHaveBeenCalledWith(folder.id, true);
  });

  it("removes a parked entry without selecting it", async () => {
    useNamedFoldersStore.setState({ folders: [folder], dialogOpen: true });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    await user.click(screen.getByRole("button", { name: "Actions for Personal notes" }));
    await user.click(screen.getByRole("menuitem", { name: "Remove bookmark" }));
    expect(removeNamedFolder).toHaveBeenCalledWith(folder);
    expect(activateNamedFolder).not.toHaveBeenCalled();
  });

  it("keeps the picker open when a switch is canceled", async () => {
    useNamedFoldersStore.setState({ folders: [folder], dialogOpen: true });
    vi.mocked(activateNamedFolder).mockResolvedValueOnce(false);
    const { user } = renderWithUser(<NamedFoldersDialog />);
    await user.click(screen.getByRole("button", { name: folder.name }));
    expect(screen.getByRole("dialog", { name: "Bookmarks" })).toBeInTheDocument();
  });
  it("keeps the user's changes visible when an edit conflicts with another window", async () => {
    useNamedFoldersStore.setState({ folders: [folder], dialogOpen: true });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    await user.click(screen.getByRole("button", { name: "Actions for Personal notes" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Select folder" }));
    vi.mocked(updateNamedFolder).mockRejectedValueOnce({ kind: "invalidContext" });
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("changed in another window");
    expect(screen.getByRole("textbox", { name: "Folder" })).toHaveValue("C:/Picked");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(folder.name);
  });

  it("shows an Add failure in the form without clearing its values or the current session", async () => {
    setDefaultSession({ folderContext: createFolderContext({ path: "C:/Notes" }) });
    useNamedFoldersStore.setState({ dialogOpen: true, activeId: "personal" });
    vi.mocked(addNamedFolder).mockRejectedValueOnce({
      kind: "folderUnavailable",
      path: "C:/Missing",
      message: "The folder does not exist.",
    });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    await user.click(screen.getByRole("button", { name: "Add bookmark…" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Missing");
    await user.type(screen.getByRole("textbox", { name: "Folder" }), "C:/Missing");
    await user.click(screen.getByRole("button", { name: "Add bookmark" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The folder does not exist.");
    expect(screen.getByRole("textbox", { name: "Folder" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Missing");
    expect(useNamedFoldersStore.getState().activeId).toBe("personal");
    expect(activateNamedFolder).not.toHaveBeenCalled();
  });

  it("keeps an unbookmarked current folder in the list and allows bookmarking it again", async () => {
    setDefaultSession({ folderContext: createFolderContext({ path: "C:/Notes" }) });
    useNamedFoldersStore.setState({
      folders: [{ ...folder, windowLabel: "main" }],
      activeId: folder.contextId,
      dialogOpen: true,
    });
    vi.mocked(removeNamedFolder).mockImplementationOnce(async () => {
      useNamedFoldersStore.setState({ folders: [] });
    });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    await user.click(screen.getByRole("button", { name: "Actions for Personal notes" }));
    await user.click(screen.getByRole("menuitem", { name: "Remove bookmark" }));
    expect(screen.getByRole("button", { name: "Notes" })).toHaveAttribute("aria-current", "true");
    expect(useNamedFoldersStore.getState().activeId).toBe(folder.contextId);
    await user.click(screen.getByRole("button", { name: "Bookmark folder" }));
    expect(keepNamedFolder).toHaveBeenCalledWith("Notes");
  });

  it("places Open in new window after the separated bookmark actions", async () => {
    useNamedFoldersStore.setState({ folders: [folder], dialogOpen: true });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    await user.pointer({
      target: screen.getByRole("button", { name: folder.name }),
      keys: "[MouseRight]",
    });
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Edit",
      "Remove bookmark",
      "Open in new window",
    ]);
    const menu = screen.getByRole("menu");
    expect(within(menu).getByRole("separator")).toBeInTheDocument();
  });

  it("offers retained drafts even when no bookmarks remain", async () => {
    useNamedFoldersStore.setState({ folders: [], sessions: [folder], dialogOpen: true });
    const { user } = renderWithUser(<NamedFoldersDialog />);
    await user.click(screen.getByRole("button", { name: "Recover drafts…" }));
    const recovery = screen.getByRole("dialog", { name: "Recover drafts" });
    await user.click(within(recovery).getByRole("button", { name: folder.name }));
    expect(activateNamedFolder).toHaveBeenCalledWith(folder.id, false, undefined, true);
  });
});
