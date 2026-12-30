// @vitest-environment happy-dom

import { open } from "@tauri-apps/plugin-dialog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { prepareMarkdownFileLink, formatWikiFileLinks } from "@/features/editor";
import type { FolderContextState } from "@/features/folder-context";
import {
  documentProvider,
  filePlatform,
  installStorage,
  sessionPlatform,
  type ClipboardFiles,
  type FolderClipboardAction,
} from "@/features/storage";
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
import { setupClipboardMock } from "@/test/mocks/clipboard";
import { withMacUserAgent } from "@/test/utils/platform";
import {
  getNodeText,
  act,
  render,
  renderWithUser,
  screen,
  setupUser,
  waitFor,
  within,
} from "@/test/utils/react";
import { mockTauriApi } from "@/test/utils/tauriApi";
import { hoverAndQueryTooltip, hoverTooltip, setCutShort } from "@/test/utils/tooltip";

import { useArticleNavigatorStore } from "../stores/articleNavigator";
import { ARTICLE_NAVIGATOR_TYPEAHEAD_RESET_MS } from "../utils/articleNavigatorTraversal";
import {
  ArticleNavigator,
  type ArticleNavigatorEntryActionResult,
  type ArticleNavigatorEntryActions,
} from "./article-navigator";

const folderContext = createFolderContext();

const nestedFolderContext = createFolderContext({ tree: createNestedArticleTree() });

const nestedFolderContextWithoutSpec = createFolderContext({
  tree: createNestedArticleTree({
    children: createNestedArticleTree().children.map((child) =>
      child.kind === "directory" ? { ...child, children: [] } : child,
    ),
  }),
});

const emptyFolderContext = createEmptyFolderContext();

const folderContextWithScanWarning = createFolderContext({
  warnings: [
    {
      kind: "readDirectoryFailed",
      path: "C:/Notes/restricted",
      message: "Access denied",
    },
  ],
});

