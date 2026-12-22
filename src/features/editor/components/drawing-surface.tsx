import { Viewport } from "@blocksuite/block-std/gfx";
import { Bound } from "@blocksuite/global/utils";
import {
  FocusIcon,
  FrameIcon,
  HandIcon,
  MinusIcon,
  MousePointer2Icon,
  PlusIcon,
  Redo2Icon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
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
import { notifyError } from "@/lib/toast";

import {
  box,
  moveItem,
  putItem,
  removeItem,
  hit,
  type Item,
  type DrawingHistory,
} from "../utils/drawingGeometry";
import { drawObject, loadAsset } from "../utils/drawingRenderer";
import type { DrawingDialogProps } from "./drawing-dialog";

interface Props extends DrawingDialogProps {
  scene: DrawingScene;
  history: DrawingHistory;
}
interface Gesture {
  start: Point;
  center: Point;
  item?: Item;
  mode: "hand" | "select" | "frame";
  client: Point;
}
const fit = (viewport: Viewport, bounds: Bounds) => {
  const { zoom, centerX, centerY } = viewport.getFitToScreenData(
    new Bound(...bounds),
    [75, 35, 138, 35],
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

export default function DrawingSurface({ scene, request, history, change, close }: Props) {
  const { t } = useLocalization();
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewport = useRef<Viewport | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const [initial] = useState(
    () => scene.frames.find((f) => f.id === request.reference?.id)?.bounds ?? overview(scene),
  );
  const [preview, setPreview] = useState<DrawingScene>();
  const visible = preview ?? scene;
  const [camera, setCamera] = useState({ zoom: 1, x: 0, y: 0 });
  const [tool, setTool] = useState<Gesture["mode"]>("select");
  const [selected, setSelected] = useState(request.reference?.id);
  const items = [...visible.frames, ...visible.objects];
  const selection = items.find((item) => item.id === selected);
  const frame = selection && !("kind" in selection) ? selection : null;
  const [images, setImages] = useState(new Map<string, HTMLImageElement>());
  useLayoutEffect(() => {
    const element = canvas.current!;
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
  }, [initial]);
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
    const el = canvas.current!;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const scale = Math.min(
      devicePixelRatio,
      Math.sqrt(4000000 / Math.max(1, el.clientWidth * el.clientHeight)),
    );
    el.width = Math.floor(el.clientWidth * scale);
    el.height = Math.floor(el.clientHeight * scale);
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
  }, [visible, selection, selected, camera, images]);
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
  const point = (e: PointerEvent) =>
    viewport.current!.toModelCoordFromClientCoord([e.clientX, e.clientY]);
  const start = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button > 1 || gesture.current) return;
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    const vp = viewport.current!;
    const p = point(e);
    const mode = e.button === 1 ? "hand" : tool;
    let item: Item | undefined;
    if (mode === "select") item = hit(scene, p, 6 / vp.zoom);
    if (mode === "frame")
      item = {
        id: drawingId(scene),
        title: t("drawing.name", { number: scene.frames.length + 1 }),
        bounds: [...p, 400, 300],
        order: scene.frames.length,
        scale: 1,
      };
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
    } else if (g.item && (g.mode === "frame" || dx || dy)) {
      const next =
        g.mode === "frame"
          ? { ...g.item, bounds: Math.hypot(dx, dy) < 3 ? g.item.bounds : box(g.start, end) }
          : moveItem(g.item, dx, dy);
      const draft = putItem(scene, next);
      if (finish) {
        commit(draft);
        setTool("select");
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
        if (
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target instanceof HTMLSelectElement
        )
          return;
        const key = event.key.toLowerCase();
        if (key === "escape" && gesture.current) cancel();
        else if ((event.ctrlKey || event.metaKey) && (key === "z" || key === "y"))
          step(event.shiftKey || key === "y");
        else if (selection && (key === "delete" || key === "backspace")) remove(selection);
        else if (selection && key.startsWith("arrow")) {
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
        ref={canvas}
        aria-label={t("command.view.drawing")}
        tabIndex={0}
        className="absolute inset-0 size-full touch-none outline-none"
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
      <Button className="absolute top-3 right-3" onClick={close}>
        {t("drawing.done")}
      </Button>
      {selection && (
        <div className="drawing-bar absolute top-17 left-1/2 -translate-x-1/2">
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
      <div className="drawing-bar absolute bottom-3 left-1/2 -translate-x-1/2">
        {(
          [
            ["select", MousePointer2Icon],
            ["hand", HandIcon],
            ["frame", FrameIcon],
          ] as const
        ).map(([mode, Icon]) => (
          <button
            key={mode}
            title={t(`drawing.${mode}`)}
            aria-pressed={mode === tool}
            onClick={() => setTool(mode)}
          >
            <Icon />
          </button>
        ))}
      </div>
      <span aria-live="polite" className="sr-only">
        {frame?.title} {t(`drawing.${tool}`)}
      </span>
    </DialogContent>
  );
}
