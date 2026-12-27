import { DefaultTool } from "@blocksuite/affine/blocks/surface";
import { ViewExtensionManager } from "@blocksuite/affine/ext-loader";
import { getInternalViewExtensions } from "@blocksuite/affine/extensions/view";
import { ConnectorPathGenerator } from "@blocksuite/affine/gfx/connector";
import { mindMapSeniorTool } from "@blocksuite/affine/gfx/mindmap";
import { templateSeniorTool } from "@blocksuite/affine/gfx/template";
import { Bound } from "@blocksuite/affine/global/gfx";
import {
  BrushElementModel,
  ShapeElementModel,
  ConnectorElementModel,
  FrameBlockModel,
  ImageBlockModel,
  NoteBlockModel,
  EmbedLinkedDocModel,
  ColorScheme,
  ShapeType,
  ShapeStyle,
  FontFamily,
  FontFamilySchema,
  FontWeightSchema,
  TextAlignSchema,
  DefaultTheme,
  FontStyle,
  FontWeight,
  TextAlign,
  type TextStyleProps,
  StrokeStyle,
  type Color,
} from "@blocksuite/affine/model";
import {
  DocModeExtension,
  DocModeService,
  EditorSettingExtension,
  ParseDocUrlExtension,
  ThemeProvider,
  ThemeExtensionIdentifier,
} from "@blocksuite/affine/shared/services";
import { BlockStdScope } from "@blocksuite/affine/std";
import {
  GfxControllerIdentifier,
  SurfaceBlockModel,
  generateKeyBetweenV2,
} from "@blocksuite/affine/std/gfx";
import { Text } from "@blocksuite/affine/store";
import { signal as createSignal } from "@preact/signals-core";
import * as Y from "yjs";

import type {
  DrawingScene,
  DrawingLabel,
  DrawingBinding,
  DrawingObject,
  DrawingFrame,
  Point,
  Bounds,
  Endpoint,
  DrawingAsset,
} from "@/features/document";
import type { Translate } from "@/lib/i18n";

import { brushPoints } from "./drawingGeometry";
import { readNote, restoreNote } from "./drawingNotes";
import { drawingToolbar } from "./drawingToolbar";
import { newObject } from "./drawingTools";
import { DrawingWorkspace } from "./drawingWorkspace";

import "@toeverything/theme/style.css";
import "@toeverything/theme/fonts.css";

const viewExtensions = new ViewExtensionManager(getInternalViewExtensions())
  .get("edgeless")
  .filter(
    (extension) =>
      extension !== mindMapSeniorTool &&
      extension !== templateSeniorTool &&
      !("key" in extension && extension.key === "dbl-click-add-edgeless-text"),
  );

class DrawingMode extends DocModeService {
  override getEditorMode() {
    return "edgeless" as const;
  }
}

const modes = ["straight", "elbow", "curve"];
const endpoint = (key: Endpoint) => key[0].toUpperCase() + key.slice(1);
const positive = ([x, y, w, h]: Bounds): Bounds => [x, y, Math.max(1, w), Math.max(1, h)];
const bound = (model: { xywh: string }): Bounds => {
  const { x, y, w, h } = Bound.deserialize(model.xywh);
  return positive([x, y, w, h]);
};
const connectorGeometry = (
  model: ConnectorElementModel,
): Pick<DrawingObject, "points" | "bounds"> => {
  const a = model.absolutePath[0],
    b = model.absolutePath.at(-1);
  const start = a ? a.toVec() : model.source.position;
  const end = b ? b.toVec() : model.target.position;
  if (!start || !end) throw new Error("Incomplete connector");
  return { bounds: bound(model), points: [start, end] };
};
const shared = <T extends object>(before: T | undefined, item: T): T =>
  before &&
  Object.keys(before).every((key) => key in item || Reflect.get(before, key) === undefined) &&
  Object.entries(item).every(([key, v]) => {
    const old = Reflect.get(before, key);
    return old === v || (typeof v === "object" && JSON.stringify(old) === JSON.stringify(v));
  })
    ? before
    : item;