describe("article-navigator", () => {
  beforeEach(() => useArticleNavigatorStore.getState().reset());

  it("delegates article opening without importing session workflows", async () => {
    const onOpenArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={folderContext}
        onOpenArticle={onOpenArticle}
      />,
    );

    await user.click(screen.getByRole("treeitem", { name: "readme.md" }));

    expect(onOpenArticle).toHaveBeenCalledWith("C:/Notes/readme.md");
  });

  it("opens an article from the keyboard", async () => {
    const onOpenArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={folderContext}
        onOpenArticle={onOpenArticle}
      />,
    );

    screen.getByRole("treeitem", { name: "readme.md" }).focus();
    await user.keyboard("{Enter}");

    expect(onOpenArticle).toHaveBeenCalledWith("C:/Notes/readme.md");
  });

  it("asks to keep an article that is double-clicked, but not a directory", async () => {
    const onKeepArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onKeepArticle={onKeepArticle}
        onOpenArticle={vi.fn()}
      />,
    );

    await user.dblClick(screen.getByRole("treeitem", { name: "readme.md" }));
    await user.dblClick(screen.getByRole("treeitem", { name: "docs" }));

    expect(onKeepArticle).toHaveBeenCalledExactlyOnceWith("C:/Notes/readme.md");
  });

  it("does not reopen the active article by path identity", async () => {
    const onOpenArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={"c:\\notes\\readme.md"}
        folderContext={folderContext}
        onOpenArticle={onOpenArticle}
      />,
    );

    await user.click(screen.getByRole("treeitem", { name: "readme.md" }));

    expect(onOpenArticle).not.toHaveBeenCalled();
  });

  it("exposes the articles as a tree named apart from the surrounding landmark", () => {
    render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={folderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(screen.getByRole("tree", { name: "Articles" })).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("titles the header with the folder's name alone", () => {
    const { container } = render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(container.querySelector('[data-slot="card-title"]')).toHaveTextContent(/^Notes$/u);
  });

  it("shows the folder's full path in a tooltip on its name", async () => {
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={folderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(await hoverTooltip(user, screen.getByText("Notes"))).toHaveTextContent(
      TEST_NOTES_FOLDER_PATH,
    );
  });

  it("reports nesting depth, sibling position, and expanded state on every row", () => {
    useArticleNavigatorStore.getState().expandDirectories([TEST_NESTED_DIRECTORY_PATH]);

    render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(
      screen
        .getAllByRole("treeitem")
        .map((row) => [
          row.textContent,
          row.getAttribute("aria-level"),
          row.getAttribute("aria-posinset"),
          row.getAttribute("aria-setsize"),
          row.getAttribute("aria-expanded"),
        ]),
    ).toEqual([
      ["readme.md", "1", "1", "4", null],
      ["draft.markdown", "1", "2", "4", null],
      ["docs", "1", "3", "4", "true"],
      ["spec.md", "2", "1", "1", null],
      ["empty", "1", "4", "4", null],
    ]);
  });

  it("filters articles through collapsed folders without changing the restored tree", async () => {
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    const filter = screen.getByRole("textbox", { name: "Filter articles" });
    expect(filter).toHaveAttribute("type", "text");

    await user.type(filter, "spec");

    expect(
      await hoverAndQueryTooltip(
        user,
        screen.getByRole("button", { name: "Clear article filter" }),
      ),
    ).toBeNull();
    expect(screen.getByRole("treeitem", { name: "docs" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("treeitem", { name: "spec.md" })).toBeInTheDocument();
    expect(screen.queryByRole("treeitem", { name: "readme.md" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear article filter" }));

    expect(filter).toHaveFocus();
    expect(screen.getByRole("treeitem", { name: "docs" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("treeitem", { name: "spec.md" })).not.toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: "readme.md" })).toBeInTheDocument();
  });

  it("moves from the filter to a match and keeps directory disclosure local to that query", async () => {
    const onOpenArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={onOpenArticle}
      />,
    );
    const filter = screen.getByRole("textbox", { name: "Filter articles" });
    await user.type(filter, "spe{ArrowDown}");
    const folder = screen.getByRole("treeitem", { name: "docs" });
    expect(screen.getByRole("treeitem", { name: "spec.md" })).toHaveFocus();
    expect(onOpenArticle).not.toHaveBeenCalled();
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(folder).toHaveFocus();
    expect(folder).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("treeitem", { name: "spec.md" })).not.toBeInTheDocument();
    await user.type(filter, "c");
    expect(folder).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(filter).toHaveFocus();
    expect(filter).toHaveValue("");
    expect(folder).toHaveAttribute("aria-expanded", "false");
  });

  it("does not replay completed filter navigation when the tree returns", async () => {
    const navigator = (
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
      />
    );
    const { user, rerender } = renderWithUser(
      <>
        <button>Editor</button>
        {navigator}
      </>,
    );
    await user.type(screen.getByRole("textbox", { name: "Filter articles" }), "readme{ArrowDown}");
    expect(screen.getByRole("treeitem", { name: "readme.md" })).toHaveFocus();
    rerender(
      <>
        <button>Editor</button>
      </>,
    );
    const editor = screen.getByRole("button", { name: "Editor" });
    await user.click(editor);
    rerender(
      <>
        <button>Editor</button>
        {navigator}
      </>,
    );
    expect(editor).toHaveFocus();
    expect(screen.getByRole("textbox", { name: "Filter articles" })).toHaveValue("");
  });

  it("keeps an empty directory reachable instead of disabling it", () => {
    render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    const emptyDirectory = screen.getByRole("treeitem", { name: "empty" });
    emptyDirectory.focus();

    expect(emptyDirectory).toHaveFocus();
    expect(emptyDirectory).not.toHaveAttribute("aria-disabled");
  });

  it("marks the active article and describes unsaved changes independently of selection", () => {
    render(
      <ArticleNavigator
        activeArticlePath="C:/Notes/readme.md"
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
        unsavedArticlePaths={["C:/Notes/draft.markdown"]}
      />,
    );

    expect(
      screen
        .getAllByRole("treeitem")
        .map((row) => [row.textContent, row.getAttribute("aria-selected")]),
    ).toEqual([
      ["readme.md", "false"],
      ["draft.markdown", "false"],
      ["docs", "false"],
      ["empty", "false"],
    ]);
    expect(screen.getByRole("treeitem", { name: "draft.markdown" })).toHaveAccessibleDescription(
      "Unsaved changes",
    );
    expect(screen.getByRole("treeitem", { name: "readme.md" })).not.toHaveAccessibleDescription();
    expect(screen.getByRole("treeitem", { current: "page" })).toHaveTextContent("readme.md");
  });

  it("holds a single tab stop that follows the focused row", async () => {
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(screen.getAllByRole("treeitem").map((row) => row.tabIndex)).toEqual([0, -1, -1, -1]);

    screen.getByRole("treeitem", { name: "readme.md" }).focus();
    await user.keyboard("{ArrowDown}");

    expect(screen.getAllByRole("treeitem").map((row) => row.tabIndex)).toEqual([-1, 0, -1, -1]);
  });

  it("moves focus with the arrow keys without opening a document", async () => {
    const onOpenArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={onOpenArticle}
      />,
    );

    screen.getByRole("treeitem", { name: "readme.md" }).focus();
    await user.keyboard("{ArrowDown}");

    expect(screen.getByRole("treeitem", { name: "draft.markdown" })).toHaveFocus();

    await user.keyboard("{End}");

    expect(screen.getByRole("treeitem", { name: "empty" })).toHaveFocus();

    await user.keyboard("{ArrowUp}{Home}");

    expect(screen.getByRole("treeitem", { name: "readme.md" })).toHaveFocus();
    expect(onOpenArticle).not.toHaveBeenCalled();
  });

  it("expands, descends, and collapses a directory with the horizontal arrows", async () => {
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    const directory = screen.getByRole("treeitem", { name: "docs" });
    directory.focus();
    await user.keyboard("{ArrowRight}");

    expect(directory).toHaveAttribute("aria-expanded", "true");
    expect(directory).toHaveFocus();

    await user.keyboard("{ArrowRight}");

    expect(screen.getByRole("treeitem", { name: "spec.md" })).toHaveFocus();

    await user.keyboard("{ArrowLeft}");

    expect(directory).toHaveFocus();

    await user.keyboard("{ArrowLeft}");

    expect(directory).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("treeitem", { name: "spec.md" })).not.toBeInTheDocument();
  });

  it("keeps the tab stop on the nearest surviving row when a directory collapses", async () => {
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    screen.getByRole("treeitem", { name: "docs" }).focus();
    await user.keyboard("{ArrowRight}{ArrowRight}");

    expect(screen.getByRole("treeitem", { name: "spec.md" })).toHaveFocus();

    act(() => useArticleNavigatorStore.getState().toggleDirectory(TEST_NESTED_DIRECTORY_PATH));

    expect(screen.getByRole("treeitem", { name: "docs" }).tabIndex).toBe(0);
    expect(screen.getAllByRole("treeitem").filter((row) => row.tabIndex === 0)).toHaveLength(1);
  });

  it("follows the tab stop when a rebuild removes the focused row", () => {
    useArticleNavigatorStore.getState().expandDirectories([TEST_NESTED_DIRECTORY_PATH]);

    const { rerender } = render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    act(() => screen.getByRole("treeitem", { name: "spec.md" }).focus());
    rerender(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContextWithoutSpec}
        onOpenArticle={vi.fn()}
      />,
    );

    const directory = screen.getByRole("treeitem", { name: "docs" });

    expect(directory).toHaveFocus();
    expect(directory.tabIndex).toBe(0);
  });

  it("leaves focus outside the navigator when a rebuild removes a row", () => {
    useArticleNavigatorStore.getState().expandDirectories([TEST_NESTED_DIRECTORY_PATH]);

    const renderTree = (treeFolderContext: FolderContextState) => (
      <>
        <button type="button">Editor</button>
        <ArticleNavigator
          activeArticlePath={null}
          folderContext={treeFolderContext}
          onOpenArticle={vi.fn()}
        />
      </>
    );
    const { rerender } = render(renderTree(nestedFolderContext));

    act(() => screen.getByRole("treeitem", { name: "spec.md" }).focus());
    act(() => screen.getByRole("button", { name: "Editor" }).focus());
    rerender(renderTree(nestedFolderContextWithoutSpec));

    expect(screen.getByRole("button", { name: "Editor" })).toHaveFocus();
  });

  it("does not claim focus from the document body when a rebuild removes a row", () => {
    useArticleNavigatorStore.getState().expandDirectories([TEST_NESTED_DIRECTORY_PATH]);

    const { rerender } = render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    act(() => screen.getByRole("treeitem", { name: "spec.md" }).focus());
    act(() => screen.getByRole("treeitem", { name: "spec.md" }).blur());
    rerender(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContextWithoutSpec}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(document.body).toHaveFocus();
  });

  it("clears the filter to focus a revealed row and hand it the tab stop", async () => {
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    const filter = screen.getByRole("textbox", { name: "Filter articles" });
    await user.type(filter, "readme");
    expect(screen.queryByRole("treeitem", { name: "spec.md" })).toBeNull();

    act(() =>
      useArticleNavigatorStore
        .getState()
        .requestReveal(`${TEST_NESTED_DIRECTORY_PATH}/spec.md`, [TEST_NESTED_DIRECTORY_PATH]),
    );

    const revealedRow = screen.getByRole("treeitem", { name: "spec.md" });

    expect(filter).toHaveValue("");
    expect(revealedRow).toHaveFocus();
    expect(revealedRow.tabIndex).toBe(0);
  });

  it("leaves focus alone when an unrelated directory expands after a reveal", async () => {
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    act(() =>
      useArticleNavigatorStore
        .getState()
        .requestReveal(`${TEST_NESTED_DIRECTORY_PATH}/spec.md`, [TEST_NESTED_DIRECTORY_PATH]),
    );
    await user.keyboard("{Home}");

    expect(screen.getByRole("treeitem", { name: "readme.md" })).toHaveFocus();

    act(() => useArticleNavigatorStore.getState().expandDirectories(["C:/Notes/empty"]));

    expect(screen.getByRole("treeitem", { name: "readme.md" })).toHaveFocus();
  });

  describe("typeahead", () => {
    // Only the clock is faked: user-event's own waits still need real timers.
    beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
    afterEach(() => vi.useRealTimers());

    it("jumps to a row by name and forgets the search after a pause", async () => {
      const user = setupUser({ delay: null });
      render(
        <ArticleNavigator
          activeArticlePath={null}
          folderContext={nestedFolderContext}
          onOpenArticle={vi.fn()}
        />,
      );

      screen.getByRole("treeitem", { name: "readme.md" }).focus();
      await user.keyboard("d");

      expect(screen.getByRole("treeitem", { name: "draft.markdown" })).toHaveFocus();

      await user.keyboard("o");

      expect(screen.getByRole("treeitem", { name: "docs" })).toHaveFocus();

      vi.setSystemTime(Date.now() + ARTICLE_NAVIGATOR_TYPEAHEAD_RESET_MS + 1);
      await user.keyboard("d");

      expect(screen.getByRole("treeitem", { name: "draft.markdown" })).toHaveFocus();
    });

    it("does not open a document while searching", async () => {
      const onOpenArticle = vi.fn();
      const user = setupUser({ delay: null });
      render(
        <ArticleNavigator
          activeArticlePath={null}
          folderContext={nestedFolderContext}
          onOpenArticle={onOpenArticle}
        />,
      );

      screen.getByRole("treeitem", { name: "readme.md" }).focus();
      await user.keyboard("dra t");

      expect(screen.getByRole("treeitem", { name: "draft.markdown" })).toHaveFocus();
      expect(onOpenArticle).not.toHaveBeenCalled();
    });

    it("opens the focused article on space when no search is running", async () => {
      const onOpenArticle = vi.fn();
      const user = setupUser({ delay: null });
      render(
        <ArticleNavigator
          activeArticlePath={null}
          folderContext={nestedFolderContext}
          onOpenArticle={onOpenArticle}
        />,
      );

      screen.getByRole("treeitem", { name: "readme.md" }).focus();
      await user.keyboard(" ");

      expect(onOpenArticle).toHaveBeenCalledWith("C:/Notes/readme.md");
    });
  });

  it("shows when the active document is outside the current folder context", () => {
    render(
      <ArticleNavigator
        activeArticlePath="C:/Other/readme.md"
        folderContext={folderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(
      within(screen.getByRole("status")).getByText("This document is outside the open folder."),
    ).toBeVisible();
  });

  it("does not show the detached-document message for articles inside the folder context", () => {
    render(
      <ArticleNavigator
        activeArticlePath="C:/Notes/drafts/readme.md"
        folderContext={folderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows one empty folder context message", () => {
    render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={emptyFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(screen.getByText("No supported Markdown files found.")).toBeInTheDocument();
    expect(screen.queryByText("No visible folder entries.")).not.toBeInTheDocument();
  });

  it("shows scan warnings in the navigator", () => {
    render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={folderContextWithScanWarning}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(screen.getByText("Couldn’t scan 1 item.")).toBeInTheDocument();
  });

  it("qualifies the empty message when scan warnings exist", () => {
    render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={createEmptyFolderContext({
          warnings: folderContextWithScanWarning.warnings,
        })}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(screen.getByText("No Markdown files found in the items scanned.")).toBeInTheDocument();
    expect(screen.queryByText("No supported Markdown files found.")).not.toBeInTheDocument();
  });
});

const mixedFolderTree = createArticleTree({
  children: [
    {
      kind: "directory",
      name: "assets",
      path: `${TEST_NOTES_FOLDER_PATH}/assets`,
      children: [
        {
          kind: "unsupportedFile",
          name: "cover.png",
          path: `${TEST_NOTES_FOLDER_PATH}/assets/cover.png`,
        },
      ],
    },
    { kind: "directory", name: "empty", path: `${TEST_NOTES_FOLDER_PATH}/empty`, children: [] },
    { kind: "unsupportedFile", name: "manual.pdf", path: `${TEST_NOTES_FOLDER_PATH}/manual.pdf` },
    { kind: "file", name: "readme.md", path: TEST_MARKDOWN_FILE_PATH },
  ],
});

const mixedFolderContext = createFolderContext({ tree: mixedFolderTree });

const assetsOnlyFolderContext = createEmptyFolderContext({
  tree: createArticleTree({
    children: mixedFolderTree.children.filter(
      (child) => child.kind !== "file" && child.name !== "empty",
    ),
  }),
});

const getTreeItemNames = () =>
  screen.queryAllByRole("treeitem").map((item) => item.textContent?.trim());

describe("article-navigator default listing", () => {
  beforeEach(() => useArticleNavigatorStore.getState().reset());

  it("lists articles and empty directories, leaving out other files and their folders", () => {
    render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={mixedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(getTreeItemNames()).toEqual(["empty", "readme.md"]);
  });

  it("filters articles as when every file is shown", async () => {
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={mixedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    const filter = screen.getByRole("textbox", { name: "Filter articles" });
    await user.type(filter, "manual");

    expect(screen.queryByRole("treeitem")).not.toBeInTheDocument();
    expect(screen.getByText("No matching articles.")).toBeInTheDocument();

    await user.clear(filter);
    await user.type(filter, "read");

    expect(getTreeItemNames()).toEqual(["readme.md"]);
  });

  it("shows only the empty Markdown message for a folder of other files", () => {
    const { rerender } = render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={assetsOnlyFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(screen.getByText("No supported Markdown files found.")).toBeInTheDocument();
    expect(screen.queryByRole("treeitem")).not.toBeInTheDocument();

    rerender(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={assetsOnlyFolderContext}
        onOpenArticle={vi.fn()}
        showAllFiles
      />,
    );

    expect(screen.getByText("No supported Markdown files found.")).toBeInTheDocument();
    expect(getTreeItemNames()).toEqual(["assets", "manual.pdf"]);
  });

  it("keeps an empty folder listed beside the empty Markdown message", () => {
    render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={createEmptyFolderContext({
          tree: createArticleTree({
            children: mixedFolderTree.children.filter((child) => child.kind !== "file"),
          }),
        })}
        onOpenArticle={vi.fn()}
      />,
    );

    expect(screen.getByText("No supported Markdown files found.")).toBeInTheDocument();
    expect(getTreeItemNames()).toEqual(["empty"]);
  });

  it("hands focus to the row that inherits the tab stop when hiding other files removes it", () => {
    const { rerender } = render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={mixedFolderContext}
        onOpenArticle={vi.fn()}
        showAllFiles
      />,
    );

    act(() => screen.getByRole("treeitem", { name: "manual.pdf" }).focus());
    rerender(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={mixedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );

    const firstRow = screen.getByRole("treeitem", { name: "empty" });

    expect(firstRow).toHaveFocus();
    expect(firstRow.tabIndex).toBe(0);
    expect(screen.getAllByRole("treeitem").filter((row) => row.tabIndex === 0)).toHaveLength(1);
  });
});

describe("article-navigator with all files shown", () => {
  beforeEach(() => useArticleNavigatorStore.getState().reset());

  it("describes external opening in the asset tooltip and accessible description", async () => {
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={mixedFolderContext}
        onOpenArticle={vi.fn()}
        showAllFiles
      />,
    );

    const row = screen.getByRole("treeitem", { name: "manual.pdf" });

    expect(row).toHaveAttribute(
      "aria-description",
      "Double-click or press Enter to open in the default app.",
    );
    expect(row).not.toHaveAttribute("title");
    expect((await hoverTooltip(user, row)).textContent).toBe(
      "manual.pdf\nDouble-click or press Enter to open in the default app.",
    );
    expect(row).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("treeitem", { name: "readme.md" })).not.toHaveAttribute(
      "aria-description",
    );
  });

  it("shows a row's name in a tooltip only while the row cuts it short", async () => {
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={vi.fn()}
      />,
    );
    const row = screen.getByRole("treeitem", { name: "readme.md" });
    const elsewhere = screen.getByRole("treeitem", { name: "docs" });
    const name = within(row).getByText("readme.md");

    expect(await hoverAndQueryTooltip(user, row)).toBeNull();

    setCutShort(name, true);
    await user.hover(elsewhere);

    expect((await hoverTooltip(user, row)).textContent).toBe("readme.md");

    setCutShort(name, false);
    await user.hover(elsewhere);

    expect(await hoverAndQueryTooltip(user, row)).toBeNull();
  });

  describe("dragging inside the tree", () => {
    const setupDrag = (context = nestedFolderContext) => {
      const onOpenArticle = vi.fn();
      const onKeepArticle = vi.fn();
      const actions = createEntryActions();
      const { user } = renderWithUser(
        <ArticleNavigator
          actions={actions}
          activeArticlePath={null}
          folderContext={context}
          onOpenArticle={onOpenArticle}
          onKeepArticle={onKeepArticle}
          showAllFiles
        />,
      );
      const hit = vi.spyOn(document, "elementFromPoint");
      const drag = async (source: HTMLElement, target: Element) => {
        hit.mockReturnValue(target);
        await user.pointer([
          { keys: "[MouseLeft>]", target: source, coords: { clientX: 1, clientY: 1 } },
          { target, coords: { clientX: 30, clientY: 50 } },
        ]);
      };
      const row = (name: string) => screen.getByRole("treeitem", { name });
      return { user, actions, drag, hit, row, onOpenArticle, onKeepArticle };
    };

    it("switches operation under a stationary pointer and copies one selected subtree", async () => {
      const { user, actions, drag, row, onOpenArticle } = setupDrag();
      const docs = row("docs");
      await user.click(docs);
      const child = row("spec.md");
      await user.keyboard("{Control>}");
      await user.click(docs);
      await user.click(child);
      await user.click(row("readme.md"));
      await user.keyboard("{/Control}");
      const destination = row("empty");
      await drag(child, destination);
      expect(screen.getByText("Move 2 items")).toBeInTheDocument();
      expect(destination).toHaveClass("outline-primary");
      await user.keyboard("{Control>}");
      expect(screen.getByText("Copy 2 items")).toBeInTheDocument();
      await user.keyboard("{/Control}");
      expect(screen.getByText("Move 2 items")).toBeInTheDocument();
      await user.keyboard("{Control>}");
      await user.pointer("[/MouseLeft]");
      expect(actions.copyEntries).toHaveBeenCalledExactlyOnceWith(
        [
          { kind: "file", path: TEST_MARKDOWN_FILE_PATH },
          { kind: "directory", path: TEST_NESTED_DIRECTORY_PATH },
        ],
        expect.anything(),
        expect.objectContaining({ parent: "C:/Notes/empty", move: false }),
      );
      expect(destination).not.toHaveClass("outline-primary");
      expect(child).toHaveAttribute("aria-selected", "true");
      expect(onOpenArticle).not.toHaveBeenCalled();
    });

    it.each(["header", "blank space"])("moves a nested file to the root via %s", async (zone) => {
      const { user, actions, drag, row } = setupDrag();
      await user.click(row("docs"));
      const tree = screen.getByRole("tree");
      const header = document.querySelector('[data-slot="card-header"]')!;
      await drag(row("spec.md"), zone === "header" ? header : tree);
      expect(header).toHaveClass("outline-primary");
      await user.pointer("[/MouseLeft]");
      expect(actions.copyEntries).toHaveBeenCalledExactlyOnceWith(
        [{ kind: "file", path: TEST_NESTED_DIRECTORY_PATH + "/spec.md" }],
        expect.anything(),
        expect.objectContaining({ parent: TEST_NOTES_FOLDER_PATH, move: true }),
      );
    });

    it("rejects file rows and self drops and clears feedback on Escape without activation", async () => {
      const { user, actions, drag, row, onOpenArticle, onKeepArticle } = setupDrag();
      const article = row("readme.md");
      const folder = row("docs");
      for (const target of [article, folder]) {
        await drag(folder, target);
        expect(screen.getByText("Can’t drop here")).toBeInTheDocument();
        await user.pointer("[/MouseLeft]");
      }
      expect(folder).toHaveAttribute("aria-expanded", "false");
      await drag(article, folder);
      expect(folder).toHaveClass("outline-primary");
      await user.keyboard("{Escape}");
      expect(folder).not.toHaveClass("outline-primary");
      await user.pointer({ keys: "[/MouseLeft]", target: article });
      expect(actions.copyEntries).not.toHaveBeenCalled();
      expect(onOpenArticle).not.toHaveBeenCalled();
      expect(onKeepArticle).not.toHaveBeenCalled();
    });

    it("rejects copying into a descendant and transferring a possible drawing separately", async () => {
      const { user, actions, drag, row } = setupDrag(
        createFolderContext({
          tree: createArticleTree({
            children: [
              {
                kind: "directory",
                name: "docs",
                path: TEST_NESTED_DIRECTORY_PATH,
                children: [
                  {
                    kind: "directory",
                    name: "nested",
                    path: TEST_NESTED_DIRECTORY_PATH + "/nested",
                    children: [],
                  },
                ],
              },
              {
                kind: "unsupportedFile",
                name: "drawing.json",
                path: "C:/Notes/drawing.json",
                restriction: "possibleDrawing",
              },
            ],
          }),
        }),
      );
      await user.click(row("docs"));
      await user.keyboard("{Control>}");
      for (const source of [row("docs"), row("drawing.json")]) {
        await drag(source, row("nested"));
        expect(screen.getByText("Can’t drop here")).toBeInTheDocument();
        await user.pointer("[/MouseLeft]");
      }
      expect(actions.copyEntries).not.toHaveBeenCalled();
    });

    it("scrolls at the edge and refuses a gap in the mounted rows", async () => {
      const { user, actions, drag, row } = setupDrag();
      const tree = screen.getByRole("tree");
      const viewport = tree.closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
      vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 55));
      vi.spyOn(tree, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 300));
      await drag(row("readme.md"), tree);
      await waitFor(() => expect(viewport.scrollTop).toBeGreaterThan(0));
      expect(screen.getByText("Can’t drop here")).toBeInTheDocument();
      await user.pointer("[/MouseLeft]");
      expect(actions.copyEntries).not.toHaveBeenCalled();
    });

    it("expands on hover and follows the row under the pointer after scrolling", async () => {
      const { user, actions, drag, row, hit } = setupDrag();
      await drag(row("readme.md"), row("docs"));
      await screen.findByRole("treeitem", { name: "spec.md" });
      hit.mockReturnValue(row("empty"));
      const viewport = screen.getByRole("tree").closest('[data-slot="scroll-area-viewport"]')!;
      act(() => {
        viewport.dispatchEvent(new Event("scroll"));
      });
      expect(row("empty")).toHaveClass("outline-primary");
      await user.pointer("[/MouseLeft]");
      expect(actions.copyEntries).toHaveBeenCalledWith(
        [{ kind: "file", path: TEST_MARKDOWN_FILE_PATH }],
        expect.anything(),
        expect.objectContaining({ parent: "C:/Notes/empty", move: true }),
      );
    });
  });

  it("drags a selection in tree order and cancels without opening or deselecting", async () => {
    const commit = vi.fn(async () => {});
    const actions = createEntryActions();
    actions.prepareLinkDrop = (x) =>
      x > 100 ? { caret: { left: x, top: 1, bottom: 18 }, commit } : null;
    const onOpenArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        actions={actions}
        activeArticlePath={null}
        folderContext={mixedFolderContext}
        onOpenArticle={onOpenArticle}
        showAllFiles
      />,
    );
    const article = screen.getByRole("treeitem", { name: "readme.md" });
    const folder = screen.getByRole("treeitem", { name: "empty" });
    const asset = screen.getByRole("treeitem", { name: "manual.pdf" });
    await user.keyboard("{Control>}");
    await user.click(article);
    await user.click(asset);
    await user.click(folder);
    await user.keyboard("{/Control}");
    const drag = async (target: HTMLElement, x: number) => {
      await user.pointer([
        { keys: "[MouseLeft>]", target, coords: { clientX: 1, clientY: 1 } },
        { target, coords: { clientX: x, clientY: 1 } },
      ]);
    };
    await drag(article, 110);
    expect(screen.getByText("Insert 3 links")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.pointer("[/MouseLeft]");
    expect(screen.queryByText("Insert 3 links")).toBeNull();
    expect(article).toHaveAttribute("aria-selected", "true");
    await drag(article, 30);
    expect(screen.getByText("Drop on editable text")).toBeInTheDocument();
    await user.pointer("[/MouseLeft]");
    expect(commit).not.toHaveBeenCalled();
    await drag(asset, 150);
    act(() => {
      document.dispatchEvent(new Event("scroll"));
    });
    await user.pointer("[/MouseLeft]");
    expect(commit).not.toHaveBeenCalled();
    await drag(asset, 150);
    await user.pointer("[/MouseLeft]");
    expect(commit).toHaveBeenCalledExactlyOnceWith([
      { kind: "directory", path: "C:/Notes/empty" },
      { kind: "file", path: "C:/Notes/manual.pdf" },
      { kind: "file", path: "C:/Notes/readme.md" },
    ]);
    await drag(screen.getByRole("treeitem", { name: "assets" }), 170);
    await user.pointer("[/MouseLeft]");
    expect(commit).toHaveBeenLastCalledWith([{ kind: "directory", path: "C:/Notes/assets" }]);
    expect(article).toHaveAttribute("aria-selected", "true");
    expect(actions.openExternally).not.toHaveBeenCalled();
    expect(onOpenArticle).not.toHaveBeenCalled();
    await user.click(article);
    expect(onOpenArticle).toHaveBeenCalledOnce();
  });

  it("selects an asset separately from focus and sends only deliberate external opens", async () => {
    const actions = createEntryActions();
    const onOpenArticle = vi.fn();
    const onOpenBackgroundArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        actions={actions}
        activeArticlePath={TEST_MARKDOWN_FILE_PATH}
        folderContext={mixedFolderContext}
        onOpenArticle={onOpenArticle}
        onOpenBackgroundArticle={onOpenBackgroundArticle}
        showAllFiles
      />,
    );
    const row = screen.getByRole("treeitem", { name: "manual.pdf" });
    const article = screen.getByRole("treeitem", { name: "readme.md" });
    await user.pointer({ keys: "[MouseMiddle]", target: row });
    expect(article).toHaveAttribute("aria-current", "page");
    await user.click(row);
    expect(row).toHaveFocus();
    expect(row).toHaveAttribute("aria-selected", "true");
    expect(article).toHaveAttribute("aria-selected", "false");
    await user.keyboard("{ArrowDown}");
    expect(article).toHaveFocus();
    expect(row).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowUp} ");
    expect(actions.openExternally).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    await user.dblClick(row);
    await user.keyboard("{ContextMenu}");
    await user.click(await screen.findByRole("menuitem", { name: "Open externally" }));
    expect(actions.openExternally).toHaveBeenCalledTimes(3);
    expect(actions.openExternally).toHaveBeenCalledWith(
      TEST_NOTES_FOLDER_PATH,
      TEST_NOTES_FOLDER_PATH + "/manual.pdf",
    );
    expect(onOpenArticle).not.toHaveBeenCalled();
    expect(onOpenBackgroundArticle).not.toHaveBeenCalled();
    await user.click(article);
    expect(article).toHaveAttribute("aria-current", "page");
  });

  it("selects the asset stem with F2 and scopes Delete to the row", async () => {
    const actions = createEntryActions();
    const { user } = renderWithUser(
      <ArticleNavigator
        actions={actions}
        activeArticlePath={null}
        folderContext={mixedFolderContext}
        onOpenArticle={vi.fn()}
        showAllFiles
      />,
    );
    const row = screen.getByRole("treeitem", { name: "manual.pdf" });
    row.focus();
    await user.keyboard("{F2}");
    const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "File name" });
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 6]);
    await user.keyboard("{Delete}book{Enter}");
    expect(actions.renameEntry).toHaveBeenCalledWith(
      TEST_NOTES_FOLDER_PATH + "/manual.pdf",
      "book.pdf",
      "file",
    );
    expect(actions.deleteEntries).not.toHaveBeenCalled();
    await waitFor(() => expect(row).toHaveFocus());
    await user.keyboard("{Delete}");
    expect(actions.deleteEntries).toHaveBeenCalledWith([
      { path: TEST_NOTES_FOLDER_PATH + "/manual.pdf", kind: "file" },
    ]);
  });

  it("leaves only recovery and path actions on a possible drawing", async () => {
    const actions = createEntryActions();
    const name = "lost.md.drawing.json";
    const tree = createArticleTree({
      children: [
        {
          kind: "unsupportedFile",
          name,
          path: TEST_NOTES_FOLDER_PATH + "/" + name,
          restriction: "possibleDrawing",
        },
      ],
    });
    const { user } = renderWithUser(
      <ArticleNavigator
        actions={actions}
        activeArticlePath={null}
        folderContext={createEmptyFolderContext({ tree })}
        onOpenArticle={vi.fn()}
        showAllFiles
      />,
    );
    const row = screen.getByRole("treeitem", { name });
    expect(row).toHaveAccessibleDescription(/Possible drawing file/u);
    await user.dblClick(row);
    await user.keyboard("{Enter}{F2}{Delete}{ContextMenu}");
    expect(actions.openExternally).not.toHaveBeenCalled();
    expect(actions.deleteEntries).not.toHaveBeenCalled();
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    expectMenuGroups([["Copy as"], ["Open file location"]], ["Deselect", "Selection"]);
    await user.hover(screen.getByRole("menuitem", { name: "Copy as" }));
    expect(copyMenuItems(await screen.findByRole("menu", { name: "Copy as" }))).toEqual([
      "Filename",
      "Path",
      "Relative path",
    ]);
  });

  it("selects and focuses a newly created asset after refresh without opening it", async () => {
    const actions = createEntryActions();
    const path = TEST_NOTES_FOLDER_PATH + "/manual.pdf";
    vi.mocked(actions.createEntry).mockResolvedValue({ outcome: "applied", path });
    const props = {
      actions,
      activeArticlePath: TEST_MARKDOWN_FILE_PATH,
      onOpenArticle: vi.fn(),
      showAllFiles: true,
    };
    const { user, rerender } = renderWithUser(
      <ArticleNavigator {...props} folderContext={folderContext} />,
    );
    await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("tree") });
    await user.click(await screen.findByRole("menuitem", { name: "New file" }));
    await screen.findByRole("textbox", { name: "File name" });
    await user.keyboard("manual.pdf{Enter}");
    await waitFor(() =>
      expect(actions.createEntry).toHaveBeenCalledWith(
        TEST_NOTES_FOLDER_PATH,
        "file",
        "manual.pdf",
      ),
    );
    rerender(<ArticleNavigator {...props} folderContext={mixedFolderContext} />);
    const row = screen.getByRole("treeitem", { name: "manual.pdf" });
    await waitFor(() => expect(row).toHaveFocus());
    expect(row).toHaveAttribute("aria-selected", "true");
    expect(actions.openExternally).not.toHaveBeenCalled();
    expect(props.onOpenArticle).not.toHaveBeenCalled();
  });

  it("tells a folder of unsupported files from an empty folder", async () => {
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={mixedFolderContext}
        onOpenArticle={vi.fn()}
        showAllFiles
      />,
    );

    const assets = screen.getByRole("treeitem", { name: "assets" });

    expect(assets).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("treeitem", { name: "empty" })).not.toHaveAttribute("aria-expanded");

    assets.focus();
    await user.keyboard("{ArrowRight}{ArrowRight}");

    expect(screen.getByRole("treeitem", { name: "cover.png" })).toHaveFocus();
  });

  it("filters articles only", async () => {
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={mixedFolderContext}
        onOpenArticle={vi.fn()}
        showAllFiles
      />,
    );

    const filter = screen.getByRole("textbox", { name: "Filter articles" });
    await user.type(filter, "manual");

    expect(screen.queryByRole("treeitem")).not.toBeInTheDocument();
    expect(screen.getByText("No matching articles.")).toBeInTheDocument();

    await user.clear(filter);
    await user.type(filter, "e");

    expect(screen.getByRole("treeitem", { name: "readme.md" })).toBeInTheDocument();
    expect(screen.queryByRole("treeitem", { name: "manual.pdf" })).not.toBeInTheDocument();
    expect(screen.queryByRole("treeitem", { name: "cover.png" })).not.toBeInTheDocument();
  });

  it("lists unsupported files beside the empty Markdown message", () => {
    render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={createEmptyFolderContext({
          tree: createArticleTree({
            children: mixedFolderTree.children.filter((child) => child.kind !== "file"),
          }),
        })}
        onOpenArticle={vi.fn()}
        showAllFiles
      />,
    );

    expect(screen.getByText("No supported Markdown files found.")).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: "manual.pdf" })).toBeInTheDocument();
  });
});

