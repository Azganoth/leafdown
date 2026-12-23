import { NodeSelection, Plugin } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { MarkdownNode, NodeSchema } from "@milkdown/kit/transformer";
import { $nodeSchema, $prose, $remark, $view } from "@milkdown/kit/utils";

import type { DrawingFrame, DrawingScene, DrawingState } from "@/features/document";
import { t } from "@/lib/i18n";

import { paintPreview, samePreview } from "../utils/drawingRenderer";

export const FRAME = "drawing_frame";
const DESTINATION = /^leafdown-frame:([a-zA-Z0-9_-]{1,64})$/u;
interface Reference {
  id: string;
  description: string;
  source: string;
}
export const frameSource = (id: string, description: string) =>
  `![${description.replaceAll("\\", "\\\\").replaceAll("[", "\\[").replaceAll("]", "\\]").replaceAll(/\r?\n/gu, " ")}](leafdown-frame:${id})`;

export const frameRemark = () =>
  $remark("leafdownDrawing", () => () => (tree, file) => {
    const markdown = String(file);
    if (!markdown.includes("leafdown-frame:")) return;
    const visit = (node: MarkdownNode) => {
      if (node.type === "paragraph" && node.children?.length === 1) {
        const image = node.children[0] as MarkdownNode & {
          url?: string;
          title?: string;
          alt?: string;
        };
        const id =
          image.type === "image" && !image.title && image.url && DESTINATION.exec(image.url)?.[1];
        const source = markdown.slice(image.position?.start.offset, image.position?.end.offset);
        if (id && source.startsWith("![") && source.endsWith("](leafdown-frame:" + id + ")")) {
          Object.assign(node, {
            type: FRAME,
            id,
            source,
            description: image.alt ?? "",
            children: undefined,
          });
          return;
        }
      }
      node.children?.forEach(visit);
    };
    visit(tree as MarkdownNode);
  });

const schema: NodeSchema = {
  group: "block",
  atom: true,
  selectable: true,
  isolating: true,
  attrs: {
    id: { validate: "string" },
    description: { validate: "string" },
    source: { validate: "string" },
  },
  toDOM: (node) => [
    "figure",
    { "data-leafdown-frame": node.attrs.id, "data-description": node.attrs.description },
    node.attrs.description,
  ],
  parseDOM: [
    {
      tag: "figure[data-leafdown-frame]",
      getAttrs: (el) => {
        const id = el.getAttribute("data-leafdown-frame") ?? "";
        const description = el.getAttribute("data-description") ?? "";
        return DESTINATION.test("leafdown-frame:" + id)
          ? { id, description, source: frameSource(id, description) }
          : false;
      },
    },
  ],
  parseMarkdown: {
    match: (node) => node.type === FRAME,
    runner: (state, node, type) => {
      const { id, description, source } = node as MarkdownNode & Reference;
      state.addNode(type, { id, description, source });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === FRAME,
    runner: (state, node) => {
      state.addNode("leafdownFrame", undefined, String(node.attrs.source));
    },
  },
};
export const drawingFrame = $nodeSchema(FRAME, () => schema);

export interface DrawingRequest {
  mode: "insert" | "surface" | "description" | "relink";
  reference?: Reference;
  container: HTMLElement | null;
  unlink: (id: string) => boolean;
  insert: (frame: DrawingFrame) => boolean;
  update: (id: string, description: string) => void;
  linked: () => Set<string>;
  focus: () => void;
}
export const requestDrawing = (
  view: EditorView,
  mode: DrawingRequest["mode"] | "overview",
  position?: number,
) => {
  const { doc, selection } = view.state;
  const selected =
    selection instanceof NodeSelection && selection.node.type.name === FRAME ? selection : null;
  const reference = selected?.node.attrs as Reference | undefined;
  let boundary =
    position ?? selected?.to ?? (selection.$to.depth ? selection.$to.after() : selection.to);
  let baseline = doc;
  const request: DrawingRequest = {
    mode: mode === "overview" ? "surface" : mode,
    reference: mode === "overview" ? undefined : reference,
    container: view.dom.closest<HTMLElement>('[data-slot="card-content"]'),
    unlink: (id) => {
      if (view.isDestroyed || view.state.doc !== baseline) return false;
      const tr = view.state.tr;
      baseline.descendants((node, pos) => {
        if (node.type.name !== FRAME || node.attrs.id !== id) return;
        const start = tr.mapping.map(pos);
        tr.delete(start, start + node.nodeSize);
      });
      if (!tr.docChanged) return false;
      boundary = tr.mapping.map(boundary);
      view.dispatch(tr);
      baseline = view.state.doc;
      return !request.linked().has(id);
    },
    linked: () => {
      const ids = new Set<string>();
      view.state.doc.descendants((node) => {
        if (node.type.name === FRAME) ids.add(String(node.attrs.id));
      });
      return ids;
    },
    focus: () => {
      if (!view.isDestroyed) view.focus();
    },
    insert: (frame) => {
      if (view.isDestroyed || view.state.doc !== baseline) return false;
      const { state } = view;
      const pos = state.doc.resolve(boundary);
      if (!pos.parent.canReplaceWith(pos.index(), pos.index(), state.schema.nodes[FRAME]))
        return false;
      const node = state.schema.nodes[FRAME].create({
        id: frame.id,
        description: frame.title,
        source: frameSource(frame.id, frame.title),
      });
      const tr = state.tr.insert(boundary, node);
      view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, boundary)));
      baseline = view.state.doc;
      boundary += node.nodeSize;
      return true;
    },
    update: (id, description) => {
      if (!view.isDestroyed && selected && view.state.doc === doc)
        view.dispatch(
          view.state.tr.setNodeMarkup(selected.from, undefined, {
            id,
            description,
            source: frameSource(id, description),
          }),
        );
    },
  };
  return !view.dom.dispatchEvent(
    new CustomEvent("leafdown-drawing", { bubbles: true, cancelable: true, detail: request }),
  );
};
export const drawingKeys = () =>
  $prose(
    () =>
      new Plugin({
        props: {
          handleKeyDown: (view, event) =>
            event.key === "Enter" &&
            view.state.selection instanceof NodeSelection &&
            view.state.selection.node.type.name === FRAME &&
            requestDrawing(view, "surface"),
        },
      }),
  );

