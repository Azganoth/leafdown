// @vitest-environment happy-dom

import { save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { describe, expect, it, vi } from "vitest";

import { emptyDrawing } from "@/features/document";
import { useArticleNavigatorStore } from "@/features/folder-context";
import { useSettingsStore } from "@/features/preferences";
import {
  closeActiveMarkdownDocument,
  createNewMarkdownDocument,
  useSessionStore,
} from "@/features/session";
import {
  createFileMetadata,
  createOpenedMarkdownDocument,
  createSavedDocument,
  createSavedMarkdownDocumentResult,
  createUntitledDocument,
} from "@/test/factories/document";
import { createFolderContext, createNestedArticleTree } from "@/test/factories/folderContext";
import { setDefaultSession, setDefaultSettings } from "@/test/utils/appStores";
import { getNodeText, act, renderWithUser, screen, waitFor, within } from "@/test/utils/react";
import { getLastTauriApiArgs, mockTauriApi, mockTauriApiCommand } from "@/test/utils/tauriApi";
import { hoverAndQueryTooltip, hoverTooltip } from "@/test/utils/tooltip";

import { ConfirmationDialog } from "./confirmation-dialog";
import { DocumentTabs } from "./document-tabs";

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

const renderTabs = (
  onNewDocument: () => void = vi.fn(),
  onOpenDrawing = vi.fn(),
  onOpenDocument = vi.fn(),
) =>
  renderWithUser(
    <>
      <DocumentTabs
        drawingEnabled
        onOpenDrawing={onOpenDrawing}
        onOpenDocument={onOpenDocument}
        newDocumentLabel="New"
        onNewDocument={onNewDocument}
      />
      <ConfirmationDialog />
    </>,
  );

const getTabNames = () =>
  within(screen.getByRole("tablist", { name: "Open documents" }))
    .getAllByRole("tab")
    .map((tab) => tab.getAttribute("aria-label"));

describe("DocumentTabs", () => {
  it("browses a breadcrumb folder and replaces the current tab using the keyboard", async () => {
    const first = createSavedDocument({ path: "C:/Notes/2026/December.md" });
    const replacement = "C:/Notes/2027/January.md";
    setDefaultSession({ documents: [first, createUntitledDocument()] });
    const activeId = useSessionStore.getState().activeTabId;
    mockTauriApi({
      scanMarkdownFolder: ({ path }) =>
        createFolderContext({
          path,
          tree: {
            path,
            name: "Notes",
            children:
              path === "C:/Notes"
                ? [{ kind: "directory", path: "C:/Notes/2027", name: "2027", children: [] }]
                : [{ kind: "file", path: replacement, name: "January.md" }],
          },
        }),
      openMarkdownFile: () =>
        createOpenedMarkdownDocument({ path: replacement, content: "# January" }),
    });
    const { user } = renderTabs();
    const breadcrumbs = screen.getByRole("navigation", { name: "Document path" });
    expect(
      within(breadcrumbs).getByRole("button", { name: "December.md" }).querySelector("svg"),
    ).toBeNull();
    await user.click(within(breadcrumbs).getByRole("button", { name: "2026" }));
    const folder = await screen.findByRole("menuitem", { name: "2027" });
    expect(getLastTauriApiArgs("scanMarkdownFolder")).toMatchObject({
      path: "C:/Notes",
      shallow: true,
    });
    await user.click(folder);
    const target = await screen.findByRole("menuitem", { name: "January.md" });
    target.focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("tab", { name: "January.md" });
    expect(getTabNames()).toEqual(["January.md", "Untitled"]);
    expect(useSessionStore.getState().activeTabId).toBe(activeId);
    expect(screen.getByTestId("active-document-host")).toHaveTextContent("# January");
  });
  it("opens the drawing for the active tab without inserting a frame", async () => {
    setDefaultSession({ documents: [createUntitledDocument()] });
    const open = vi.fn();
    const { user } = renderTabs(vi.fn(), open);
    await user.click(screen.getByRole("button", { name: "Drawing surface" }));
    expect(open).toHaveBeenCalledOnce();
  });

  it("shows a tab for each open document in order, with the active one selected", () => {
    setDefaultSession({
      documents: [
        createSavedDocument({ content: "# Readme" }),
        createUntitledDocument({ id: "untitled:2", content: "Draft", isDirty: true }),
      ],
      activeIndex: 1,
    });

    renderTabs();

    expect(getTabNames()).toEqual(["readme.md", "Untitled 2, unsaved"]);
    expect(screen.getByRole("tab", { name: "Untitled 2, unsaved" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByTestId("active-document-host")).toHaveTextContent("Draft");
    expect(screen.getByTestId("inactive-document-host")).toHaveTextContent("# Readme");
    expect(screen.getByTestId("inactive-document-host").closest("[hidden]")).not.toBeNull();
  });

  it("names the folder of documents that share a file name", () => {
    setDefaultSession({
      documents: [
        createSavedDocument({ path: "C:/Notes/guides/README.md" }),
        createSavedDocument({ path: "C:/Notes/api/readme.md" }),
        createSavedDocument({ path: "C:/Notes/plan.md" }),
      ],
    });

    renderTabs();

    expect(getTabNames()).toEqual(["README.md, guides", "readme.md, api", "plan.md"]);
  });

  it("drags a background tab past a neighbor without selecting it", async () => {
    setDefaultSession({
      documents: [
        createSavedDocument(),
        createSavedDocument({ path: specPath }),
        createSavedDocument({ path: outsidePath }),
      ],
    });
    const { user } = renderTabs();
    const list = screen.getByRole("tablist");
    const [first, source, target] = within(list).getAllByRole("tab");
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 352, 36));
    for (const [index, tab] of [first, source, target].entries()) {
      vi.spyOn(tab.parentElement!, "getBoundingClientRect").mockReturnValue(
        new DOMRect(index * 120, 0, 112, 36),
      );
    }
    act(() => first.focus());

    await user.pointer([
      { keys: "[MouseLeft>]", target: source, coords: { clientX: 155, clientY: 12 } },
      { target, coords: { clientX: 320, clientY: 12 } },
    ]);
    expect(screen.getByTestId("document-tab-drag-preview")).toHaveTextContent("spec.md");
    expect(target).toHaveStyle({ translate: "-112px" });
    expect(getTabNames()).toEqual(["readme.md", "spec.md", "outside.md"]);

    await user.pointer({ keys: "[/MouseLeft]", target, coords: { clientX: 320, clientY: 12 } });
    expect(getTabNames()).toEqual(["readme.md", "outside.md", "spec.md"]);
    await waitFor(() => expect(screen.queryByTestId("document-tab-drag-preview")).toBeNull());
    expect(first).toHaveAttribute("aria-selected", "true");
  });

  it("shows a saved tab's path in a tooltip, over its close mark too, and none for the new button", async () => {
    setDefaultSession({
      documents: [
        createSavedDocument({ path: "C:/Notes/plan.md" }),
        createUntitledDocument({ id: "untitled:2" }),
      ],
    });
    const { user } = renderTabs();
    const planTab = screen.getByRole("tab", { name: "plan.md" });

    expect(planTab).not.toHaveAttribute("title");
    expect(await hoverTooltip(user, planTab)).toHaveTextContent("C:/Notes/plan.md");
    expect(
      await hoverTooltip(user, within(planTab).getByTestId("document-tab-close")),
    ).toHaveTextContent("C:/Notes/plan.md");

    expect(
      await hoverAndQueryTooltip(user, screen.getByRole("tab", { name: "Untitled 2" })),
    ).toBeNull();
    expect(
      await hoverAndQueryTooltip(user, screen.getByRole("button", { name: "New" })),
    ).toBeNull();
  });

  it("shows the parent folder in the visible titles of duplicate filenames", () => {
    setDefaultSession({
      documents: [
        createSavedDocument({ path: "C:/Notes/guides/README.md" }),
        createSavedDocument({ path: "C:/Notes/api/readme.md" }),
        createSavedDocument({ path: "C:/Notes/plan.md" }),
      ],
    });

    renderTabs();

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "README.md guides",
      "readme.md api",
      "plan.md",
    ]);
  });

  it("names a preview tab as one and keeps it when it is double-clicked", async () => {
    setDefaultSession({
      documents: [createSavedDocument(), createSavedDocument({ path: "C:/Notes/plan.md" })],
      previewIndex: 1,
      activeIndex: 1,
    });
    const { user } = renderTabs();

    expect(getTabNames()).toEqual(["readme.md", "plan.md, preview"]);
    expect(screen.getByRole("tab", { name: "plan.md, preview" })).toHaveAttribute("data-preview");

    await user.dblClick(screen.getByRole("tab", { name: "plan.md, preview" }));

    expect(getTabNames()).toEqual(["readme.md", "plan.md"]);
    expect(useSessionStore.getState().tabs[1].preview).toBe(false);
  });

  it("switches to a tab when it is chosen", async () => {
    setDefaultSession({
      documents: [createSavedDocument(), createSavedDocument({ path: "C:/Notes/plan.md" })],
    });
    const { user } = renderTabs();

    await user.click(screen.getByRole("tab", { name: "plan.md" }));

    expect(useSessionStore.getState().activeDocument).toMatchObject({
      path: "C:/Notes/plan.md",
    });
  });

  it("closes a tab from its close mark or a middle click without switching to it", async () => {
    setDefaultSession({
      documents: [
        createSavedDocument(),
        createSavedDocument({ path: "C:/Notes/plan.md" }),
        createSavedDocument({ path: "C:/Notes/todo.md" }),
      ],
    });
    const { user } = renderTabs();

    await user.click(
      within(screen.getByRole("tab", { name: "plan.md" })).getByTestId("document-tab-close"),
    );

    expect(getTabNames()).toEqual(["readme.md", "todo.md"]);
    expect(useSessionStore.getState().closedTabs).toEqual([{ path: "C:/Notes/plan.md", index: 1 }]);
    expect(useSessionStore.getState().activeDocument).toMatchObject({
      path: "C:/Notes/readme.md",
    });

    act(() => {
      screen
        .getByRole("tab", { name: "todo.md" })
        .dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    });

    await waitFor(() => expect(getTabNames()).toEqual(["readme.md"]));
    expect(useSessionStore.getState().closedTabs).toEqual([
      { path: "C:/Notes/todo.md", index: 1 },
      { path: "C:/Notes/plan.md", index: 1 },
    ]);
  });

  it("opens a new document from the button after the tabs", async () => {
    setDefaultSession({ activeDocument: createSavedDocument() });
    const onNewDocument = vi.fn();
    const { user } = renderTabs(onNewDocument);

    await user.click(screen.getByRole("button", { name: "New" }));

    expect(onNewDocument).toHaveBeenCalledOnce();
  });
});