const createEntryActions = (): ArticleNavigatorEntryActions => ({
  copyPath: vi.fn(),
  copyText: vi.fn(),
  createEntry: vi.fn(async (): Promise<ArticleNavigatorEntryActionResult> => ({
    outcome: "cancelled",
  })),
  copyEntries: vi.fn(async () => {}),
  duplicateEntries: vi.fn(async () => []),
  deleteEntries: vi.fn(async () => []),
  prepareMarkdownLink: prepareMarkdownFileLink,
  formatWikiLinks: formatWikiFileLinks,
  openExternally: vi.fn(),
  renameEntry: vi.fn(async (): Promise<ArticleNavigatorEntryActionResult> => ({
    outcome: "cancelled",
  })),
  revealEntry: vi.fn(),
  searchFolder: vi.fn(),
});

const copyMenuItems = (menu: HTMLElement) =>
  [...menu.children].map((child) =>
    child.getAttribute("role") === "separator" ? "separator" : child.textContent,
  );

const renderNavigatorWithActions = (
  actions = createEntryActions(),
  folderSelector?: React.ReactNode,
) => ({
  actions,
  ...renderWithUser(
    <ArticleNavigator
      actions={actions}
      folderSelector={folderSelector}
      activeArticlePath={null}
      folderContext={nestedFolderContext}
      onOpenArticle={vi.fn()}
    />,
  ),
});

