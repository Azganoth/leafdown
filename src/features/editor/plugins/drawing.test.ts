// @vitest-environment happy-dom
import { NodeSelection } from "@milkdown/kit/prose/state";
import { expect, it } from "vitest";

import { setupMilkdownEditorMount } from "@/test/utils/milkdown";

import { getDefaultClipboardPayload } from "../utils/clipboard";
import { FRAME, requestDrawing, type DrawingRequest } from "./drawing";
const mount = setupMilkdownEditorMount();
it("preserves standalone references and ignores examples and inline images", async () => {
  const source = "![A &amp; B](leafdown-frame:f_7)";
  const { view, getMarkdown } = await mount(
    source + "\n\nText " + source + "\n\n`" + source + "`\n\n![other](pic.png)\n",
  );
  expect(view.state.doc.firstChild?.type.name).toBe(FRAME);
  expect(view.state.doc.child(1).type.name).toBe("paragraph");
  expect(view.dom.querySelectorAll(".drawing-frame")).toHaveLength(1);
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)));
  expect(getDefaultClipboardPayload(view)?.text).toBe(source);
  expect(getMarkdown()).toContain(source);
});
it("inserts duplicate references without mutating the scene and rejects a stale insertion", async () => {
  const { root, view, getMarkdown } = await mount("Hello");
  const requests: DrawingRequest[] = [];
  root.addEventListener("leafdown-drawing", (event) => {
    event.preventDefault();
    requests.push((event as CustomEvent<DrawingRequest>).detail);
  });
  requestDrawing(view, "insert");
  requestDrawing(view, "insert");
  const frame = {
    id: "abc",
    title: "A",
    bounds: [0, 0, 10, 20] as [number, number, number, number],
    scale: 1,
    order: 0,
  };
  expect(requests[0].insert(frame)).toBe(true);
  expect(requests[1].insert(frame)).toBe(false);
  expect(requests[0].insert(frame)).toBe(true);
  expect(getMarkdown().match(/leafdown-frame:abc/gu)).toHaveLength(2);
  expect(requests[0].linked().size).toBe(1);
});
