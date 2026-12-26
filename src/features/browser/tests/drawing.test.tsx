// @vitest-environment happy-dom

import { createRef } from "react";
import { expect, it } from "vitest";

import { MilkdownEditor, type MilkdownEditorBridge } from "@/features/editor";
import { installStorage } from "@/features/storage";
import { renderWithUser, waitFor } from "@/test/utils/react";

import { browserFiles, browserProvider, browserSessions } from "../services/fixture";

it("keeps a drawing reference editable as Markdown without activating desktop tools", async () => {
  installStorage(browserProvider, browserFiles, browserSessions);
  const ref = createRef<MilkdownEditorBridge>();
  const source = "![One](leafdown-frame:a)\n\nAfter\n";
  const { container, user } = renderWithUser(<MilkdownEditor ref={ref} initialMarkdown={source} />);
  const frame = await waitFor(() => {
    const element = container.querySelector("figure.drawing-frame");
    expect(element).toBeInTheDocument();
    return element!;
  });
  await user.click(frame);
  expect(frame).toHaveClass("ProseMirror-selectednode");
  expect(frame.querySelector("button")).toBeNull();
  expect(
    frame.dispatchEvent(new CustomEvent("leafdown-drawing", { bubbles: true, cancelable: true })),
  ).toBe(true);
  expect(ref.current?.getMarkdown()).toBe(source);
});
