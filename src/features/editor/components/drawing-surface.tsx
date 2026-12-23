import { BrushElementModel } from "@blocksuite/affine-model";
import { Bound } from "@blocksuite/global/utils";
import {
  FocusIcon,
  Redo2Icon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
  PanelsTopLeftIcon,
  ExternalLinkIcon,
} from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { DialogContent, DialogTitle } from "@/components/ui/dialog";
import { drawingId, fitsDrawing, type DrawingScene, type Bounds } from "@/features/document";
import { useLocalization } from "@/lib/i18n";
import { getDocumentLinkTarget, getPathParts } from "@/lib/path";
import { notifyError } from "@/lib/toast";

import {
  captureSelection,
  pasteSelection,
  writeSelection,
  type DrawingClip,
} from "../utils/drawingClipboard";
import {
  onlyNoteHeightChanged,
  putItem,
  removedLinkedFrame,
  type Item,
} from "../utils/drawingGeometry";
import { loadAsset } from "../utils/drawingRenderer";
import { newObject, importRaster, validateMediaScene } from "../utils/drawingTools";
import type { Tool } from "../utils/drawingTools";
import { EdgelessScene } from "../utils/edgelessScene";
import type { DrawingDialogProps } from "./drawing-dialog";
import { DrawingControls, DrawingLinks } from "./drawing-tools";

interface Props extends DrawingDialogProps {
  scene: DrawingScene;
}
type Panel = "links" | "objects" | null;
const focus = (runtime: EdgelessScene, bounds?: Bounds) => {
  const { viewport, elementsBound, gfxElements } = runtime.gfx;
  if (!bounds && !gfxElements.length) {
    viewport.setViewport(1, [0, 0]);
    return;
  }
  viewport.setViewportByBound(
    bounds ? new Bound(...bounds) : elementsBound,
    [74, 20, 94, 20],
    false,
  );
};
const same = (a: DrawingScene, b: DrawingScene) =>
  a.objects.length === b.objects.length &&
  a.frames.length === b.frames.length &&
  a.objects.every((o, i) => o === b.objects[i]) &&
  a.frames.every((o, i) => o === b.frames[i]);

