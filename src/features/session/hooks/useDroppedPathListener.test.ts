// @vitest-environment happy-dom

import { getCurrentWindow } from "@tauri-apps/api/window";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withMacUserAgent, withWindowsUserAgent } from "@/test/utils/platform";
import { act, renderHook, waitFor } from "@/test/utils/react";
import { getWindowDragDropHandler } from "@/test/utils/tauri";

import { useDroppedPathListener } from "./useDroppedPathListener";

const dropWorkflowMocks = vi.hoisted(() => ({
  handleDroppedPaths: vi.fn(async (_paths: string[], _mode: string) => true),
  prepareDroppedPaths: vi.fn(async () => ({
    action: "openFolder" as const,
    droppedPath: { kind: "folder" as const, path: "C:/Notes" },
    status: "ready" as const,
  })),
}));

vi.mock("../services/dropWorkflows", () => dropWorkflowMocks);

const position = { x: 60, y: 120 } as never;

describe("useDroppedPathListener", () => {
  beforeEach(() => {
    vi.spyOn(document, "elementFromPoint").mockReturnValue(null);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("previews native drags, clears the preview on drop, and disposes the listener", async () => {
    const unlisten = vi.fn();
    vi.mocked(getCurrentWindow().onDragDropEvent).mockResolvedValue(unlisten);

    const { result, unmount } = renderHook(() => useDroppedPathListener(() => false));

    await waitFor(() => {
      expect(getCurrentWindow().onDragDropEvent).toHaveBeenCalledTimes(1);
    });

    const handleDragDrop = getWindowDragDropHandler();

    act(() => {
      handleDragDrop({ payload: { type: "enter", paths: ["C:/Notes"], position } });
    });

    expect(result.current).toEqual({ status: "checking" });

    await waitFor(() => {
      expect(result.current).toEqual({
        action: "openFolder",
        droppedPath: { kind: "folder", path: "C:/Notes" },
        status: "ready",
      });
    });

    act(() => {
      handleDragDrop({ payload: { type: "drop", paths: ["C:/Notes"], position } });
    });

    expect(result.current).toBeNull();

    await waitFor(() => {
      expect(dropWorkflowMocks.handleDroppedPaths).toHaveBeenCalledWith(["C:/Notes"], "preference");
    });

    unmount();

    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("clears the preview on leave and ignores an inspection that finishes afterward", async () => {
    const inspection = Promise.withResolvers<{
      action: "openFolder";
      droppedPath: { kind: "folder"; path: string };
      status: "ready";
    }>();
    dropWorkflowMocks.prepareDroppedPaths.mockReturnValueOnce(inspection.promise);

    const { result } = renderHook(() => useDroppedPathListener(() => false));

    await waitFor(() => {
      expect(getCurrentWindow().onDragDropEvent).toHaveBeenCalled();
    });

    const handleDragDrop = getWindowDragDropHandler();

    act(() => {
      handleDragDrop({ payload: { type: "enter", paths: ["C:/Notes"], position } });
      handleDragDrop({ payload: { type: "leave" } });
    });

    expect(result.current).toBeNull();

    await act(async () => {
      inspection.resolve({
        action: "openFolder",
        droppedPath: { kind: "folder", path: "C:/Notes" },
        status: "ready",
      });
      await inspection.promise;
    });

    expect(result.current).toBeNull();
  });

  it("tracks the hovered destination and resolves the drop again instead of using the last preview", () => {
    const sidebar = document.createElement("aside");
    sidebar.innerHTML = `<section data-external-import-root="C:/Notes">
      <header>Notes</header>
      <div role="treeitem" data-external-import-directory="C:/Notes/Guides"><span>Guides</span></div>
      <div role="treeitem">Article</div>
    </section>`;
    sidebar.setAttribute("data-external-drop-navigator", "");
    const paths = ["C:/Downloads/guide.md", "C:/Downloads/images"];
    const onImport = vi.fn(() => true);
    const { result } = renderHook(() => useDroppedPathListener(onImport));
    const drag = getWindowDragDropHandler();
    const hit = vi.mocked(document.elementFromPoint);

    hit.mockReturnValue(sidebar.querySelector("header"));
    act(() => drag({ payload: { type: "enter", paths, position } }));
    expect(result.current).toEqual({ status: "import", parent: "C:/Notes", count: 2 });

    hit.mockReturnValue(sidebar.querySelector("span"));
    act(() => drag({ payload: { type: "over", position } }));
    expect(result.current).toEqual({ status: "import", parent: "C:/Notes/Guides", count: 2 });

    hit.mockReturnValue(sidebar.querySelector('[role="treeitem"]:last-child'));
    act(() => drag({ payload: { type: "drop", paths, position } }));
    expect(onImport).not.toHaveBeenCalled();
    expect(dropWorkflowMocks.handleDroppedPaths).not.toHaveBeenCalled();
    expect(result.current).toBeNull();

    hit.mockReturnValue(sidebar.querySelector("section"));
    act(() => drag({ payload: { type: "drop", paths, position } }));
    expect(onImport).toHaveBeenCalledOnce();
    expect(onImport).toHaveBeenCalledWith(paths, "C:/Notes");
  });

  it("normalizes Windows physical positions and preserves logical macOS positions", async () => {
    vi.stubGlobal("devicePixelRatio", 2);
    renderHook(() => useDroppedPathListener(() => false));
    const drag = getWindowDragDropHandler();
    const paths = ["C:/Downloads/guide.md"];
    await withWindowsUserAgent(() => {
      act(() => drag({ payload: { type: "drop", paths, position } }));
      expect(document.elementFromPoint).toHaveBeenLastCalledWith(30, 60);
    });
    await withMacUserAgent(() => {
      act(() => drag({ payload: { type: "drop", paths, position } }));
      expect(document.elementFromPoint).toHaveBeenLastCalledWith(60, 120);
    });
  });

  it.each([
    ["data-external-drop-tabs", "document"],
    ["data-external-drop-welcome", "open"],
  ])("routes %s to its opening behavior", (attribute, mode) => {
    const surface = document.createElement("div");
    surface.setAttribute(attribute, "");
    vi.mocked(document.elementFromPoint).mockReturnValue(surface);
    const onImport = vi.fn(() => true);
    renderHook(() => useDroppedPathListener(onImport));

    const paths = ["C:/Downloads/guide.md"];
    act(() => getWindowDragDropHandler()({ payload: { type: "drop", paths, position } }));
    expect(onImport).not.toHaveBeenCalled();
    expect(dropWorkflowMocks.handleDroppedPaths).toHaveBeenCalledWith(paths, mode);
  });
});
