// @vitest-environment happy-dom

import { describe, expect, it, vi } from "vitest";

import { dispatchMouseEvent } from "@/test/utils/events";
import { act, renderWithUser, screen, waitFor, within } from "@/test/utils/react";
import { hoverAndQueryTooltip, hoverTooltip, setCutShort } from "@/test/utils/tooltip";

import type { FolderSearchResults } from "../services/folderSearchEngine";
import { useFolderSearchStore } from "../stores/folderSearch";
import { FolderSearchPanel } from "./folder-search-panel";

const FOLDER = "C:\\Notes";

const context = (before: string, match: string, after: string) => ({
  before,
  match,
  after,
  clippedBefore: false,
  clippedAfter: false,
});

const createResults = (overrides: Partial<FolderSearchResults> = {}): FolderSearchResults => ({
  id: 1,
  folderPath: FOLDER,
  query: { caseSensitive: false, text: "leaf", wholeWord: false },
  replacement: null,
  status: "completed",
  searchedFileCount: 3,
  articleCount: 3,
  matchCount: 3,
  files: [
    {
      path: `${FOLDER}\\docs\\notes.md`,
      version: { source: "editor" },
      clipped: false,
      replacement: null,
      matches: [
        { ordinal: 0, context: context("One ", "leaf", " here.") },
        { ordinal: 1, context: context("Another ", "leaf", ".") },
      ],
    },
    {
      path: `${FOLDER}\\guide.md`,
      version: { source: "editor" },
      clipped: false,
      replacement: null,
      matches: [{ ordinal: 0, context: context("", "Leaf", "let") }],
    },
  ],
  skipped: [],
  ...overrides,
});

const renderPanel = (results: FolderSearchResults | null = createResults()) => {
  const handlers = {
    actions: {
      openMatch: vi.fn(),
      openFile: vi.fn(),
      openBackground: vi.fn(),
      copyPath: vi.fn(),
      copyMatch: vi.fn(),
      openLocation: vi.fn(),
      reveal: vi.fn(() => vi.fn()),
    },
    onApply: vi.fn(),
    onCancel: vi.fn(),
    onClose: vi.fn(),
    onSearchFurther: vi.fn(),
    onSubmit: vi.fn(),
  };

  useFolderSearchStore.setState({
    open: true,
    scope: "text",
    query: results?.query.text ?? "",
    results,
  });

  const rendered = renderWithUser(
    <FolderSearchPanel
      navigator={{ query: "", onChange: vi.fn(), onKeyDown: vi.fn(), count: 0, rows: null }}
      tree={{
        name: "Notes",
        path: FOLDER,
        children: ["guide.md", "leaf.md", "leaflet.md"].map((name) => ({
          kind: "file",
          name,
          path: FOLDER + "\\" + name,
        })),
      }}
      folderName="Notes"
      folderPath={FOLDER}
      {...handlers}
    />,
  );

  return { ...rendered, ...handlers, onActivateMatch: handlers.actions.openMatch };
};

const getQuery = () => screen.getByRole("textbox", { name: "Search in folder" });
const getOptions = () => screen.getByRole("button", { name: /^Search options/u });
const option = (name: string, checked: boolean) =>
  screen.findByRole("menuitemcheckbox", { name, checked });
const getRows = () =>
  within(screen.getByRole("tree", { name: "Search results" })).getAllByRole("treeitem");

