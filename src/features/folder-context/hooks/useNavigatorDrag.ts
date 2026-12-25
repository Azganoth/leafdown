import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";

import { notifyOperationFailure } from "@/lib/errors";
import { useLocalization } from "@/lib/i18n";
import { isSameNullablePath, PathSet } from "@/lib/path";

import { useArticleNavigatorStore } from "../stores/articleNavigator";
import type { ArticleNavigatorRow } from "../utils/articleNavigatorRows";
import {
  getEntryTargets,
  getLinkTargets,
  type NavigatorEntry,
  type NavigatorSelection,
} from "../utils/articleNavigatorSelection";
import { navigatorDropAt, scrollNavigator } from "../utils/navigatorDrop";

const DRAG_THRESHOLD = 5;
const EXPAND_DELAY_MS = 600;

interface DropCaret {
  left: number;
  top: number;
  bottom: number;
}

export type PrepareLinkDrop = (
  left: number,
  top: number,
) => {
  caret: DropCaret;
  commit: (entries: NavigatorEntry[]) => Promise<void>;
} | null;

interface DragPreview {
  x: number;
  y: number;
  count: number;
  caret: DropCaret | null;
  parent: string | null;
  move: boolean;
  inNavigator: boolean;
}

interface NavigatorDragOptions {
  root: string;
  enabled: boolean;
  prepare?: PrepareLinkDrop;
  transfer: (
    entries: NavigatorEntry[],
    parent: string,
    source: string,
    move: boolean,
  ) => Promise<void>;
}

export const useNavigatorDrag = (
  rows: ArticleNavigatorRow[],
  selection: NavigatorSelection,
  { root, enabled, prepare, transfer }: NavigatorDragOptions,
) => {
  const { t } = useLocalization();
  const [preview, setPreview] = useState<DragPreview | null>(null);
  const gesture = useRef<AbortController | null>(null);
  const dragged = useRef(false);
  useEffect(() => () => gesture.current?.abort(), [root, enabled]);

  const suppressClick = (event: ReactMouseEvent) => {
    if (dragged.current && event.detail > 0) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const start = (event: ReactMouseEvent, path: string | null) => {
    if (event.button !== 0) return;
    dragged.current = false;
    gesture.current?.abort();
    if (!enabled || !path) return;
    const card = event.currentTarget.closest('[data-slot="card"]');
    const viewport = event.currentTarget.querySelector<HTMLElement>(
      '[data-slot="scroll-area-viewport"]',
    );
    const { clientX, clientY } = event;
    const controller = new AbortController();
    gesture.current = controller;
    const options = { signal: controller.signal, capture: true };
    let entries: NavigatorEntry[] = [];
    let links: NavigatorEntry[] = [];
    let destination: ReturnType<PrepareLinkDrop> = null;
    let current: DragPreview | null = null;
    let x = clientX;
    let y = clientY;
    let move = true;
    let frame = 0;
    let lastFrame = 0;
    let hoverStart = 0;
    const cancel = () => controller.abort();
    controller.signal.addEventListener("abort", () => {
      cancelAnimationFrame(frame);
      setPreview(null);
    });

    const update = () => {
      const element = document.elementFromPoint(x, y);
      const inNavigator = !!element && !!card?.contains(element);
      const target = inNavigator ? navigatorDropAt(element, viewport, root, entries, y) : null;
      const parent = target?.parent ?? null;
      destination = inNavigator ? null : (prepare?.(x, y) ?? null);
      const now = performance.now();
      if (!target?.collapsed) hoverStart = 0;
      else if (!hoverStart || !isSameNullablePath(current?.parent ?? null, parent))
        hoverStart = now;
      else if (now - hoverStart >= EXPAND_DELAY_MS) {
        useArticleNavigatorStore.getState().expandDirectories([target.parent]);
        hoverStart = 0;
      }

      if (viewport?.contains(element)) {
        if (!frame) {
          lastFrame = now;
          frame = requestAnimationFrame(tick);
        }
      } else {
        cancelAnimationFrame(frame);
        frame = 0;
      }

      if (
        current &&
        current.x === x &&
        current.y === y &&
        current.move === move &&
        current.inNavigator &&
        inNavigator &&
        isSameNullablePath(current.parent, parent)
      )
        return;
      current = {
        x,
        y,
        move,
        inNavigator,
        parent,
        count: inNavigator ? entries.length : links.length,
        caret: destination?.caret ?? null,
      };
      setPreview(current);
    };
    function tick() {
      const now = performance.now();
      if (viewport) scrollNavigator(viewport, y, now - lastFrame);
      lastFrame = now;
      frame = requestAnimationFrame(tick);
      update();
    }

    window.addEventListener(
      "mousemove",
      (pointer) => {
        if (!(pointer.buttons & 1)) {
          cancel();
          return;
        }
        if (!current) {
          if (Math.hypot(pointer.clientX - clientX, pointer.clientY - clientY) < DRAG_THRESHOLD)
            return;
          entries = getEntryTargets(
            rows,
            selection.paths.has(path) ? selection.paths : new PathSet([path]),
          );
          links = getLinkTargets(rows, selection, path);
          dragged.current = true;
        }
        pointer.preventDefault();
        x = pointer.clientX;
        y = pointer.clientY;
        move = !pointer.ctrlKey;
        update();
      },
      options,
    );
    window.addEventListener(
      "mouseup",
      (up) => {
        if (up.button !== 0) return;
        cancel();
        if (!current) return;
        up.preventDefault();
        if (up.clientX !== x || up.clientY !== y) return;
        const element = document.elementFromPoint(x, y);
        if (element && card?.contains(element)) {
          const target = navigatorDropAt(element, viewport, root, entries, y);
          if (target && isSameNullablePath(current.parent, target.parent)) {
            void transfer(entries, target.parent, path, !up.ctrlKey);
          }
          return;
        }
        if (!destination || !links.length) return;
        void destination
          .commit(links)
          .catch((error) =>
            notifyOperationFailure(t("session.drop.handleFailed"), error, "navigatorLinkDrop"),
          );
      },
      options,
    );
    const modifier = (key: KeyboardEvent) => {
      if (!current || key.key !== "Control") return;
      move = !key.ctrlKey;
      update();
    };
    window.addEventListener("keyup", modifier, options);
    window.addEventListener(
      "keydown",
      (key) => {
        modifier(key);
        if (key.key !== "Escape") return;
        key.preventDefault();
        key.stopPropagation();
        dragged.current = true;
        cancel();
      },
      options,
    );
    window.addEventListener("blur", cancel, { signal: controller.signal });
    window.addEventListener("pointercancel", cancel, options);
    window.addEventListener(
      "scroll",
      (scroll) => {
        if (scroll.target !== viewport) cancel();
        else if (current) update();
      },
      options,
    );
    window.addEventListener("resize", cancel, options);
  };

  return { preview, start, suppressClick };
};
