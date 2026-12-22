import { FrameBlockModel, ImageBlockModel } from "@blocksuite/affine-model";
import { EditPropsStore } from "@blocksuite/affine-shared/services";
import { GfxControllerIdentifier, SurfaceBlockModel } from "@blocksuite/block-std/gfx";
import { AffineSchemas } from "@blocksuite/blocks";
import { effects as blockEffects } from "@blocksuite/blocks/effects";
import { Bound } from "@blocksuite/global/utils";
import { EdgelessEditor } from "@blocksuite/presets";
import { effects } from "@blocksuite/presets/effects";
import { Schema, DocCollection, Text, Job, DocSnapshotSchema } from "@blocksuite/store";
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { history } from "@milkdown/kit/plugin/history";
import { commonmark, imageSchema } from "@milkdown/kit/preset/commonmark";
import { NodeSelection } from "@milkdown/kit/prose/state";
import { getMarkdown, replaceAll, $view } from "@milkdown/kit/utils";

import "@toeverything/theme/style.css";
import "./blocksuite.css";
blockEffects();
effects();
const el = (id: string) => document.getElementById(id)!;
const modal = el("surface") as HTMLDialogElement;
const search = el("search") as HTMLDialogElement;
const targets = el("targets") as HTMLSelectElement;
const frames = el("frames") as HTMLSelectElement;
let clearStatus: number | undefined;
const status = (message: string) => {
  const label = el("status");
  (search.open ? search : modal.open ? modal : document.body).append(label);
  label.textContent = message;
  clearTimeout(clearStatus);
  clearStatus = window.setTimeout(() => (label.textContent = ""), 3500);
};
const guard = (fn: () => Promise<void>) => () => {
  void fn().catch((error: unknown) => status(String(error)));
};
function collection() {
  const result = new DocCollection({ schema: new Schema().register(AffineSchemas) });
  result.meta.initialize();
  return result;
}
let doc = collection().createDoc();
doc.load(() => {
  const root = doc.addBlock("affine:page", { title: new Text("Field observations") });
  const parent = doc.addBlock("affine:surface", {}, root);
  doc.addBlock(
    "affine:frame",
    { title: new Text("Observation"), xywh: "[-50,-50,700,310]" },
    parent,
  );
  doc.addBlock("affine:frame", { title: new Text("Follow-up"), xywh: "[770,-50,540,310]" }, parent);
  for (const [x, title, body] of [
    [0, "At the water’s edge", "Watch how the shoreline changes after rain."],
    [820, "Return in spring", "Compare water levels and photograph the reeds."],
  ] as const) {
    const note = doc.addBlock("affine:note", { xywh: new Bound(x, 0, 370, 170).serialize() }, root);
    doc.addBlock("affine:paragraph", { type: "h2", text: new Text(title) }, note);
    doc.addBlock("affine:paragraph", { text: new Text(body) }, note);
  }
});
doc.resetHistory();
const allFrames = () =>
  doc.getBlocks().filter((model): model is FrameBlockModel => model instanceof FrameBlockModel);