const connectorLabel = () => ({
  color: DefaultTheme.pureWhite,
  fontFamily: FontFamily.Inter,
  fontSize: 16,
  fontWeight: FontWeight.Regular,
  fontStyle: FontStyle.Normal,
  textAlign: TextAlign.Center,
});

const textStyle = (l: DrawingLabel): TextStyleProps => ({
  color: l.color,
  fontFamily: FontFamilySchema.parse("blocksuite:surface:" + l.family),
  fontSize: l.size,
  fontWeight: FontWeightSchema.parse(l.weight),
  fontStyle: l.italic ? FontStyle.Italic : FontStyle.Normal,
  textAlign: TextAlignSchema.parse(l.align),
});

export class EdgelessScene {
  restoring = false;
  readonly markers = new Set<string>();
  get marker() {
    return Reflect.get(this.doc, "leafdownMarker") === true;
  }
  set marker(value: boolean) {
    Reflect.set(this.doc, "leafdownMarker", value);
    this.editor.dataset.brush = value ? "highlighter" : "pen";
  }
  applyMarker(id: string) {
    const model = this.surface.getElementById(id);
    if (!(model instanceof BrushElementModel) || !this.markers.has(id)) return;
    const color = this.color(model.color);
    if (color !== "transparent" && model.color !== color + "59")
      this.surface.updateElement(id, { color: color + "59" });
  }
  readonly nativeIds = new Map<string, string>();
  associate(native: string, id: string) {
    this.nativeIds.set(id, native);
    this.ids.set(native, id);
  }
  readonly collection = new DrawingWorkspace();
  readonly editor = document.createElement("edgeless-editor");
  readonly std;
  readonly ids = new Map<string, string>();
  readonly media = new Map<string, DrawingAsset>();
  readonly links = new Map<string, DrawingObject>();
  readonly doc;
  readonly surface;
  readonly page;
  readonly pixel = document.createElement("canvas").getContext("2d");
  constructor(t: Translate) {
    this.doc = this.collection.createDoc().getStore();
    this.doc.load();
    Object.assign(this.doc, {
      leafdownCrops: true,
      leafdownMarkers: this.markers,
      leafdownToolNames: {
        reload: t("drawing.reload"),
        updated: t("drawing.updated"),
        untitled: t("drawing.untitled"),
        cardLoading: t("drawing.cardLoading"),
        cardFailed: t("drawing.cardFailed"),
        cardDeleted: t("drawing.cardDeleted"),
        cardEmpty: t("drawing.cardEmpty"),
        insertHint: t("drawing.insertHint"),
        commandHint: t("drawing.commandHint"),
        frameName: (number: number) => t("drawing.name", { number }),
        slide: (ratio: string) => t("drawing.slide", { ratio }),
        frame: t("drawing.frame"),
        card: t("drawing.card"),
        connector: t("drawing.connector"),
        custom: t("drawing.custom"),
        curve: t("drawing.curve"),
        elbow: t("drawing.elbow"),
        straight: t("drawing.straight"),
        pen: t("drawing.pen"),
        highlighter: t("drawing.highlighter"),
        image: t("drawing.image"),
        previous: t("drawing.previousTools"),
        next: t("drawing.nextTools"),
      },
    });
    this.page = this.doc.addBlock("affine:page", { title: new Text("") });
    const parent = this.doc.addBlock("affine:surface", {}, this.page);
    const model = this.doc.getBlock(parent)?.model;
    if (!(model instanceof SurfaceBlockModel)) throw new Error("Missing drawing layer");
    this.surface = model;
    const darkTheme = createSignal<ColorScheme>(ColorScheme.Dark);
    this.std = new BlockStdScope({
      store: this.doc,
      extensions: [
        ...viewExtensions,
        ...drawingToolbar(t),
        DocModeExtension(new DrawingMode()),
        EditorSettingExtension({ setting$: createSignal({}) }),
        {
          setup: (di) =>
            di.addImpl(ThemeExtensionIdentifier, () => ({
              getAppTheme: () => darkTheme,
              getEdgelessTheme: () => darkTheme,
            })),
        },
        ParseDocUrlExtension({ parseDocUrl: () => undefined }),
      ],
    });
    const viewport = document.createElement("div");
    viewport.className = "affine-edgeless-viewport";
    viewport.append(this.std.render());
    this.editor.append(viewport);
    this.marker = false;
    this.doc.slots.blockUpdated.subscribe((event) => {
      if (event.type === "add" && event.model instanceof FrameBlockModel)
        event.model.connectable = false;
    });
  }
  get gfx() {
    return this.std.get(GfxControllerIdentifier);
  }
  id(native: string) {
    return this.ids.get(native) ?? native;
  }
  native(id: string) {
    return this.nativeIds.get(id) ?? id;
  }
  color(value: Color) {
    const c = this.std.get(ThemeProvider).getColorValue(value, "transparent", true);
    if (/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/iu.test(c))
      return c.slice(7) === "00" ? "transparent" : c.slice(0, 7).toLowerCase();
    if (!this.pixel || !c || c === "transparent") return "transparent";
    this.pixel.fillStyle = c;
    const result = this.pixel.fillStyle;
    if (result.startsWith("#")) return result;
    const parts = result.match(/[0-9.]+/gu)?.map(Number);
    if (!parts || parts[3] === 0) return "transparent";
    return (
      "#" +
      parts
        .slice(0, 3)
        .map((n) => n.toString(16).padStart(2, "0"))
        .join("")
    );
  }
  label(style: TextStyleProps): DrawingLabel {
    return {
      color: this.color(style.color),
      family: style.fontFamily.replace("blocksuite:surface:", ""),
      size: style.fontSize,
      weight: style.fontWeight,
      italic: style.fontStyle === FontStyle.Italic,
      align: style.textAlign,
    };
  }
  async register(asset: DrawingAsset) {
    const blob = new Blob([Uint8Array.from(atob(asset.data), (c) => c.charCodeAt(0))], {
      type: asset.mime,
    });
    const sourceId = await this.doc.blobSync.set(blob);
    this.media.set(sourceId, asset);
    return sourceId;
  }
  addCard(o: DrawingObject, index = this.gfx.layer.generateIndex()) {
    const pageId = "local-" + o.id;
    if (!this.collection.getDoc(pageId)) {
      const page = this.collection.createDoc(pageId).getStore();
      page.load(() => {
        page.addBlock("affine:page", { title: new Text(o.text) });
      });
      this.collection.meta.setDocMeta(pageId, { title: o.text });
    }
    this.links.set(pageId, o);
    return this.doc.addBlock(
      "affine:embed-linked-doc",
      {
        pageId,
        lockedBySelf: !!o.locked,
        index,
        title: o.text,
        description: o.target,
        style: "horizontal",
        xywh: new Bound(...o.bounds).serialize(),
      },
      this.surface.id,
    );
  }
  addImage(o: DrawingObject, sourceId: string, index = this.gfx.layer.generateIndex()) {
    return this.doc.addBlock(
      "affine:image",
      {
        sourceId,
        lockedBySelf: !!o.locked,
        rotate: o.rotation ?? 0,
        index,
        width: o.bounds[2],
        height: o.bounds[3],
        size: this.media.get(sourceId)?.length,
        xywh: new Bound(...o.bounds).serialize(),
      },
      this.surface.id,
    );
  }
  async restore(scene: DrawingScene, signal: AbortSignal) {
    const sources = new Map<string, string>();
    for (const a of scene.assets) {
      sources.set(a.digest, await this.register(a));
      signal.throwIfAborted();
    }
    for (const frame of scene.frames) {
      const props = {
        id: frame.id,
        lockedBySelf: !!frame.locked,
        ...(frame.background && { background: frame.background }),
        title: new Text(frame.title),
        xywh: new Bound(...frame.bounds).serialize(),
      };
      this.doc.addBlock("affine:frame", props, this.surface.id);
    }
    let index = "a0";
    const indexed = scene.objects.map((o) => ({
      o,
      index: (index = generateKeyBetweenV2(index, null)),
    }));
    const connection = (binding: DrawingBinding | undefined, position: Point) =>
      binding
        ? { id: this.native(binding.id), ...(binding.position && { position: binding.position }) }
        : { position };
    for (const { o, index: layer } of indexed.toSorted(
      (a, b) => Number(a.o.kind === "connector") - Number(b.o.kind === "connector"),
    )) {
      const common = { index: layer, lockedBySelf: !!o.locked, rotate: o.rotation ?? 0 };
      const xywh = new Bound(...o.bounds).serialize();
      const strokeStyle = o.style === "dashed" ? "dash" : o.style;
      const text = o.text ? new Y.Text(o.text) : undefined;
      let id: string;
      switch (o.kind) {
        case "image": {
          const sourceId = sources.get(o.target);
          if (!sourceId) throw new Error("Missing asset");
          id = this.addImage(o, sourceId, layer);
          break;
        }
        case "card":
          id = this.addCard(o, layer);
          break;
        case "note":
          id = this.doc.addBlock(
            "affine:note",
            {
              xywh,
              ...common,
              background: o.fill,
              ...(o.note && {
                edgeless: {
                  scale: o.note.scale,
                  collapse: o.note.collapsed,
                  collapsedHeight: o.note.height,
                  style: {
                    borderRadius: o.note.radius,
                    borderSize: o.note.border,
                    borderStyle:
                      o.note.style === "dashed"
                        ? StrokeStyle.Dash
                        : o.note.style === "solid"
                          ? StrokeStyle.Solid
                          : StrokeStyle.None,
                    shadowType: o.note.shadow ? "--affine-note-shadow-" + o.note.shadow : "",
                  },
                },
              }),
            },
            this.page,
          );
          restoreNote(this.doc, id, o);
          break;
        case "connector":
          id = this.surface.addElement({
            type: "connector",
            ...common,
            mode: modes.indexOf(o.variant),
            stroke: o.color,
            strokeWidth: o.width,
            strokeStyle,
            frontEndpointStyle: endpoint(o.start),
            rearEndpointStyle: endpoint(o.end),
            rough: !!o.rough,
            source: connection(o.from, o.points[0]),
            target: connection(o.to, o.points[1]),
            ...(text && {
              text,
              labelDisplay: true,
              labelStyle: o.label ? textStyle(o.label) : connectorLabel(),
              ...(o.label?.distance !== undefined && {
                labelOffset: { distance: o.label.distance, anchor: o.label.vertical ?? "center" },
              }),
              labelXYWH: o.label?.bounds ?? [
                o.bounds[0] + o.bounds[2] / 2 - 60,
                o.bounds[1] + o.bounds[3] / 2 - 12,
                120,
                24,
              ],
            }),
          });
          break;
        case "shape":
          id = this.surface.addElement({
            type: "shape",
            ...common,
            xywh,
            shapeType: ["rounded", "rectangle"].includes(o.variant) ? "rect" : o.variant,
            radius: o.variant === "rounded" ? 0.1 : 0,
            fillColor: o.fill,
            color: o.fill === "transparent" ? o.color : "#202329",
            shapeStyle: o.rough ? ShapeStyle.Scribbled : ShapeStyle.General,
            ...(o.label && {
              ...textStyle(o.label),
              textHorizontalAlign: o.label.horizontal ?? "center",
              textVerticalAlign: o.label.vertical ?? "center",
            }),
            filled: o.fill !== "transparent",
            strokeColor: o.color,
            strokeWidth: o.width,
            strokeStyle,
            ...(text && { text }),
          });
          break;
        default:
          id = this.surface.addElement({
            type: "brush",
            ...common,
            color: o.kind === "highlighter" && o.color !== "transparent" ? o.color + "59" : o.color,
            lineWidth: o.width,
            points: brushPoints(o),
          });
      }
      this.associate(id, o.id);
      if (o.kind === "highlighter") this.markers.add(id);
    }
    this.doc.resetHistory();
  }
  get pendingConnector() {
    const id: unknown = Reflect.get(this.doc, "leafdownPendingConnector");
    return typeof id === "string" ? id : undefined;
  }
  async mount(container: HTMLElement, signal: AbortSignal) {
    this.editor.style.visibility = "hidden";
    container.append(this.editor);

    await this.std.host.updateComplete;
    signal.throwIfAborted();
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    signal.throwIfAborted();
  }
  reflowConnections(scene: DrawingScene, item: DrawingObject): DrawingScene {
    const attached = (o: DrawingObject) => o.from?.id === item.id || o.to?.id === item.id;
    if (!scene.objects.some(attached)) return scene;
    // The native watcher normally runs after this controls transaction has already been saved.
    this.restoring = true;
    this.gfx.updateElement(this.native(item.id), { xywh: new Bound(...item.bounds).serialize() });
    const objects = scene.objects.map((o) => {
      if (!attached(o)) return o;
      const model = this.surface.getElementById(this.native(o.id));
      if (!(model instanceof ConnectorElementModel)) throw new Error("Missing connector");
      ConnectorPathGenerator.updatePath(model, null, (id) => this.gfx.getElementById(id) ?? null);
      return {
        ...o,
        ...connectorGeometry(model),
        ...(o.text &&
          model.labelXYWH && {
            label: {
              ...(o.label ?? this.label(model.labelStyle)),
              bounds: positive(model.labelXYWH),
            },
          }),
      };
    });
    return { ...scene, objects };
  }
  read(scene: DrawingScene): DrawingScene {
    const prior = new Map(scene.objects.map((o) => [o.id, o]));
    const objects: DrawingObject[] = [];
    const frames: DrawingFrame[] = [];
    const assets = new Map(scene.assets.map((a) => [a.digest, a]));
    const order = new Map(
      this.gfx.gfxElements
        .toSorted((a, b) => this.gfx.layer.compare(a, b))
        .map((o, i) => [this.id(o.id), i]),
    );
    const base = (
      id: string,
      kind: DrawingObject["kind"],
      model: { rotate: number; isLockedBySelf(): boolean },
    ) => {
      const item = { ...(prior.get(id) ?? newObject(kind, [0, 0], scene)), id };
      delete item.from;
      delete item.to;
      delete item.rotation;
      delete item.locked;
      delete item.rough;
      delete item.label;
      if (model.rotate) item.rotation = model.rotate;
      if (model.isLockedBySelf()) item.locked = true;
      return item;
    };
    const binding = (end: { id?: string; position?: Point }): DrawingBinding | undefined =>
      end.id && this.gfx.getElementById(end.id)
        ? { id: this.id(end.id), ...(end.position && { position: [...end.position] as Point }) }
        : undefined;
    for (const model of this.doc.getAllModels()) {
      const id = this.id(model.id);
      if (model instanceof FrameBlockModel) {
        const old = scene.frames.find((f) => f.id === id);
        frames.push(
          shared(old, {
            id,
            title: model.props.title.toString(),
            ...(model.isLockedBySelf() && { locked: true }),
            ...(this.color(model.props.background) !== "transparent" && {
              background: this.color(model.props.background),
            }),
            bounds: bound(model),
            order: old?.order ?? frames.length,
            scale: old?.scale ?? 1,
          }),
        );
      } else if (model instanceof NoteBlockModel) {
        const { style, scale, collapse, collapsedHeight } = model.props.edgeless;
        objects.push({
          ...base(id, "note", model),
          note: {
            radius: style.borderRadius,
            border: style.borderSize,
            style: style.borderStyle === StrokeStyle.Dash ? "dashed" : style.borderStyle,
            shadow: style.shadowType.replace(/^--affine-note-shadow-/u, ""),
            scale: scale ?? 1,
            ...(collapse !== undefined && { collapsed: collapse }),
            ...(collapsedHeight !== undefined && { height: collapsedHeight }),
          },
          bounds: bound(model),
          fill: this.color(model.props.background),
          ...readNote(model),
        });
      } else if (model instanceof EmbedLinkedDocModel) {
        const card = this.links.get(model.props.pageId);
        if (!card) throw new Error("Unrecognized link");
        objects.push({
          ...base(id, "card", model),
          text: card.text,
          target: card.target,
          bounds: bound(model),
        });
      } else if (model instanceof ImageBlockModel) {
        const asset = model.props.sourceId && this.media.get(model.props.sourceId);
        if (!asset) throw new Error("Unvalidated image");
        assets.set(asset.digest, asset);
        objects.push({ ...base(id, "image", model), bounds: bound(model), target: asset.digest });
      } else if (
        ![
          "affine:page",
          "affine:surface",
          "affine:paragraph",
          "affine:list",
          "affine:code",
        ].includes(model.flavour)
      )
        throw new Error("Unsupported block");
    }
    for (const model of this.surface.elementModels) {
      const id = this.id(model.id);
      const bounds = bound(model);
      if (model instanceof BrushElementModel) {
        const kind = this.markers.has(model.id) ? "highlighter" : "pen";
        objects.push({
          ...base(id, kind, model),
          kind,
          bounds,
          width: model.lineWidth,
          color: this.color(model.color),
          pressures:
            model.points[0]?.[2] === undefined ? undefined : model.points.map((p) => p[2] ?? 0.5),
          points: model.points.map(([x, y]): Point => [x + bounds[0], y + bounds[1]]),
        });
      } else if (model instanceof ShapeElementModel) {
        objects.push({
          ...base(id, "shape", model),
          ...(model.shapeStyle === ShapeStyle.Scribbled && { rough: true }),
          ...(model.text?.length && {
            label: {
              ...this.label({
                fontFamily: FontFamilySchema.parse(model.fontFamily),
                color: model.color,
                fontSize: model.fontSize,
                fontStyle: model.fontStyle,
                fontWeight: model.fontWeight,
                textAlign: model.textAlign,
              }),
              horizontal: model.textHorizontalAlign,
              vertical: model.textVerticalAlign,
            },
          }),
          bounds,
          text: model.text?.toJSON() ?? "",
          color: this.color(model.strokeColor),
          fill: model.filled ? this.color(model.fillColor) : "transparent",
          width: model.strokeWidth,
          style: model.strokeStyle === StrokeStyle.Dash ? "dashed" : model.strokeStyle,
          variant:
            model.shapeType === ShapeType.Rect
              ? model.radius
                ? "rounded"
                : "rectangle"
              : model.shapeType,
        });
      } else if (model instanceof ConnectorElementModel) {
        objects.push({
          ...base(id, "connector", model),
          ...(model.rough && { rough: true }),
          from: binding(model.source),
          to: binding(model.target),
          ...(model.text?.length &&
            model.labelStyle && {
              label: {
                ...this.label(model.labelStyle),
                ...(model.labelXYWH && { bounds: positive(model.labelXYWH) }),
                ...(model.labelOffset && {
                  distance: model.labelOffset.distance,
                  vertical: model.labelOffset.anchor,
                }),
              },
            }),
          ...connectorGeometry(model),
          variant: modes[model.mode],
          text: model.text?.toJSON() ?? "",
          color: this.color(model.stroke),
          width: model.strokeWidth,
          style: model.strokeStyle === StrokeStyle.Dash ? "dashed" : model.strokeStyle,
          start: model.frontEndpointStyle.toLowerCase() as Endpoint,
          end: model.rearEndpointStyle.toLowerCase() as Endpoint,
        });
      } else throw new Error("Unsupported element");
    }
    const rank = (item: DrawingObject) => order.get(item.id) ?? Infinity;
    objects.sort((a, b) => rank(a) - rank(b));
    return {
      ...scene,
      frames,
      objects: objects.map((o) => shared(prior.get(o.id), o)),
      assets: Array.from(assets.values()).filter((a) => objects.some((o) => o.target === a.digest)),
    };
  }
  dispose() {
    if (this.editor.isConnected) this.gfx.tool.setTool(DefaultTool);
    this.editor.remove();
    this.collection.dispose();
  }
}