describe("navigator capabilities", () => {
  setupClipboardMock();

  it.each([
    { nativeFiles: false, nativePaths: true },
    { nativeFiles: true, nativePaths: false },
  ])("keeps only browsing and relative copying with %o", async ({ nativeFiles, nativePaths }) => {
    const folderClipboard = vi.fn();
    installStorage(
      { ...documentProvider, capabilities: { ...documentProvider.capabilities, nativePaths } },
      { ...filePlatform, nativeFiles, folderClipboard },
      sessionPlatform,
    );
    const actions = createEntryActions();
    actions.confirmClipboardCopy = vi.fn(async () => true);
    actions.importEntries = vi.fn(async () => {});
    const { user } = renderWithUser(
      <ArticleNavigator
        actions={actions}
        activeArticlePath="C:/Notes/plan.md"
        folderContext={folderContext}
        onOpenArticle={vi.fn()}
      />,
    );
    const row = screen.getByRole("treeitem", { name: "readme.md" });
    row.focus();
    await user.keyboard("{Control>}cxdv{/Control}{Delete}{F2}{Shift>}{F10}{/Shift}");
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Select", "Selection", "Open", "Copy as"]);
    await user.keyboard("{End}{ArrowRight}");
    const formats = await screen.findByRole("menu", { name: "Copy as" });
    expect(copyMenuItems(formats)).toEqual([
      "Filename",
      "Relative path",
      "separator",
      "Markdown link",
      "Wiki link",
    ]);
    await user.keyboard("{End}{ArrowUp}{Enter}");
    expect(actions.copyText).toHaveBeenCalledExactlyOnceWith("[readme.md](readme.md)");
    expect(actions.deleteEntries).not.toHaveBeenCalled();
    expect(actions.duplicateEntries).not.toHaveBeenCalled();
    expect(folderClipboard).not.toHaveBeenCalled();
  });

  it("withholds deletion when the provider cannot recover removed files", async () => {
    installStorage(
      {
        ...documentProvider,
        capabilities: { ...documentProvider.capabilities, recoverableRemoval: false },
      },
      filePlatform,
      sessionPlatform,
    );
    const { actions, user } = renderNavigatorWithActions();
    screen.getByRole("treeitem", { name: "docs" }).focus();
    await user.keyboard("{Delete}{Shift>}{F10}{/Shift}");
    expect(await screen.findByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
    expect(actions.deleteEntries).not.toHaveBeenCalled();
  });
});

const expectMenuGroups = (groups: string[][], selection = ["Select", "Selection"]) => {
  groups = [selection, ...groups];
  const menu = screen.getByRole("menu");
  expect([...menu.children].map((child) => child.getAttribute("role"))).toEqual(
    groups.flatMap((_, i) => (i === 0 ? ["group"] : ["separator", "group"])),
  );
  expect(
    within(menu)
      .getAllByRole("group")
      .map((group) => within(group).getAllByRole("menuitem").map(getNodeText)),
  ).toEqual(groups);
};

describe("article-navigator entry actions", () => {
  beforeEach(() => useArticleNavigatorStore.getState().reset());

  it("uses plain clicks as range anchors without highlighting articles or folders", async () => {
    const { user } = renderNavigatorWithActions();
    const [first, second, folder] = screen.getAllByRole("treeitem");
    await user.click(first);
    expect(first).toHaveAttribute("aria-selected", "false");
    await user.keyboard("{Shift>}");
    await user.click(second);
    await user.keyboard("{/Shift}");
    expect(screen.getAllByRole("treeitem", { selected: true })).toEqual([first, second]);
    await user.click(folder);
    expect(screen.queryAllByRole("treeitem", { selected: true })).toHaveLength(0);
    expect(folder).toHaveAttribute("aria-expanded", "true");
  });

  it("clears the selection when clicking empty list space", async () => {
    const { user } = renderNavigatorWithActions();
    const [first, second] = screen.getAllByRole("treeitem");
    await user.keyboard("{Control>}");
    await user.click(first);
    await user.click(second);
    await user.keyboard("{/Control}");
    expect(screen.getAllByRole("treeitem", { selected: true })).toHaveLength(2);
    await user.click(screen.getByRole("tree"));
    expect(screen.queryAllByRole("treeitem", { selected: true })).toHaveLength(0);
  });

  it("builds and changes a selection from row and root menus without opening anything", async () => {
    const onOpenArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        actions={createEntryActions()}
        activeArticlePath={null}
        folderContext={nestedFolderContext}
        onOpenArticle={onOpenArticle}
      />,
    );
    const [first, second, folder, last] = screen.getAllByRole("treeitem");
    const tree = screen.getByRole("tree");
    const choose = async (target: HTMLElement, name: string, submenu = false) => {
      await user.pointer({ keys: "[MouseRight]", target });
      if (submenu) await user.click(await screen.findByRole("menuitem", { name: "Selection" }));
      const item = await screen.findByRole("menuitem", { name });
      if (submenu) {
        act(() => item.focus());
        await user.keyboard("{Enter}");
      } else await user.click(item);
      await waitFor(() => expect(screen.queryAllByRole("menu")).toHaveLength(0));
    };
    await choose(first, "Select");
    await choose(second, "Select");
    expect(screen.getAllByRole("treeitem", { selected: true })).toEqual([first, second]);
    await choose(first, "Deselect");
    expect(screen.getAllByRole("treeitem", { selected: true })).toEqual([second]);
    await choose(second, "Invert selection", true);
    expect(screen.getAllByRole("treeitem", { selected: true })).toEqual([first, folder, last]);
    await choose(tree, "Select all", true);
    expect(screen.getAllByRole("treeitem", { selected: true })).toHaveLength(4);
    await choose(tree, "Select none", true);
    expect(screen.queryAllByRole("treeitem", { selected: true })).toHaveLength(0);
    await choose(first, "Select");
    await choose(first, "Deselect");
    expect(onOpenArticle).not.toHaveBeenCalled();
    await waitFor(() => expect(first).toHaveFocus());
    await user.keyboard(" ");
    expect(onOpenArticle).toHaveBeenCalledWith(TEST_MARKDOWN_FILE_PATH);
  });

  it("adds a visible range without activating entries and keeps the active marker independent", async () => {
    const onOpenArticle = vi.fn();
    const onKeepArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={TEST_MARKDOWN_FILE_PATH}
        folderContext={nestedFolderContext}
        onOpenArticle={onOpenArticle}
        onKeepArticle={onKeepArticle}
      />,
    );
    const [first, second, directory, last] = screen.getAllByRole("treeitem");
    expect(screen.getByRole("tree")).toHaveAttribute("aria-multiselectable", "true");
    await user.keyboard("{Control>}");
    await user.click(first);
    await user.click(last);
    await user.keyboard("{Shift>}");
    await user.click(directory);
    expect(screen.getAllByRole("treeitem", { selected: true })).toEqual([first, directory, last]);
    expect(directory).toHaveFocus();
    expect(directory).toHaveAttribute("aria-expanded", "false");
    await user.keyboard("{/Control}");
    await user.click(second);
    expect(screen.getAllByRole("treeitem", { selected: true })).toEqual([second, directory, last]);
    await user.dblClick(second);
    await user.keyboard("{/Shift}");
    expect(first).toHaveAttribute("aria-current", "page");
    expect(onOpenArticle).not.toHaveBeenCalled();
    expect(onKeepArticle).not.toHaveBeenCalled();
    await user.click(second);
    expect(screen.queryAllByRole("treeitem", { selected: true })).toHaveLength(0);
    expect(onOpenArticle).toHaveBeenCalledWith("C:/Notes/draft.markdown");
  });

  it("extends and shrinks with the keyboard, toggles with Space and scopes F2 to single targets", async () => {
    const { user, actions } = renderNavigatorWithActions();
    const [first, second, directory] = screen.getAllByRole("treeitem");
    first.focus();
    await user.keyboard("{Shift>}{ArrowDown}{ArrowDown}{ArrowUp}{/Shift}{ArrowDown} {F2}");
    expect(screen.getAllByRole("treeitem", { selected: true })).toEqual([first, second, directory]);
    expect(directory).toHaveFocus();
    expect(screen.queryByRole("textbox", { name: "Folder name" })).toBeNull();
    await user.keyboard(" {Escape}");
    expect(screen.queryAllByRole("treeitem", { selected: true })).toHaveLength(0);
    await user.keyboard("{F2}");
    const name = screen.getByRole("textbox", { name: "Folder name" });
    expect(name).toHaveFocus();
    await user.keyboard("{Control>}a{/Control}{Delete}");
    expect(name).toHaveValue("");
    expect(actions.deleteEntries).not.toHaveBeenCalled();
    expect(screen.queryAllByRole("treeitem", { selected: true })).toHaveLength(0);
  });

  it("uses the selection for both keyboard menus and right click, and replaces it on an outside row", async () => {
    const { user, actions } = renderNavigatorWithActions();
    const [first, second, directory] = screen.getAllByRole("treeitem");
    first.focus();
    await user.keyboard("{Shift>}{ArrowDown}{F10}{/Shift}");
    await screen.findByRole("menu", { name: "Selection actions" });
    expectMenuGroups(
      [["Copy as"], ["Duplicate", "Move to…", "Copy to…"], ["Delete"]],
      ["Deselect", "Selection"],
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(second).toHaveFocus());
    await user.keyboard("{ContextMenu}");
    await screen.findByRole("menu", { name: "Selection actions" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(second).toHaveFocus());
    await user.pointer({ keys: "[MouseRight]", target: first });
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(actions.deleteEntries).toHaveBeenCalledWith([
      { kind: "file", path: TEST_MARKDOWN_FILE_PATH },
      { kind: "file", path: "C:/Notes/draft.markdown" },
    ]);
    await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("tree") });
    await screen.findByRole("menu", { name: "Folder context actions" });
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
    await user.keyboard("{Escape}");
    await user.pointer({ keys: "[MouseRight]", target: directory });
    await screen.findByRole("menu", { name: "Folder actions" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(directory).toHaveFocus());
    expect(screen.getAllByRole("treeitem", { selected: true })).toEqual([first, second]);
  });

  it("moves to a chosen directory and selects the destination without entering rename", async () => {
    const { user, actions } = renderNavigatorWithActions();
    mockTauriApi({ copyDestinationDirectory: ({ parentPath }) => parentPath });
    vi.mocked(actions.copyEntries).mockResolvedValueOnce([TEST_NESTED_DIRECTORY_PATH + "/spec.md"]);
    const original = screen.getByRole("treeitem", { name: "readme.md" });
    await user.pointer({ keys: "[MouseRight]", target: original });
    await user.click(await screen.findByRole("menuitem", { name: "Move to…" }));
    const dialog = await screen.findByRole("dialog", { name: "Move one item" });
    await user.click(within(dialog).getByRole("radio", { name: "docs" }));
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
    expect(actions.copyEntries).toHaveBeenCalledWith(
      [{ kind: "file", path: TEST_MARKDOWN_FILE_PATH }],
      expect.anything(),
      expect.objectContaining({ move: true, parent: TEST_NESTED_DIRECTORY_PATH }),
    );
    await waitFor(() => expect(screen.getByRole("treeitem", { selected: true })).toHaveFocus());
    expect(screen.queryByRole("textbox", { name: "File name" })).not.toBeInTheDocument();
  });

  it("filters destination folders, creates one inside the selection and copies without opening it", async () => {
    const { user, actions } = renderNavigatorWithActions();
    mockTauriApi({
      copyDestinationDirectory: ({ parentPath, name }) => parentPath + "/" + name,
    });
    const original = screen.getByRole("treeitem", { name: "readme.md" });
    await user.pointer({ keys: "[MouseRight]", target: original });
    await user.click(await screen.findByRole("menuitem", { name: "Copy to…" }));
    const dialog = await screen.findByRole("dialog", { name: "Copy one item" });
    const search = within(dialog).getByRole("searchbox");
    await waitFor(() => expect(search).toHaveFocus());
    expect(within(dialog).getAllByRole("radio")).toHaveLength(3);
    await user.type(search, "no-match");
    expect(within(dialog).getByRole("status")).toHaveTextContent("No matching folders.");
    expect(within(dialog).getByRole("button", { name: "Copy" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "New folder" })).toBeDisabled();
    await user.clear(search);
    await user.type(search, "DOC");
    expect(within(dialog).getAllByRole("radio")).toHaveLength(1);
    expect(within(dialog).getByRole("button", { name: "Copy" })).toBeDisabled();
    await user.click(within(dialog).getByRole("radio", { name: "docs" }));
    await user.click(within(dialog).getByRole("button", { name: "New folder" }));
    await user.click(within(dialog).getByRole("button", { name: "Cancel folder creation" }));
    expect(search).toHaveFocus();
    expect(within(dialog).getByRole("radio", { name: "docs" })).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "New folder" }));
    await user.type(within(dialog).getByLabelText("Folder name"), "Drafts{Enter}");
    expect(await screen.findByRole("radio", { name: "docs/Drafts" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "docs/Drafts" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Copy" }));
    expect(actions.copyEntries).toHaveBeenCalledWith(
      [{ kind: "file", path: TEST_MARKDOWN_FILE_PATH }],
      expect.anything(),
      expect.objectContaining({ parent: TEST_NESTED_DIRECTORY_PATH + "/Drafts" }),
    );
    await waitFor(() => expect(original).toHaveFocus());
  });

  it("disables the selected folder and browsed descendants and restores focus on Escape", async () => {
    const { user, actions } = renderNavigatorWithActions();
    const original = screen.getByRole("treeitem", { name: "docs" });
    original.focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await user.click(await screen.findByRole("menuitem", { name: "Copy to…" }));
    expect(await screen.findByRole("radio", { name: "docs" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("radio", { name: "docs" })).toHaveAccessibleDescription(
      "Choose a folder outside the selection.",
    );
    vi.mocked(open).mockResolvedValueOnce("c:/notes/docs/sub");
    await user.click(screen.getByRole("button", { name: "Browse…" }));
    expect(screen.getByRole("button", { name: "Copy" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "New folder" })).toBeDisabled();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(original).toHaveFocus());
    expect(actions.copyEntries).not.toHaveBeenCalled();
  });

  it.each([
    ["Keep both", "keepBoth"],
    ["Skip", "skip"],
    ["Replace", "replace"],
    ["Merge", "merge"],
    ["Cancel", "cancel"],
  ])("chooses %s at an external destination", async (label, choice) => {
    const { user, actions } = renderNavigatorWithActions();
    const decision = vi.fn();
    vi.mocked(actions.copyEntries).mockImplementation(async ([entry], _control, destination) => {
      decision(
        await destination.resolve(entry.path, {
          kind: "conflict",
          path: destination.parent + "/readme.md",
          merge: choice === "merge",
          fingerprint: choice === "merge" ? null : "hash",
        }),
      );
    });
    mockTauriApi({ copyDestinationDirectory: ({ parentPath }) => parentPath });
    vi.mocked(open).mockResolvedValueOnce("D:/Archive");
    const original = screen.getByRole("treeitem", { name: "readme.md" });
    await user.pointer({ keys: "[MouseRight]", target: original });
    await user.click(await screen.findByRole("menuitem", { name: "Copy to…" }));
    await user.click(screen.getByRole("button", { name: "Browse…" }));
    expect(screen.getByRole("radio", { name: "D:/Archive" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Copy" }));
    await user.click(await screen.findByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: label }));
    expect(decision).toHaveBeenCalledWith({ choice, applyAll: choice !== "cancel" });
    await waitFor(() => expect(original).toHaveFocus());
  });

  it("waits for the duplicate result before returning focus to the source when nothing was copied", async () => {
    const actions = createEntryActions();
    const pending = Promise.withResolvers<string[]>();
    vi.mocked(actions.duplicateEntries).mockReturnValue(pending.promise);
    const { user } = renderWithUser(
      <ArticleNavigator
        activeArticlePath={null}
        actions={actions}
        folderContext={folderContext}
        onOpenArticle={vi.fn()}
      />,
    );
    const original = screen.getByRole("treeitem", { name: "readme.md" });
    await user.pointer({ keys: "[MouseRight]", target: original });
    await user.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(original).not.toHaveFocus();
    pending.resolve([]);
    await waitFor(() => expect(original).toHaveFocus());
  });

  it("selects a single duplicate after refresh and starts stem rename without opening it", async () => {
    const actions = createEntryActions();
    const onOpenArticle = vi.fn();
    const path = "C:/Notes/readme - Copy.md";
    vi.mocked(actions.duplicateEntries).mockResolvedValue([path]);
    const props = { actions, onOpenArticle, activeArticlePath: TEST_MARKDOWN_FILE_PATH };
    const { user, rerender } = renderWithUser(
      <ArticleNavigator {...props} folderContext={folderContext} />,
    );
    const original = screen.getByRole("treeitem", { name: "readme.md" });
    await user.pointer({ keys: "[MouseRight]", target: original });
    await user.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
    expect(actions.duplicateEntries).toHaveBeenCalledWith(
      [{ kind: "file", path: TEST_MARKDOWN_FILE_PATH }],
      expect.anything(),
    );
    const refreshed = createFolderContext({
      tree: createArticleTree({
        children: [
          ...folderContext.tree.children,
          { kind: "file", name: "readme - Copy.md", path },
        ],
      }),
    });
    rerender(<ArticleNavigator {...props} folderContext={refreshed} />);
    const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "File name" });
    expect(input).toHaveFocus();
    expect(input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0)).toBe(
      "readme - Copy",
    );
    await user.keyboard("{Control>}d{/Control}{Escape}");
    expect(actions.duplicateEntries).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("treeitem", { name: "readme - Copy.md", selected: true }),
    ).toHaveFocus();
    expect(original).toHaveAttribute("aria-current", "page");
    expect(onOpenArticle).not.toHaveBeenCalled();
  });

  const withClipboard = (folderSelector?: React.ReactNode) => {
    const actions = createEntryActions();
    actions.confirmClipboardCopy = vi.fn(async () => true);
    actions.importEntries = vi.fn(async () => {});
    let files: ClipboardFiles | null = null;
    let busy = false;
    const changes: FolderClipboardAction[] = [];
    mockTauriApi({
      folderClipboard: ({ action }) => {
        if (action.kind === "status" && busy) return Promise.reject(new Error("Busy"));
        if (action.kind !== "read" && action.kind !== "status") changes.push(action);
        if (action.kind === "write")
          files = { paths: action.paths, sequence: 42, cut: action.cut, own: action.cut };
        if (action.kind === "cancel" && files?.sequence === action.sequence) files = null;
        return files;
      },
    });
    return {
      ...renderNavigatorWithActions(actions, folderSelector),
      changes,
      setBusy: (value: boolean) => {
        busy = value;
      },
      replace: (value: ClipboardFiles | null) => {
        files = value;
      },
    };
  };

  it("uses the same Mac modifier for menu hints and pasting into the root", async () => {
    await withMacUserAgent(async () => {
      const { user, actions, replace } = withClipboard(<button>Notes</button>);
      const folder = screen.getByRole("treeitem", { name: "docs" });
      await user.pointer({ keys: "[MouseRight]", target: folder });
      await screen.findByRole("menu");
      for (const [name, key] of [
        ["Cut", "X"],
        ["Copy", "C"],
        ["Paste", "V"],
        ["Duplicate", "D"],
      ]) {
        const item = screen.getByRole("menuitem", { name });
        expect(
          [...item.querySelectorAll('[data-slot="keycap"]')].map((cap) => cap.textContent),
        ).toEqual(["⌘", key]);
      }
      await user.keyboard("{Escape}");
      replace({ paths: ["D:/spec.md"], sequence: 12, cut: false, own: false });
      screen.getByRole("button", { name: "Notes" }).focus();
      await user.keyboard("{Control>}v{/Control}");
      expect(actions.importEntries).not.toHaveBeenCalled();
      await user.keyboard("{Meta>}v{/Meta}");
      await waitFor(() =>
        expect(actions.importEntries).toHaveBeenCalledWith(
          ["D:/spec.md"],
          expect.anything(),
          expect.objectContaining({ parent: TEST_NOTES_FOLDER_PATH }),
        ),
      );
    });
  });

  it("keeps a cut through a busy clipboard and retries until replacement", async () => {
    const { user, setBusy, replace } = withClipboard();
    const [first] = screen.getAllByRole("treeitem");
    first.focus();
    await user.keyboard("{Control>}x{/Control}");
    setBusy(true);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(first).toHaveAccessibleDescription(/Paste to move/u);
    replace(null);
    setBusy(false);
    await waitFor(() => expect(first).not.toHaveAccessibleDescription(/Paste to move/u));
  });

  it("reveals completed clipboard moves in a collapsed folder", async () => {
    const { user, actions, replace } = withClipboard();
    const folder = screen.getByRole("treeitem", { name: "docs" });
    replace({ paths: ["D:/spec.md"], sequence: 12, cut: true, own: false });
    vi.mocked(actions.importEntries!).mockResolvedValue([TEST_NESTED_DIRECTORY_PATH + "/spec.md"]);
    folder.focus();
    await user.keyboard("{Control>}v{/Control}");
    expect(await screen.findByRole("treeitem", { name: "spec.md", selected: true })).toHaveFocus();
  });

  it("cuts multiple rows, cancels before clearing selection and drops stale cut indications", async () => {
    const { user, changes, replace, actions } = withClipboard();
    const [first, second, folder] = screen.getAllByRole("treeitem");
    first.focus();
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}{Control>}x{/Control}");
    const paths = [TEST_MARKDOWN_FILE_PATH, "C:/Notes/draft.markdown"];
    expect(changes).toEqual([
      { kind: "write", folderPath: TEST_NOTES_FOLDER_PATH, cut: true, paths },
    ]);
    for (const row of [first, second]) expect(row).toHaveAccessibleDescription(/Paste to move/u);
    await user.keyboard("{Escape}");
    expect(changes.at(-1)).toEqual({ kind: "cancel", sequence: 42 });
    expect(first).not.toHaveAccessibleDescription(/Paste to move/u);
    expect(screen.getAllByRole("treeitem", { selected: true })).toEqual([first, second]);
    await user.keyboard("{Control>}x{/Control}");
    replace({ paths: ["D:/cover.png"], sequence: 43, cut: false, own: false });
    await waitFor(() => expect(second).not.toHaveAccessibleDescription(/Paste to move/u));
    folder.focus();
    await user.keyboard("{Control>}v{/Control}");
    expect(actions.importEntries).toHaveBeenCalledWith(
      ["D:/cover.png"],
      expect.anything(),
      expect.objectContaining({
        parent: TEST_NESTED_DIRECTORY_PATH,
        move: false,
        clipboardSequence: 43,
      }),
    );
  });

  it("keeps text shortcuts in the filter and inline editor and never pastes onto files or selected groups", async () => {
    const { user, actions, changes, replace } = withClipboard();
    const [first, , folder] = screen.getAllByRole("treeitem");
    replace({ paths: ["D:/note.md"], sequence: 3, cut: true, own: false });
    await user.click(screen.getByRole("textbox"));
    await user.keyboard("{Control>}xcv{/Control}");
    first.focus();
    await user.keyboard(
      "{Control>}v{/Control}{Shift>}{ArrowDown}{ArrowDown}{/Shift}{Control>}v{/Control}",
    );
    expect(folder).toHaveFocus();
    await user.keyboard("{Escape}{F2}");
    expect(screen.getByRole("textbox", { name: "Folder name" })).toHaveFocus();
    await user.keyboard("{Control>}xcv{/Control}");
    expect(changes).toEqual([]);
    expect(actions.importEntries).not.toHaveBeenCalled();
  });

  it("offers file clipboard actions beside Copy as and pastes into one folder or the root", async () => {
    const { user, actions, changes, replace } = withClipboard();
    const [first, , folder] = screen.getAllByRole("treeitem");
    await user.pointer({ keys: "[MouseRight]", target: folder });
    await screen.findByRole("menu");
    expectMenuGroups([
      ["New file", "New folder"],
      ["Find in this folder...", "Replace in this folder..."],
      ["Cut", "Copy", "Paste", "Copy as"],
      ["Duplicate", "Move to…", "Copy to…"],
      ["Open folder location"],
      ["Rename", "Delete"],
    ]);
    expect(screen.getByRole("menuitem", { name: "Paste" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");
    first.focus();
    await user.keyboard("{Control>}c{/Control}");
    expect(changes).toEqual([
      {
        kind: "write",
        cut: false,
        folderPath: TEST_NOTES_FOLDER_PATH,
        paths: [TEST_MARKDOWN_FILE_PATH],
      },
    ]);
    expect(actions.copyText).not.toHaveBeenCalled();
    await user.pointer({ keys: "[MouseRight]", target: first });
    await screen.findByRole("menu");
    expect(screen.queryByRole("menuitem", { name: "Paste" })).toBeNull();
    await user.click(screen.getByRole("menuitem", { name: "Cut" }));
    await user.pointer({ keys: "[MouseRight]", target: screen.getByText("Notes") });
    await user.click(await screen.findByRole("menuitem", { name: "Paste" }));
    expect(actions.importEntries).toHaveBeenCalledWith(
      [TEST_MARKDOWN_FILE_PATH],
      expect.anything(),
      expect.objectContaining({
        parent: TEST_NOTES_FOLDER_PATH,
        move: true,
        clipboardSequence: 42,
      }),
    );
    replace(null);
    folder.focus();
    await user.keyboard("{Control>}v{/Control}");
    expect(actions.importEntries).toHaveBeenCalledOnce();
  });

  it("scopes Ctrl+D to the tree and keeps a selected subtree a batch even with one result", async () => {
    const { actions, user, rerender } = renderNavigatorWithActions();
    const path = "C:/Notes/docs - Copy";
    vi.mocked(actions.duplicateEntries).mockResolvedValue([path]);
    await user.click(screen.getByRole("textbox"));
    await user.keyboard("{Control>}d{/Control}");
    expect(actions.duplicateEntries).not.toHaveBeenCalled();
    screen.getByRole("treeitem", { name: "docs" }).focus();
    await user.keyboard("{ArrowRight}{Shift>}{ArrowDown}{/Shift}{Control>}d{/Control}");
    expect(actions.duplicateEntries).toHaveBeenCalledWith(
      [{ kind: "directory", path: TEST_NESTED_DIRECTORY_PATH }],
      expect.anything(),
    );
    const refreshed = createFolderContext({
      tree: createArticleTree({
        children: [
          ...nestedFolderContext.tree.children,
          { kind: "directory", name: "docs - Copy", path, children: [] },
        ],
      }),
    });
    rerender(
      <ArticleNavigator
        actions={actions}
        activeArticlePath={null}
        folderContext={refreshed}
        onOpenArticle={vi.fn()}
      />,
    );
    expect(screen.getByRole("treeitem", { name: "docs - Copy", selected: true })).toHaveFocus();
    expect(screen.queryByRole("textbox", { name: "Folder name" })).toBeNull();
  });

  it("drops hidden paths on collapse and filtering and sends a selected subtree once", async () => {
    const { user, actions } = renderNavigatorWithActions();
    const directory = screen.getByRole("treeitem", { name: "docs" });
    directory.focus();
    await user.keyboard("{ArrowRight}{Control>}a{/Control}{Delete}");
    expect(screen.getAllByRole("treeitem", { selected: true })).toHaveLength(5);
    expect(actions.deleteEntries).toHaveBeenCalledWith([
      { kind: "file", path: TEST_MARKDOWN_FILE_PATH },
      { kind: "file", path: "C:/Notes/draft.markdown" },
      { kind: "directory", path: TEST_NESTED_DIRECTORY_PATH },
      { kind: "directory", path: "C:/Notes/empty" },
    ]);
    await user.keyboard("{ArrowLeft}{ArrowRight}");
    expect(screen.getByRole("treeitem", { name: "spec.md" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    const filter = screen.getByRole("textbox", { name: "Filter articles" });
    await user.type(filter, "spec");
    await user.keyboard("{Control>}a{/Control}{Delete}");
    expect(filter).toHaveValue("");
    expect(actions.deleteEntries).toHaveBeenCalledOnce();
    expect(screen.getAllByRole("treeitem", { selected: true })).toEqual([
      screen.getByRole("treeitem", { name: "docs" }),
    ]);
  });

  it("selects unmounted rows, preserves survivors on refresh and focuses the remaining selected row", async () => {
    const actions: ArticleNavigatorEntryActions = createEntryActions();
    const files = Array.from({ length: 200 }, (_, i) => ({
      kind: "file" as const,
      name: i + ".md",
      path: "C:/Notes/" + i + ".md",
    }));
    const tree = (children: typeof files) => (
      <ArticleNavigator
        actions={actions}
        activeArticlePath={null}
        folderContext={createFolderContext({ tree: createArticleTree({ children }) })}
        onOpenArticle={vi.fn()}
      />
    );
    const { user, rerender } = renderWithUser(tree(files));
    screen.getByRole("treeitem", { name: "0.md" }).focus();
    await user.keyboard("{Control>}a{/Control}{End}");
    expect(screen.getByRole("treeitem", { name: "199.md", selected: true })).toHaveFocus();
    rerender(
      tree([files[0], files[199], { kind: "file", name: "new.md", path: "C:/Notes/new.md" }]),
    );
    expect(screen.getAllByRole("treeitem", { selected: true })).toHaveLength(2);
    vi.mocked(actions.deleteEntries).mockResolvedValue([files[199].path]);
    await user.keyboard("{Delete}");
    expect(actions.deleteEntries).toHaveBeenCalledWith([
      { kind: "file", path: files[0].path },
      { kind: "file", path: files[199].path },
    ]);
    await waitFor(() => expect(screen.getByRole("treeitem", { name: "0.md" })).toHaveFocus());
  });

  it("keeps focus in the filter when rows return after a completed deletion", async () => {
    const { actions, user } = renderNavigatorWithActions();
    vi.mocked(actions.deleteEntries).mockResolvedValue([TEST_MARKDOWN_FILE_PATH]);
    const [first, second] = screen.getAllByRole("treeitem");
    first.focus();
    await user.keyboard("{Delete}");
    await waitFor(() => expect(second).toHaveFocus());
    const filter = screen.getByRole("textbox", { name: "Filter articles" });
    await user.type(filter, "zzz");
    expect(screen.queryByRole("tree")).toBeNull();
    await user.keyboard("{Control>}a{/Control}{Backspace}{Delete}");
    expect(filter).toHaveFocus();
    expect(actions.deleteEntries).toHaveBeenCalledOnce();
  });

  it("removes a trashed subtree from selection before a failed rescan can be retried", async () => {
    const { actions, user } = renderNavigatorWithActions();
    vi.mocked(actions.deleteEntries).mockResolvedValueOnce([TEST_NESTED_DIRECTORY_PATH]);
    const directory = screen.getByRole("treeitem", { name: "docs" });
    const sibling = screen.getByRole("treeitem", { name: "empty" });
    directory.focus();
    await user.keyboard("{ArrowRight}{Shift>}{ArrowDown}{ArrowDown}{/Shift}{Delete}");
    await waitFor(() => expect(sibling).toHaveFocus());
    expect(screen.getAllByRole("treeitem", { selected: true })).toEqual([sibling]);
    await user.keyboard("{Delete}");
    expect(actions.deleteEntries).toHaveBeenLastCalledWith([
      { kind: "directory", path: "C:/Notes/empty" },
    ]);
  });

  it("does not partially execute a selection containing a read-only file", async () => {
    const actions = createEntryActions();
    const { user } = renderWithUser(
      <ArticleNavigator
        actions={actions}
        activeArticlePath={null}
        folderContext={createFolderContext({
          tree: createArticleTree({
            children: [
              ...mixedFolderContext.tree.children,
              {
                kind: "unsupportedFile",
                name: "orphan",
                path: "C:/Notes/orphan",
                restriction: "possibleDrawing",
              },
            ],
          }),
        })}
        showAllFiles
        onOpenArticle={vi.fn()}
      />,
    );
    screen.getByRole("treeitem", { name: "manual.pdf" }).focus();
    await user.keyboard("{Control>}a{/Control}{Delete}{ContextMenu}");
    expect(await screen.findByRole("menuitem", { name: "Delete" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(actions.deleteEntries).not.toHaveBeenCalled();
  });

  it("offers file actions on a file row", async () => {
    const { user } = renderNavigatorWithActions();

    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("treeitem", { name: "readme.md" }),
    });

    expect(await screen.findByRole("menu", { name: "File actions" })).toBeInTheDocument();
    expectMenuGroups([
      ["Open", "Open in background tab"],
      ["Copy as"],
      ["Duplicate", "Move to…", "Copy to…"],
      ["Open file location"],
      ["Rename", "Delete"],
    ]);
  });

  it("keeps the active article from Open and returns focus after a background open", async () => {
    const onOpenArticle = vi.fn();
    const onKeepArticle = vi.fn();
    const onOpenBackgroundArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        actions={createEntryActions()}
        activeArticlePath={TEST_MARKDOWN_FILE_PATH}
        folderContext={nestedFolderContext}
        onOpenArticle={onOpenArticle}
        onKeepArticle={onKeepArticle}
        onOpenBackgroundArticle={onOpenBackgroundArticle}
      />,
    );
    const active = screen.getByRole("treeitem", { name: "readme.md" });
    await user.pointer({ keys: "[MouseRight]", target: active });
    await user.click(await screen.findByRole("menuitem", { name: "Open" }));
    expect(onKeepArticle).toHaveBeenCalledExactlyOnceWith(TEST_MARKDOWN_FILE_PATH);
    await waitFor(() => expect(active).toHaveFocus());
    const draft = screen.getByRole("treeitem", { name: "draft.markdown" });
    await user.pointer({ keys: "[MouseRight]", target: draft });
    await user.click(await screen.findByRole("menuitem", { name: "Open in background tab" }));
    expect(onOpenBackgroundArticle).toHaveBeenCalledExactlyOnceWith("C:/Notes/draft.markdown");
    expect(onOpenArticle).not.toHaveBeenCalled();
    await waitFor(() => expect(active).toHaveFocus());
  });

  it("prevents autoscroll and opens only Markdown rows on middle-click", async () => {
    const onOpenBackgroundArticle = vi.fn();
    const onOpenArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        actions={createEntryActions()}
        activeArticlePath={null}
        folderContext={mixedFolderContext}
        onOpenArticle={onOpenArticle}
        onOpenBackgroundArticle={onOpenBackgroundArticle}
        showAllFiles
      />,
    );
    const filter = screen.getByRole("textbox", { name: "Filter articles" });
    await user.click(filter);
    for (const name of ["empty", "manual.pdf", "readme.md"]) {
      const row = screen.getByRole("treeitem", { name });
      const down = new MouseEvent("mousedown", { button: 1, bubbles: true, cancelable: true });
      row.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
      await user.pointer({ keys: "[MouseMiddle]", target: row });
    }
    expect(filter).toHaveFocus();
    expect(onOpenArticle).not.toHaveBeenCalled();
    expect(onOpenBackgroundArticle).toHaveBeenCalledExactlyOnceWith(TEST_MARKDOWN_FILE_PATH);
  });

  it("offers folder actions on a directory row", async () => {
    const { actions, user } = renderNavigatorWithActions();

    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("treeitem", { name: "docs" }),
    });

    expect(await screen.findByRole("menu", { name: "Folder actions" })).toBeInTheDocument();
    expectMenuGroups([
      ["New file", "New folder"],
      ["Find in this folder...", "Replace in this folder..."],
      ["Copy as"],
      ["Duplicate", "Move to…", "Copy to…"],
      ["Open folder location"],
      ["Rename", "Delete"],
    ]);

    await user.click(screen.getByRole("menuitem", { name: "Find in this folder..." }));
    expect(actions.searchFolder).toHaveBeenCalledWith(TEST_NESTED_DIRECTORY_PATH, "find");

    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("treeitem", { name: "docs" }),
    });
    await user.click(await screen.findByRole("menuitem", { name: "Replace in this folder..." }));
    expect(actions.searchFolder).toHaveBeenCalledWith(TEST_NESTED_DIRECTORY_PATH, "replace");
  });

  it("offers external opening, location, path, rename and delete on assets", async () => {
    const actions = createEntryActions();
    const { user } = renderWithUser(
      <ArticleNavigator
        actions={actions}
        activeArticlePath={null}
        folderContext={mixedFolderContext}
        onOpenArticle={vi.fn()}
        showAllFiles
      />,
    );
    const path = `${TEST_NOTES_FOLDER_PATH}/manual.pdf`;

    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("treeitem", { name: "manual.pdf" }),
    });

    expect(await screen.findByRole("menu", { name: "File actions" })).toBeInTheDocument();
    expectMenuGroups([
      ["Open externally"],
      ["Copy as"],
      ["Duplicate", "Move to…", "Copy to…"],
      ["Open file location"],
      ["Rename", "Delete"],
    ]);

    await user.click(screen.getByRole("menuitem", { name: "Open file location" }));

    expect(actions.revealEntry).toHaveBeenCalledWith(path);
  });

  it("opens the focused row's menu from the keyboard and returns focus on Escape", async () => {
    const { user } = renderNavigatorWithActions();
    const docsRow = screen.getByRole("treeitem", { name: "docs" });

    docsRow.focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");

    expect(await screen.findByRole("menu", { name: "Folder actions" })).toBeInTheDocument();

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    await waitFor(() => expect(docsRow).toHaveFocus());

    screen.getByRole("treeitem", { name: "readme.md" }).focus();
    await user.keyboard("{ContextMenu}");

    expect(await screen.findByRole("menu", { name: "File actions" })).toBeInTheDocument();
  });

  it("offers folder context actions on empty navigator space", async () => {
    const { actions, user } = renderNavigatorWithActions();

    await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("tree") });
    await screen.findByRole("menu", { name: "Folder context actions" });

    expectMenuGroups(
      [
        ["New file", "New folder"],
        ["Find in folder...", "Replace in folder..."],
        ["Open folder location", "Copy path"],
      ],
      ["Selection"],
    );

    await user.click(screen.getByRole("menuitem", { name: "Copy path" }));
    expect(actions.copyPath).toHaveBeenCalledWith(TEST_NOTES_FOLDER_PATH);
  });

  it("offers root search on no matches and leaves text field menus alone", async () => {
    const { actions, user } = renderNavigatorWithActions();
    const filter = screen.getByRole("textbox", { name: "Filter articles" });
    await user.type(filter, "no-match");
    await user.pointer({ keys: "[MouseRight]", target: filter });
    expect(screen.queryByRole("menu")).toBeNull();
    await user.pointer({ keys: "[MouseRight]", target: screen.getByText("No matching articles.") });
    await user.click(await screen.findByRole("menuitem", { name: "Find in folder..." }));
    expect(actions.searchFolder).toHaveBeenCalledWith(TEST_NOTES_FOLDER_PATH, "find");
  });

  it("retargets a long press on the header after showing file actions", async () => {
    const { user } = renderNavigatorWithActions();
    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("treeitem", { name: "readme.md" }),
    });
    await screen.findByRole("menu", { name: "File actions" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    const title = screen.getByText("Notes");
    act(() => {
      title.dispatchEvent(
        Object.assign(new Event("touchstart", { bubbles: true }), {
          touches: [{ clientX: 12, clientY: 14 }],
        }),
      );
    });
    expect(await screen.findByRole("menu", { name: "Folder context actions" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
  });

  it("keeps the destination visible when clearing a filter for nested creation", async () => {
    const actions = createEntryActions();
    const parent = TEST_NESTED_DIRECTORY_PATH + "/deep";
    const context = createFolderContext({
      tree: createArticleTree({
        children: [
          {
            kind: "directory",
            name: "docs",
            path: TEST_NESTED_DIRECTORY_PATH,
            children: [
              {
                kind: "directory",
                name: "deep",
                path: parent,
                children: [{ kind: "file", name: "target.md", path: parent + "/target.md" }],
              },
            ],
          },
        ],
      }),
    });
    const { user } = renderWithUser(
      <ArticleNavigator
        actions={actions}
        activeArticlePath={null}
        folderContext={context}
        onOpenArticle={vi.fn()}
      />,
    );
    await user.type(screen.getByRole("textbox", { name: "Filter articles" }), "target");
    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("treeitem", { name: "deep" }),
    });
    await user.click(await screen.findByRole("menuitem", { name: "New file" }));
    expect(screen.getByRole("textbox", { name: "File name" })).toHaveFocus();
    await user.keyboard("next{Enter}");
    expect(actions.createEntry).toHaveBeenCalledWith(parent, "file", "next");
  });

  it("targets the invoked row for location, path, and delete actions", async () => {
    const { actions, user } = renderNavigatorWithActions();
    const openMenuOn = async (name: string) => {
      await user.pointer({
        keys: "[MouseRight]",
        target: screen.getByRole("treeitem", { name }),
      });
      await screen.findByRole("menu");
    };

    await user.click(screen.getByRole("treeitem", { name: "docs" }));
    await openMenuOn("spec.md");
    screen.getByRole("menuitem", { name: "Copy as" }).focus();
    await user.keyboard("{ArrowRight}{End}{ArrowUp}{Enter}");
    await openMenuOn("spec.md");
    screen.getByRole("menuitem", { name: "Copy as" }).focus();
    await user.keyboard("{ArrowRight}{Home}{ArrowDown}{Enter}");
    await openMenuOn("docs");
    await user.click(screen.getByRole("menuitem", { name: "Open folder location" }));
    await openMenuOn("empty");
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));

    expect(actions.copyText).toHaveBeenNthCalledWith(1, "docs\\spec.md");
    expect(actions.copyText).toHaveBeenNthCalledWith(2, `${TEST_NESTED_DIRECTORY_PATH}/spec.md`);
    expect(actions.revealEntry).toHaveBeenCalledWith(TEST_NESTED_DIRECTORY_PATH);
    expect(actions.deleteEntries).toHaveBeenCalledWith([
      { path: "C:/Notes/empty", kind: "directory" },
    ]);
  });

  it("copies a link with the keyboard and returns focus without opening the target", async () => {
    const actions = createEntryActions();
    const renderMarkdown = vi.fn(() => "[readme.md](../readme.md)");
    const prepareMarkdownLink = vi
      .spyOn(actions, "prepareMarkdownLink")
      .mockReturnValue(renderMarkdown);
    const onOpenArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        actions={actions}
        activeArticlePath={`${TEST_NESTED_DIRECTORY_PATH}/spec.md`}
        folderContext={nestedFolderContext}
        onOpenArticle={onOpenArticle}
      />,
    );
    const row = screen.getByRole("treeitem", { name: "readme.md" });
    row.focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await screen.findByRole("menu", { name: "File actions" });
    expect(prepareMarkdownLink).not.toHaveBeenCalled();
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Copy as" })).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    const submenu = await screen.findByRole("menu", { name: "Copy as" });
    expect(copyMenuItems(submenu)).toEqual([
      "Filename",
      "Path",
      "Relative path",
      "separator",
      "Markdown link",
      "Wiki link",
    ]);
    await user.keyboard("{End}{Enter}");
    expect(actions.copyText).toHaveBeenCalledExactlyOnceWith("[[../readme.md]]");
    expect(renderMarkdown).not.toHaveBeenCalled();
    expect(onOpenArticle).not.toHaveBeenCalled();
    await waitFor(() => expect(row).toHaveFocus());
    expect(screen.getByRole("treeitem", { name: "spec.md" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("copies every selected row in tree order, including a selected folder and its child", async () => {
    const actions = createEntryActions();
    const onOpenArticle = vi.fn();
    const { user } = renderWithUser(
      <ArticleNavigator
        actions={actions}
        activeArticlePath={TEST_MARKDOWN_FILE_PATH}
        folderContext={nestedFolderContext}
        onOpenArticle={onOpenArticle}
      />,
    );
    const folder = screen.getByRole("treeitem", { name: "docs" });
    folder.focus();
    await user.keyboard("{ArrowRight}");
    const child = screen.getByRole("treeitem", { name: "spec.md" });
    await user.keyboard("{Control>}");
    await user.click(child);
    await user.click(folder);
    await user.keyboard("{/Control}");

    for (const [key, output] of [
      ["Home", "docs\nspec.md"],
      ["End", "[docs](docs)\n[spec.md](docs/spec.md)"],
    ]) {
      await user.pointer({ keys: "[MouseRight]", target: child });
      await screen.findByRole("menu", { name: "Selection actions" });
      screen.getByRole("menuitem", { name: "Copy as" }).focus();
      await user.keyboard("{ArrowRight}");
      const submenu = await screen.findByRole("menu", { name: "Copy as" });
      expect(copyMenuItems(submenu)).toEqual([
        "Name",
        "Path",
        "Relative path",
        "separator",
        "Markdown link",
      ]);
      await user.keyboard(`{${key}}{Enter}`);
      expect(actions.copyText).toHaveBeenLastCalledWith(output);
    }
    expect(folder).toHaveAttribute("aria-selected", "true");
    expect(child).toHaveAttribute("aria-selected", "true");
    expect(onOpenArticle).not.toHaveBeenCalled();
  });

  it("reveals a renamed article when its new name no longer matches the filter", async () => {
    const { actions, user, rerender } = renderNavigatorWithActions();
    const path = TEST_NESTED_DIRECTORY_PATH + "/intro.md";
    vi.mocked(actions.renameEntry).mockResolvedValue({ outcome: "applied", path });
    const filter = screen.getByRole("textbox", { name: "Filter articles" });
    await user.type(filter, "spec{ArrowDown}{F2}");
    expect(screen.getByRole("textbox", { name: "File name" })).toHaveFocus();
    await user.keyboard("intro{Enter}");
    await waitFor(() => expect(filter).toHaveValue(""));
    const next = createFolderContext({
      tree: createNestedArticleTree({
        children: nestedFolderContext.tree.children.map((child) =>
          child.kind === "directory" && child.name === "docs"
            ? { ...child, children: [{ kind: "file", name: "intro.md", path }] }
            : child,
        ),
      }),
    });
    rerender(
      <ArticleNavigator
        actions={actions}
        activeArticlePath={null}
        folderContext={next}
        onOpenArticle={vi.fn()}
      />,
    );
    expect(screen.getByRole("treeitem", { name: "intro.md" })).toHaveFocus();
  });

  it("renames a row inline and commits on Enter", async () => {
    const actions = createEntryActions();
    vi.mocked(actions.renameEntry).mockResolvedValue({
      outcome: "applied",
      path: "C:/Notes/intro.md",
    });
    const { user } = renderNavigatorWithActions(actions);

    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("treeitem", { name: "readme.md" }),
    });
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));

    const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "File name" });

    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveValue("readme.md");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "readme".length]);

    await user.keyboard("intro{Enter}");

    expect(actions.renameEntry).toHaveBeenCalledWith("C:/Notes/readme.md", "intro.md", "file");
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "File name" })).not.toBeInTheDocument(),
    );
    expect(useArticleNavigatorStore.getState().focusPath).toBe("C:/Notes/intro.md");
  });

  it("cancels an inline rename on Escape without renaming", async () => {
    const { actions, user } = renderNavigatorWithActions();

    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("treeitem", { name: "docs" }),
    });
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    await user.keyboard("guides{Escape}");

    expect(actions.renameEntry).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Folder name" })).not.toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: "docs" })).toBeInTheDocument();
  });

  it("keeps editing after a refused rename on Enter", async () => {
    const actions = createEntryActions();
    vi.mocked(actions.renameEntry).mockResolvedValue({ outcome: "failed" });
    const { user } = renderNavigatorWithActions(actions);

    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("treeitem", { name: "readme.md" }),
    });
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    await user.keyboard("draft{Enter}");

    await waitFor(() => expect(actions.renameEntry).toHaveBeenCalledOnce());
    expect(screen.getByRole("textbox", { name: "File name" })).toHaveValue("draft.md");
  });

  it("creates a file at the root and a folder inside a directory row", async () => {
    const actions = createEntryActions();
    vi.mocked(actions.createEntry).mockResolvedValue({
      outcome: "applied",
      path: `${TEST_NESTED_DIRECTORY_PATH}/guides`,
    });
    const { user } = renderNavigatorWithActions(actions);

    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByText("Notes"),
    });
    await user.click(await screen.findByRole("menuitem", { name: "New file" }));

    expect(screen.getByRole("treeitem", { name: "New file" })).toHaveAttribute("aria-level", "1");

    await user.keyboard("{Escape}");
    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("treeitem", { name: "docs" }),
    });
    await user.click(await screen.findByRole("menuitem", { name: "New folder" }));

    expect(screen.getByRole("treeitem", { name: "New folder" })).toHaveAttribute("aria-level", "2");

    await user.keyboard("guides{Enter}");

    expect(actions.createEntry).toHaveBeenCalledOnce();
    expect(actions.createEntry).toHaveBeenCalledWith(
      TEST_NESTED_DIRECTORY_PATH,
      "directory",
      "guides",
    );
  });

  it("focuses a created folder once the refreshed tree holds it", async () => {
    const createdPath = `${TEST_NESTED_DIRECTORY_PATH}/archive`;
    const refreshedFolderContext = createFolderContext({
      tree: createNestedArticleTree({
        children: createNestedArticleTree().children.map((child) =>
          child.kind === "directory" && child.path === TEST_NESTED_DIRECTORY_PATH
            ? {
                ...child,
                children: [
                  { kind: "directory", name: "archive", path: createdPath, children: [] },
                  ...child.children,
                ],
              }
            : child,
        ),
      }),
    });
    const actions = createEntryActions();
    const { rerender, user } = renderNavigatorWithActions(actions);
    vi.mocked(actions.createEntry).mockImplementation(async () => {
      rerender(
        <ArticleNavigator
          actions={actions}
          activeArticlePath={null}
          folderContext={refreshedFolderContext}
          onOpenArticle={vi.fn()}
        />,
      );

      return { outcome: "applied", path: createdPath };
    });

    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("treeitem", { name: "docs" }),
    });
    await user.click(await screen.findByRole("menuitem", { name: "New folder" }));
    await user.keyboard("archive{Enter}");

    await waitFor(() => expect(screen.getByRole("treeitem", { name: "archive" })).toHaveFocus());
  });

  it("keeps editing when the window loses focus", async () => {
    const { actions, user } = renderNavigatorWithActions();

    await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("tree") });
    await user.click(await screen.findByRole("menuitem", { name: "New file" }));
    await user.keyboard("notes");

    const input = screen.getByRole("textbox", { name: "File name" });
    await user.pointer({ keys: "[MouseRight]", target: input });
    expect(screen.queryByRole("menu")).toBeNull();
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);

    act(() => input.blur());
    hasFocus.mockRestore();

    expect(actions.createEntry).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "File name" })).toHaveValue("notes");
  });

  it("commits a pending name when the editor loses focus", async () => {
    const { actions, user } = renderNavigatorWithActions();

    await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("tree") });
    await user.click(await screen.findByRole("menuitem", { name: "New file" }));
    await user.keyboard("notes");
    await user.click(screen.getByRole("textbox", { name: "Filter articles" }));

    expect(actions.createEntry).toHaveBeenCalledWith("C:/Notes", "file", "notes");
  });
});

