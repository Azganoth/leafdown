import { Viewport } from "@blocksuite/block-std/gfx";
import { Bound } from "@blocksuite/global/utils";
import { FocusIcon, MinusIcon, PlusIcon, Redo2Icon, Trash2Icon, Undo2Icon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";

import { Button } from "@/components/ui/button";
import { DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  drawingId,
  fitsDrawing,
  type DrawingScene,
  type Point,
  type Bounds,
} from "@/features/document";
import { useLocalization } from "@/lib/i18n";
import { getDocumentLinkTarget, getPathParts } from "@/lib/path";
import { notifyError } from "@/lib/toast";

import {
  box,
  moveItem,
  putItem,
  removeItem,
  type Item,
  type DrawingHistory,
} from "../utils/drawingGeometry";
import { hit } from "../utils/drawingHit";
import { drawObject, loadAsset } from "../utils/drawingRenderer";
import { newObject, extendObject, importRaster, type Tool } from "../utils/drawingTools";
import type { DrawingDialogProps } from "./drawing-dialog";
import { DrawingTools } from "./drawing-tools";

interface Props extends DrawingDialogProps {
  scene: DrawingScene;
  history: DrawingHistory;
}
interface Gesture {
  start: Point;
  center: Point;
  item?: Item;
  mode: Tool;
  client: Point;
}
const fit = (viewport: Viewport, bounds: Bounds) => {
  const { zoom, centerX, centerY } = viewport.getFitToScreenData(
    new Bound(...bounds),
    [144, 35, 138, 35],
    3,
    0,
  );
  viewport.setViewport(zoom, [centerX, centerY]);
};
const overview = (scene: DrawingScene): Bounds => {
  const items = [...scene.frames, ...scene.objects];
  if (!items.length) return [-400, -200, 800, 400];
  const x = Math.min(...items.map((i) => i.bounds[0]));
  const y = Math.min(...items.map((i) => i.bounds[1]));
  return [
    x,
    y,
    Math.max(...items.map((i) => i.bounds[0] + i.bounds[2])) - x,
    Math.max(...items.map((i) => i.bounds[1] + i.bounds[3])) - y,
  ];
};

export default function DrawingSurface({
  save,
  removeDrawing,
  paths,
  openCard,
  documentPath,
  scene,
  request,
  history,
  change,
  close,
}: Props) {
  const { t } = useLocalization();
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const viewport = useRef<Viewport | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const [initial] = useState(
    () => scene.frames.find((f) => f.id === request.reference?.id)?.bounds ?? overview(scene),
  );
  const [preview, setPreview] = useState<DrawingScene>();
  const visible = preview ?? scene;
  const [camera, setCamera] = useState({ zoom: 1, x: 0, y: 0 });
  const [tool, setTool] = useState<Gesture["mode"]>("select");
  const [ratio, setRatio] = useState(0);
  const [style, setStyle] = useState(() => newObject("pen", [0, 0], scene));
  const [selected, setSelected] = useState(request.reference?.id);
  const items = [...visible.frames, ...visible.objects];
  const selection = items.find((item) => item.id === selected);
  const frame = selection && !("kind" in selection) ? selection : null;
  const latest = useRef(scene);
  useLayoutEffect(() => {
    latest.current = scene;
  }, [scene]);
  const [images, setImages] = useState(new Map<string, HTMLImageElement>());
  useLayoutEffect(() => {
    const element = canvas;
    if (!element) return;
    const vp = new Viewport();
    viewport.current = vp;
    const sync = () => setCamera({ zoom: vp.zoom, x: vp.viewportX, y: vp.viewportY });
    vp.viewportUpdated.on(sync);
    vp.sizeUpdated.on(sync);
    vp.setViewportElement(element);
    fit(vp, initial);
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const [x, y] = vp.toModelCoordFromClientCoord([event.clientX, event.clientY]);
      if (event.ctrlKey || event.metaKey)
        vp.setZoom(vp.zoom * Math.exp(-event.deltaY / 300), { x, y });
      else vp.applyDeltaCenter(event.deltaX / vp.zoom, event.deltaY / vp.zoom);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", wheel);
      vp.dispose();
      viewport.current = null;
    };
  }, [initial, canvas]);
  useLayoutEffect(() => {
    let live = true;
    void Promise.all(
      scene.assets.map(
        async (asset) => [asset.digest, await loadAsset(scene.assets, asset.digest)] as const,
      ),
    )
      .then((entries) => {
        if (live) setImages(new Map(entries));
      })
      .catch(() => {
        if (live) notifyError(t("drawing.unavailable"));
      });
    return () => {
      live = false;
    };
  }, [scene.assets, t]);
  useLayoutEffect(() => {
    const el = canvas;
    if (!el) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const scale = Math.min(
      devicePixelRatio,
      Math.sqrt(4000000 / Math.max(1, el.clientWidth * el.clientHeight)),
    );
    el.setAttribute("width", String(Math.floor(el.clientWidth * scale)));
    el.setAttribute("height", String(Math.floor(el.clientHeight * scale)));
    const { zoom, x, y } = camera;
    ctx.scale(scale * zoom, scale * zoom);
    ctx.translate(-x, -y);
    for (const o of visible.objects) drawObject(ctx, o, images.get(o.target));
    for (const f of visible.frames) {
      const [a, b, w, h] = f.bounds;
      ctx.strokeStyle = f.id === selected ? "#38bdf8" : "#ffffff55";
      ctx.lineWidth = (f.id === selected ? 2 : 1) / zoom;
      ctx.strokeRect(a, b, w, h);
      ctx.font = 12 / zoom + "px sans-serif";
      ctx.fillStyle = "#f4f4f5";
      ctx.fillRect(a, b - 25 / zoom, ctx.measureText(f.title).width + 14 / zoom, 20 / zoom);
      ctx.fillStyle = "#16181b";
      ctx.fillText(f.title, a + 7 / zoom, b - 11 / zoom);
    }
    if (selection) {
      ctx.lineWidth = 1.5 / zoom;
      ctx.strokeStyle = "#38bdf8";
      ctx.strokeRect(...selection.bounds);
    }
  }, [visible, selection, selected, camera, images, canvas]);
  const commit = (next: DrawingScene) => {
    if (next === scene) return;
    if (!fitsDrawing(next)) {
      notifyError(t("drawing.limit"));
      return;
    }
    history.record(scene);
    change(next);
  };
  const step = (forward: boolean) => {
    const next = history.step(scene, forward);
    if (next) {
      change(next);
      setSelected(undefined);
    }
  };
  const remove = (item: Item) => {
    const next = removeItem(scene, item.id, request.linked());
    if (next === scene) {
      notifyError(t("drawing.linked"));
      return;
    }
    commit(next);
    setSelected(undefined);
  };
  const active = selection && "kind" in selection ? selection : undefined;
  const choose = (mode: Tool) => {
    setTool(mode);
    setSelected(undefined);
    if (mode !== "select" && mode !== "hand" && mode !== "eraser" && mode !== "frame")
      setStyle(newObject(mode, [0, 0], scene));
  };
  const center = (): Point => [viewport.current!.centerX - 120, viewport.current!.centerY - 60];
  const card = (path: string) => {
    const target = getDocumentLinkTarget(documentPath, path);
    if (target.startsWith("/") || target.includes(":") || !target) {
      notifyError(t("drawing.relative"));
      return;
    }
    const item = { ...newObject("card", center(), scene), text: getPathParts(path).name, target };
    commit(putItem(scene, item));
    setSelected(item.id);
    setTool("select");
  };
  const image = async (file: File) => {
    const vp = viewport.current;
    try {
      const asset = await importRaster(file);
      if (!vp || vp !== viewport.current) return;
      const assets = scene.assets.some((a) => a.digest === asset.digest)
        ? scene.assets
        : [...scene.assets, asset];
      const img = await loadAsset(assets, asset.digest);
      if (vp !== viewport.current || latest.current !== scene) {
        notifyError(t("drawing.location"));
        return;
      }
      const w = Math.min(520, img.naturalWidth),
        h = (w * img.naturalHeight) / img.naturalWidth;
      const item = newObject("image", [vp.centerX - w / 2, vp.centerY - h / 2], scene);
      item.bounds[2] = w;
      item.bounds[3] = h;
      item.target = asset.digest;
      commit(putItem({ ...scene, assets }, item));
      setTool("select");
      setSelected(item.id);
    } catch {
      notifyError(t("drawing.invalidImage"));
    }
  };
  const point = (e: PointerEvent) =>
    viewport.current!.toModelCoordFromClientCoord([e.clientX, e.clientY]);
  const makeItem = (mode: Tool, p: Point, vp: Viewport) => {
    let item: Item | undefined;
    if (
      mode === "pen" ||
      mode === "highlighter" ||
      mode === "connector" ||
      mode === "shape" ||
      mode === "note"
    ) {
      const base = newObject(mode, p, scene);
      item = {
        ...style,
        id: base.id,
        kind: mode,
        points: base.points,
        bounds: mode === "pen" || mode === "highlighter" ? [...p, 1, 1] : base.bounds,
      };
    }
    if (mode === "select") item = hit(scene, p, 6 / vp.zoom);
    if (mode === "frame")
      item = {
        id: drawingId(scene),
        title: t("drawing.name", { number: scene.frames.length + 1 }),
        bounds: [...p, 400, ratio ? 400 / ratio : 300],
        order: scene.frames.length,
        scale: 1,
      };
    return item;
  };
  const start = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button > 1 || gesture.current) return;
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    const vp = viewport.current!;
    const p = point(e);
    const mode = e.button === 1 ? "hand" : tool;
    if (mode === "eraser") {
      const target = hit(scene, p, 5 / vp.zoom);
      if (target && "kind" in target) remove(target);
      return;
    }
    if (mode === "card" || mode === "image") return;
    const item = makeItem(mode, p, vp);
    if (mode !== "hand") setSelected(item?.id);
    gesture.current = {
      start: p,
      item,
      mode,
      center: [vp.centerX, vp.centerY],
      client: [e.clientX, e.clientY],
    };
  };
  const move = (e: PointerEvent<HTMLCanvasElement>, finish = false) => {
    const g = gesture.current;
    if (!g) return;
    const vp = viewport.current!;
    const end = point(e);
    const dx = end[0] - g.start[0],
      dy = end[1] - g.start[1];
    if (g.mode === "hand") {
      vp.setCenter(
        g.center[0] - (e.clientX - g.client[0]) / vp.zoom,
        g.center[1] - (e.clientY - g.client[1]) / vp.zoom,
      );
    } else if (g.item && (g.mode !== "select" || dx || dy)) {
      let next: Item;
      if (g.mode === "frame") {
        const bounds = Math.hypot(dx, dy) < 3 ? g.item.bounds : box(g.start, end);
        if (ratio) bounds[3] = bounds[2] / ratio;
        next = { ...g.item, bounds };
      } else if (g.mode !== "select" && "kind" in g.item) {
        next = extendObject(g.item, g.start, end);
        if (next.points.length > 100000) {
          cancel();
          notifyError(t("drawing.limit"));
          return;
        }
        if (g.mode === "pen" || g.mode === "highlighter") g.item = next;
      } else next = moveItem(g.item, dx, dy);
      const draft = putItem(scene, next);
      if (finish) {
        commit(draft);
        if (g.mode === "pen" || g.mode === "highlighter") setSelected(undefined);
        else setTool("select");
      } else setPreview(draft);
    }
    if (finish) {
      gesture.current = null;
      setPreview(undefined);
    }
  };
  const cancel = () => {
    gesture.current = null;
    setPreview(undefined);
  };
  const focus = (item?: Item) => {
    if (viewport.current) fit(viewport.current, item?.bounds ?? overview(scene));
  };
  return (
    <DialogContent
      showCloseButton={false}
      className="drawing-surface h-[calc(100dvh-3rem)] w-[calc(100vw-2rem)] max-w-none overflow-hidden p-0 sm:max-w-none"
      onKeyDown={(event) => {
        const target = event.target;
        if (save && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          event.stopPropagation();
          canvas?.focus();
          save(event.shiftKey);
          return;
        }
        if (
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target instanceof HTMLSelectElement
        ) {
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            canvas?.focus();
          }
          return;
        }
        const key = event.key.toLowerCase();
        if (key === "escape" && gesture.current) cancel();
        else if (key === "escape" && tool !== "select") choose("select");
        else if ((event.ctrlKey || event.metaKey) && (key === "z" || key === "y"))
          step(event.shiftKey || key === "y");
        else if (selection && (key === "delete" || key === "backspace")) remove(selection);
        else if (target === canvas && key === "enter" && viewport.current && tool !== "select") {
          const item = makeItem(tool, center(), viewport.current);
          if (item) {
            commit(putItem(scene, item));
            setSelected(item.id);
            setTool("select");
          }
        } else if (target === canvas && key.startsWith("arrow") && !selection && viewport.current) {
          const vp = viewport.current;
          const delta = (event.shiftKey ? 200 : 40) / vp.zoom;
          vp.applyDeltaCenter(
            key === "arrowright" ? delta : key === "arrowleft" ? -delta : 0,
            key === "arrowdown" ? delta : key === "arrowup" ? -delta : 0,
          );
        } else if (selection && key.startsWith("arrow")) {
          const d = event.shiftKey ? 10 : 1;
          commit(
            putItem(
              scene,
              moveItem(
                selection,
                key === "arrowright" ? d : key === "arrowleft" ? -d : 0,
                key === "arrowdown" ? d : key === "arrowup" ? -d : 0,
              ),
            ),
          );
        } else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <DialogTitle className="sr-only">{t("command.view.drawing")}</DialogTitle>
      <canvas
        ref={setCanvas}
        aria-label={t("command.view.drawing")}
        aria-description={t("drawing.keys")}
        tabIndex={0}
        className="absolute inset-0 size-full touch-none outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-inset"
        style={{
          backgroundPosition: `${-camera.x * camera.zoom}px ${-camera.y * camera.zoom}px`,
          cursor: tool === "select" ? "default" : tool === "hand" ? "grab" : "crosshair",
        }}
        onPointerDown={start}
        onPointerMove={(e) => move(e)}
        onPointerUp={(e) => move(e, true)}
        onPointerCancel={cancel}
      />
      <div className="drawing-bar absolute top-3 left-3">
        <select
          aria-label={t("drawing.focus")}
          value={selection?.id ?? ""}
          onChange={(e) => {
            setSelected(e.target.value);
            focus(items.find((i) => i.id === e.target.value));
          }}
        >
          <option value="">{t("drawing.all")}</option>
          {items.map((item, index) => (
            <option key={item.id} value={item.id}>
              {"title" in item
                ? item.title
                : item.text || t("drawing.object", { number: index + 1 })}
            </option>
          ))}
        </select>
        <button title={t("drawing.focus")} onClick={() => focus(selection)}>
          <FocusIcon />
        </button>
        <button
          title={t("drawing.undo")}
          disabled={!history.canStep(false)}
          onClick={() => step(false)}
        >
          <Undo2Icon />
        </button>
        <button
          title={t("drawing.redo")}
          disabled={!history.canStep(true)}
          onClick={() => step(true)}
        >
          <Redo2Icon />
        </button>
      </div>
      {removeDrawing &&
        (scene.frames.length + scene.objects.length > 0 || !!scene.owner) &&
        !request.linked().size && (
          <button
            className="absolute top-5 right-24 text-xs text-white/80 hover:text-white"
            onClick={() => {
              close();
              removeDrawing();
            }}
          >
            {t("drawing.remove")}
          </button>
        )}
      <Button className="absolute top-3 right-3" onClick={close}>
        {t("drawing.done")}
      </Button>
      {selection && (
        <div className="drawing-bar absolute top-17 left-1/2 -translate-x-1/2">
          {active && ["note", "connector", "shape"].includes(active.kind) && (
            <textarea
              key={active.id + active.text}
              aria-label={t("drawing.text")}
              placeholder={t(active.kind === "note" ? "drawing.noteHint" : "drawing.text")}
              className="min-w-64 resize-y rounded bg-black/30 p-2"
              rows={active.kind === "note" ? 5 : 1}
              defaultValue={active.text}
              onBlur={(e) => {
                if (e.target.value !== active.text)
                  commit(putItem(scene, { ...active, text: e.target.value }));
              }}
            />
          )}
          {frame && (
            <>
              <input
                key={frame.id + frame.title}
                aria-label={t("drawing.title")}
                defaultValue={frame.title}
                onBlur={(e) => {
                  if (e.target.value !== frame.title)
                    commit(putItem(scene, { ...frame, title: e.target.value }));
                }}
              />
              {frame.bounds.map((value, index) => (
                <input
                  key={frame.id + "-" + index + "-" + value}
                  type="number"
                  aria-label={t(
                    (["drawing.x", "drawing.y", "drawing.width", "drawing.height"] as const)[index],
                  )}
                  defaultValue={value}
                  onBlur={(e) => {
                    const bounds: Bounds = [...frame.bounds];
                    bounds[index] = Number(e.target.value);
                    if (value !== bounds[index]) commit(putItem(scene, { ...frame, bounds }));
                  }}
                />
              ))}
              <button
                onClick={() => {
                  if (!request.insert(frame)) notifyError(t("drawing.location"));
                }}
              >
                {t("drawing.link")}
              </button>
            </>
          )}
          <button title={t("drawing.delete")} onClick={() => remove(selection)}>
            <Trash2Icon />
          </button>
        </div>
      )}
      <div className="drawing-bar absolute bottom-3 left-3">
        <button
          title={t("drawing.out")}
          onClick={() => viewport.current?.setZoom(camera.zoom / 1.25)}
        >
          <MinusIcon />
        </button>
        {Math.round(camera.zoom * 100)}%
        <button
          title={t("drawing.in")}
          onClick={() => viewport.current?.setZoom(camera.zoom * 1.25)}
        >
          <PlusIcon />
        </button>
      </div>
      <DrawingTools
        tool={tool}
        choose={choose}
        style={style}
        active={active}
        update={(item) => (active ? commit(putItem(scene, item)) : setStyle(item))}
        ratio={ratio}
        setRatio={setRatio}
        paths={paths}
        link={card}
        open={() => {
          if (active) {
            close();
            openCard(active.target);
          }
        }}
        image={(file) => void image(file)}
      />
      <span aria-live="polite" className="sr-only">
        {frame?.title} {t(`drawing.${tool}`)}
      </span>
    </DialogContent>
  );
}
