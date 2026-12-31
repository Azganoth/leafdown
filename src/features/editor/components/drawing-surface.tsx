import { DefaultTool } from "@blocksuite/affine/blocks/surface";
import { EraserTool } from "@blocksuite/affine/gfx/brush";
import { PanTool } from "@blocksuite/affine/gfx/pointer";
import { Bound, getCommonBoundWithRotation } from "@blocksuite/affine/global/gfx";
import { BrushElementModel } from "@blocksuite/affine/model";
import {
  FocusIcon,
  ScanIcon,
  EllipsisIcon,
  Redo2Icon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
  PanelsTopLeftIcon,
  ExternalLinkIcon,
} from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ShortcutKeys } from "@/components/ui/shortcut-keys";
import { Toolbar, ToolbarButton } from "@/components/ui/toolbar";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { drawingId, fitsDrawing, type DrawingScene, type Bounds } from "@/features/document";
import { requestConfirmation } from "@/lib/confirmation";
import { useLocalization } from "@/lib/i18n";
import { getShortcutKeys } from "@/lib/keyboardShortcut";
import { getRelativePath, getPathParts, isSamePath } from "@/lib/path";
import { notifyError } from "@/lib/toast";

import {
  captureSelection,
  pasteSelection,
  writeSelection,
  type DrawingClip,
} from "../utils/drawingClipboard";
import {
  changedCropBounds,
  onlyNoteHeightChanged,
  putItem,
  removedLinkedFrame,
  type Item,
} from "../utils/drawingGeometry";
import { loadAsset } from "../utils/drawingRenderer";
import type { Tool } from "../utils/drawingTools";
import { newObject, importRaster, validateMediaScene } from "../utils/drawingTools";
import { EdgelessScene } from "../utils/edgelessScene";
import type { DrawingDialogProps } from "./drawing-dialog";
import {
  DrawingControls,
  DrawingLinks,
  DrawingSelect,
  DrawingColor,
  type ColorRequest,
} from "./drawing-tools";
import { DrawingTooltips } from "./drawing-tooltips";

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

function DrawingAction({
  label,
  children,
  shortcut,
  ...rest
}: {
  label: string;
  children: React.ReactNode;
  shortcut?: string[];
  onClick: () => void;
  disabled?: boolean;
  "aria-expanded"?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ToolbarButton
            {...rest}
            aria-label={label}
            render={<Button variant="ghost" size="icon-sm" />}
          >
            {children}
          </ToolbarButton>
        }
      />
      <TooltipContent side="left">
        {label}
        {shortcut && <ShortcutKeys keys={shortcut} size="sm" />}
      </TooltipContent>
    </Tooltip>
  );
}