describe("article-navigator icons", () => {
  beforeEach(() => useArticleNavigatorStore.getState().reset());

  const iconFolderContext = createFolderContext({
    tree: createArticleTree({
      children: [
        {
          kind: "directory",
          name: "assets",
          path: `${TEST_NOTES_FOLDER_PATH}/assets`,
          children: [
            {
              kind: "unsupportedFile",
              name: "cover.png",
              path: `${TEST_NOTES_FOLDER_PATH}/assets/cover.png`,
            },
          ],
        },
        {
          kind: "directory",
          name: "archive",
          path: `${TEST_NOTES_FOLDER_PATH}/archive`,
          children: [
            {
              kind: "unsupportedFile",
              name: "old.zip",
              path: `${TEST_NOTES_FOLDER_PATH}/archive/old.zip`,
            },
          ],
        },
        { kind: "unsupportedFile", name: "LICENSE", path: `${TEST_NOTES_FOLDER_PATH}/LICENSE` },
        {
          kind: "unsupportedFile",
          name: "MANUAL.PDF",
          path: `${TEST_NOTES_FOLDER_PATH}/MANUAL.PDF`,
        },
        { kind: "file", name: "readme.md", path: TEST_MARKDOWN_FILE_PATH },
      ],
    }),
  });

  const getRowIcon = (name: string) =>
    screen.getByRole("treeitem", { name }).querySelector<SVGElement>("svg[data-entry-icon]");

  it("draws folders open or closed and each file with its type's icon", () => {
    useArticleNavigatorStore.getState().expandDirectories([`${TEST_NOTES_FOLDER_PATH}/assets`]);

    render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={iconFolderContext}
        onOpenArticle={vi.fn()}
        showAllFiles
      />,
    );

    expect(
      Object.fromEntries(
        ["assets", "cover.png", "archive", "LICENSE", "MANUAL.PDF", "readme.md"].map((name) => [
          name,
          getRowIcon(name)?.dataset.entryIcon,
        ]),
      ),
    ).toEqual({
      assets: "open-folder",
      "cover.png": "image",
      archive: "folder",
      LICENSE: "other",
      "MANUAL.PDF": "pdf",
      "readme.md": "article",
    });
    expect(getRowIcon("readme.md")).toHaveAttribute("aria-hidden", "true");
  });

  it("gives file types colors of their own only in the colored style", () => {
    const { rerender } = render(
      <ArticleNavigator
        activeArticlePath={null}
        folderContext={iconFolderContext}
        onOpenArticle={vi.fn()}
        showAllFiles
      />,
    );

    expect(getRowIcon("MANUAL.PDF")?.getAttribute("class")).toBe(
      getRowIcon("LICENSE")?.getAttribute("class"),
    );
    expect(getRowIcon("readme.md")?.getAttribute("class")).not.toBe(
      getRowIcon("LICENSE")?.getAttribute("class"),
    );

    rerender(
      <ArticleNavigator
        activeArticlePath={null}
        fileIconStyle="colored"
        folderContext={iconFolderContext}
        onOpenArticle={vi.fn()}
        showAllFiles
      />,
    );

    expect(getRowIcon("MANUAL.PDF")?.getAttribute("class")).not.toBe(
      getRowIcon("LICENSE")?.getAttribute("class"),
    );
  });
});
