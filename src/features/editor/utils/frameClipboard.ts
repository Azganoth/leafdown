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
import { importRaster, newObject } from "./drawingTools";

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
  if (!element || !host || container.childElementCount !== 1) return;
  const scene = host.drawing?.scene;
  const token = crypto.randomUUID();
  copied = {
    token,
    host: new WeakRef(host),
    scene,
    frame: scene?.frames.find((f) => f.id === element.dataset.leafdownFrame),
    description: element.dataset.description ?? "",
  };
  element.dataset.clipboardFrame = token;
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
  if (!copied) return false;
  const host = hostFor(view);
  if (
    !html ||
    !host ||
    copied.host.deref() === host ||
    !html.includes('data-clipboard-frame="' + copied.token + '"')
  )
    return false;
  void pasteFrame(view, host, copied);
  return true;
};
