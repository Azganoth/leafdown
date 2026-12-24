import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";

import { notifyOperationFailure } from "@/lib/errors";
import { useLocalization } from "@/lib/i18n";

import type { ArticleNavigatorRow } from "../utils/articleNavigatorRows";
import {
  getLinkTargets,
  type NavigatorEntry,
  type NavigatorSelection,
} from "../utils/articleNavigatorSelection";

const DRAG_THRESHOLD = 5;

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
}

export const useNavigatorDrag = (
  rows: ArticleNavigatorRow[],
  selection: NavigatorSelection,
  prepare?: PrepareLinkDrop,
) => {
  const { t } = useLocalization();
  const [preview, setPreview] = useState<DragPreview | null>(null);
  const gesture = useRef<AbortController | null>(null);
  const dragged = useRef(false);
  useEffect(() => () => gesture.current?.abort(), []);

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
    if (!prepare || !path) return;
    const { clientX, clientY } = event;
    const controller = new AbortController();
    gesture.current = controller;
    const options = { signal: controller.signal, capture: true };
    let entries: NavigatorEntry[] | null = null;
    let destination: ReturnType<PrepareLinkDrop> = null;
    let x = clientX;
    let y = clientY;
    const cancel = () => {
      controller.abort();
      setPreview(null);
    };

    window.addEventListener(
      "mousemove",
      (move) => {
        if (!entries) {
          if (Math.hypot(move.clientX - clientX, move.clientY - clientY) < DRAG_THRESHOLD) return;
          entries = getLinkTargets(rows, selection, path);
          dragged.current = true;
        }
        move.preventDefault();
        x = move.clientX;
        y = move.clientY;
        destination = prepare(x, y);
        setPreview({ x, y, count: entries.length, caret: destination?.caret ?? null });
      },
      options,
    );
    window.addEventListener(
      "mouseup",
      (up) => {
        if (up.button !== 0) return;
        cancel();
        if (!entries?.length) return;
        up.preventDefault();
        if (!destination || up.clientX !== x || up.clientY !== y) return;
        void destination
          .commit(entries)
          .catch((error) =>
            notifyOperationFailure(t("session.drop.handleFailed"), error, "navigatorLinkDrop"),
          );
      },
      options,
    );
    window.addEventListener(
      "keydown",
      (key) => {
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
    window.addEventListener("scroll", cancel, options);
    window.addEventListener("resize", cancel, options);
  };

  return { preview, start, suppressClick };
};