const frameById = (id: string) => allFrames().find((frame) => frame.id === id);
const surfaceId = () => doc.getBlocksByFlavour("affine:surface")[0].model.id;
const prefix = "leafdown-frame:";
const first = allFrames()[0];
let surface: EdgelessEditor | undefined;
const viewport = () => surface!.std.get(GfxControllerIdentifier).viewport;
function refresh() {
  for (const list of [targets, frames]) {
    const before = list.value;
    list.replaceChildren(
      ...allFrames().map((frame) => new Option(frame.title.toString() || frame.id, frame.id)),
    );
    if (frameById(before)) list.value = before;
  }
}
function focusFrame(id: string) {
  const frame = frameById(id);
  if (!frame) return;
  targets.value = id;
  viewport().setViewportByBound(Bound.deserialize(frame.xywh), [70, 60, 70, 60], false);
}
const tick = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
async function open(id: string) {
  refresh();
  el("status").textContent = "";
  modal.showModal();
  surface = new EdgelessEditor();
  surface.doc = doc;
  el("canvas").replaceChildren(surface);
  await surface.updateComplete;
  await tick();
  await tick();
  if (modal.open) focusFrame(id);
}
modal.addEventListener("close", () => {
  if (modal.open) return;
  surface?.remove();
  surface = undefined;
  refresh();
});
el("close").addEventListener("click", () => modal.close());
el("open").addEventListener(
  "click",
  guard(() => open(frames.value)),
);
el("focus").addEventListener("click", () => focusFrame(targets.value));
const geometry = el("geometry") as HTMLDialogElement;
const fields = ["x", "y", "w", "h"].map((key) => el(key) as HTMLInputElement);
el("crop").addEventListener("click", () => {
  const frame = frameById(targets.value);
  if (!frame) return;
  const { x, y, w, h } = Bound.deserialize(frame.xywh);
  fields.forEach((field, i) => {
    field.valueAsNumber = [x, y, w, h][i];
  });
  geometry.showModal();
});
el("cancelCrop").addEventListener("click", () => geometry.close());
geometry.querySelector("form")!.addEventListener("submit", (event) => {
  event.preventDefault();
  const frame = frameById(targets.value);
  if (!frame) return;
  const [x, y, w, h] = fields.map((field) => field.valueAsNumber);
  doc.captureSync();
  doc.updateBlock(frame, { xywh: new Bound(x, y, w, h).serialize() });
  doc.captureSync();
  geometry.close();
  focusFrame(frame.id);
});
targets.addEventListener("change", () => focusFrame(targets.value));
targets.addEventListener("pointerdown", refresh);
el("canvas").addEventListener("pointerup", () => requestAnimationFrame(refresh));
// Give the inline editor its own editing host so Edge dispatches beforeinput to the label.
const labels = new MutationObserver((changes) => {
  for (const change of changes)
    for (const node of change.addedNodes) {
      if (
        node instanceof HTMLElement &&
        node.matches("edgeless-connector-label-editor, edgeless-shape-text-editor")
      )
        node.contentEditable = "false";
    }
});
labels.observe(el("canvas"), { subtree: true, childList: true });
let cached = false;
const cachedViews = new WeakMap<Element, (image: HTMLImageElement) => void>();
const mounted = new Set<() => void>();
const preview = $view(imageSchema.node, () => (node, view, getPos) => {
  const src = String(node.attrs.src);
  const dom = document.createElement("span");
  if (!src.startsWith(prefix)) {
    dom.textContent = String(node.attrs.alt || src);
    return { dom };
  }
  const id = src.slice(prefix.length);
  dom.className = "embed";
  dom.tabIndex = 0;
  dom.contentEditable = "false";
  dom.dataset.frame = id;
  dom.setAttribute("role", "group");
  const controls = document.createElement("span");
  controls.className = "frame-actions";
  const edit = document.createElement("button");
  edit.textContent = "Open surface";
  edit.addEventListener(
    "click",
    guard(() => open(id)),
  );
  const unlink = document.createElement("button");
  unlink.textContent = "Remove from page";
  unlink.addEventListener("click", () => {
    const pos = getPos();
    if (pos === undefined) return;
    const parent = view.state.doc.resolve(pos).parent;
    const only = parent.childCount === 1 && parent.type.name === "paragraph";
    view.dispatch(
      view.state.tr.delete(
        only ? pos - 1 : pos,
        only ? pos + node.nodeSize + 1 : pos + node.nodeSize,
      ),
    );
  });
  let child: HTMLElementTagNameMap["frame-preview"] | undefined;
  let visible = false;
  let lastBounds = "";
  const size = () => {
    const frame = frameById(id);
    if (!frame) return;
    const bound = Bound.deserialize(frame.xywh);
    const width = dom.clientWidth || 720;
    dom.style.height = (width * bound.h) / bound.w + "px";
    if (
      !child ||
      (lastBounds === frame.xywh &&
        child.surfaceWidth === width &&
        child.surfaceHeight === (width * bound.h) / bound.w)
    )
      return;
    lastBounds = frame.xywh;
    child.surfaceWidth = width;
    child.surfaceHeight = (width * bound.h) / bound.w;

    child.frameViewportWH = { width, height: child.surfaceHeight };
  };
  const render = () => {
    const frame = frameById(id);
    if (!frame) {
      child = undefined;
      dom.textContent = "Missing drawing frame";
      dom.style.height = "auto";
      dom.append(controls);
      controls.replaceChildren(unlink);
      return;
    }
    dom.setAttribute("aria-label", frame.title.toString());
    controls.replaceChildren(frame.title.toString(), edit, unlink);
    if (!visible) {
      child = undefined;
      dom.replaceChildren(controls);
    } else if (child?.frame !== frame) {
      lastBounds = "";
      child = document.createElement("frame-preview");
      child.frame = frame;
      child.inert = true;
      size();
      dom.replaceChildren(child, controls);
    }
    size();
  };
  const visibility = new IntersectionObserver(
    ([entry]) => {
      if (visible === entry.isIntersecting || !mounted.has(render)) return;
      visible = entry.isIntersecting;
      render();
    },
    { rootMargin: "180px 0px" },
  );
  cachedViews.set(dom, (image) => {
    visibility.disconnect();
    observer.disconnect();
    child = undefined;
    dom.replaceChildren(image, controls);
  });
  if (!cached || id === allFrames()[0].id) visibility.observe(dom);
  mounted.add(render);
  render();
  const observer = new ResizeObserver(() => requestAnimationFrame(size));
  observer.observe(dom);
  dom.addEventListener("mousedown", (e) => {
    e.preventDefault();
    if (controls.contains(e.target as Node)) return;
    const pos = getPos();
    if (pos !== undefined) {
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
      view.focus();
    }
  });
  dom.addEventListener("dblclick", (e) => {
    if (!controls.contains(e.target as Node)) {
      e.preventDefault();
      void open(id);
    }
  });
  dom.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target === dom) {
      e.preventDefault();
      void open(id);
    }
  });
  return {
    dom,
    selectNode: () => dom.classList.add("selected"),
    deselectNode: () => dom.classList.remove("selected"),
    ignoreMutation: () => true,
    stopEvent: () => true,
    destroy: () => {
      mounted.delete(render);
      observer.disconnect();
      visibility.disconnect();
    },
  };
});
const prose = await Editor.make()
  .config((ctx) => {
    ctx.set(rootCtx, el("prose"));
    ctx.set(
      defaultValueCtx,
      "# Along the riverbank\n\nField notes from a walk along the eastern bank.\n\n![Observation](leafdown-frame:" +
        first.id +
        ")\n\n## Next visit\n\nCheck the waterline against the old bridge marker.\n",
    );
  })
  .use(commonmark)
  .use(history)
  .use(preview)
  .create();