function useDrawingBounds(container: HTMLElement | null) {
  const [bounds, setBounds] = useState<DOMRect>();
  useLayoutEffect(() => {
    if (!container) return;
    const measure = () => setBounds(container.getBoundingClientRect());
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    measure();
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [container]);
  return bounds;
}

const MIN_DRAWING_PANE_HEIGHT = 360;

export default function DrawingSurface(props: Props) {
  const { scene, request, save, close, history, documentPath, openCard, paths, removeDrawing } =
    props;
  const { t } = useLocalization();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const bounds = useDrawingBounds(request.container);
  const [color, setColor] = useState<ColorRequest>();
  const restoreFocus = useRef(true);
  const displayed = useRef<EdgelessScene | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const runtime = useRef<EdgelessScene | null>(null);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const [generation, setGeneration] = useState(0);
  const [tool, setTool] = useState("");
  const marker = useRef(false);
  const pendingSelection = useRef<string[]>([]);
  const replayCrop = useRef<((next: DrawingScene) => boolean) | null>(null);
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
    if (!session) return;
    if (session.pendingConnector) {
      session.gfx.tool.setTool(DefaultTool);
      return;
    }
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
    const restored = { ...next, owner: scene.owner };
    const updated = replayCrop.current?.(restored);
    props.change(restored);
    if (!updated) setGeneration((n) => n + 1);
  };
  const link = useCallback(
    (id: string) => {
      const frame = latest.current.scene.frames.find((f) => f.id === id);
      if (!frame || !request.insert(frame)) notifyError(t("drawing.location"));
      else setLinked(request.linked().size);
    },
    [request, t],
  );
  const deleteSelected = useCallback(
    async (item: Item) => {
      const session = runtime.current;
      if (!session || item.locked) return;
      if ("title" in item && request.linked().has(item.id)) {
        const confirmed = await requestConfirmation({
          title: t("drawing.deleteFrame"),
          message: t("drawing.deleteLinked", { title: item.title }),
          confirmLabel: t("drawing.unlinkDelete"),
          cancelLabel: t("drawing.cancel"),
        });
        if (
          !confirmed ||
          runtime.current !== session ||
          !latest.current.scene.frames.includes(item)
        )
          return;
        if (!request.unlink(item.id)) return notifyError(t("drawing.location"));
        setLinked(request.linked().size);
      }
      session.doc.captureSync();
      session.gfx.deleteElement(session.native(item.id));
      session.gfx.selection.clear();
      session.doc.captureSync();
    },
    [request, t],
  );
  useLayoutEffect(() => {
    if (!host) return;
    const controller = new AbortController();
    const { signal } = controller;
    const session = new EdgelessScene(t);
    let current = latest.current.scene;
    let queued = false;
    let gesture = false;
    let changed = false;
    let lastText = 0;
    let pendingConnector: string | undefined;
    const cleanup: (() => void)[] = [];
    const sync = () => {
      queued = false;
      if (signal.aborted || gesture || session.restoring || !changed) return;
      if (session.pendingConnector) {
        pendingConnector = session.pendingConnector;
        return;
      }
      if (pendingConnector) {
        const canceled = !session.surface.getElementById(pendingConnector);
        pendingConnector = undefined;
        if (canceled) {
          changed = false;
          return;
        }
      }
      changed = false;
      try {
        const next = session.read(current);
        if (same(current, next)) return;
        const blocked = removedLinkedFrame(current, next, request.linked());
        if (blocked || !fitsDrawing(next)) {
          notifyError(t(blocked ? "drawing.linked" : "drawing.limit"));
          session.restoring = true;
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
        session.restoring = true;
        notifyError(t("drawing.unsupported"));
        setGeneration((n) => n + 1);
      }
    };
    const schedule = () => {
      if (queued || session.restoring) return;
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
      replayCrop.current = (next) => {
        if (gesture || changed || session.restoring || gfx.tool.dragging$.value) return false;
        const frames = changedCropBounds(current, next);
        if (!frames) return false;
        session.restoring = true;
        try {
          gfx.tool.setTool(DefaultTool);
          selection.clear();
          doc.transact(() => {
            for (const frame of frames) {
              gfx.updateElement(session.native(frame.id), {
                xywh: new Bound(...frame.bounds).serialize(),
              });
            }
          });
          doc.resetHistory();
          current = next;
          changed = false;
          lastText = 0;
          return true;
        } catch {
          return false;
        } finally {
          session.restoring = false;
        }
      };
      const pending = pendingSelection.current;
      pendingSelection.current = [];
      if (pending.length) selection.set({ elements: pending.map((id) => session.native(id)) });
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
      signal.throwIfAborted();
      displayed.current?.dispose();
      displayed.current = session;
      session.editor.style.visibility = "";
      session.marker = marker.current;
      if (restoreFocus.current) {
        session.std.host.focus({ preventScroll: true });
        restoreFocus.current = false;
      }
      setColor(undefined);
      select(pending[0] ?? "");
      setStatus("ready");
      let editing = false;
      const selectionChange = selection.slots.updated.subscribe(() => {
        if (editing !== selection.editing) {
          editing = selection.editing;
          doc.captureSync();
          lastText = 0;
        }
        const id = session.id(selection.selectedIds[0] ?? "");
        select(id);
      });
      const unwatch = gfx.tool.currentToolName$.subscribe((value) => {
        session.editor.dataset.tool = value;
        setTool(value);
        schedule();
      });
      host.addEventListener(
        "leafdown-color",
        (event) => {
          event.preventDefault();
          const detail = (event as CustomEvent<Omit<ColorRequest, "rect">>).detail;
          const currentColor = session.color(detail.color || "transparent");
          setPanel(null);
          setColor({
            anchor: detail.anchor,
            rect: detail.anchor.getBoundingClientRect(),
            color: currentColor === "transparent" ? "#ffffff" : currentColor.slice(0, 7),
            select: detail.select,
          });
        },
        { signal },
      );
      const added = session.surface.elementAdded.subscribe(({ id }) => {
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
      const updated = session.surface.elementUpdated.subscribe(({ id, props: changes }) => {
        if ("color" in changes) session.applyMarker(id);
      });
      host.addEventListener(
        "leafdown-marker",
        (event) => {
          marker.current = (event as CustomEvent<boolean>).detail;
          session.marker = marker.current;
        },
        { signal },
      );
      host.addEventListener(
        "leafdown-delete-frame",
        (event) => {
          const id = session.id((event as CustomEvent<string>).detail);
          const frame = current.frames.find((f) => f.id === id);
          if (frame) void deleteSelected(frame);
        },
        { signal },
      );
      host.addEventListener("leafdown-copy", () => copyRef.current(false), { signal });
      host.addEventListener("leafdown-duplicate", () => copyRef.current(false, true), { signal });
      doc.spaceDoc.on("update", onChange);
      cleanup.push(() => {
        doc.spaceDoc.off("update", onChange);
        unwatch();
        selectionChange.unsubscribe();
        added.unsubscribe();
        updated.unsubscribe();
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
      host.addEventListener(
        "leafdown-link",
        () => {
          gfx.tool.setTool(DefaultTool);
          setPanel("links");
        },
        { signal },
      );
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
        replayCrop.current = null;
        runtime.current = null;
      }
      controller.abort();
      for (const dispose of cleanup) dispose();
      if (displayed.current === session) {
        restoreFocus.current =
          host.contains(document.activeElement) || document.activeElement === document.body;
        session.editor.inert = true;
      } else session.dispose();
    };
  }, [host, request, history, generation, link, deleteSelected, t]);
  useLayoutEffect(
    () => () => {
      displayed.current?.dispose();
      displayed.current = null;
    },
    [],
  );
  const card = (path: string) => {
    if (documentPath && isSamePath(documentPath, path)) {
      notifyError(t("drawing.sameFile"));
      return;
    }
    const target = documentPath && getRelativePath(getPathParts(documentPath).parent, path);
    if (!target || target.startsWith("/") || target.includes(":") || target.includes("\\")) {
      notifyError(t(documentPath ? "drawing.otherDrive" : "drawing.openPath"));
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
    session.gfx.tool.setTool(DefaultTool);
    session.gfx.selection.set({ elements: id ? [session.native(id)] : [] });
    focus(session, items.find((item) => item.id === id)?.bounds);
  };
  const zoomSelection = () => {
    const session = runtime.current;
    if (!session) return;
    const ids = new Set(session.gfx.selection.selectedIds.map((id) => session.id(id)));
    const targets = items
      .filter((item) => ids.has(item.id))
      .map((item) => {
        const [x, y, w, h] = item.bounds;
        return { x, y, w, h, rotate: "rotation" in item ? item.rotation : 0 };
      });
    if (targets.length) {
      session.gfx.viewport.setViewportByBound(
        getCommonBoundWithRotation(targets),
        [74, 20, 94, 20],
        false,
      );
      session.std.host.focus({ preventScroll: true });
    }
  };
  const apply = (item: Item) => {
    let next = putItem(scene, item);
    if (next === scene) return;
    if (!fitsDrawing(next)) return notifyError(t("drawing.limit"));
    if (
      "kind" in item &&
      active?.id === item.id &&
      item.bounds.some((v, i) => v !== active.bounds[i])
    ) {
      const session = runtime.current;
      if (!session) return;
      try {
        next = session.reflowConnections(next, item);
        if (!fitsDrawing(next)) {
          setGeneration((n) => n + 1);
          return notifyError(t("drawing.limit"));
        }
      } catch {
        setGeneration((n) => n + 1);
        return notifyError(t("drawing.unsupported"));
      }
    }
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
        tools.setTool(DefaultTool);
        setPanel("links");
        return;
      case "select":
        tools.setTool(DefaultTool);
        return;
      case "hand":
        tools.setTool(PanTool, { panning: false });
        return;
      case "eraser":
        tools.setTool(EraserTool);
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
      className="drawing-surface block h-[calc(100dvh-7rem)] w-[calc(100vw-5rem)] max-w-none overflow-hidden p-0 sm:max-w-none"
      style={
        bounds
          ? {
              left: bounds.x + bounds.width / 2,
              top:
                bounds.height < MIN_DRAWING_PANE_HEIGHT
                  ? "calc(50% + 1rem)"
                  : bounds.y + bounds.height / 2,
              width: bounds.width - Math.min(64, bounds.width * 0.07),
              height:
                bounds.height < MIN_DRAWING_PANE_HEIGHT
                  ? "calc(100dvh - 5rem)"
                  : bounds.height - Math.min(64, bounds.height * 0.08),
            }
          : undefined
      }
      initialFocus={false}
      tabIndex={-1}
      onPointerDownCapture={(event) => {
        if (!host?.contains(event.target as Node)) runtime.current?.std.selection.clear(["text"]);
      }}
      onKeyDownCapture={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return;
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
        if (
          event.nativeEvent
            .composedPath()
            .some((el) => el instanceof Element && el.closest('[data-slot="select-content"]'))
        )
          return;
        if (
          key === "tab" &&
          !form &&
          !session?.gfx.selection.editing &&
          host?.contains(event.target as Node)
        ) {
          event.stopPropagation();
          return;
        }
        if (key === "escape") {
          if (color) {
            event.stopPropagation();
            event.preventDefault();
            setColor(undefined);
            return;
          }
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
            session.std.selection.clear(["text"]);
            session.gfx.tool.setTool(DefaultTool);
            requestAnimationFrame(() => {
              if (runtime.current !== session) return;
              session.gfx.selection.clear();
              session.std.host.focus();
            });
          } else close();
          return;
        }
        if (
          !form &&
          active &&
          "title" in active &&
          !session?.gfx.selection.editing &&
          session?.gfx.selection.selectedIds.length === 1 &&
          ["backspace", "delete"].includes(key)
        ) {
          event.preventDefault();
          event.stopPropagation();
          void deleteSelected(active);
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
          if (key === "@") {
            session?.gfx.tool.setTool(DefaultTool);
            setPanel("links");
          }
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
        className="drawing-host absolute inset-y-0 right-12 left-0 overflow-hidden"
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
      <DrawingTooltips host={host} />
      <Input
        ref={picker}
        tabIndex={-1}
        hidden
        className="hidden"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void image(file);
        }}
      />
      <Toolbar orientation="vertical" aria-label={t("drawing.tools")} className="drawing-rail">
        <DrawingAction label={t("drawing.done")} onClick={close}>
          <XIcon />
        </DrawingAction>
        <DrawingAction
          label={t("drawing.all")}
          onClick={() => {
            const session = runtime.current;
            if (session) {
              focus(session);
              session.std.host.focus({ preventScroll: true });
            }
          }}
        >
          <ScanIcon />
        </DrawingAction>
        <DrawingAction label={t("drawing.focus")} disabled={!active} onClick={zoomSelection}>
          <FocusIcon />
        </DrawingAction>
        <DrawingAction
          label={t("drawing.objects")}
          aria-expanded={panel === "objects"}
          onClick={() => setPanel(panel === "objects" ? null : "objects")}
        >
          <PanelsTopLeftIcon />
        </DrawingAction>
        <DrawingAction
          label={t("drawing.undo")}
          shortcut={getShortcutKeys({ key: "z", mod: true })}
          disabled={!history.canStep(false)}
          onClick={() => step(false)}
        >
          <Undo2Icon />
        </DrawingAction>
        <DrawingAction
          label={t("drawing.redo")}
          shortcut={getShortcutKeys({ key: "z", mod: true, shift: true })}
          disabled={!history.canStep(true)}
          onClick={() => step(true)}
        >
          <Redo2Icon />
        </DrawingAction>
        {active && "kind" in active && active.kind === "card" && (
          <DrawingAction
            label={t("drawing.openCard")}
            onClick={() => {
              close();
              openCard(active.target);
            }}
          >
            <ExternalLinkIcon />
          </DrawingAction>
        )}
        {active && "title" in active && (
          <DrawingAction
            label={t("drawing.deleteFrame")}
            shortcut={["Delete"]}
            disabled={active.locked}
            onClick={() => deleteSelected(active)}
          >
            <Trash2Icon />
          </DrawingAction>
        )}
        {removeDrawing && !linked && (items.length > 0 || !!scene.owner) && (
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger
                render={
                  <DropdownMenuTrigger
                    render={
                      <ToolbarButton
                        aria-label={t("drawing.more")}
                        render={<Button variant="ghost" size="icon-sm" />}
                      >
                        <EllipsisIcon />
                      </ToolbarButton>
                    }
                  />
                }
              />
              <TooltipContent side="left">{t("drawing.more")}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent side="left" className="w-max">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => {
                    close();
                    removeDrawing();
                  }}
                >
                  <Trash2Icon />
                  {t("drawing.remove")}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </Toolbar>
      {color ? (
        <DrawingColor request={color} close={() => setColor(undefined)} />
      ) : panel === "links" ? (
        <DrawingLinks
          documentPath={documentPath}
          paths={paths}
          link={card}
          close={() => setPanel(null)}
        />
      ) : (
        panel === "objects" && (
          <div className="drawing-panel">
            <h2 className="font-medium">{t("drawing.objects")}</h2>
            <DrawingSelect
              label={t("drawing.choose")}
              value={selected}
              onChange={navigate}
              options={[
                { value: "", label: t("drawing.all") },
                ...items.map((item, index) => ({
                  value: item.id,
                  label:
                    ("title" in item ? item.title : item.text) ||
                    t("drawing.object", { number: index + 1 }),
                })),
              ]}
            />
            <DrawingControls item={active} choose={choose} apply={apply} />
            {active && "title" in active && (
              <Button variant="outline" onClick={() => link(active.id)}>
                {t("drawing.link")}
              </Button>
            )}
            {active && (
              <Button
                disabled={active.locked}
                variant="destructive"
                onClick={() => deleteSelected(active)}
              >
                {t("drawing.delete")}
              </Button>
            )}
          </div>
        )
      )}
      <span className="sr-only" aria-live="polite">
        {active && "title" in active ? active.title : ""} {tool}
      </span>
    </DialogContent>
  );
}