const icon = (d: string) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
};

export const drawingView = () =>
  $view(drawingFrame.node, () => (node, view, getPos) => {
    const dom = document.createElement("figure");
    dom.className = "drawing-frame";
    dom.contentEditable = "false";
    const { description, id } = node.attrs as Reference;
    const image = document.createElement("img");
    image.alt = description;
    image.draggable = false;
    const caption = document.createElement("span");
    const controls = document.createElement("div");
    const select = () => {
      const pos = getPos();
      if (pos === undefined) return;
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
      view.focus();
    };
    const open = () => {
      select();
      requestDrawing(view, "surface");
    };
    dom.addEventListener("click", select);
    dom.addEventListener("dblclick", open);
    const badge = document.createElement("div");
    badge.className = "drawing-name";
    const label = document.createElement("span");
    badge.append(icon("M5 2v20M19 2v20M2 5h20M2 19h20"), label);
    const actions: FrameActions = {
      container: controls,
      run: (mode) => {
        select();
        if (mode === "unlink") view.dispatch(view.state.tr.deleteSelection());
        else requestDrawing(view, mode);
      },
    };
    dom.append(image, caption, badge, controls);
    const root = view.dom.closest<HTMLElement>("[data-drawing-host]") ?? view.dom.parentElement;
    let cancel: (() => void) | undefined;
    let previous: DrawingScene | undefined;
    const refresh = () => {
      const drawing: DrawingState | undefined =
        root && "drawing" in root ? (root.drawing as DrawingState) : undefined;
      const scene = drawing?.scene;
      const frame = scene?.frames.find((f) => f.id === id);
      label.textContent = frame?.title ?? description;
      const unchanged = previous && scene && samePreview(previous, scene, id);
      previous = scene ?? undefined;
      if (unchanged && !image.hidden) return;
      cancel?.();
      image.hidden = !frame;
      caption.hidden = !!frame;
      caption.textContent = [
        description,
        t(drawing?.unavailable ? "drawing.unavailable" : "drawing.missing"),
      ]
        .filter(Boolean)
        .join(" — ");
      if (frame && scene) {
        image.style.aspectRatio = frame.bounds[2] + "/" + frame.bounds[3];
        cancel = paintPreview(image, scene, frame, () => {
          image.hidden = true;
          caption.hidden = false;
        });
      }
    };
    root?.addEventListener("drawing-refresh", refresh);
    refresh();
    const deselectNode = () => {
      dom.classList.remove("ProseMirror-selectednode");
      root?.dispatchEvent(new CustomEvent("drawing-deselect", { detail: actions }));
    };
    return {
      dom,
      selectNode: () => {
        dom.classList.add("ProseMirror-selectednode");
        root?.dispatchEvent(new CustomEvent("drawing-select", { detail: actions }));
      },
      deselectNode,
      stopEvent: (event) => controls.contains(event.target as Node),
      ignoreMutation: () => true,
      destroy: () => {
        if (dom.classList.contains("ProseMirror-selectednode")) deselectNode();
        cancel?.();
        root?.removeEventListener("drawing-refresh", refresh);
      },
    };
  });
export interface FrameActions {
  container: HTMLElement;
  run: (mode: "surface" | "description" | "relink" | "unlink") => void;
}
export interface DrawingRoot extends HTMLElement {
  drawing?: DrawingState;
  changeDrawing?: (scene: DrawingScene) => void;
}
