import type { EditorView } from "@milkdown/kit/prose/view";

import {
  drawingId,
  emptyDrawing,
  fitsDrawing,
  type DrawingState,
  type DrawingFrame,
  type DrawingScene,
} from "@/features/document";
import { requestConfirmation } from "@/lib/confirmation";
import { t } from "@/lib/i18n";
import { notifyError } from "@/lib/toast";

import { frameSource } from "../plugins/drawing";
import { renderFrame } from "./drawingRenderer";
import { importRaster, newObject, validateMediaScene } from "./drawingTools";

interface FrameHost extends HTMLElement {
  drawing?: DrawingState;
  changeDrawing?: (scene: DrawingScene) => void;
}
interface CopiedFrame {
  token: string;
  host: WeakRef<FrameHost>;
  scene?: DrawingScene | null;
  frame?: DrawingFrame;
  description: string;
}
let copied: CopiedFrame | undefined;
const hostFor = (view: EditorView) => view.dom.closest<FrameHost>("[data-drawing-host]");
export const tagCopiedFrame = (view: EditorView, container: HTMLElement) => {
  const element = container.querySelector<HTMLElement>("figure[data-leafdown-frame]");
  const host = hostFor(view);
  if (!element || !host) return;
  const scene = host.drawing?.scene;
  const token = crypto.randomUUID();
  copied = {
    token,
    host: new WeakRef(host),
    scene,
    frame: scene?.frames.find((f) => f.id === element.dataset.leafdownFrame),
    description: element.dataset.description ?? "",
  };
  for (const figure of container.querySelectorAll<HTMLElement>("figure[data-leafdown-frame]"))
    figure.dataset.clipboardFrame = token;
};

const confirm = (image: boolean) =>
  requestConfirmation({
    title: t("drawing.paste"),
    message: t(image ? "drawing.static" : "drawing.descriptionOnly"),
    confirmLabel: t(image ? "drawing.copyImage" : "drawing.copyDescription"),
    cancelLabel: t("drawing.cancel"),
  });
const pasteFrame = async (view: EditorView, host: FrameHost, source: CopiedFrame) => {
  const { state } = view;
  const prior = host.drawing;
  const unchanged = () =>
    !view.isDestroyed &&
    view.state.doc === state.doc &&
    view.state.selection.eq(state.selection) &&
    host.drawing === prior;
  const { frame, scene, description } = source;
  let missing = false;
  if (!prior?.scene)
    state.doc.descendants((node) => {
      if (node.type.name === "drawing_frame") missing = true;
    });
  if (scene && frame && !missing && !prior?.unavailable && host.changeDrawing) {
    if (!(await confirm(true)) || !unchanged()) return;
    try {
      const { url } = await renderFrame(scene, frame, 1024);
      const asset = await importRaster(
        new Blob([Uint8Array.from(atob(url.split(",")[1]), (c) => c.charCodeAt(0))], {
          type: "image/png",
        }),
      );
      const base = prior?.scene ?? emptyDrawing();
      const x = Math.max(
        0,
        ...[...base.frames, ...base.objects].map((item) => item.bounds[0] + item.bounds[2] + 64),
      );
      const crop = {
        ...frame,
        id: drawingId(base),
        title: description || frame.title,
        order: base.frames.length,
        bounds: [x, 0, frame.bounds[2], frame.bounds[3]] as DrawingFrame["bounds"],
      };
      const object = {
        ...newObject("image", [x, 0], base),
        bounds: crop.bounds,
        target: asset.digest,
      };
      const next = {
        ...base,
        frames: [...base.frames, crop],
        objects: [...base.objects, object],
        assets: base.assets.some((a) => a.digest === asset.digest)
          ? base.assets
          : [...base.assets, asset],
      };
      if (!unchanged()) return;
      if (fitsDrawing(next)) {
        await validateMediaScene(next);
        if (!unchanged()) return;
        const node = state.schema.nodes.drawing_frame.create({
          id: crop.id,
          description,
          source: frameSource(crop.id, description),
        });
        const tr = state.tr.replaceSelectionWith(node);
        if (!tr.docChanged) return;
        view.dispatch(tr.scrollIntoView());
        host.changeDrawing(next);
        return;
      }
    } catch {
      notifyError(t("drawing.limit"));
    }
  }
  if (description && (await confirm(false)) && unchanged())
    view.dispatch(state.tr.insertText(description).scrollIntoView());
};

export const pasteCopiedFrame = (view: EditorView, html: string | undefined) => {
  if (!html?.includes("data-leafdown-frame")) return false;
  const host = hostFor(view);
  if (!host) return false;
  const template = document.createElement("template");
  template.innerHTML = html;
  const figures = Array.from(
    template.content.querySelectorAll<HTMLElement>("figure[data-leafdown-frame]"),
  );
  if (!figures.length) return false;
  const source = copied;
  const verified = source && figures.every((el) => el.dataset.clipboardFrame === source.token);
  if (verified && source.host.deref() === host) return false;
  if (
    verified &&
    figures.length === 1 &&
    template.content.childElementCount === 1 &&
    figures[0].parentNode === template.content &&
    source.frame?.id === figures[0].dataset.leafdownFrame
  ) {
    void pasteFrame(view, host, source);
    return true;
  }
  const { state } = view;
  for (const figure of figures) {
    const p = document.createElement("p");
    p.textContent = figure.dataset.description ?? "";
    figure.replaceWith(p);
  }
  void confirm(false).then((accepted) => {
    if (
      !accepted ||
      view.isDestroyed ||
      view.state.doc !== state.doc ||
      !view.state.selection.eq(state.selection)
    )
      return;
    if (
      figures.length === 1 &&
      template.content.childElementCount === 1 &&
      template.content.firstElementChild?.tagName === "P"
    )
      view.dispatch(state.tr.insertText(template.content.textContent ?? "").scrollIntoView());
    else view.pasteHTML(template.innerHTML);
  });
  return true;
};