describe("folder search panel", () => {
  it("targets a heading without toggling it and returns focus after keyboard dismissal", async () => {
    const { user, actions, onClose } = renderPanel();
    const [file] = getRows();
    const path = FOLDER + "\\docs\\notes.md";
    await user.pointer({ target: within(file).getByText("notes.md"), keys: "[MouseRight]" });
    expect(file).toHaveAttribute("aria-expanded", "true");
    const menu = screen.getByRole("menu");
    expect(
      within(menu)
        .getAllByRole("group")
        .map((group) =>
          within(group)
            .getAllByRole("menuitem")
            .map((item) => item.textContent),
        ),
    ).toEqual([
      ["Open in new tab", "Open in background tab"],
      ["Reveal in sidebar", "Open file location"],
      ["Copy path", "Copy relative path"],
    ]);
    expect(within(menu).getAllByRole("separator")).toHaveLength(2);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(file).toHaveFocus());
    expect(onClose).not.toHaveBeenCalled();
    expect(actions.openFile).not.toHaveBeenCalled();
    for (const [name, action, value] of [
      ["Open in new tab", actions.openFile, path],
      ["Open in background tab", actions.openBackground, path],
      ["Open file location", actions.openLocation, path],
      ["Copy path", actions.copyPath, path],
      ["Copy relative path", actions.copyPath, "docs\\notes.md"],
    ] as const) {
      await user.keyboard("{Shift>}{F10}{/Shift}");
      await user.click(screen.getByRole("menuitem", { name }));
      expect(action).toHaveBeenLastCalledWith(value);
      await waitFor(() => expect(file).toHaveFocus());
    }
    const reveal = vi.fn();
    actions.reveal.mockReturnValue(reveal);
    await user.keyboard("{ContextMenu}");
    await user.click(screen.getByRole("menuitem", { name: "Reveal in sidebar" }));
    expect(actions.reveal).toHaveBeenCalledWith(path);
    expect(reveal).toHaveBeenCalledOnce();
  });

  it("targets the indicated match and copies its exact casing without context", async () => {
    const { user, actions } = renderPanel();
    const row = getRows()[4];
    const path = FOLDER + "\\guide.md";
    await user.pointer({ target: within(row).getByText("Leaf"), keys: "[MouseRight]" });
    const menu = screen.getByRole("menu");
    expect(
      within(menu)
        .getAllByRole("group")
        .map((group) =>
          within(group)
            .getAllByRole("menuitem")
            .map((item) => item.textContent),
        ),
    ).toEqual([
      ["Open match", "Open match in new tab"],
      ["Copy match"],
      ["Copy path", "Copy relative path"],
    ]);
    expect(within(menu).getAllByRole("separator")).toHaveLength(2);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(row).toHaveFocus());
    expect(actions.openMatch).not.toHaveBeenCalled();
    await user.keyboard("{ContextMenu}");
    await user.click(screen.getByRole("menuitem", { name: "Copy match" }));
    expect(actions.copyMatch).toHaveBeenCalledWith("Leaf");
    await waitFor(() => expect(row).toHaveFocus());
    await user.keyboard("{ContextMenu}");
    await user.click(screen.getByRole("menuitem", { name: "Copy relative path" }));
    expect(actions.copyPath).toHaveBeenCalledWith("guide.md");
    await waitFor(() => expect(row).toHaveFocus());
    await user.keyboard("{ContextMenu}{ArrowDown}{Enter}");
    expect(actions.openMatch).toHaveBeenCalledWith({ path, ordinal: 0 });
    await user.pointer({ target: getRows()[2], keys: "[MouseRight]" });
    await user.click(screen.getByRole("menuitem", { name: "Open match in new tab" }));
    expect(actions.openMatch).toHaveBeenCalledWith(
      { path: FOLDER + "\\docs\\notes.md", ordinal: 1 },
      "regular",
    );
  });

  it("retires the menu if a refreshed result reuses the same match number", async () => {
    const { user, actions } = renderPanel();
    await user.pointer({ target: getRows()[1], keys: "[MouseRight]" });
    expect(screen.getByRole("menu")).toBeVisible();
    const results = createResults();
    results.files[0].matches[0].context.before = "Different ";
    act(() => useFolderSearchStore.getState().setResults(results));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(actions.openMatch).not.toHaveBeenCalled();
  });

  it("middle-clicks either row without moving focus or the chosen match, skipping unavailable matches", async () => {
    const { user, actions } = renderPanel();
    const chosen = { path: FOLDER + "\\guide.md", ordinal: 0 };
    act(() => useFolderSearchStore.getState().setChosenMatch(chosen));
    await user.click(getQuery());
    const rows = getRows();
    for (const row of [rows[0], rows[2]]) {
      expect(dispatchMouseEvent(row, "mousedown", { button: 1 }).defaultPrevented).toBe(true);
      dispatchMouseEvent(row, "auxclick", { button: 1 });
      expect(actions.openBackground).toHaveBeenLastCalledWith(FOLDER + "\\docs\\notes.md");
      expect(getQuery()).toHaveFocus();
      expect(rows[4]).toHaveAttribute("aria-selected", "true");
    }
    act(() =>
      useFolderSearchStore
        .getState()
        .markMatchUnavailable({ path: FOLDER + "\\docs\\notes.md", ordinal: 1 }),
    );
    dispatchMouseEvent(rows[2], "auxclick", { button: 1 });
    expect(actions.openBackground).toHaveBeenCalledTimes(2);
    await user.pointer({ target: rows[2], keys: "[MouseRight]" });
    for (const name of ["Open match", "Open match in new tab", "Copy match"]) {
      expect(screen.getByRole("menuitem", { name })).toHaveAttribute("aria-disabled", "true");
    }
    expect(actions.openMatch).not.toHaveBeenCalled();
  });

  it("expands file filters inline and restores focus without clearing the scope", async () => {
    const { onClose, user } = renderPanel();
    const trigger = getOptions();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("textbox", { name: "Include" })).toBeNull();
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await user.click(await option("File filters", false));
    const include = screen.getByRole("textbox", { name: "Include" });
    const exclude = screen.getByRole("textbox", { name: "Exclude" });
    await waitFor(() => expect(include).toHaveFocus());
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await user.type(include, "docs/**");
    await user.type(exclude, "**/archive/**");
    expect(useFolderSearchStore.getState().globs).toEqual({
      include: "docs/**",
      exclude: "**/archive/**",
    });

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: "Include" })).not.toBeInTheDocument();
    expect(trigger).toHaveAccessibleName("Search options, 2 active filters");
    expect(trigger).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    await user.click(await option("File filters, 2 active", false));
    expect(include).toHaveValue("docs/**");
    expect(exclude).toHaveValue("**/archive/**");
    await user.click(screen.getByRole("button", { name: "Clear Exclude filter" }));
    expect(exclude).toHaveFocus();
    expect(exclude).toHaveValue("");
    expect(include).toHaveValue("docs/**");

    await user.click(trigger);
    await user.click(await option("File filters, 1 active", true));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole("textbox", { name: "Include" })).toBeNull();
  });

  it("is named by its folder and focuses the query when asked", async () => {
    renderPanel(null);

    expect(screen.getByRole("search", { name: "Search in Notes" })).toBeInTheDocument();
    act(() => useFolderSearchStore.getState().openFolderSearch());

    await waitFor(() => expect(getQuery()).toHaveFocus());
  });

  it("keeps the query and its options in the store, and searches at once on Enter", async () => {
    const { onSubmit, user } = renderPanel(null);

    await user.type(getQuery(), "leaf");
    await user.click(screen.getByRole("button", { name: "Match case" }));
    await user.click(screen.getByRole("button", { name: "Whole word" }));
    await user.click(getQuery());
    await user.keyboard("{Enter}");

    expect(useFolderSearchStore.getState()).toMatchObject({
      caseSensitive: true,
      query: "leaf",
      wholeWord: true,
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("groups matches under their folder-relative files with counts and highlighted text", async () => {
    const { user } = renderPanel();

    const rows = getRows();

    expect(rows.map((row) => row.getAttribute("aria-level"))).toEqual(["1", "2", "2", "1", "2"]);
    expect(rows[0]).toHaveAccessibleName("docs\\notes.md, 2 results");
    expect(rows[0]).toHaveAttribute("aria-expanded", "true");
    expect(rows[1]).toHaveTextContent("One leaf here.");
    expect(rows[1].querySelector("mark")).toHaveTextContent("leaf");
    expect(rows[3]).toHaveAccessibleName("guide.md, 1 result");
    expect(screen.getByTestId("folder-search-status")).toHaveTextContent("3 results in 2 files");
    expect(rows[0]).not.toHaveAttribute("title");
    expect(await hoverAndQueryTooltip(user, rows[0])).toBeNull();

    setCutShort(within(rows[0]).getByText("docs"), true);
    await user.hover(rows[3]);

    expect(await hoverTooltip(user, rows[0])).toHaveTextContent("docs\\notes.md");
  });

  it("merges names with content in tree order, opening name-only hits from the keyboard and pointer", async () => {
    const results = createResults();
    results.files[1].path = FOLDER + "\\leaf.md";
    const { user, actions } = renderPanel(results);
    await user.click(screen.getByRole("combobox", { name: "Search by Text" }));
    await user.click(await screen.findByRole("option", { name: "Both" }));
    const rows = getRows();
    expect(screen.getByTestId("folder-search-status")).toHaveTextContent("3 files");
    expect(rows[0]).toHaveAccessibleName("leaf.md, 1 result");
    expect(rows[0].querySelector("mark")).toHaveTextContent("leaf");
    expect(rows[2]).toHaveAccessibleName("leaflet.md");
    expect(rows[2]).not.toHaveAttribute("aria-expanded");
    expect(rows[3]).toHaveAccessibleName("docs\\notes.md, 2 results");
    await user.click(rows[2]);
    expect(actions.openFile).toHaveBeenCalledWith(FOLDER + "\\leaflet.md");
    await user.keyboard("{ArrowRight}{Enter}");
    expect(actions.openFile).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "Whole word" }));
    expect(screen.queryByRole("treeitem", { name: "leaflet.md" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Match case" }));
    act(() => useFolderSearchStore.getState().setQuery("Leaf"));
    expect(screen.queryByRole("tree")).toBeNull();
    expect(screen.queryByText("One leaf here.")).toBeNull();
  });

  it("keeps filename hits visible without content matches and applies both path filters", async () => {
    const { user } = renderPanel(createResults({ files: [], matchCount: 0 }));
    await user.click(screen.getByRole("combobox", { name: "Search by Text" }));
    await user.click(await screen.findByRole("option", { name: "Both" }));
    expect(screen.queryByText("No results")).toBeNull();
    expect(getRows()).toHaveLength(2);
    await user.click(getOptions());
    await user.click(await option("File filters", false));
    await user.type(screen.getByRole("textbox", { name: "Include" }), "leaf*");
    await user.type(screen.getByRole("textbox", { name: "Exclude" }), "leaflet*");
    expect(getRows()).toHaveLength(1);
    expect(getRows()[0]).toHaveAccessibleName("leaf.md");
    await user.clear(screen.getByRole("textbox", { name: "Include" }));
    await user.type(screen.getByRole("textbox", { name: "Include" }), "guide*");
    expect(screen.queryByRole("tree")).toBeNull();
  });

  it("steps through the results from the keyboard and activates a match", async () => {
    const { onActivateMatch, user } = renderPanel();

    await user.click(getQuery());
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(getRows()[0]).toHaveFocus());

    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");

    expect(getRows()[2]).toHaveFocus();
    expect(onActivateMatch).toHaveBeenCalledWith({ path: `${FOLDER}\\docs\\notes.md`, ordinal: 1 });

    await user.keyboard("{ArrowLeft}");

    expect(getRows()[0]).toHaveFocus();

    await user.keyboard("{ArrowLeft}");

    expect(getRows()).toHaveLength(3);
    expect(getRows()[0]).toHaveAttribute("aria-expanded", "false");
    expect(onActivateMatch).toHaveBeenCalledTimes(1);
  });

  it("closes on the first Escape after activating a match with an open tooltip", async () => {
    const { user, onActivateMatch, onClose } = renderPanel();
    const match = getRows()[1];
    setCutShort(within(match).getByText("One"), true);
    await user.click(getQuery());
    await user.keyboard("{ArrowDown}{ArrowDown}");
    await waitFor(() => expect(match).toHaveFocus());
    expect(await hoverTooltip(user, match)).toHaveTextContent("One leaf here.");
    await user.keyboard("{Enter}{Escape}");
    expect(onActivateMatch).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("reveals the match in context when the row is too short", async () => {
    const { user } = renderPanel();
    const match = getRows()[1];
    expect(match).toHaveAccessibleName("One leaf here.");
    expect(await hoverAndQueryTooltip(user, match)).toBeNull();
    await user.unhover(match);
    setCutShort(within(match).getByText("One"), true);
    expect(await hoverTooltip(user, match)).toHaveTextContent("One leaf here.");
  });

  it("shows only the line holding a match in a run of several lines", () => {
    renderPanel(
      createResults({
        files: [
          {
            path: `${FOLDER}\\code.md`,
            version: { source: "editor" },
            clipped: false,
            replacement: null,
            matches: [
              { ordinal: 0, context: context("first line\nconst ", "leaf", " = 1;\nlast") },
            ],
          },
        ],
        matchCount: 1,
      }),
    );

    expect(getRows()[1].textContent).toBe("const leaf = 1;");
  });

  it("does not activate a match found gone, and marks the chosen one selected", async () => {
    const { onActivateMatch, user } = renderPanel();

    act(() => {
      useFolderSearchStore.getState().markMatchUnavailable({
        path: `${FOLDER}\\docs\\notes.md`,
        ordinal: 0,
      });
      useFolderSearchStore.getState().setChosenMatch({ path: `${FOLDER}\\guide.md`, ordinal: 0 });
    });

    await user.click(getRows()[1]);

    expect(getRows()[1]).toHaveAttribute("aria-disabled", "true");
    expect(getRows()[4]).toHaveAttribute("aria-selected", "true");
    expect(onActivateMatch).not.toHaveBeenCalled();

    await user.unhover(getRows()[1]);

    expect(await hoverTooltip(user, getRows()[1])).toHaveTextContent("No longer in the file");
  });

  it("closes on Escape", async () => {
    const { onClose, user } = renderPanel();

    await user.click(getQuery());
    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows progress with a cancel button, and announces only the outcome", async () => {
    const { onCancel, user } = renderPanel(
      createResults({ status: "searching", searchedFileCount: 1, articleCount: 10_000 }),
    );

    expect(screen.getByTestId("folder-search-status")).toHaveTextContent(
      "Searching… 1 of 10,000 files",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Searching");

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalledTimes(1);

    act(() => useFolderSearchStore.getState().setResults(createResults({ status: "cancelled" })));

    expect(screen.getByTestId("folder-search-status")).toHaveTextContent("Search cancelled.");
    expect(screen.getByRole("status")).toHaveTextContent("Search cancelled. 3 results in 2 files");
  });

  it("announces no results through the live region that reported progress", () => {
    renderPanel(createResults({ status: "searching", searchedFileCount: 1 }));

    const status = screen.getByRole("status");

    act(() =>
      useFolderSearchStore.getState().setResults(createResults({ files: [], matchCount: 0 })),
    );

    expect(screen.getByRole("status")).toBe(status);
    expect(status).toHaveTextContent("No results");
    expect(screen.getByTestId("folder-search-status")).toHaveTextContent("No results");
  });

  it("offers to search further once the match limit stops a search", async () => {
    const { onSearchFurther, user } = renderPanel(createResults({ status: "limited" }));

    expect(screen.getByTestId("folder-search-status")).toHaveTextContent(
      "Search stopped after 3 results.",
    );

    await user.click(screen.getByRole("button", { name: "Search further" }));

    expect(onSearchFurther).toHaveBeenCalledTimes(1);
  });

  it("says when nothing matched and names the files it skipped", async () => {
    const { user } = renderPanel(
      createResults({
        files: [],
        matchCount: 0,
        skipped: [
          { path: `${FOLDER}\\big.md`, reason: "oversizedFile" },
          { path: `${FOLDER}\\latin.md`, reason: "invalidEncoding" },
        ],
      }),
    );

    expect(screen.getByTestId("folder-search-status")).toHaveTextContent("No results");
    expect(screen.queryByRole("tree")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "2 files skipped" }));

    expect(screen.getByTestId("folder-search-skipped")).toHaveTextContent(
      "big.md: larger than 5 MB",
    );
    expect(screen.getByTestId("folder-search-skipped")).toHaveTextContent(
      "latin.md: not valid in its encoding",
    );
    const skipped = screen.getByText("big.md: larger than 5 MB");

    expect(await hoverAndQueryTooltip(user, skipped)).toBeNull();

    setCutShort(skipped, true);
    await user.hover(screen.getByText("latin.md: not valid in its encoding"));

    expect(await hoverTooltip(user, skipped)).toHaveTextContent("big.md: larger than 5 MB");
  });
});

const createPlan = (overrides: Partial<FolderSearchResults> = {}) => {
  const results = createResults({ replacement: "tree", ...overrides });

  return {
    ...results,
    files: results.files.map((file, index) => ({
      ...file,
      replacement: {
        source: "disk" as const,
        content: "planned",
        encoding: { name: "UTF-8" as const, bom: false },
        rewritesOtherText: index === 1,
      },
    })),
  };
};

const renderReplacePanel = (results: FolderSearchResults | null = createPlan()) => {
  useFolderSearchStore.setState({ replaceOpen: true, replacement: results?.replacement ?? "" });

  return renderPanel(results);
};

const getReplacement = () => screen.getByRole("textbox", { name: "Replace with" });

describe("folder search panel, replacing", () => {
  it("hands focus from the options menu to the replace field and back", async () => {
    const { user } = renderPanel();
    const trigger = getOptions();
    expect(screen.queryByRole("textbox", { name: "Replace with" })).toBeNull();
    await user.click(trigger);
    await user.click(await option("Replace", false));
    await waitFor(() => expect(getReplacement()).toHaveFocus());
    await user.type(getReplacement(), "tree");
    expect(useFolderSearchStore.getState()).toMatchObject({
      replaceOpen: true,
      replacement: "tree",
    });
    expect(screen.getByText(/Replace all saves each file/u)).toBeInTheDocument();
    await user.click(trigger);
    await user.click(await option("Replace", true));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole("textbox", { name: "Replace with" })).toBeNull();
    await user.keyboard("{Enter}");
    const replace = await option("Replace", false);
    await waitFor(() => expect(replace).toHaveFocus());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(getReplacement()).toHaveFocus());
    expect(getReplacement()).toHaveValue("tree");
  });

  it("focuses the replacement when opened to replace a query it already holds", async () => {
    renderPanel(null);

    act(() => {
      useFolderSearchStore.getState().setQuery("leaf");
      useFolderSearchStore.getState().openFolderSearch("replace");
    });

    await waitFor(() => expect(getReplacement()).toHaveFocus());
  });

  it("previews each change and marks a file written as Save writes it", async () => {
    const { user } = renderReplacePanel();

    const rows = getRows();

    expect(rows[0]).toHaveAccessibleName("docs\\notes.md, 2 replacements");
    expect(rows[1].querySelector("del")).toHaveTextContent("leaf");
    expect(rows[1].querySelector("ins")).toHaveTextContent("tree");
    expect(rows[1]).toHaveTextContent("One leaftree here.");
    expect(rows[1]).toHaveAccessibleName("One leaf here.: “leaf” becomes “tree”");
    expect(rows[0].querySelector("[data-testid=folder-search-rewrites-other-text]")).toBeNull();
    expect(
      await hoverTooltip(
        user,
        within(rows[3]).getByRole("img", {
          name: "Saving this file will also change other lines.",
        }),
      ),
    ).toHaveTextContent("Saving this file will also change other lines.");
    expect(rows[3]).toHaveAccessibleDescription("Saving this file will also change other lines.");
    setCutShort(rows[1], true);
    expect(await hoverTooltip(user, rows[1])).toHaveTextContent("“leaf” becomes “tree”");
    expect(screen.getByTestId("folder-search-status")).toHaveTextContent(
      "3 replacements in 2 files",
    );
  });

  it("keeps filename hits out of the replacement count and plan", async () => {
    const plan = createPlan();
    const { user } = renderReplacePanel(plan);
    await user.click(screen.getByRole("combobox", { name: "Search by Text" }));
    await user.click(await screen.findByRole("option", { name: "Both" }));
    expect(screen.getByRole("treeitem", { name: "leaf.md" })).toBeVisible();
    expect(screen.getByTestId("folder-search-status")).toHaveTextContent(
      "3 replacements in 2 files",
    );
    expect(screen.getByText(/Only document text will change/u)).toBeVisible();
    expect(useFolderSearchStore.getState().results?.files).toHaveLength(2);
    act(() => useFolderSearchStore.getState().setResults(createPlan({ files: [], matchCount: 0 })));
    expect(screen.getByTestId("folder-search-status")).toHaveTextContent("Nothing to replace");
    expect(screen.getByRole("button", { name: "Replace all" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(getRows()).toHaveLength(2);
  });

  it("offers Replace all once the plan is complete, from the button or the keyboard", async () => {
    const { onApply, onSubmit, user } = renderReplacePanel();
    const replaceAll = screen.getByRole("button", { name: "Replace all" });

    expect(replaceAll.closest('[data-slot="input-group"]')).toBeNull();
    expect(replaceAll).toHaveAccessibleDescription(/Replace all saves each file/u);
    expect(await hoverTooltip(user, replaceAll)).toHaveTextContent("Replace all");
    await user.click(replaceAll);
    await user.click(getReplacement());
    await user.keyboard("{Enter}");
    await user.keyboard("{Control>}{Alt>}{Enter}{/Alt}{/Control}");

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledTimes(2);
  });

  it("keeps Replace all in place while the plan is unavailable or a replacement is writing", async () => {
    const { onApply, user } = renderReplacePanel(
      createPlan({ status: "searching", searchedFileCount: 1 }),
    );

    const replaceAll = screen.getByRole("button", { name: "Replace all" });
    await user.click(replaceAll);

    expect(replaceAll).toHaveAttribute("aria-disabled", "true");
    expect(onApply).not.toHaveBeenCalled();

    act(() => useFolderSearchStore.setState({ results: createPlan(), replacement: "bush" }));

    expect(screen.getByRole("button", { name: "Replace all" })).toBe(replaceAll);
    expect(replaceAll).toHaveAttribute("aria-disabled", "true");

    act(() => useFolderSearchStore.setState({ replacement: "tree" }));

    expect(replaceAll).not.toHaveAttribute("aria-disabled", "true");
    act(() => replaceAll.focus());
    act(() =>
      useFolderSearchStore.setState({
        results: createPlan({ status: "searching", searchedFileCount: 1 }),
      }),
    );
    expect(replaceAll).toHaveFocus();
    expect(replaceAll).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter}");
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByTestId("folder-search-status")).toHaveTextContent("Preparing… 1 of 3 files");

    act(() =>
      useFolderSearchStore.setState({
        results: createPlan(),
        apply: { status: "applying", phase: "writing", completed: 1, total: 2 },
      }),
    );

    expect(screen.getByRole("button", { name: "Replace all" })).toBe(replaceAll);
    expect(replaceAll).toHaveFocus();
    expect(replaceAll).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("folder-search-status")).toHaveTextContent("Replacing… 1 of 2 files");

    act(() => useFolderSearchStore.setState({ results: null, apply: { status: "idle" } }));
    expect(replaceAll).toHaveAttribute("aria-disabled", "true");
    expect(replaceAll).toBeInTheDocument();
  });

  it("clears each text field independently and returns focus to it", async () => {
    const { user } = renderReplacePanel();

    await user.click(screen.getByRole("button", { name: "Clear replacement text" }));
    expect(getReplacement()).toHaveValue("");
    expect(getReplacement()).toHaveFocus();
    expect(screen.getByRole("button", { name: "Replace all" })).toHaveAccessibleDescription(
      /Replace all deletes the matches/u,
    );
    expect(getQuery()).toHaveValue("leaf");

    await user.click(screen.getByRole("button", { name: "Clear find text" }));
    expect(getQuery()).toHaveValue("");
    expect(getQuery()).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Replace all" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Find options" })).toBeNull();
    expect(useFolderSearchStore.getState().results).toBeNull();
  });

  it("reports what an Apply wrote and why it left files alone, until dismissed", async () => {
    const { user } = renderReplacePanel(createPlan({ files: [], matchCount: 0 }));

    act(() =>
      useFolderSearchStore.setState({
        apply: {
          status: "done",
          report: {
            written: [{ path: `${FOLDER}\\a.md`, matchCount: 3 }],
            stale: [
              { path: `${FOLDER}\\b.md`, reason: "changedOnDisk", unsavedInEditor: false },
              { path: `${FOLDER}\\open.md`, reason: "changedOnDisk", unsavedInEditor: true },
            ],
            failed: [
              {
                path: `${FOLDER}\\c.md`,
                reason: "unrepresentableCharacters",
                unsavedInEditor: false,
                encoding: "windows-1252",
                detail: "🍃",
              },
            ],
            notAttempted: [`${FOLDER}\\d.md`],
          },
        },
      }),
    );

    const report = screen.getByTestId("folder-replace-report");

    expect(within(report).getByRole("status")).toHaveTextContent("Replaced 3 matches in 1 file.");
    expect(screen.getByTestId("folder-replace-stale")).toHaveTextContent("b.md: changed on disk");
    expect(screen.getByTestId("folder-replace-stale")).toHaveTextContent(
      "open.md: changed on disk; replaced in the editor, not saved",
    );
    expect(screen.getByTestId("folder-replace-failed")).toHaveTextContent(
      "c.md: windows-1252 cannot hold 🍃",
    );
    expect(screen.getByTestId("folder-replace-not-attempted")).toHaveTextContent("d.md");
    const failed = screen.getByText("c.md: windows-1252 cannot hold 🍃");
    setCutShort(failed, true);

    expect(await hoverTooltip(user, failed)).toHaveTextContent(
      /^c\.md: windows-1252 cannot hold 🍃$/u,
    );
    expect(await hoverAndQueryTooltip(user, screen.getByText("b.md: changed on disk"))).toBeNull();
    expect(
      await hoverAndQueryTooltip(user, screen.getByRole("button", { name: "Dismiss report" })),
    ).toBeNull();
    expect(screen.getByTestId("folder-search-status")).toHaveTextContent("Nothing to replace");

    await user.click(screen.getByRole("button", { name: "Dismiss report" }));

    expect(screen.queryByTestId("folder-replace-report")).not.toBeInTheDocument();
    expect(getQuery()).toHaveFocus();
    expect(useFolderSearchStore.getState().apply).toEqual({ status: "idle" });
  });

  it("drops the report once the query or replacement changes", async () => {
    const { user } = renderReplacePanel();

    act(() =>
      useFolderSearchStore.setState({
        apply: {
          status: "done",
          report: { written: [], stale: [], failed: [], notAttempted: [] },
        },
      }),
    );

    await user.type(getReplacement(), "s");

    expect(useFolderSearchStore.getState().apply).toEqual({ status: "idle" });
  });
});
