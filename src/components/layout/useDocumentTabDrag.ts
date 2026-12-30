import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

const DRAG_THRESHOLD = 5;
const PREVIEW_LIFT = 3;
const SCROLL_EDGE = 32;
const SCROLL_SPEED = 720;
const MAX_FRAME_MS = 50;
export const TAB_REORDER_DURATION_MS = 160;

interface TabDrop {
  tabId: string;
  side: "before" | "after";
  bounds: DOMRect;
}

interface TabDrag {
  tabId: string;
  drop: TabDrop | null;
  phase: "dragging" | "dropped" | "returning";
  x: number;
  y: number;
  width: number;
  height: number;
  step: number;
}

const getDrop = (list: HTMLElement, sourceId: string, x: number, y: number): TabDrop | null => {
  const { left, right, top, bottom } = list.getBoundingClientRect();
  if (x < left || x >= right || y < top || y >= bottom) return null;

  // The wrappers stay in layout order while their tab buttons slide.
  const tabs = [...list.querySelectorAll<HTMLElement>("[data-tab-slot]")];
  const from = tabs.findIndex((tab) => tab.dataset.tabSlot === sourceId);
  if (from < 0) return null;

  const next = tabs.findIndex((tab) => {
    const { left: tabLeft, width } = tab.getBoundingClientRect();
    return x < tabLeft + width / 2;
  });
  const slot = next === -1 ? tabs.length : next;
  if (slot === from || slot === from + 1) return null;

  const side = slot < from ? "before" : "after";
  const target = tabs[side === "before" ? slot : slot - 1];
  const tabId = target.dataset.tabSlot;
  return tabId ? { tabId, side, bounds: target.getBoundingClientRect() } : null;
};

export const useDocumentTabDrag = (
  moveTab: (tabId: string, targetId: string, side: TabDrop["side"]) => void,
) => {
  const [drag, setDrag] = useState<TabDrag | null>(null);
  const gesture = useRef<AbortController | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const dragged = useRef(false);
  useEffect(
    () => () => {
      gesture.current?.abort();
      clearTimeout(settleTimer.current);
    },
    [],
  );

  const resetClick = () => {
    dragged.current = false;
    clearTimeout(settleTimer.current);
    setDrag(null);
  };

  const suppressClick = (event: MouseEvent) => {
    if (dragged.current && event.detail > 0) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const start = (event: ReactPointerEvent<HTMLElement>, tabId: string, list: HTMLElement) => {
    if (event.button !== 0 || !event.isPrimary || event.pointerType === "touch") return;

    const source = event.currentTarget;
    const slot = source.parentElement;
    if (!slot) return;

    gesture.current?.abort();
    const controller = new AbortController();
    gesture.current = controller;
    const options = { capture: true, signal: controller.signal };
    const { clientX, clientY, pointerId } = event;
    const { left, top, width, height } = slot.getBoundingClientRect();
    const gap = Number.parseFloat(getComputedStyle(list).columnGap) || 0;
    const offsetX = clientX - left;
    const offsetY = clientY - top;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let x = clientX;
    let y = clientY;
    let current: TabDrag | null = null;
    let frame = 0;
    let lastFrame = 0;
    controller.signal.addEventListener("abort", () => {
      cancelAnimationFrame(frame);
      gesture.current = null;
    });

    const update = () => {
      current = {
        tabId,
        drop: getDrop(list, tabId, x, y),
        phase: "dragging",
        x: x - offsetX,
        y: y - offsetY - PREVIEW_LIFT,
        width,
        height,
        step: width + gap,
      };
      setDrag(current);
    };

    const finish = (drop: TabDrop | null = null) => {
      controller.abort();
      if (!current) return;

      const target = drop?.bounds ?? slot.getBoundingClientRect();
      if (reduceMotion || !slot.isConnected) {
        setDrag(null);
      } else {
        setDrag({
          ...current,
          drop: null,
          phase: drop ? "dropped" : "returning",
          x: drop?.side === "after" ? target.right - width : target.left,
          y: target.top,
        });
        settleTimer.current = setTimeout(() => setDrag(null), TAB_REORDER_DURATION_MS);
      }

      if (!drop) return;
      const ownerDocument = source.ownerDocument;
      const hadFocus = ownerDocument.activeElement === source;
      moveTab(tabId, drop.tabId, drop.side);
      if (hadFocus) {
        requestAnimationFrame(() => {
          if (source.isConnected && ownerDocument.activeElement === ownerDocument.body) {
            source.focus({ preventScroll: true });
          }
        });
      }
    };

    function scroll(now: number) {
      const bounds = list.getBoundingClientRect();
      const edge = Math.min(SCROLL_EDGE, bounds.width / 2);
      if (
        edge > 0 &&
        x >= bounds.left &&
        x < bounds.right &&
        y >= bounds.top &&
        y < bounds.bottom
      ) {
        const direction =
          Math.max(0, edge - (bounds.right - x)) - Math.max(0, edge - (x - bounds.left));
        if (direction) {
          list.scrollLeft +=
            ((direction / edge) * SCROLL_SPEED * Math.min(now - lastFrame, MAX_FRAME_MS)) / 1000;
        }
      }
      lastFrame = now;
      frame = requestAnimationFrame(scroll);
    }

    window.addEventListener(
      "pointermove",
      (pointer) => {
        if (pointer.pointerId !== pointerId) return;
        if (!(pointer.buttons & 1) || !slot.isConnected) {
          finish();
          return;
        }
        if (!current) {
          if (Math.hypot(pointer.clientX - clientX, pointer.clientY - clientY) < DRAG_THRESHOLD)
            return;
          dragged.current = true;
          lastFrame = performance.now();
          frame = requestAnimationFrame(scroll);
        }
        pointer.preventDefault();
        x = pointer.clientX;
        y = pointer.clientY;
        update();
      },
      options,
    );
    window.addEventListener(
      "pointerup",
      (pointer) => {
        if (pointer.pointerId !== pointerId || pointer.button !== 0) return;
        finish(current && getDrop(list, tabId, pointer.clientX, pointer.clientY));
      },
      options,
    );
    window.addEventListener(
      "pointercancel",
      (pointer) => {
        if (pointer.pointerId === pointerId) finish();
      },
      options,
    );
    window.addEventListener(
      "keydown",
      (key) => {
        if (!current || key.key !== "Escape") return;
        key.preventDefault();
        key.stopPropagation();
        finish();
      },
      options,
    );
    list.addEventListener(
      "scroll",
      () => {
        if (current) update();
      },
      options,
    );
    window.addEventListener("blur", () => finish(), { signal: controller.signal });
  };

  return { drag, resetClick, start, suppressClick };
};
