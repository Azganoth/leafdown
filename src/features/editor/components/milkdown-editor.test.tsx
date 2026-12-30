// @vitest-environment happy-dom

import { describe, expect, it, vi } from "vitest";

import { act, render, screen, waitFor } from "@/test/utils/react";

import { READY_DISABLED_EDITOR_COMMAND_STATE } from "../commands";
import { CLOSED_EDITOR_SEARCH_STATE } from "../plugins/search";
import type {
  CreateMilkdownEditorOptions,
  MilkdownEditorInstance,
} from "../utils/createMilkdownEditor";
import { MilkdownEditor, type MilkdownEditorBridge } from "./milkdown-editor";

const milkdownEditorMocks = vi.hoisted(() => ({
  createMilkdownEditor:
    vi.fn<(options: CreateMilkdownEditorOptions) => Promise<MilkdownEditorInstance>>(),
  getMilkdownEditorMarkdown: vi.fn<() => string>(),
}));

vi.mock("../utils/createMilkdownEditor", () => milkdownEditorMocks);

interface MockMilkdownEditor {
  instance: MilkdownEditorInstance;
  create: ReturnType<typeof vi.fn<() => Promise<MilkdownEditorInstance>>>;
  destroy: ReturnType<typeof vi.fn<() => Promise<MilkdownEditorInstance>>>;
}

const createMockEditor = (createPromise?: Promise<MilkdownEditorInstance>): MockMilkdownEditor => {
  const editor = {
    create: vi.fn<() => Promise<MilkdownEditorInstance>>(),
    destroy: vi.fn<() => Promise<MilkdownEditorInstance>>(),
  };
  const instance = editor as unknown as MilkdownEditorInstance;

  editor.create.mockReturnValue(createPromise ?? Promise.resolve(instance));
  editor.destroy.mockResolvedValue(instance);

  return { instance, create: editor.create, destroy: editor.destroy };
};

const getCreateOptions = (): CreateMilkdownEditorOptions =>
  milkdownEditorMocks.createMilkdownEditor.mock.calls[0][0];

