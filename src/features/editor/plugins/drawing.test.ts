// @vitest-environment happy-dom
import { undo } from "@milkdown/kit/prose/history";
import { NodeSelection } from "@milkdown/kit/prose/state";
import { expect, it, vi } from "vitest";

import { requestConfirmation } from "@/lib/confirmation";
import { setupMilkdownEditorMount } from "@/test/utils/milkdown";

import { deleteClipboardSelection, getDefaultClipboardPayload } from "../utils/clipboard";
import { pasteCopiedFrame } from "../utils/frameClipboard";
import { FRAME, requestDrawing, type DrawingRequest } from "./drawing";
vi.mock("@/lib/confirmation", () => ({ requestConfirmation: vi.fn(async () => false) }));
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
  expect(requests[1].unlink(frame.id)).toBe(false);
  expect(requests[0].unlink(frame.id)).toBe(true);
  expect(getMarkdown().trim()).toBe("Hello");
  expect(requests[0].insert(frame)).toBe(true);
  expect(getMarkdown().match(/leafdown-frame:abc/gu)).toHaveLength(1);
});

it("opens the document surface without a reference and uses the document bounds", async () => {
  const { root, view, getMarkdown } = await mount("No previews");
  root.dataset.slot = "card-content";
  const requests: DrawingRequest[] = [];
  root.addEventListener("leafdown-drawing", (event) => {
    event.preventDefault();
    requests.push((event as CustomEvent<DrawingRequest>).detail);
  });
  expect(requestDrawing(view, "surface")).toBe(true);
  expect(requests[0].container).toBe(root);
  expect(requests[0].reference).toBeUndefined();
  expect(requests[0].linked().size).toBe(0);
  expect(getMarkdown().trim()).toBe("No previews");
});

it("opens the overview independently of the selected preview and retains the insertion point", async () => {
  const source = "![One](leafdown-frame:a)\n\nAfter";
  const { root, view, getMarkdown } = await mount(source);
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)));
  const requests: DrawingRequest[] = [];
  root.addEventListener("leafdown-drawing", (event) => {
    event.preventDefault();
    requests.push((event as CustomEvent<DrawingRequest>).detail);
  });
  requestDrawing(view, "surface");
  requestDrawing(view, "overview");
  expect(requests[0].reference?.id).toBe("a");
  expect(requests[1].mode).toBe("surface");
  expect(requests[1].reference).toBeUndefined();
  expect(getMarkdown().trim()).toBe(source);
  expect(
    requests[1].insert({ id: "b", title: "Two", bounds: [0, 0, 100, 100], order: 1, scale: 1 }),
  ).toBe(true);
  expect(getMarkdown().trim()).toBe(
    "![One](leafdown-frame:a)\n\n![Two](leafdown-frame:b)\n\nAfter",
  );
});

it("removes only matching previews and restores them together in prose history", async () => {
  const source =
    "![One](leafdown-frame:a)\n\nProse\n\n![Keep](leafdown-frame:b)\n\n![Two](leafdown-frame:a)";
  const { root, view, getMarkdown } = await mount(source);
  root.addEventListener("leafdown-drawing", (event) => {
    event.preventDefault();
    const request = (event as CustomEvent<DrawingRequest>).detail;
    expect(request.unlink("a")).toBe(true);
    expect(request.linked()).toEqual(new Set(["b"]));
    expect(request.unlink("a")).toBe(false);
  });
  requestDrawing(view, "surface");
  expect(getMarkdown().trim()).toBe("Prose\n\n![Keep](leafdown-frame:b)");
  expect(undo(view.state, view.dispatch)).toBe(true);
  expect(getMarkdown().trim()).toBe(source);
});

it("copies a frame reference without scene data and restores a cut in prose history", async () => {
  const source = "![Shared crop](leafdown-frame:shared)";
  const { root, view, getMarkdown } = await mount(source + "\n\nAfter");
  root.dataset.drawingHost = "";
  Object.assign(root, {
    drawing: {
      scene: {
        id: "private-scene",
        frames: [{ id: "shared", title: "Secret title", bounds: [0, 0, 300, 200] }],
      },
    },
  });
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)));
  const payload = getDefaultClipboardPayload(view);
  expect(payload?.text).toBe(source);
  expect(payload?.html).toContain("data-clipboard-frame");
  expect(payload?.html).not.toMatch(/private-scene|Secret title/u);
  deleteClipboardSelection(view);
  expect(getMarkdown()).not.toContain("leafdown-frame");
  expect(undo(view.state, view.dispatch)).toBe(true);
  expect(getMarkdown()).toContain(source);
});

it("offers only the description for an unavailable cross-document crop and honors cancellation", async () => {
  const source = await mount("![Unavailable](leafdown-frame:shared)");
  const destination = await mount("Target");
  source.root.dataset.drawingHost = "";
  destination.root.dataset.drawingHost = "";
  source.view.dispatch(
    source.view.state.tr.setSelection(NodeSelection.create(source.view.state.doc, 0)),
  );
  const html = getDefaultClipboardPayload(source.view)?.html;
  expect(pasteCopiedFrame(source.view, html)).toBe(false);
  expect(pasteCopiedFrame(destination.view, html)).toBe(true);
  await Promise.resolve();
  expect(requestConfirmation).toHaveBeenCalledWith(
    expect.objectContaining({ confirmLabel: "Paste description" }),
  );
  expect(destination.getMarkdown()).toBe("Target\n");
  vi.mocked(requestConfirmation).mockResolvedValueOnce(true);
  expect(pasteCopiedFrame(destination.view, html)).toBe(true);
  await vi.waitFor(() => expect(destination.getMarkdown()).toContain("Unavailable"));
  expect(destination.getMarkdown()).not.toContain("leafdown-frame:");
});

it("never binds an unknown clipboard token to a matching local ID", async () => {
  const target = await mount("Target");
  target.root.dataset.drawingHost = "";
  vi.mocked(requestConfirmation).mockResolvedValueOnce(true);
  expect(
    pasteCopiedFrame(
      target.view,
      '<figure data-leafdown-frame="shared" data-clipboard-frame="other-window" data-description="Safe text"></figure>',
    ),
  ).toBe(true);
  await vi.waitFor(() => expect(target.getMarkdown()).toContain("Safe text"));
  expect(target.getMarkdown()).not.toContain("leafdown-frame");
});