export default function DrawingSurface(props: Props) {
  const { scene, request, save, close, history, documentPath, openCard, paths, removeDrawing } =
    props;
  const { t } = useLocalization();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const runtime = useRef<EdgelessScene | null>(null);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const [generation, setGeneration] = useState(0);
  const [tool, setTool] = useState("");
  const pendingSelection = useRef<string[]>([]);
  const nativeStep = useRef<"undo" | "redo" | null>(null);
  const paste = async (clip: DrawingClip) => {
    const session = runtime.current;
    const result = pasteSelection(scene, clip);
    if (!session || !result) return;
    if (!fitsDrawing(result.scene)) return notifyError(t("drawing.limit"));
    if (clip.assets.length) {
      try {
        await validateMediaScene(result.scene);
      } catch {
        return notifyError(t("drawing.limit"));
      }
    }
    if (runtime.current !== session || latest.current.scene !== scene) return;
    history.record(scene);
    pendingSelection.current = result.ids;
    props.change(result.scene);
    setGeneration((n) => n + 1);
  };
  const copy = (cut: boolean, duplicate = false) => {
    const session = runtime.current;
    if (!session) return;
    const { selection } = session.gfx;
    const nativeIds = [...selection.selectedIds];
    const ids = nativeIds.map((id) => session.id(id));
    const clip = captureSelection(scene, ids);
    if (!clip) return;
    if (duplicate) {
      void paste(clip);
      return;
    }
    if (cut && clip.frames.some((f) => request.linked().has(f.id)))
      return notifyError(t("drawing.linked"));
    if (cut && [...clip.frames, ...clip.objects].some((item) => item.locked)) return;
    const unchanged = () =>
      session === runtime.current &&
      latest.current.scene === scene &&
      !selection.editing &&
      selection.selectedIds.length === nativeIds.length &&
      selection.selectedIds.every((id, i) => id === nativeIds[i]);
    void writeSelection(clip, cut, unchanged, () => {
      session.doc.transact(() => {
        for (const id of nativeIds) session.gfx.deleteElement(id);
      });
      selection.clear();
    })
      .then(() => {
        history.remember(clip);
      })
      .catch(() => notifyError(t("drawing.copyFailed")));
  };
  const copyRef = useRef(copy);
  useLayoutEffect(() => {
    copyRef.current = copy;
  });

  const [selected, select] = useState("");
  const [panel, setPanel] = useState<Panel>(null);
  const [status, setStatus] = useState<"ready" | "loading" | "failed">("loading");
  const [linked, setLinked] = useState(() => request.linked().size);
  const camera = useRef<{ zoom: number; center: [number, number] } | null>(null);
  const step = (forward: boolean) => {
    const session = runtime.current;
    if (session?.gfx.selection.editing) {
      const { doc } = session;
      if (forward ? !doc.canRedo : !doc.canUndo) return;
      nativeStep.current = forward ? "redo" : "undo";
      if (forward) doc.redo();
      else doc.undo();
      queueMicrotask(() => {
        nativeStep.current = null;
      });
      return;
    }
    const next = history.step(scene, forward);
    if (!next) return;
    props.change({ ...next, owner: scene.owner });
    setGeneration((n) => n + 1);
  };
  const link = useCallback(
    (id: string) => {
      const frame = latest.current.scene.frames.find((f) => f.id === id);
      if (!frame || !request.insert(frame)) notifyError(t("drawing.location"));
      else setLinked(request.linked().size);
    },
    [request, t],
  );
  useLayoutEffect(() => {
    if (!host) return;
    const controller = new AbortController();
    const { signal } = controller;
    const session = new EdgelessScene();
    let current = latest.current.scene;
    let queued = false;
    let gesture = false;
    let changed = false;
    let restoring = false;
    let lastText = 0;
    const cleanup: (() => void)[] = [];
    const sync = () => {
      queued = false;
      if (signal.aborted || gesture || restoring || !changed) return;
      changed = false;
      try {
        const next = session.read(current);
        if (same(current, next)) return;
        const blocked = removedLinkedFrame(current, next, request.linked());
        if (blocked || !fitsDrawing(next)) {
          notifyError(t(blocked ? "drawing.linked" : "drawing.limit"));
          restoring = true;
          setGeneration((n) => n + 1);
          return;
        }
        const typing = session.gfx.selection.editing;
        const now = Date.now();
        if (!onlyNoteHeightChanged(current, next)) {
          if (nativeStep.current) history.step(current, nativeStep.current === "redo");
          else if (!typing || now - lastText > 500 || !lastText) history.record(current);
          lastText = typing && !nativeStep.current ? now : 0;
        }
        current = next;
        latest.current.change(next);
      } catch (error) {
        console.error(error);
        restoring = true;
        notifyError(t("drawing.unsupported"));
        setGeneration((n) => n + 1);
      }
    };
    const schedule = () => {
      if (queued || restoring) return;
      queued = true;
      queueMicrotask(sync);
    };
    const finish = () => {
      if (gesture) {
        gesture = false;
        schedule();
      }
    };
    const onChange = () => {
      changed = true;
      schedule();
    };
    const start = async () => {
      await session.restore(current, signal);
      signal.throwIfAborted();
      await session.mount(host, signal);
      signal.throwIfAborted();
      runtime.current = session;
      const { gfx, doc } = session;
      const { viewport, selection } = gfx;
      if (camera.current) viewport.setViewport(camera.current.zoom, camera.current.center, false);
      else focus(session, current.frames.find((f) => f.id === request.reference?.id)?.bounds);
      const pending = pendingSelection.current;
      pendingSelection.current = [];
      if (pending.length) selection.set({ elements: pending.map((id) => session.native(id)) });
      select(pending[0] ?? "");
      setStatus("ready");
      let editing = false;
      const selectionChange = selection.slots.updated.on(() => {
        if (editing !== selection.editing) {
          editing = selection.editing;
          doc.captureSync();
          lastText = 0;
        }
        select(session.id(selection.selectedIds[0] ?? ""));
      });
      const unwatch = gfx.tool.currentToolName$.subscribe((value) => setTool(value));
      const added = session.surface.elementAdded.on(({ id }) => {
        session.initializeConnector(id);
        const model = session.surface.getElementById(id);
        if (
          model instanceof BrushElementModel &&
          session.marker &&
          gfx.tool.currentToolName$.value === "brush"
        ) {
          session.markers.add(id);
          session.applyMarker(id);
        }
      });
      const updated = session.surface.elementUpdated.on(({ id, props: changes }) => {
        if ("color" in changes) session.applyMarker(id);
      });
      host.addEventListener(
        "leafdown-marker",
        (event) => {
          session.marker = (event as CustomEvent<boolean>).detail;
        },
        { signal },
      );
      host.addEventListener("leafdown-copy", () => copyRef.current(false), { signal });
      host.addEventListener("leafdown-duplicate", () => copyRef.current(false, true), { signal });
      doc.spaceDoc.on("update", onChange);
      cleanup.push(() => {
        doc.spaceDoc.off("update", onChange);
        unwatch();
        selectionChange.dispose();
        added.dispose();
        updated.dispose();
      });
      host.addEventListener(
        "pointerdown",
        () => {
          gesture = true;
        },
        { capture: true, signal },
      );
      window.addEventListener("pointerup", finish, { signal });
      window.addEventListener("pointercancel", finish, { signal });
      window.addEventListener("blur", finish, { signal });
      host.addEventListener("leafdown-link", () => setPanel("links"), { signal });
      host.addEventListener("leafdown-media", () => picker.current?.click(), { signal });
      host.addEventListener(
        "leafdown-insert",
        (event) => link((event as CustomEvent<string>).detail),
        { signal },
      );
      const observer = new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes)
            if (
              node instanceof HTMLElement &&
              node.matches("edgeless-connector-label-editor,edgeless-shape-text-editor")
            )
              node.contentEditable = "false";
      });
      observer.observe(host, { childList: true, subtree: true });
      cleanup.push(() => observer.disconnect());
    };
    void start().catch((error) => {
      if (!signal.aborted) {
        console.error(error);
        setStatus("failed");
      }
    });
    return () => {
      if (runtime.current === session) {
        const vp = session.gfx.viewport;
        camera.current = { zoom: vp.zoom, center: [vp.centerX, vp.centerY] };
        runtime.current = null;
      }
      controller.abort();
      for (const dispose of cleanup) dispose();
      session.dispose();
    };
  }, [host, request, history, generation, link, t]);
  const card = (path: string) => {
    const target = getDocumentLinkTarget(documentPath, path);
    if (!target || target.startsWith("/") || target.includes(":") || target.includes("\\")) {
      notifyError(t("drawing.relative"));
      return;
    }
    const session = runtime.current;
    if (!session) return;
    const { centerX, centerY } = session.gfx.viewport;
    const item = {
      ...newObject("card", [centerX - 160, centerY - 45], scene),
      text: getPathParts(path).name,
      target,
    };
    item.bounds[2] = 320;
    const id = session.addCard(item);
    session.associate(id, item.id);
    session.gfx.selection.set({ elements: [id] });
    setPanel(null);
  };
  const image = async (file: File) => {
    const session = runtime.current;
    if (!session) return;
    try {
      const asset = await importRaster(file);
      const assets = scene.assets.some((a) => a.digest === asset.digest)
        ? scene.assets
        : [...scene.assets, asset];
      const bitmap = await loadAsset(assets, asset.digest);
      const w = Math.min(520, bitmap.naturalWidth),
        h = (w * bitmap.naturalHeight) / bitmap.naturalWidth;
      if (runtime.current !== session) return;
      const vp = session.gfx.viewport;
      const item = newObject("image", [vp.centerX - w / 2, vp.centerY - h / 2], scene);
      item.bounds[2] = w;
      item.bounds[3] = h;
      item.target = asset.digest;
      const candidate = { ...scene, assets, objects: [...scene.objects, item] };
      if (!fitsDrawing(candidate)) throw new Error("Drawing too large");
      await validateMediaScene(candidate);
      const source = await session.register(asset);
      if (runtime.current !== session || latest.current.scene !== scene) return;
      const id = session.addImage(item, source);
      session.associate(id, item.id);
      session.gfx.selection.set({ elements: [id] });
    } catch {
      notifyError(t("drawing.invalidImage"));
    }
  };
  const items = [...scene.frames, ...scene.objects];
  const active = items.find((item) => item.id === selected);
  const navigate = (id: string) => {
    const session = runtime.current;
    if (!session) return;
    session.gfx.tool.setTool("default");
    session.gfx.selection.set({ elements: id ? [session.native(id)] : [] });
    focus(session, items.find((item) => item.id === id)?.bounds);
  };
  const apply = (item: Item) => {
    const next = putItem(scene, item);
    if (!fitsDrawing(next)) return notifyError(t("drawing.limit"));
    history.record(scene);
    pendingSelection.current = [item.id];
    props.change(next);
    setGeneration((n) => n + 1);
  };
  const choose = (choice: Tool) => {
    const session = runtime.current;
    if (!session) return;
    const { viewport, tool: tools } = session.gfx;
    const { centerX: x, centerY: y } = viewport;
    switch (choice) {
      case "image":
        picker.current?.click();
        return;
      case "card":
        setPanel("links");
        return;
      case "select":
        tools.setTool("default");
        return;
      case "hand":
        tools.setTool("pan", { panning: false });
        return;
      case "eraser":
        tools.setTool("eraser");
        return;
      case "frame":
        apply({
          id: drawingId(scene),
          bounds: [x - 400, y - 200, 800, 400],
          title: t("drawing.name", { number: scene.frames.length + 1 }),
          order: scene.frames.length,
          scale: 1,
        });
        return;
      default: {
        const item = newObject(choice, [x - 90, y - 50], scene);
        if (choice === "pen" || choice === "highlighter") item.points.push([x + 90, y + 50]);
        apply(item);
      }
    }
  };
  return (
    <DialogContent
      showCloseButton={false}
      className="drawing-surface block h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-none overflow-hidden p-0 sm:max-w-none"
      tabIndex={-1}
      onPointerDownCapture={(event) => {
        if (!host?.contains(event.target as Node))
          runtime.current?.editor.std.selection.clear(["text"]);
      }}
      onKeyDownCapture={(event) => {
        const shortcut = event.ctrlKey || event.metaKey;
        const key = event.key.toLowerCase();
        const session = runtime.current;
        const form = event.nativeEvent
          .composedPath()
          .some(
            (el) =>
              el instanceof HTMLInputElement ||
              el instanceof HTMLTextAreaElement ||
              el instanceof HTMLSelectElement,
          );
        if (key === "escape") {
          if (panel) {
            setPanel(null);
            event.currentTarget.focus();
            event.stopPropagation();
            event.preventDefault();
          } else if (
            session &&
            (session.gfx.selection.editing ||
              session.gfx.tool.dragging$.value ||
              !session.gfx.selection.empty ||
              session.gfx.tool.currentToolName$.value !== "default")
          ) {
            event.preventDefault();
            event.stopPropagation();
            session.editor.std.selection.clear(["text"]);
            session.gfx.tool.setTool("default");
            requestAnimationFrame(() => {
              if (runtime.current !== session) return;
              session.gfx.selection.clear();
              session.editor.std.host.focus();
            });
          } else close();
          return;
        }
        if (form && key !== "s") {
          if (shortcut && ["y", "z"].includes(key)) event.stopPropagation();
          return;
        }
        if (
          !panel &&
          !session?.gfx.selection.editing &&
          !event.altKey &&
          !event.nativeEvent.isComposing &&
          ((!shortcut && ["t", "@"].includes(key)) || (shortcut && key === "g"))
        ) {
          event.preventDefault();
          event.stopPropagation();
          if (key === "@") setPanel("links");
          return;
        }
        if (shortcut && ["s", "z", "y"].includes(key)) {
          event.preventDefault();
          event.stopPropagation();
          if (key === "s") save?.(event.shiftKey);
          else step(key === "y" || event.shiftKey);
        }
      }}
    >
      <DialogTitle className="sr-only">{t("command.view.drawing")}</DialogTitle>
      <div
        ref={setHost}
        className="absolute inset-y-0 right-12 left-0 overflow-hidden rounded-xl"
        data-theme="dark"
        onDropCapture={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const file = e.dataTransfer.files[0];
          if (file) void image(file);
        }}
        onCopyCapture={(e) => {
          if (runtime.current?.gfx.selection.editing) return;
          e.stopPropagation();
          e.preventDefault();
          copy(false);
        }}
        onCutCapture={(e) => {
          if (runtime.current?.gfx.selection.editing) return;
          e.stopPropagation();
          e.preventDefault();
          copy(true);
        }}
        onPasteCapture={(e) => {
          const file = e.clipboardData.files[0];
          if (file) {
            e.preventDefault();
            e.stopPropagation();
            void image(file);
          } else if (!runtime.current?.gfx.selection.editing) {
            e.preventDefault();
            e.stopPropagation();
            const clip = history.clip;
            if (clip && e.clipboardData.getData("text/plain") === clip.token) void paste(clip);
          }
        }}
      />
      {status !== "ready" && (
        <p role="status" className="absolute top-1/2 left-1/2 -translate-x-1/2">
          {t(status === "failed" ? "drawing.unavailable" : "drawing.loading")}
        </p>
      )}
      <input
        ref={picker}
        className="hidden"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void image(file);
        }}
      />
      <div className="drawing-rail">
        <button title={t("drawing.done")} aria-label={t("drawing.done")} onClick={close}>
          <XIcon />
        </button>
        <button title={t("drawing.focus")} onClick={() => navigate(request.reference?.id ?? "")}>
          <FocusIcon />
        </button>
        <button
          title={t("drawing.all")}
          aria-expanded={panel === "objects"}
          onClick={() => setPanel(panel === "objects" ? null : "objects")}
        >
          <PanelsTopLeftIcon />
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
        {active && "kind" in active && active.kind === "card" && (
          <button
            title={t("drawing.openCard")}
            onClick={() => {
              close();
              openCard(active.target);
            }}
          >
            <ExternalLinkIcon />
          </button>
        )}
        {removeDrawing && !linked && (items.length > 0 || !!scene.owner) && (
          <button
            title={t("drawing.remove")}
            onClick={() => {
              close();
              removeDrawing();
            }}
          >
            <Trash2Icon />
          </button>
        )}
      </div>
      {panel === "links" && <DrawingLinks paths={paths} link={card} close={() => setPanel(null)} />}
      {panel === "objects" && (
        <div className="drawing-panel">
          <select
            aria-label={t("drawing.focus")}
            value={selected}
            onChange={(event) => navigate(event.target.value)}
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
          <DrawingControls item={active} choose={choose} apply={apply} />
          {active && "title" in active && (
            <button onClick={() => link(active.id)}>{t("drawing.link")}</button>
          )}
          {active && (
            <button
              onClick={() => {
                const session = runtime.current;
                if (session) session.gfx.deleteElement(session.native(active.id));
              }}
            >
              {t("drawing.delete")}
            </button>
          )}
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {active && "title" in active ? active.title : ""} {tool}
      </span>
    </DialogContent>
  );
}