describe("milkdown-editor", () => {
  describe("creation and live options", () => {
    it("creates a Milkdown editor with the root element and initial Markdown", async () => {
      const editor = createMockEditor();
      milkdownEditorMocks.createMilkdownEditor.mockResolvedValue(editor.instance);

      render(<MilkdownEditor initialMarkdown="# Notes" />);

      await waitFor(() => {
        expect(editor.create).toHaveBeenCalledTimes(1);
      });

      const options = getCreateOptions();

      expect(screen.getByTestId("milkdown-editor-host")).toBeInTheDocument();
      expect(screen.getByTestId("milkdown-editor-host")).toHaveAttribute(
        "data-code-block-soft-wrap",
        "false",
      );
      expect(screen.getByTestId("milkdown-editor-host")).toHaveAttribute(
        "data-document-font",
        "inter",
      );
      expect(screen.getByTestId("milkdown-editor-host")).toHaveAttribute("data-text-size", "16");
      expect(screen.getByTestId("milkdown-editor-host")).toHaveAttribute(
        "data-line-spacing",
        "default",
      );
      expect(options.root).toBeInstanceOf(HTMLElement);
      expect(options.initialMarkdown).toBe("# Notes");
      expect(options.isAutoPairEnabled?.()).toBe(true);
      expect(options.areCodeLineNumbersEnabled?.()).toBe(false);
      expect(options.isCodeBlockSoftWrapEnabled?.()).toBe(false);
      expect(options.getMarkdownReferenceContext?.()).toEqual({
        documentPath: null,
        folderContextPath: null,
      });
      expect(options.onOpenMarkdownPath).toEqual(expect.any(Function));
    });

    it("passes live editor settings and link/image context without recreating the editor", async () => {
      const onCodeBlockSettingChange = vi.fn();
      const editor = createMockEditor();
      milkdownEditorMocks.createMilkdownEditor.mockResolvedValue(editor.instance);

      const { rerender } = render(
        <MilkdownEditor
          initialMarkdown="# Notes"
          documentPath="C:/Notes/readme.md"
          folderContextPath="C:/Notes"
          autoPairBracketsAndQuotes
          softWrapCodeBlocks={false}
        />,
      );

      await waitFor(() => {
        expect(editor.create).toHaveBeenCalledTimes(1);
      });

      const options = getCreateOptions();

      expect(options.isAutoPairEnabled?.()).toBe(true);
      expect(screen.getByTestId("milkdown-editor-host")).toHaveAttribute(
        "data-hex-preview",
        "underline",
      );
      expect(options.getMarkdownReferenceContext?.()).toEqual({
        documentPath: "C:/Notes/readme.md",
        folderContextPath: "C:/Notes",
      });
      expect(options.onOpenMarkdownPath).toEqual(expect.any(Function));
      expect(screen.getByTestId("milkdown-editor-host")).toHaveAttribute(
        "data-code-block-soft-wrap",
        "false",
      );

      rerender(
        <MilkdownEditor
          initialMarkdown="# Notes"
          documentPath="C:/Notes/renamed.md"
          folderContextPath="C:/Notes"
          autoPairBracketsAndQuotes={false}
          displayCodeBlockLineNumbers
          hexColorPreview="mixed"
          softWrapCodeBlocks
          onCodeBlockSettingChange={onCodeBlockSettingChange}
          documentFont="system"
          textSize={20}
          lineSpacing="relaxed"
        />,
      );

      expect(milkdownEditorMocks.createMilkdownEditor).toHaveBeenCalledTimes(1);
      expect(options.isAutoPairEnabled?.()).toBe(false);
      expect(screen.getByTestId("milkdown-editor-host")).toHaveAttribute(
        "data-hex-preview",
        "mixed",
      );
      expect(options.areCodeLineNumbersEnabled?.()).toBe(true);
      expect(options.isCodeBlockSoftWrapEnabled?.()).toBe(true);
      options.onCodeBlockSettingChange?.("softWrapCodeBlocks", false);
      expect(onCodeBlockSettingChange).toHaveBeenCalledWith("softWrapCodeBlocks", false);
      expect(options.getMarkdownReferenceContext?.()).toEqual({
        documentPath: "C:/Notes/renamed.md",
        folderContextPath: "C:/Notes",
      });
      expect(options.onOpenMarkdownPath).toEqual(expect.any(Function));
      expect(screen.getByTestId("milkdown-editor-host")).toHaveAttribute(
        "data-code-block-soft-wrap",
        "true",
      );
      expect(screen.getByTestId("milkdown-editor-host")).toHaveAttribute(
        "data-document-font",
        "system",
      );
      expect(screen.getByTestId("milkdown-editor-host")).toHaveAttribute("data-text-size", "20");
      expect(screen.getByTestId("milkdown-editor-host")).toHaveAttribute(
        "data-line-spacing",
        "relaxed",
      );
    });
  });

  describe("lifecycle", () => {
    it("destroys the created editor on unmount", async () => {
      const editor = createMockEditor();
      const bridgeRef = { current: null as MilkdownEditorBridge | null };
      milkdownEditorMocks.createMilkdownEditor.mockResolvedValue(editor.instance);

      const { unmount } = render(<MilkdownEditor initialMarkdown="# Notes" ref={bridgeRef} />);

      await waitFor(() => {
        expect(bridgeRef.current).toEqual(
          expect.objectContaining({ getMarkdown: expect.any(Function) }),
        );
      });

      unmount();

      expect(editor.destroy).toHaveBeenCalledTimes(1);
      expect(bridgeRef.current).toBeNull();
    });

    it("destroys the editor if creation resolves after unmount", async () => {
      const deferred = Promise.withResolvers<MilkdownEditorInstance>();
      const editor = createMockEditor(deferred.promise);
      milkdownEditorMocks.createMilkdownEditor.mockResolvedValue(editor.instance);

      const { unmount } = render(<MilkdownEditor initialMarkdown="# Notes" />);

      await waitFor(() => {
        expect(editor.create).toHaveBeenCalledTimes(1);
      });

      unmount();

      expect(editor.destroy).not.toHaveBeenCalled();

      await act(async () => {
        deferred.resolve(editor.instance);
        await deferred.promise;
      });

      expect(editor.destroy).toHaveBeenCalledTimes(1);
    });

    it("recreates the editor when the active document changes", async () => {
      const firstEditor = createMockEditor();
      const secondEditor = createMockEditor();
      milkdownEditorMocks.createMilkdownEditor
        .mockResolvedValueOnce(firstEditor.instance)
        .mockResolvedValueOnce(secondEditor.instance);

      const { rerender } = render(
        <MilkdownEditor key="C:/Notes/first.md" initialMarkdown="# First" />,
      );

      await waitFor(() => {
        expect(firstEditor.create).toHaveBeenCalledTimes(1);
      });

      rerender(<MilkdownEditor key="C:/Notes/second.md" initialMarkdown="# Second" />);

      await waitFor(() => {
        expect(secondEditor.create).toHaveBeenCalledTimes(1);
      });

      expect(firstEditor.destroy).toHaveBeenCalledTimes(1);
      expect(milkdownEditorMocks.createMilkdownEditor.mock.calls[1][0]).toMatchObject({
        initialMarkdown: "# Second",
      });
    });
  });

  describe("bridge", () => {
    it("provides a markdown bridge and clears it when the editor unmounts", async () => {
      const editor = createMockEditor();
      const bridgeRef = { current: null as MilkdownEditorBridge | null };
      milkdownEditorMocks.createMilkdownEditor.mockResolvedValue(editor.instance);
      milkdownEditorMocks.getMilkdownEditorMarkdown.mockReturnValue("# Serialized");

      const { unmount } = render(<MilkdownEditor initialMarkdown="# Notes" ref={bridgeRef} />);

      await waitFor(() => {
        expect(bridgeRef.current).toEqual(
          expect.objectContaining({ getMarkdown: expect.any(Function) }),
        );
      });

      const bridge = bridgeRef.current as MilkdownEditorBridge;

      expect(bridge.getMarkdown()).toBe("# Serialized");
      expect(milkdownEditorMocks.getMilkdownEditorMarkdown).toHaveBeenCalledWith(editor.instance);

      unmount();

      expect(bridgeRef.current).toBeNull();
      expect(bridge.getMarkdown()).toBeNull();
    });
  });

  describe("callbacks", () => {
    it("ignores delayed callbacks from a destroyed editor after document changes", async () => {
      const firstEditor = createMockEditor();
      const secondEditor = createMockEditor();
      const firstContentChanged = vi.fn();
      const secondContentChanged = vi.fn();
      milkdownEditorMocks.createMilkdownEditor
        .mockResolvedValueOnce(firstEditor.instance)
        .mockResolvedValueOnce(secondEditor.instance);

      const { rerender } = render(
        <MilkdownEditor
          key="C:/Notes/first.md"
          initialMarkdown="# First"
          onContentChanged={firstContentChanged}
        />,
      );

      await waitFor(() => {
        expect(firstEditor.create).toHaveBeenCalledTimes(1);
      });

      const firstOptions = milkdownEditorMocks.createMilkdownEditor.mock.calls[0][0];

      rerender(
        <MilkdownEditor
          key="C:/Notes/second.md"
          initialMarkdown="# Second"
          onContentChanged={secondContentChanged}
        />,
      );

      await waitFor(() => {
        expect(secondEditor.create).toHaveBeenCalledTimes(1);
      });

      firstOptions.onContentChanged?.();

      expect(firstContentChanged).not.toHaveBeenCalled();
      expect(secondContentChanged).not.toHaveBeenCalled();

      milkdownEditorMocks.createMilkdownEditor.mock.calls[1][0].onContentChanged?.();

      expect(secondContentChanged).toHaveBeenCalledTimes(1);
    });

    it("registers the command-state update hook and fires it when the editor is ready", async () => {
      const editor = createMockEditor();
      const onCommandStateChanged = vi.fn();
      milkdownEditorMocks.createMilkdownEditor.mockResolvedValue(editor.instance);

      render(
        <MilkdownEditor initialMarkdown="# Notes" onCommandStateChanged={onCommandStateChanged} />,
      );

      await waitFor(() => {
        expect(editor.create).toHaveBeenCalledTimes(1);
      });

      expect(onCommandStateChanged).toHaveBeenCalledTimes(1);

      getCreateOptions().onCommandStateChanged?.(READY_DISABLED_EDITOR_COMMAND_STATE);

      expect(onCommandStateChanged).toHaveBeenCalledTimes(2);
    });

    it("shows the search surface and closes the context popup when search takes focus", async () => {
      const editor = createMockEditor();
      milkdownEditorMocks.createMilkdownEditor.mockResolvedValue(editor.instance);

      render(<MilkdownEditor initialMarkdown="Leaf" />);

      await waitFor(() => {
        expect(editor.create).toHaveBeenCalledTimes(1);
      });

      const options = getCreateOptions();

      act(() => {
        options.contextPopup?.onRequest?.({
          anchor: { contextElement: document.body, getRect: () => new DOMRect(10, 10, 40, 20) },
          container: null,
          selectionKind: "text",
          source: "pointer",
        });
      });

      expect(screen.getByTestId("editor-context-popup")).toBeInTheDocument();

      act(() => {
        options.search?.onStateChanged?.({
          ...CLOSED_EDITOR_SEARCH_STATE,
          focusRequest: { id: 1, target: "query" },
          open: true,
          query: "leaf",
        });
      });

      expect(screen.getByRole("search", { name: "Find and replace" })).toBeInTheDocument();
      expect(screen.queryByTestId("editor-context-popup")).not.toBeInTheDocument();
    });
  });
});