const markdown = () => prose.action(getMarkdown());
let original = markdown(),
  baseline = original;
function linkFrame(id: string) {
  const frame = frameById(id);
  if (!frame) return;
  const view = prose.ctx.get(editorViewCtx);
  const image = view.state.schema.nodes.image.create({
    src: prefix + id,
    alt: frame.title.toString(),
  });
  const para = view.state.schema.nodes.paragraph.create(null, image);
  view.dispatch(view.state.tr.insert(view.state.doc.content.size, para));
  status("Frame inserted");
}
el("insert").addEventListener("click", () => linkFrame(frames.value));
el("link").addEventListener("click", () => linkFrame(targets.value));
document.querySelector("details")!.addEventListener("toggle", () => {
  el("source").textContent = markdown();
});
modal.addEventListener("close", () => {
  for (const render of mounted) render();
});
refresh();

function registerLink(owner: DocCollection, pageId: string, title: string) {
  if (!pageId.startsWith("local-") || owner.getDoc(pageId)) return;
  const target = owner.createDoc({ id: pageId });
  target.load(() => {
    target.addBlock("affine:page", { title: new Text(title) });
  });
  owner.setDocMeta(pageId, { title });
}
const catalog = new Map<string, string>();
const query = search.querySelector("input")!;
function results() {
  const list = el("results");
  list.replaceChildren();
  for (const [name, title] of catalog) {
    if (!(name + " " + title).toLowerCase().includes(query.value.toLowerCase())) continue;
    const button = document.createElement("button");
    button.textContent = title + " (" + name + ")";
    button.addEventListener("click", () => {
      const pageId = "local-" + encodeURIComponent(name);
      registerLink(doc.collection, pageId, title);
      const { centerX: x, centerY: y } = viewport();
      doc.addBlock(
        "affine:embed-linked-doc",
        {
          pageId,
          title,
          description: name,
          style: "horizontal",
          xywh: new Bound(x + 115, y - 45, 185, 60).serialize(),
        },
        surfaceId(),
      );
      search.close();
    });
    list.append(button);
  }
  if (!list.childElementCount)
    list.textContent = "Choose Markdown files to search or try another name.";
}
query.addEventListener("input", results);
el("browse").addEventListener("click", () => el("catalog").click());
el("catalog").addEventListener(
  "change",
  guard(async () => {
    for (const file of (el("catalog") as HTMLInputElement).files ?? []) {
      if (file.name.endsWith(".md"))
        catalog.set(file.name, /^# (.+)$/mu.exec(await file.text())?.[1] ?? file.name);
    }
    results();
  }),
);
el("cancel").addEventListener("click", () => search.close());
modal.addEventListener(
  "click",
  (event) => {
    const path = event
      .composedPath()
      .filter((item): item is HTMLElement => item instanceof HTMLElement);
    if (path.some((item) => item.localName === "edgeless-link-tool-button")) {
      event.stopImmediatePropagation();
      query.value = "";
      results();
      search.showModal();
      query.focus();
    }
    if (path.some((item) => item.getAttribute("aria-label") === "Insert into Page")) {
      const control = path.find((item) => item.localName === "edgeless-change-frame-button") as
        | (HTMLElement & { frames: FrameBlockModel[] })
        | undefined;
      if (control?.frames[0]) {
        event.stopImmediatePropagation();
        linkFrame(control.frames[0].id);
      }
    }
  },
  true,
);
function brush(color: string, lineWidth: number) {
  if (!surface) return;
  surface.std.get(EditPropsStore).recordLastProps("brush", { color: { normal: color }, lineWidth });
  surface.std.get(GfxControllerIdentifier).tool.setTool("brush");
}
el("highlight").addEventListener("click", () => brush("#ffc92870", 12));
el("pen").addEventListener("click", () => brush("#225365", 4));
el("media").addEventListener("click", () => el("image").click());
el("image").addEventListener(
  "change",
  guard(async () => {
    const file = (el("image") as HTMLInputElement).files?.[0];
    if (!file) return;
    raster(file.type);
    if (file.size > 2 * 1024 * 1024)
      throw new Error("Choose an image under 2 MiB for this prototype.");
    const bitmap = await createImageBitmap(file);
    const width = Math.min(bitmap.width, 220),
      height = (width * bitmap.height) / bitmap.width;
    bitmap.close();
    const sourceId = await doc.blobSync.set(file);
    const { centerX: x, centerY: y } = viewport();
    doc.addBlock(
      "affine:image",
      {
        sourceId,
        width,
        height,
        size: file.size,
        xywh: new Bound(x + 185, y - 130, width, height).serialize(),
      },
      surfaceId(),
    );
  }),
);
const engine = "blocksuite@0.19.5";
type Pair = { markdown: string; drawing: string };
type Asset = { id: string; mime: string; data: string };
function raster(mime: string) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(mime))
    throw new Error("Use a PNG, JPEG or WebP image.");
}
function checkSize(pair: Pair) {
  if (new Blob([JSON.stringify(pair)]).size > 3 * 1024 * 1024)
    throw new Error("The prototype supports up to 3 MiB per pair.");
  return pair;
}
async function encode(): Promise<Pair> {
  if (doc.getBlocksByFlavour("affine:attachment").length)
    throw new Error("Remove file attachments before saving. This prototype supports images only.");
  const job = new Job({ collection: doc.collection });
  const snapshot = job.docToSnapshot(doc);
  if (!snapshot) throw new Error("Could not serialize the surface");
  const assets: Asset[] = [];
  for (const id of new Set(
    doc
      .getBlocks()
      .filter((b): b is ImageBlockModel => b instanceof ImageBlockModel)
      .map((b) => b.sourceId),
  )) {
    if (!id) throw new Error("Image is still loading");
    const blob = await doc.blobSync.get(id);
    if (!blob) throw new Error("Missing image");
    raster(blob.type);
    const data = btoa(
      Array.from(new Uint8Array(await blob.arrayBuffer()), (byte) =>
        String.fromCharCode(byte),
      ).join(""),
    );
    assets.push({ id, mime: blob.type, data });
  }
  const current = markdown();
  return checkSize({
    markdown: current === baseline ? original : current,
    drawing: JSON.stringify({ version: 1, engine, snapshot, assets }),
  });
}
async function reopen(pair: Pair) {
  checkSize(pair);
  const value = JSON.parse(pair.drawing) as {
    version: number;
    engine: string;
    snapshot: unknown;
    assets?: Asset[];
  };
  if (value.version !== 1 || value.engine !== engine) throw new Error("Invalid companion");
  const snapshot = DocSnapshotSchema.parse(value.snapshot);
  const nextCollection = collection();
  for (const asset of value.assets ?? []) {
    raster(asset.mime);
    const blob = new Blob([Uint8Array.from(atob(asset.data), (c) => c.charCodeAt(0))], {
      type: asset.mime,
    });
    if ((await nextCollection.blobSync.set(blob)) !== asset.id)
      throw new Error("Image content mismatch");
  }
  for (const child of snapshot.blocks.children) {
    if (child.flavour !== "affine:surface") continue;
    for (const block of child.children) {
      const { pageId, title } = block.props;
      if (
        block.flavour === "affine:embed-linked-doc" &&
        typeof pageId === "string" &&
        typeof title === "string"
      )
        registerLink(nextCollection, pageId, title);
    }
  }
  const next = await new Job({ collection: nextCollection }).snapshotToDoc(snapshot);
  if (!next || !next.getBlocksByFlavour("affine:surface").length)
    throw new Error("Invalid surface");
  for (const block of next.getBlocks()) {
    if (
      block instanceof ImageBlockModel &&
      (!block.sourceId || !(await next.blobSync.get(block.sourceId)))
    )
      throw new Error("Missing image bytes");
  }
  nextCollection.setDocMeta(next.id, snapshot.meta);
  next.load();
  next.resetHistory();
  const previous = doc;
  doc = next;
  prose.action(replaceAll(pair.markdown));
  original = pair.markdown;
  baseline = markdown();
  refresh();
  for (const render of mounted) render();
  previous.collection.dispose();
}
function download(name: string, data: string) {
  const url = URL.createObjectURL(new Blob([data]));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
el("save").addEventListener(
  "click",
  guard(async () => {
    const pair = await encode();
    download("article.md", pair.markdown);
    download("article.drawing.json", pair.drawing);
    status("Pair downloaded");
  }),
);
el("load").addEventListener("click", () => el("files").click());
el("files").addEventListener(
  "change",
  guard(async () => {
    const input = el("files") as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = "";
    const md = files.find((f) => f.name === "article.md"),
      drawing = files.find((f) => f.name === "article.drawing.json");
    if (!md || !drawing)
      throw new Error("Select both files (article.md and article.drawing.json).");
    await reopen({ markdown: await md.text(), drawing: await drawing.text() });
    status("Pair reopened");
  }),
);
const blockProbe = {
  paragraphs() {
    const blocks: { frame?: string; text: string; heading: boolean }[] = [];
    prose.ctx.get(editorViewCtx).state.doc.forEach((node) => {
      const child = node.firstChild;
      const src = String(child?.attrs.src ?? "");
      if (child?.type.name === "image" && src.startsWith(prefix))
        blocks.push({
          frame: src.slice(prefix.length),
          text: String(child.attrs.alt),
          heading: false,
        });
      else blocks.push({ text: node.textContent, heading: node.type.name === "heading" });
    });
    return blocks;
  },
  set cached(value: boolean) {
    cached = value;
  },
  changeInk(id: string) {
    const model = doc.getBlocksByFlavour("affine:surface")[0].model;
    if (!(model instanceof SurfaceBlockModel)) throw new Error("Missing surface");
    model.updateElement(id, { color: { normal: "#e41925" }, lineWidth: 9 });
  },
  showCrops(images: HTMLImageElement[]) {
    const embeds = [...document.querySelectorAll(".embed")];
    embeds.forEach((embed, index) => cachedViews.get(embed)!(images[index]));
  },
  rasterize(id: string) {
    const frame = frameById(id);
    const renderer = document.querySelector(".embed")?.querySelector("affine-surface")?.renderer;
    if (!frame || !renderer) throw new Error("Missing frame or renderer");
    const bound = Bound.deserialize(frame.xywh);
    if (bound.w * bound.h * devicePixelRatio ** 2 > 4_000_000) throw new Error("Crop too large");
    return renderer.getCanvasByBound(bound).toDataURL("image/png");
  },
  get count() {
    return allFrames().length;
  },
  encode,
  reopen,
  get center() {
    return viewport().center;
  },
  get tool() {
    return surface?.std.get(GfxControllerIdentifier).tool.currentToolName$.value;
  },
};
declare global {
  interface Window {
    blockProbe: typeof blockProbe;
  }
}
window.blockProbe = blockProbe;
