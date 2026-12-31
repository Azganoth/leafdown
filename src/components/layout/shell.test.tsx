// @vitest-environment happy-dom

import { getCurrentWindow } from "@tauri-apps/api/window";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useRecentItemsStore, useSettingsStore } from "@/features/preferences";
import { useSessionStore } from "@/features/session";
import { getPathParts } from "@/lib/path";
import { toastManager } from "@/lib/toast";
import { createOpenedMarkdownDocument, createSavedDocument } from "@/test/factories/document";
import {
  createArticleTree,
  createEmptyFolderContext,
  createFolderContext,
  createNestedArticleTree,
} from "@/test/factories/folderContext";
import {
  TEST_MARKDOWN_FILE_PATH,
  TEST_NESTED_DIRECTORY_PATH,
  TEST_NOTES_FOLDER_PATH,
} from "@/test/fixtures/paths";
import {
  setDefaultRecentItems,
  setDefaultSession,
  setDefaultSettings,
  setDefaultUI,
} from "@/test/utils/appStores";
import { dispatchKeyDown } from "@/test/utils/events";
import {
  getNodeText,
  act,
  render,
  renderWithUser,
  screen,
  waitFor,
  within,
} from "@/test/utils/react";
import {
  countInvokeCalls,
  getLastInvokeArgs,
  getWindowListenHandler,
  mockInvokeCommands,
} from "@/test/utils/tauri";
import { mockTauriApi, mockTauriApiCommand } from "@/test/utils/tauriApi";
import { hoverAndQueryTooltip, hoverTooltip, setCutShort } from "@/test/utils/tooltip";

import { Shell } from "./shell";

vi.mock("@/components/screens/document-screen", () => ({
  DocumentScreen: ({
    active,
    tab,
  }: {
    active: boolean;
    tab: { document: { content: string } };
  }) => (
    <section data-testid={active ? "active-document-host" : "inactive-document-host"}>
      {tab.document.content}
    </section>
  ),
}));

vi.mock("@/features/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/session")>()),
  useDocumentWatchers: vi.fn(),
  useFolderContextWatcher: vi.fn(),
}));

const SPEC_MARKDOWN_PATH = `${TEST_NESTED_DIRECTORY_PATH}/spec.md`;

const queryRecentItem = (path: string) => {
  const { name, parent } = getPathParts(path);

  return (
    screen
      .queryAllByRole("listitem")
      .find((item) => within(item).queryByText(name) && within(item).queryByText(parent)) ?? null
  );
};

const getRecentItem = (path: string) => {
  const item = queryRecentItem(path);

  if (!item) {
    throw new Error(`Expected a recent item for ${path}.`);
  }

  return item;
};

const OVERSIZED_MARKDOWN_FILE_ERROR = {
  kind: "oversizedFile",
  path: "C:/Notes/large-document.md",
  sizeBytes: 5 * 1024 * 1024 + 1024,
  maxSizeBytes: 5 * 1024 * 1024,
} as const;

const nestedFolderContext = createFolderContext({
  tree: createNestedArticleTree(),
});