const notes = createFolderContext({ tree: createNestedArticleTree() });
const specPath = "C:/Notes/docs/spec.md";
const outsidePath = "C:/Other/outside.md";
const menuItemNames = () => screen.getAllByRole("menuitem").map(getNodeText);
const menuItem = (name: string) => screen.getByRole("menuitem", { name });
const activeTab = () => screen.getByRole("tab", { selected: true });
const stripSpace = () => screen.getByTestId("document-tab-strip-space");
const rightClick = (user: ReturnType<typeof renderTabs>["user"], target: HTMLElement) =>
  user.pointer({ keys: "[MouseRight]", target });

describe("document tab context menus", () => {
  it("groups inactive preview actions in order and keeps the preview without activating it", async () => {
    setDefaultSession({
      folderContext: notes,
      documents: [createSavedDocument(), createSavedDocument({ path: specPath })],
      previewIndex: 1,
    });
    const { user } = renderTabs();
    const preview = screen.getByRole("tab", { name: "spec.md, preview" });
    await rightClick(user, within(preview).getByTestId("document-tab-close"));

    expect(screen.getByRole("menu", { name: "Actions for spec.md" })).toBeVisible();
    expect(menuItemNames()).toEqual([
      "Keep tab",
      "Save",
      "Save as...",
      "Save a copy…",
      "Open in new window",
      "Reveal in sidebar",
      "Open file location",
      "Copy path",
      "Copy relative path",
      "Move left",
      "Move right",
      "Close",
      "Close others",
      "Close tabs to the right",
      "Close all",
    ]);
    for (const item of screen.getAllByRole("menuitem"))
      expect(item.querySelector("svg")).not.toBeNull();
    expect(screen.getAllByRole("separator")).toHaveLength(6);
    expect(menuItem("Save")).toHaveAttribute("aria-disabled", "true");
    expect(menuItem("Save as...")).not.toHaveAttribute("aria-disabled");
    expect(menuItem("Close tabs to the right")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menu").querySelector("[data-slot=context-menu-shortcut]")).toBeNull();

    await user.click(menuItem("Keep tab"));
    expect(screen.getByRole("tab", { name: "spec.md" })).toHaveAttribute("aria-selected", "false");
    expect(activeTab()).toHaveAccessibleName("readme.md");
  });

  it("offers untitled Save, limits saved paths by navigator and folder membership, and shows active shortcuts", async () => {
    setDefaultSession({
      folderContext: notes,
      documents: [
        createUntitledDocument(),
        createSavedDocument({ path: outsidePath }),
        createSavedDocument({ path: "C:/Notes/missing.md" }),
      ],
    });
    const { user } = renderTabs();
    await rightClick(user, activeTab());
    expect(menuItemNames()).toEqual([
      "Save",
      "Save as...",
      "Save a copy…",
      "Open in new window",
      "Move left",
      "Move right",
      "Close",
      "Close others",
      "Close tabs to the right",
      "Close all",
    ]);
    expect(menuItem("Save")).not.toHaveAttribute("aria-disabled");
    expect(menuItem("Save").querySelector("[data-slot=shortcut-keys]")).not.toBeNull();
    expect(screen.getAllByRole("separator")).toHaveLength(3);
    await user.keyboard("{Escape}");

    await rightClick(user, screen.getByRole("tab", { name: "outside.md" }));
    expect(menuItemNames()).toEqual([
      "Save",
      "Save as...",
      "Save a copy…",
      "Open in new window",
      "Open file location",
      "Copy path",
      "Move left",
      "Move right",
      "Close",
      "Close others",
      "Close tabs to the right",
      "Close all",
    ]);
    expect(menuItem("Save")).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Escape}");

    await rightClick(user, screen.getByRole("tab", { name: "missing.md" }));
    expect(screen.queryByRole("menuitem", { name: "Reveal in sidebar" })).toBeNull();
    expect(menuItem("Copy relative path")).toBeVisible();
  });

  it.each(["{Shift>}{F10}{/Shift}", "{ContextMenu}"])(
    "opens with %s on the focused inactive tab and restores focus on dismissal",
    async (key) => {
      setDefaultSession({
        documents: [createSavedDocument(), createSavedDocument({ path: specPath })],
      });
      const { user } = renderTabs();
      const inactive = screen.getByRole("tab", { name: "spec.md" });
      act(() => activeTab().focus());
      await user.keyboard("{ArrowRight}");
      expect(inactive).toHaveFocus();

      await user.keyboard(key);
      expect(screen.getByRole("menu", { name: "Actions for spec.md" })).toBeVisible();
      await user.keyboard("{Escape}");

      await waitFor(() => expect(inactive).toHaveFocus());
      expect(activeTab()).toHaveAccessibleName("readme.md");
    },
  );

  it("moves a focused background tab without switching documents or moving the editor panels", async () => {
    setDefaultSession({
      documents: [
        createSavedDocument(),
        createSavedDocument({ path: specPath }),
        createSavedDocument({ path: outsidePath }),
      ],
      previewIndex: 1,
    });
    const { user } = renderTabs();
    const panels = screen.getAllByTestId("document-tab-panel");
    const preview = screen.getByRole("tab", { name: "spec.md, preview" });
    act(() => preview.focus());
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await user.click(menuItem("Move left"));

    expect(getTabNames()).toEqual(["spec.md, preview", "readme.md", "outside.md"]);
    expect(activeTab()).toHaveAccessibleName("readme.md");
    expect(screen.getAllByTestId("document-tab-panel")).toEqual(panels);
    await waitFor(() => expect(preview).toHaveFocus());

    await user.keyboard("{Shift>}{F10}{/Shift}");
    expect(menuItem("Move left")).toHaveAttribute("aria-disabled", "true");
    await user.click(menuItem("Move right"));
    expect(getTabNames()).toEqual(["readme.md", "spec.md, preview", "outside.md"]);
  });

  it("saves a copy of the inactive unsaved tab without switching or renaming it", async () => {
    setDefaultSession({
      documents: [
        createSavedDocument(),
        createSavedDocument({ path: specPath, content: "Unsaved spec", isDirty: true }),
      ],
    });
    const { user } = renderTabs();
    const destination = "C:/Notes/other.md";
    vi.mocked(save).mockResolvedValueOnce(destination);
    mockTauriApiCommand("saveMarkdownCopy", () =>
      createSavedMarkdownDocumentResult({ path: destination }),
    );
    const tab = screen.getByRole("tab", { name: "spec.md, unsaved" });
    await rightClick(user, tab);
    await user.click(menuItem("Save a copy…"));
    await waitFor(() =>
      expect(getLastTauriApiArgs("saveMarkdownCopy").request).toMatchObject({
        path: destination,
        sourcePath: specPath,
        content: expect.stringContaining("Unsaved spec"),
      }),
    );
    expect(activeTab()).toHaveAccessibleName("readme.md");
    expect(tab).toHaveAccessibleName("spec.md, unsaved");
    expect(screen.getAllByRole("tab")).toHaveLength(2);
  });

  it("saves and saves as on the inactive tab through the native write workflow", async () => {
    setDefaultSession({
      documents: [
        createSavedDocument(),
        createSavedDocument({ path: specPath, content: "Edited spec", isDirty: true }),
      ],
    });
    const { user } = renderTabs();
    mockTauriApiCommand("saveMarkdownFile", () =>
      createSavedMarkdownDocumentResult({ path: specPath }),
    );
    const dirty = screen.getByRole("tab", { name: "spec.md, unsaved" });
    await rightClick(user, dirty);
    expect(menuItem("Save")).not.toHaveAttribute("aria-disabled");
    await user.click(menuItem("Save"));
    await screen.findByRole("tab", { name: "spec.md" });
    expect(getLastTauriApiArgs("saveMarkdownFile")).toMatchObject({
      path: specPath,
      content: expect.stringContaining("Edited spec"),
    });
    expect(activeTab()).toHaveAccessibleName("readme.md");

    const copyPath = "C:/Notes/spec-copy.md";
    vi.mocked(save).mockResolvedValueOnce(copyPath);
    mockTauriApi({
      saveMarkdownFile: () => createSavedMarkdownDocumentResult({ path: copyPath }),
      scanMarkdownFolder: () => notes,
    });
    await rightClick(user, screen.getByRole("tab", { name: "spec.md" }));
    await user.click(menuItem("Save as..."));
    await screen.findByRole("tab", { name: "spec-copy.md" });
    expect(getLastTauriApiArgs("saveMarkdownFile")).toMatchObject({
      path: copyPath,
      content: expect.stringContaining("Edited spec"),
    });
    expect(activeTab()).toHaveAccessibleName("readme.md");
  });

  it("reveals, opens the file location, and copies paths for the inactive tab", async () => {
    setDefaultSettings({ sidebarVisible: false });
    setDefaultSession({
      folderContext: notes,
      documents: [createSavedDocument(), createSavedDocument({ path: specPath })],
    });
    const { user } = renderTabs();
    const tab = screen.getByRole("tab", { name: "spec.md" });
    const writeClipboard = vi.spyOn(navigator.clipboard, "writeText");

    await rightClick(user, tab);
    await user.click(menuItem("Reveal in sidebar"));
    expect(useSettingsStore.getState().sidebarVisible).toBe(true);
    expect(useArticleNavigatorStore.getState()).toMatchObject({
      revealPath: specPath,
      expandedDirectoryPaths: ["C:/Notes/docs"],
    });

    for (const action of ["Open file location", "Copy path", "Copy relative path"]) {
      await rightClick(user, tab);
      await user.click(menuItem(action));
      expect(activeTab()).toHaveAccessibleName("readme.md");
    }
    expect(revealItemInDir).toHaveBeenCalledExactlyOnceWith(specPath);
    expect(writeClipboard.mock.calls).toEqual([[specPath], ["docs/spec.md"]]);
  });

  it("closes just the inactive tab from its menu", async () => {
    setDefaultSession({
      documents: [createSavedDocument(), createSavedDocument({ path: specPath })],
    });
    const { user } = renderTabs();
    await rightClick(user, screen.getByRole("tab", { name: "spec.md" }));
    await user.click(menuItem("Close"));
    expect(getTabNames()).toEqual(["readme.md"]);
    expect(activeTab()).toHaveAccessibleName("readme.md");
  });

  it("dismisses the menu if the tab closes through the window command", async () => {
    setDefaultSession({
      documents: [createSavedDocument(), createSavedDocument({ path: specPath })],
    });
    const { user } = renderTabs();
    await rightClick(user, activeTab());
    expect(screen.getByRole("menu", { name: "Actions for readme.md" })).toBeVisible();

    await act(() => closeActiveMarkdownDocument());

    expect(activeTab()).toHaveAccessibleName("spec.md");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await rightClick(user, activeTab());
    expect(screen.getByRole("menu", { name: "Actions for spec.md" })).toBeVisible();
  });

  it("remembers a saved tab closed from its context menu", async () => {
    setDefaultSession({
      documents: [createSavedDocument(), createSavedDocument({ path: specPath })],
      folderContext: notes,
    });
    const { user } = renderTabs();

    await rightClick(user, screen.getByRole("tab", { name: "spec.md" }));
    await user.click(menuItem("Close"));

    expect(getTabNames()).toEqual(["readme.md"]);
    expect(useSessionStore.getState().closedTabs).toEqual([{ path: specPath, index: 1 }]);
  });

  it.each([
    { action: "Close others", remaining: ["spec.md"], active: "spec.md" },
    { action: "Close tabs to the right", remaining: ["readme.md", "spec.md"], active: "readme.md" },
    {
      action: "Close tabs to the right",
      activeIndex: 4,
      remaining: ["readme.md", "spec.md"],
      active: "spec.md",
    },
    { action: "Close all", remaining: [], active: null },
    { action: "Close all tabs", remaining: [], active: null },
  ])(
    "confirms the whole set once for $action with $active surviving as active",
    async ({ action, activeIndex, remaining, active }) => {
      setDefaultSession({
        folderContext: notes,
        activeIndex,
        documents: [
          createSavedDocument(),
          createSavedDocument({ path: specPath }),
          createUntitledDocument({ isDirty: true }),
          createSavedDocument({ path: "C:/Notes/sketch.md" }),
          createSavedDocument({ path: outsidePath }),
        ],
      });
      useSessionStore.getState().setDrawing("C:/Notes/sketch.md", emptyDrawing());
      const { user } = renderTabs();
      const initialTabs = getTabNames();
      const initialActive = activeTab().getAttribute("aria-label");
      const target =
        action === "Close all tabs" ? stripSpace() : screen.getByRole("tab", { name: "spec.md" });

      await rightClick(user, target);
      await user.click(menuItem(action));
      const prompt = screen.getByRole("dialog");
      expect(prompt).toHaveTextContent("2 documents have unsaved changes");
      expect(prompt).toHaveTextContent("Untitled");
      expect(prompt).toHaveTextContent("sketch.md");
      await user.click(within(prompt).getByRole("button", { name: "Cancel" }));
      expect(getTabNames()).toEqual(initialTabs);
      expect(activeTab()).toHaveAttribute("aria-label", initialActive);

      await rightClick(user, target);
      await user.click(menuItem(action));
      await user.click(screen.getByRole("button", { name: "Discard all" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.queryAllByRole("tab").map((tab) => tab.getAttribute("aria-label"))).toEqual(
        remaining,
      );
      expect(
        screen.queryByRole("tab", { selected: true })?.getAttribute("aria-label") ?? null,
      ).toBe(active);
      expect(useSessionStore.getState().folderContext).toBe(notes);
      expect(useSessionStore.getState().closedTabs).toEqual([]);
    },
  );

  it("offers New document and Open on the empty strip and keeps the buttons independent", async () => {
    setDefaultSession({ folderContext: notes });
    const open = vi.fn();
    const drawing = vi.fn();
    const { user } = renderTabs(() => void createNewMarkdownDocument(), drawing, open);
    await rightClick(user, stripSpace());
    expect(menuItemNames()).toEqual(["New document", "Open...", "Close all tabs"]);
    expect(menuItem("Close all tabs")).toHaveAttribute("aria-disabled", "true");
    await user.click(menuItem("Open..."));
    expect(open).toHaveBeenCalledOnce();

    act(() => stripSpace().focus());
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await user.click(menuItem("New document"));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(stripSpace()).not.toHaveFocus();
    expect(activeTab()).toHaveAccessibleName("Untitled");
    expect(useSessionStore.getState().activeDocument?.status).toBe("untitled");

    const newButton = screen.getByRole("button", { name: "New" });
    const drawingButton = screen.getByRole("button", { name: "Drawing surface" });
    await rightClick(user, newButton);
    await rightClick(user, drawingButton);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    await user.click(drawingButton);
    expect(drawing).toHaveBeenCalledOnce();
  });
});

it("opens recovery for an inactive tab without switching documents", async () => {
  setDefaultSession({
    documents: [
      createSavedDocument({ path: "C:/notes/lost.md", externalChange: { kind: "missing" } }),
      createSavedDocument({
        path: specPath,
        isDirty: true,
        externalChange: {
          kind: "modified",
          fingerprint: "changed",
          metadata: createFileMetadata(),
        },
      }),
      createUntitledDocument(),
    ],
    activeIndex: 2,
  });
  const { user } = renderTabs();
  const active = useSessionStore.getState().activeTabId;
  const missing = screen.getByRole("tab", { name: "lost.md" });
  const changed = screen.getByRole("tab", { name: "spec.md, unsaved" });
  expect(missing).toHaveAccessibleDescription("File missing");
  expect(changed).toHaveAccessibleDescription("Changed on disk");
  expect(activeTab()).not.toHaveAccessibleDescription();

  expect(within(changed).getByTestId("document-tab-close")).toHaveAttribute("data-unsaved", "true");
  expect(
    within(changed).getByTestId("document-tab-close").querySelector("[data-tab-warning]"),
  ).toHaveAttribute("data-tab-warning", "modified");
  await rightClick(user, changed);
  await user.click(menuItem("Review file…"));
  expect(await screen.findByRole("button", { name: "Reload spec.md from disk…" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Show lost.md" })).toBeNull();
  await user.keyboard("{Escape}");

  await waitFor(() => expect(changed).toHaveFocus());
  act(() => missing.focus());
  await user.keyboard("{Shift>}{F10}{/Shift}");
  await user.click(menuItem("Review file…"));
  expect(await screen.findByText("Save as…")).toBeVisible();
  expect(screen.queryByText("Reload from disk…")).toBeNull();
  expect(useSessionStore.getState().activeTabId).toBe(active);
  await user.click(screen.getByRole("button", { name: "Show lost.md" }));
  expect(useSessionStore.getState().activeTabId).not.toBe(active);
});