const emptyFolderContext = createEmptyFolderContext({
  path: "C:/Empty",
  tree: createArticleTree({
    name: "Empty",
    path: "C:/Empty",
    children: [{ kind: "directory", name: "nested", path: "C:/Empty/nested", children: [] }],
  }),
});
describe("Shell", () => {
  it("reports a text clipboard failure while preserving the active document and tree selection", async () => {
    const activeDocument = createSavedDocument({
      path: SPEC_MARKDOWN_PATH,
      content: "# Current draft",
      isDirty: true,
    });
    setDefaultSession({ activeDocument, folderContext: nestedFolderContext });
    const { user } = renderWithUser(<Shell />);
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockRejectedValueOnce(new Error("Clipboard write denied."));
    const row = screen.getByRole("treeitem", { name: "readme.md" });
    await user.keyboard("{Control>}");
    await user.click(row);
    await user.keyboard("{/Control}{ContextMenu}");
    await screen.findByRole("menu", { name: "File actions" });
    screen.getByRole("menuitem", { name: "Copy as" }).focus();
    await user.keyboard("{ArrowRight}{Home}{Enter}");
    expect(writeText).toHaveBeenCalledExactlyOnceWith("readme.md");
    expect(toastManager.add).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "error",
        title: "Could not copy text.",
        description: "Clipboard write denied.",
      }),
    );
    expect(row).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("active-document-host")).toHaveTextContent("# Current draft");
    expect(useSessionStore.getState().activeDocument).toEqual(activeDocument);
    await waitFor(() => expect(row).toHaveFocus());
  });
  it("offers folder shortcuts on a directory row and reflects changes from other windows", async () => {
    mockInvokeCommands({
      list_named_folders: () => ({ revision: 1, folders: [], sessions: [] }),
      open_folder_session_in_new_window: () => undefined,
    });
    setDefaultSession({ folderContext: nestedFolderContext });
    const { user } = renderWithUser(<Shell />);
    const row = screen.getByRole("treeitem", { name: "docs" });
    await user.pointer({ keys: "[MouseRight]", target: row });
    const menu = await screen.findByRole("menu", { name: "Folder actions" });
    expect(
      within(menu)
        .getAllByRole("group")
        .map((group) => within(group).getAllByRole("menuitem").map(getNodeText)),
    ).toEqual([
      ["Select", "Selection"],
      ["New file", "New folder"],
      ["Open in new window", "Bookmark folder"],
      ["Find in this folder...", "Replace in this folder..."],
      ["Copy as"],
      ["Duplicate", "Move to…", "Copy to…"],
      ["Open folder location"],
      ["Rename", "Delete"],
    ]);
    expect(within(menu).getByRole("menuitem", { name: "Duplicate" })).toHaveTextContent("Ctrl+D");
    await user.click(screen.getByRole("menuitem", { name: "Open in new window" }));
    expect(getLastInvokeArgs("open_folder_session_in_new_window")).toEqual({
      path: TEST_NESTED_DIRECTORY_PATH,
    });
    await waitFor(() => expect(row).toHaveFocus());
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await screen.findByRole("menuitem", { name: "Bookmark folder" });

    const bookmark = {
      id: "bookmark-1",
      name: "Docs",
      path: TEST_NESTED_DIRECTORY_PATH.toUpperCase().replaceAll("/", "\\"),
      contextId: "session-1",
      windowLabel: null,
      hasUnsavedDrafts: true,
    };
    const receive = getWindowListenHandler("leafdown://named-folders-changed");
    act(() => receive({ payload: { revision: 2, folders: [bookmark], sessions: [] } }));
    expect(screen.getByRole("menuitem", { name: "Remove bookmark" })).toBeVisible();
    act(() => receive({ payload: { revision: 3, folders: [], sessions: [] } }));
    expect(screen.getByRole("menuitem", { name: "Bookmark folder" })).toBeVisible();
    const openItem = screen.getByRole("menuitem", { name: "Open in new window" });
    await user.keyboard("{Home}{ArrowDown>4/}");
    expect(openItem).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(countInvokeCalls("open_folder_session_in_new_window")).toBe(2);

    const file = screen.getByRole("treeitem", { name: "readme.md" });
    await user.pointer({ keys: "[MouseRight]", target: file });
    await screen.findByRole("menu", { name: "File actions" });
    expect(screen.getByRole("menuitem", { name: "Open in new window" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Bookmark folder" })).toBeNull();
  });

  it("opens a navigator file in a new window without adding it to recent files", async () => {
    mockInvokeCommands({ open_new_window: () => undefined });
    setDefaultSession({ folderContext: nestedFolderContext });
    const { user } = renderWithUser(<Shell />);
    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("treeitem", { name: "readme.md" }),
    });
    await user.click(await screen.findByRole("menuitem", { name: "Open in new window" }));
    expect(getLastInvokeArgs("open_new_window")).toEqual({
      documentPath: TEST_MARKDOWN_FILE_PATH,
      recordRecent: false,
    });
  });

  it("enables Reopen closed tab in the File menu after a saved tab closes", async () => {
    setDefaultSession({
      activeDocument: createSavedDocument({ content: "# Old" }),
      folderContext: nestedFolderContext,
    });
    mockTauriApiCommand("openMarkdownFile", () =>
      createOpenedMarkdownDocument({ content: "# Reopened" }),
    );
    const { user } = renderWithUser(<Shell />);

    await user.click(screen.getByRole("menuitem", { name: "File" }));
    expect(await screen.findByRole("menuitem", { name: /^Reopen closed tab/u })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.click(screen.getByRole("menuitem", { name: /^Close document/u }));
    expect(await screen.findByText("No document open")).toBeInTheDocument();

    await user.click(screen.getByRole("menuitem", { name: "File" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Reopen closed tab/u }));
    expect(await screen.findByTestId("active-document-host")).toHaveTextContent("# Reopened");
  });

  it("reopens a saved tab by shortcut from the welcome screen", async () => {
    setDefaultSession({ activeDocument: createSavedDocument() });
    mockTauriApi({
      openMarkdownFile: () => createOpenedMarkdownDocument({ content: "# Reopened" }),
      scanMarkdownFolder: () => nestedFolderContext,
    });
    const { user } = renderWithUser(<Shell />);

    await user.keyboard("{Control>}w{/Control}");
    expect(await screen.findByRole("button", { name: "Open file" })).toBeInTheDocument();
    await user.keyboard("{Control>}{Shift>}T{/Shift}{/Control}");
    expect(await screen.findByTestId("active-document-host")).toHaveTextContent("# Reopened");
  });

  it("shows the normal open error when a closed tab's file is missing", async () => {
    setDefaultSession({ activeDocument: createSavedDocument() });
    mockTauriApiCommand("openMarkdownFile", () =>
      Promise.reject({ kind: "missingFile", path: TEST_MARKDOWN_FILE_PATH }),
    );
    const { user } = renderWithUser(<Shell />);

    await user.keyboard("{Control>}w{/Control}");
    expect(await screen.findByRole("button", { name: "Open file" })).toBeInTheDocument();
    await user.keyboard("{Control>}{Shift>}T{/Shift}{/Control}");

    await waitFor(() =>
      expect(toastManager.add).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Markdown file not found.", type: "error" }),
      ),
    );
    await user.click(screen.getByRole("menuitem", { name: "File" }));
    expect(await screen.findByRole("menuitem", { name: /^Reopen closed tab/u })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("opens and closes Help without changing the active document or folder context", async () => {
    setDefaultSession({
      activeDocument: createSavedDocument({ content: "# Unsaved notes", isDirty: true }),
      folderContext: nestedFolderContext,
    });
    setDefaultRecentItems({ recentFiles: [{ path: TEST_MARKDOWN_FILE_PATH }] });
    const activeDocument = useSessionStore.getState().activeDocument;
    const folderContext = useSessionStore.getState().folderContext;
    const recentFiles = useRecentItemsStore.getState().recentFiles;
    const { user } = renderWithUser(<Shell />);

    await user.click(screen.getByRole("menuitem", { name: "Help" }));
    await user.click(screen.getByRole("menuitem", { name: "Getting started" }));
    expect(screen.getByRole("dialog", { name: "Getting started" })).toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "Getting started" }).contains(document.activeElement),
    ).toBe(true);
    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(useSessionStore.getState().activeDocument).toBe(activeDocument);
    expect(useSessionStore.getState().folderContext).toBe(folderContext);
    expect(useRecentItemsStore.getState().recentFiles).toBe(recentFiles);
    expect(activeDocument?.isDirty).toBe(true);
    expect(screen.getByRole("menuitem", { name: "Help" })).toHaveFocus();
  });

  it("opens the palette from Mod+Shift+P and returns focus on Escape", async () => {
    setDefaultUI();
    const { user } = renderWithUser(<Shell />);
    const opener = screen.getByRole("button", { name: "Open file" });
    opener.focus();

    act(() => {
      expect(dispatchKeyDown(opener, "p", { ctrl: true, shift: true }).defaultPrevented).toBe(true);
    });

    const search = screen.getByRole("combobox", { name: "Search commands" });
    await waitFor(() => expect(search).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("opens the palette from View and returns focus to the menu trigger", async () => {
    setDefaultUI();
    const { user } = renderWithUser(<Shell />);
    const viewTrigger = screen.getByRole("menuitem", { name: "View" });
    await user.click(viewTrigger);
    await user.click(screen.getByRole("menuitem", { name: /Command palette/u }));
    const menuSearch = screen.getByRole("combobox", { name: "Search commands" });
    await waitFor(() => expect(menuSearch).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(viewTrigger).toHaveFocus());
  });

  it("closes the palette before opening a command dialog", async () => {
    setDefaultUI();
    const { user } = renderWithUser(<Shell />);
    const viewTrigger = screen.getByRole("menuitem", { name: "View" });
    await user.click(viewTrigger);
    await user.click(screen.getByRole("menuitem", { name: /Command palette/u }));
    await user.type(screen.getByRole("combobox", { name: "Search commands" }), "preferences");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByRole("dialog", { name: /Preferences/u })).toBeVisible());
    expect(screen.queryByRole("combobox", { name: "Search commands" })).not.toBeInTheDocument();
  });

  it("renders the welcome shell with menu, document surface, and modal layer", () => {
    render(<Shell />);

    const titlebar = document.querySelector<HTMLElement>("#leafdown-titlebar");
    expect(titlebar).not.toBeNull();

    expect(screen.getByRole("button", { name: "Open file" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open folder" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "File" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Edit" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Insert" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Format" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "View" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Help" })).toBeInTheDocument();
    expect(titlebar!).toContainElement(screen.getByRole("menuitem", { name: "File" }));
    expect(titlebar!).toContainElement(screen.getByRole("button", { name: "Show sidebar" }));
    expect(titlebar!.querySelector("h1")).toBeNull();
    expect(screen.getByRole("button", { name: "New document" })).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Leafdown" })).queryAllByRole("img"),
    ).toHaveLength(0);
    expect(screen.queryByRole("heading", { name: "Recent files" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Recent folders" })).not.toBeInTheDocument();
    expect(screen.getByTestId("menu-bar-host")).toBeInTheDocument();
    expect(screen.getByTestId("document-workspace-host")).toHaveClass(
      "px-3",
      "pt-1",
      "pb-3",
      "welcome-glow",
    );
    expect(screen.getByTestId("document-surface-host")).toBeInTheDocument();
    expect(screen.getByTestId("modal-layer-host")).toBeInTheDocument();
    expect(screen.queryByTestId("active-document-host")).not.toBeInTheDocument();
  });

  it("names a recent item by its own name and folder, with its full path once cut short", async () => {
    setDefaultRecentItems({
      recentFiles: [{ path: SPEC_MARKDOWN_PATH }],
      recentFolders: [{ path: TEST_NESTED_DIRECTORY_PATH }],
    });

    const { user } = renderWithUser(<Shell />);

    const recentFile = getRecentItem(SPEC_MARKDOWN_PATH);
    expect(recentFile).toHaveTextContent("spec.md");
    expect(recentFile).toHaveTextContent(TEST_NESTED_DIRECTORY_PATH);

    const recentFolder = getRecentItem(TEST_NESTED_DIRECTORY_PATH);
    expect(recentFolder).toHaveTextContent("docs");
    expect(recentFolder).toHaveTextContent(TEST_NOTES_FOLDER_PATH);

    const openRecentFile = within(recentFile).getAllByRole("button")[0];
    const removeRecentFile = within(recentFile).getByRole("button", {
      name: "Remove spec.md from recent files",
    });

    expect(await hoverAndQueryTooltip(user, openRecentFile)).toBeNull();
    expect(await hoverAndQueryTooltip(user, removeRecentFile)).toBeNull();

    setCutShort(within(recentFile).getByText(TEST_NESTED_DIRECTORY_PATH), true);
    await user.hover(recentFolder);

    expect(await hoverTooltip(user, openRecentFile)).toHaveTextContent(SPEC_MARKDOWN_PATH);

    await user.click(screen.getByRole("button", { name: "Clear recent items" }));

    expect(screen.queryByRole("heading", { name: "Recent files" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear recent items" })).not.toBeInTheDocument();
  });

  it("lists recent items without an icon", () => {
    setDefaultRecentItems({
      recentFiles: [{ path: SPEC_MARKDOWN_PATH }],
      recentFolders: [{ path: TEST_NESTED_DIRECTORY_PATH }],
    });

    render(<Shell />);

    for (const path of [SPEC_MARKDOWN_PATH, TEST_NESTED_DIRECTORY_PATH]) {
      const [openRecentItem] = within(getRecentItem(path)).getAllByRole("button");

      expect(openRecentItem.querySelector("svg")).toBeNull();
    }
  });

  it("keeps keyboard focus in the recent list until the last item is removed", async () => {
    setDefaultRecentItems({
      recentFiles: [{ path: SPEC_MARKDOWN_PATH }],
      recentFolders: [{ path: TEST_NESTED_DIRECTORY_PATH }],
    });
    const { user } = renderWithUser(<Shell />);
    screen.getByRole("button", { name: "Remove spec.md from recent files" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Remove docs from recent folders" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "New document" })).toHaveFocus();
  });

  it("shows when a recent item was last opened, and nothing for one without a time", () => {
    const threeDaysAgo = Date.now() - 3 * 24 * 60 * 60 * 1000;
    setDefaultRecentItems({
      recentFiles: [{ openedAt: threeDaysAgo, path: SPEC_MARKDOWN_PATH }],
      recentFolders: [{ path: TEST_NESTED_DIRECTORY_PATH }],
    });

    render(<Shell />);

    const openedTime = within(getRecentItem(SPEC_MARKDOWN_PATH)).getByText("3 days ago");
    expect(openedTime).toHaveAttribute("datetime", new Date(threeDaysAgo).toISOString());
    expect(getRecentItem(TEST_NESTED_DIRECTORY_PATH).querySelector("time")).toBeNull();
  });

  describe("while the welcome screen stays open", () => {
    const openedAt = Date.UTC(2026, 8, 19, 12);

    afterEach(() => {
      vi.useRealTimers();
    });

    it("advances the last opened time every minute", () => {
      vi.useFakeTimers({ now: openedAt });
      setDefaultRecentItems({ recentFiles: [{ openedAt, path: SPEC_MARKDOWN_PATH }] });

      render(<Shell />);

      const recentFile = getRecentItem(SPEC_MARKDOWN_PATH);
      expect(recentFile).toHaveTextContent("just now");

      act(() => {
        vi.advanceTimersByTime(60 * 1000);
      });

      expect(recentFile).toHaveTextContent("1 minute ago");
    });

    it("refreshes the last opened time when the window regains focus", () => {
      vi.useFakeTimers({ now: openedAt });
      setDefaultRecentItems({ recentFiles: [{ openedAt, path: SPEC_MARKDOWN_PATH }] });

      render(<Shell />);

      vi.setSystemTime(openedAt + 3 * 60 * 60 * 1000);
      act(() => {
        window.dispatchEvent(new Event("focus"));
      });

      expect(getRecentItem(SPEC_MARKDOWN_PATH)).toHaveTextContent("3 hours ago");
    });
  });

  it("removes a single recent item without touching the rest", async () => {
    setDefaultRecentItems({
      recentFiles: [{ path: SPEC_MARKDOWN_PATH }, { path: TEST_MARKDOWN_FILE_PATH }],
      recentFolders: [{ path: TEST_NESTED_DIRECTORY_PATH }, { path: TEST_NOTES_FOLDER_PATH }],
    });

    const { user } = renderWithUser(<Shell />);

    await user.click(screen.getByRole("button", { name: "Remove spec.md from recent files" }));

    expect(queryRecentItem(SPEC_MARKDOWN_PATH)).not.toBeInTheDocument();
    expect(getRecentItem(TEST_MARKDOWN_FILE_PATH)).toBeInTheDocument();
    expect(getRecentItem(TEST_NESTED_DIRECTORY_PATH)).toBeInTheDocument();
    expect(getRecentItem(TEST_NOTES_FOLDER_PATH)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove docs from recent folders" }));

    expect(queryRecentItem(TEST_NESTED_DIRECTORY_PATH)).not.toBeInTheDocument();
    expect(getRecentItem(TEST_NOTES_FOLDER_PATH)).toBeInTheDocument();
    expect(getRecentItem(TEST_MARKDOWN_FILE_PATH)).toBeInTheDocument();
    expect(useRecentItemsStore.getState()).toMatchObject({
      recentFiles: [{ path: TEST_MARKDOWN_FILE_PATH }],
      recentFolders: [{ path: TEST_NOTES_FOLDER_PATH }],
    });
  });

  it("withholds the sidebar and its toggle without a folder context", () => {
    render(<Shell />);

    expect(screen.queryByTestId("article-navigator-host")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("separator", { name: "Resize article navigator" }),
    ).not.toBeInTheDocument();

    const sidebarToggle = screen.getByRole("button", { name: "Show sidebar" });
    expect(sidebarToggle).toHaveAttribute("aria-disabled", "true");
    expect(sidebarToggle).toHaveAttribute("aria-pressed", "false");
  });

  it("shares the root menu and View command state between the folder header and blank space", async () => {
    setDefaultSession({ folderContext: nestedFolderContext });
    setDefaultSettings({ showAllFiles: false, articleSortOrder: "name" });
    const { user } = renderWithUser(<Shell />);
    const header = screen.getByRole("button", { name: "Notes" });
    await user.pointer({ keys: "[MouseRight]", target: header });
    const menu = await screen.findByRole("menu", { name: "Folder context actions" });
    expect([...menu.children].map((element) => element.getAttribute("role"))).toEqual([
      "group",
      "separator",
      "group",
      "separator",
      "group",
      "separator",
      "group",
      "separator",
      "group",
    ]);
    expect(
      within(menu)
        .getAllByRole("group")
        .map((group) =>
          [...group.querySelectorAll('[role^="menuitem"]')].map((item) => item.textContent?.trim()),
        ),
    ).toEqual([
      ["Selection"],
      ["New file", "New folder"],
      ["Find in folder...", "Replace in folder..."],
      ["Sort articles by", "Show all files", "Collapse all folders", "Expand all folders"],
      ["Open folder location", "Copy path"],
    ]);
    await user.click(within(menu).getByRole("menuitem", { name: "Sort articles by" }));
    const choices = await screen.findAllByRole("menuitemradio");
    expect(choices.map((choice) => choice.textContent)).toEqual(["Name", "Modified date", "Type"]);
    expect(choices[0]).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{Escape}{Escape}");
    await waitFor(() => expect(header).toHaveFocus());
    await user.click(header);
    expect(await screen.findByRole("dialog", { name: "Bookmarks" })).toBeVisible();
    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("textbox", { name: "Search bookmarks…" }),
    });
    expect(screen.queryByRole("menu", { name: "Folder context actions" })).toBeNull();
    await user.keyboard("{Escape}");
    await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("tree") });
    const toggle = await screen.findByRole("menuitemcheckbox", { name: "Show all files" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await user.click(toggle);
    expect(useSettingsStore.getState().showAllFiles).toBe(true);
  });

  it("applies bulk folder commands to the filtered tree without changing the original tree", async () => {
    setDefaultSession({ folderContext: nestedFolderContext });
    const { user } = renderWithUser(<Shell />);
    await user.click(screen.getByRole("combobox", { name: "Search by Both" }));
    await user.click(await screen.findByRole("option", { name: "Name" }));
    const filter = screen.getByRole("textbox", { name: "Filter articles" });
    await user.type(filter, "spec");
    expect(screen.getByRole("treeitem", { name: "spec.md" })).toBeVisible();
    await user.click(screen.getByRole("menuitem", { name: "View" }));
    await user.click(await screen.findByRole("menuitem", { name: "Collapse all folders" }));
    expect(screen.queryByRole("treeitem", { name: "spec.md" })).toBeNull();
    await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("tree") });
    await user.click(await screen.findByRole("menuitem", { name: "Expand all folders" }));
    expect(screen.getByRole("treeitem", { name: "spec.md" })).toBeVisible();
    await user.click(filter);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("treeitem", { name: "docs" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("frames the article navigator beside the document once a folder opens", () => {
    setDefaultSession({ folderContext: nestedFolderContext });

    render(<Shell />);

    const navigatorHost = screen.getByTestId("article-navigator-host");
    expect(navigatorHost).not.toHaveClass("pl-3");
    expect(navigatorHost).not.toHaveClass("pr-3");
    expect(navigatorHost.querySelector("[data-slot=card]")).toBeInTheDocument();
    const resizeHandle = screen.getByRole("separator", { name: "Resize article navigator" });
    expect(resizeHandle).toHaveClass("w-2", "bg-transparent");
    expect(resizeHandle.querySelector("[data-slot=resizable-grip]")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide sidebar" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("renders a folder-only placeholder while keeping nested articles collapsed", () => {
    setDefaultSession({
      folderContext: nestedFolderContext,
    });

    render(<Shell />);

    expect(screen.getByRole("treeitem", { name: "readme.md" })).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: "draft.markdown" })).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: "docs" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("treeitem", { name: "spec.md" })).not.toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Article navigator" })).toContainElement(
      screen.getByRole("tree", { name: "Articles" }),
    );
    expect(screen.getByText("No document open")).toBeInTheDocument();
    expect(
      screen.getByText("Select a Markdown file from the sidebar or create a new document."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("active-document-host")).not.toBeInTheDocument();
  });

  it("duplicates two selected rows through Ctrl+D and leaves the preview active", async () => {
    setDefaultSession({
      folderContext: nestedFolderContext,
      documents: [createSavedDocument()],
      previewIndex: 0,
    });
    const before = useSessionStore.getState();
    const copies = ["readme - Copy.md", "draft - Copy.markdown"].map((name) => ({
      kind: "file" as const,
      name,
      path: TEST_NOTES_FOLDER_PATH + "/" + name,
    }));
    let index = 0;
    mockTauriApi({
      duplicateFolderEntry: () => ({ kind: "copied", path: copies[index++].path }),
      scanMarkdownFolder: () =>
        createFolderContext({
          tree: createArticleTree({ children: [...nestedFolderContext.tree.children, ...copies] }),
        }),
    });
    const { user } = renderWithUser(<Shell />);
    screen.getByRole("treeitem", { name: "readme.md" }).focus();
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}{Control>}d{/Control}");
    await waitFor(() =>
      expect(screen.getByRole("treeitem", { name: copies[0].name, selected: true })).toHaveFocus(),
    );
    expect(screen.getAllByRole("treeitem", { selected: true })).toHaveLength(2);
    expect(
      screen.getByRole("treeitem", { name: copies[1].name, selected: true }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "File name" })).toBeNull();
    expect(useSessionStore.getState().tabs).toEqual(before.tabs);
    expect(useSessionStore.getState().activeTabId).toBe(before.activeTabId);
  });

  it("reports completed and skipped destinations and returns to the invoking row after Copy to", async () => {
    setDefaultSession({ folderContext: nestedFolderContext, documents: [createSavedDocument()] });
    const before = useSessionStore.getState();
    const completed = TEST_NESTED_DIRECTORY_PATH + "/readme.md";
    const protectedPath = TEST_NESTED_DIRECTORY_PATH + "/draft.markdown";
    mockTauriApi({
      duplicateFolderEntry: ({ request }) => {
        if (request.destination?.parent !== TEST_NESTED_DIRECTORY_PATH)
          throw new Error("Unexpected parent");
        return request.path === TEST_MARKDOWN_FILE_PATH
          ? { kind: "copied", path: completed }
          : { kind: "conflict", path: protectedPath, merge: false, fingerprint: null };
      },
      scanMarkdownFolder: () => nestedFolderContext,
    });
    const { user } = renderWithUser(<Shell />);
    const first = screen.getByRole("treeitem", { name: "readme.md" });
    const second = screen.getByRole("treeitem", { name: "draft.markdown" });
    first.focus();
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}{ContextMenu}");
    await user.click(await screen.findByRole("menuitem", { name: "Copy to…" }));
    const picker = await screen.findByRole("dialog", { name: "Copy 2 items" });
    await user.click(within(picker).getByRole("radio", { name: "docs" }));
    await user.click(within(picker).getByRole("button", { name: "Copy" }));
    const conflict = await screen.findByRole("dialog", { name: "This name is already in use" });
    expect(conflict).toHaveTextContent(protectedPath);
    expect(within(conflict).queryByRole("button", { name: "Replace" })).toBeNull();
    await user.click(within(conflict).getByRole("button", { name: "Skip" }));
    const report = await screen.findByRole("dialog", { name: "Copy results" });
    expect(report).toHaveTextContent("Copied to " + completed);
    expect(report).toHaveTextContent("Skipped " + TEST_NOTES_FOLDER_PATH + "/draft.markdown");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(second).toHaveFocus());
    expect(screen.getAllByRole("treeitem", { selected: true })).toHaveLength(2);
    expect(useSessionStore.getState().tabs).toEqual(before.tabs);
    expect(useSessionStore.getState().activeTabId).toBe(before.activeTabId);
  });

  it("cancels a long duplicate from the progress dialog and restores tree focus", async () => {
    setDefaultSession({ folderContext: nestedFolderContext });
    const pending = Promise.withResolvers<{ kind: "cancelled" }>();
    let id = "";
    mockTauriApi({
      duplicateFolderEntry: ({ operationId, request }) => {
        id = operationId;
        getWindowListenHandler("leafdown://copy-" + id)({
          payload: { path: request.path, bytes: 2048, files: 0 },
        });
        return pending.promise;
      },
    });
    const { user } = renderWithUser(<Shell />);
    const first = screen.getByRole("treeitem", { name: "readme.md" });
    first.focus();
    await user.keyboard("{Control>}d{/Control}");
    const dialog = await screen.findByRole("dialog", { name: "Copying (1 of 1)" });
    expect(dialog).toHaveTextContent("2 KB copied");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(getCurrentWindow().emit).toHaveBeenCalledWith("leafdown://cancel-copy-" + id);
    await act(async () => pending.resolve({ kind: "cancelled" }));
    await waitFor(() => expect(first).toHaveFocus());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("returns focus after cancelling batch Trash and reports a failed path after retry", async () => {
    setDefaultSession({ folderContext: nestedFolderContext });
    const trash = vi.fn(({ path }: { path: string }) =>
      path.endsWith("readme.md")
        ? Promise.reject({ kind: "trashFailed", path, message: "Locked" })
        : undefined,
    );
    mockTauriApi({ trashFolderEntry: trash, scanMarkdownFolder: () => createFolderContext() });
    const { user } = renderWithUser(<Shell />);
    const first = screen.getByRole("treeitem", { name: "readme.md" });
    const second = screen.getByRole("treeitem", { name: "draft.markdown" });
    first.focus();
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}{ContextMenu}");
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const prompt = await screen.findByRole("dialog", { name: "Delete selected entries" });
    await user.click(within(prompt).getByRole("button", { name: "Cancel" }));
    expect(trash).not.toHaveBeenCalled();
    await waitFor(() => expect(second).toHaveFocus());
    await user.keyboard("{Delete}");
    const retry = await screen.findByRole("dialog", { name: "Delete selected entries" });
    await user.click(within(retry).getByRole("button", { name: /Move to/u }));
    const report = await screen.findByRole("dialog", { name: "Could not finish deleting" });
    expect(report).toHaveTextContent(TEST_MARKDOWN_FILE_PATH);
    expect(report).toHaveTextContent("Deleted " + TEST_NOTES_FOLDER_PATH + "/draft.markdown");
    expect(report).toHaveTextContent("Locked");
    expect(trash).toHaveBeenCalledTimes(2);
    await user.click(within(report).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(first).toHaveFocus());
    expect(first).toHaveAttribute("aria-selected", "true");
  });

  it("reveals and marks the active saved document in the sidebar", async () => {
    setDefaultSession({
      folderContext: nestedFolderContext,
      activeDocument: createSavedDocument({
        path: SPEC_MARKDOWN_PATH,
        content: "# Spec",
      }),
    });

    render(<Shell />);

    await waitFor(() => {
      expect(screen.getByRole("treeitem", { name: "spec.md" })).toHaveAttribute(
        "aria-current",
        "page",
      );
    });

    expect(screen.getByRole("treeitem", { name: "docs" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("treeitem", { name: "empty" })).not.toHaveAttribute("aria-expanded");
    expect(screen.getByTestId("active-document-host")).toHaveTextContent("# Spec");
  });

  it("leaves focus on the revealed row after revealing from the File menu", async () => {
    setDefaultSession({
      folderContext: nestedFolderContext,
      activeDocument: createSavedDocument({
        path: SPEC_MARKDOWN_PATH,
        content: "# Spec",
      }),
    });

    const { user } = renderWithUser(<Shell />);

    await user.click(screen.getByRole("menuitem", { name: "File" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Reveal in sidebar/u }));

    expect(screen.getByRole("treeitem", { name: "spec.md" })).toHaveFocus();
  });

  it("can start a draft from the empty folder without losing the folder", async () => {
    setDefaultSession({
      folderContext: emptyFolderContext,
    });

    const { user } = renderWithUser(<Shell />);

    expect(screen.getByText("No Markdown files found")).toBeInTheDocument();
    expect(screen.getByText("No supported Markdown files found.")).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: "nested" })).not.toHaveAttribute("aria-expanded");
    await user.click(screen.getByRole("button", { name: "New document" }));
    expect(useSessionStore.getState().activeDocument?.status).toBe("untitled");
    expect(useSessionStore.getState().folderContext).toEqual(emptyFolderContext);
  });

  it("hides the sidebar when the persisted sidebar setting is off", () => {
    setDefaultSession({ folderContext: nestedFolderContext });
    setDefaultSettings({ sidebarVisible: false });

    render(<Shell />);

    expect(screen.queryByTestId("article-navigator-host")).not.toBeInTheDocument();
  });

  it("keeps the workspace gutter once the sidebar is collapsed", () => {
    setDefaultSession({ folderContext: nestedFolderContext });
    setDefaultSettings({ sidebarVisible: false });

    render(<Shell />);

    expect(screen.getByTestId("document-workspace-host")).toHaveClass("px-3", "pt-1", "pb-3");
    expect(screen.getByTestId("document-workspace-host")).not.toHaveClass("welcome-glow");
  });

  it("hides the welcome glow while a folder loads beside the welcome screen", () => {
    setDefaultSession({ folderContextLoad: { id: 1, path: "C:/Notes" } });
    setDefaultSettings({ sidebarVisible: true });

    render(<Shell />);

    expect(screen.getByRole("region", { name: "Leafdown" })).toBeInTheDocument();
    expect(screen.getByTestId("article-navigator-host")).toBeInTheDocument();
    expect(screen.getByTestId("document-workspace-host")).not.toHaveClass("welcome-glow");
    expect(screen.getByTestId("document-surface-host")).toHaveClass("bg-background");
  });

  it("shows the status bar beneath the workspace while a document is open", () => {
    setDefaultSession({
      activeDocument: createSavedDocument(),
      folderContext: nestedFolderContext,
    });

    render(<Shell />);

    const statusBar = screen.getByRole("contentinfo", { name: "Status bar" });

    expect(screen.getByTestId("document-workspace-host").nextElementSibling).toBe(statusBar);
    expect(screen.getByTestId("document-workspace-host")).toHaveClass("pb-0");
  });

  it("titles the window after the active document", async () => {
    setDefaultSession({
      documents: [createSavedDocument(), createSavedDocument({ path: SPEC_MARKDOWN_PATH })],
    });

    render(<Shell />);

    await waitFor(() =>
      expect(getCurrentWindow().setTitle).toHaveBeenLastCalledWith("readme.md - Leafdown"),
    );

    act(() => useSessionStore.getState().activateTab(useSessionStore.getState().tabs[1].id));

    await waitFor(() =>
      expect(getCurrentWindow().setTitle).toHaveBeenLastCalledWith("spec.md - Leafdown"),
    );

    act(() => useSessionStore.getState().reset());

    await waitFor(() => expect(getCurrentWindow().setTitle).toHaveBeenLastCalledWith("Leafdown"));
  });

  it("has no status bar without an open document", () => {
    setDefaultSession({ folderContext: nestedFolderContext });

    render(<Shell />);

    expect(screen.queryByRole("contentinfo", { name: "Status bar" })).not.toBeInTheDocument();
  });

  it("toggles the status bar from the View menu", async () => {
    setDefaultSession({ activeDocument: createSavedDocument() });

    const { user } = renderWithUser(<Shell />);

    await user.click(screen.getByRole("menuitem", { name: "View" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Toggle status bar" }));

    expect(screen.queryByRole("contentinfo", { name: "Status bar" })).not.toBeInTheDocument();
    expect(useSettingsStore.getState().statusBarVisible).toBe(false);
    expect(screen.getByTestId("document-workspace-host")).toHaveClass("pb-3");
  });

  it("toggles the sidebar from the titlebar", async () => {
    setDefaultSession({ folderContext: nestedFolderContext });

    const { user } = renderWithUser(<Shell />);

    await user.click(screen.getByRole("button", { name: "Hide sidebar" }));

    expect(screen.queryByTestId("article-navigator-host")).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("banner")).getByRole("button", { name: "Show sidebar" }),
    ).toHaveAttribute("aria-pressed", "false");
    await user.click(
      within(screen.getByRole("main")).getByRole("button", { name: "Show sidebar" }),
    );
    expect(screen.getByTestId("article-navigator-host")).toBeInTheDocument();
  });
  it("keeps one field, its query and its modifiers across sidebar scopes", async () => {
    setDefaultSession({ folderContext: nestedFolderContext });
    const { user } = renderWithUser(<Shell />);
    const input = screen.getByRole("textbox", { name: "Search file names and text" });
    expect(screen.queryByRole("group", { name: "Find options" })).toBeNull();
    expect(screen.getByRole("tree", { name: "Articles" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Search by Both" })).not.toHaveTextContent("Both");
    const select = async (from: string, to: string) => {
      await user.click(screen.getByRole("combobox", { name: "Search by " + from }));
      await user.click(await screen.findByRole("option", { name: to }));
      await waitFor(() => expect(input).toHaveFocus());
    };
    await user.type(input, "spec");
    expect(screen.getByTestId("folder-search-file")).toHaveTextContent("spec.md");
    expect(screen.queryByRole("button", { name: "Close search" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Whole word" }));
    await select("Both", "Name");
    await select("Name", "Text");
    expect(screen.getByRole("textbox", { name: "Search in folder" })).toBe(input);
    expect(input).toHaveValue("spec");
    expect(screen.getByRole("button", { name: "Whole word", pressed: true })).toBeVisible();
    await user.clear(input);
    await user.type(input, "readme");
    await select("Text", "Both");
    expect(input).toHaveValue("readme");
    expect(screen.getByTestId("folder-search-file")).toHaveTextContent("readme.md");
    await select("Both", "Name");
    expect(input).toHaveValue("readme");
    expect(screen.getByRole("treeitem", { name: "readme.md" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
    await user.type(input, "{Backspace}");
    expect(screen.queryByRole("treeitem", { name: "readme.md" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Whole word" }));
    expect(screen.getByRole("treeitem", { name: "readme.md" })).toBeVisible();
    await user.clear(input);
    await select("Name", "Text");
    expect(input).toHaveValue("");
    expect(screen.queryByRole("group", { name: "Find options" })).toBeNull();
    expect(screen.getByRole("tree", { name: "Articles" })).toBeVisible();
    await user.type(input, "leaf");
    await user.click(screen.getByRole("button", { name: "Clear find text" }));
    expect(screen.getByRole("combobox", { name: "Search by Text" })).toBeVisible();
    expect(screen.getByRole("tree", { name: "Articles" })).toBeVisible();
    expect(input).toHaveFocus();
    await select("Text", "Both");
    await user.type(input, "spec{Escape}");
    expect(input).toHaveValue("");
    expect(screen.getByRole("tree", { name: "Articles" })).toBeVisible();
  });
  it("searches the folder in the sidebar and returns to the navigator on Escape", async () => {
    setDefaultSettings({ sidebarVisible: false });
    setDefaultSession({ folderContext: nestedFolderContext });

    const { user } = renderWithUser(<Shell />);

    act(() => {
      dispatchKeyDown(window, "F", { ctrl: true, shift: true });
    });

    const searchHost = screen.getByRole("complementary", { name: "Folder search" });

    expect(within(searchHost).getByRole("search", { name: "Search in Notes" })).toBeInTheDocument();
    await waitFor(() =>
      expect(within(searchHost).getByRole("textbox", { name: "Search in folder" })).toHaveFocus(),
    );

    await user.keyboard("{Escape}");

    expect(screen.getByRole("complementary", { name: "Article navigator" })).toBeInTheDocument();
    expect(screen.queryByRole("search", { name: "Search in Notes" })).not.toBeInTheDocument();
  });

  it("reports article open failures from the sidebar", async () => {
    setDefaultSession({
      folderContext: nestedFolderContext,
    });
    mockTauriApiCommand("openMarkdownFile", () =>
      Promise.reject({
        kind: "readFailed",
        message: "access failed",
        path: TEST_MARKDOWN_FILE_PATH,
      }),
    );

    const { user } = renderWithUser(<Shell />);
    await user.click(screen.getByRole("treeitem", { name: "readme.md" }));

    await waitFor(() => {
      expect(toastManager.add).toHaveBeenCalledWith({
        description: "access failed",
        title: "Could not read Markdown file.",
        type: "error",
      });
    });
  });

  it("reports oversized article open failures without changing the session", async () => {
    const activeDocument = createSavedDocument({ content: "# Current" });
    setDefaultSession({
      activeDocument,
      folderContext: nestedFolderContext,
    });
    mockTauriApiCommand("openMarkdownFile", () => Promise.reject(OVERSIZED_MARKDOWN_FILE_ERROR));

    const { user } = renderWithUser(<Shell />);
    await user.click(screen.getByRole("treeitem", { name: "draft.markdown" }));

    await waitFor(() => {
      expect(toastManager.add).toHaveBeenCalledWith({
        description: "5.0 MB selected. Files larger than 5 MB do not load.",
        title: "Markdown file is too large.",
        type: "error",
      });
    });

    expect(useSessionStore.getState()).toMatchObject({
      activeDocument,
      folderContext: nestedFolderContext,
    });
  });

  it("previews the document typography settings in Preferences", async () => {
    setDefaultSettings({ documentFont: "literata", textSize: 18, lineSpacing: "compact" });
    setDefaultUI({ preferencesOpen: true });

    const { user } = renderWithUser(<Shell />);
    await user.click(screen.getByRole("tab", { name: "Appearance" }));

    const preview = screen.getByTestId("document-typography-preview");
    expect(preview).toHaveAttribute("data-document-font", "literata");
    expect(preview).toHaveAttribute("data-text-size", "18");
    expect(preview).toHaveAttribute("data-line-spacing", "compact");
  });
});
