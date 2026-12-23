import { useLayoutEffect, useState } from "react";

import { ShortcutKeys } from "@/components/ui/shortcut-keys";
import {
  TOOLTIP_DELAY,
  TOOLTIP_INSTANT_TIMEOUT,
  Tooltip,
  TooltipContent,
} from "@/components/ui/tooltip";
import { localizer, useLocalization } from "@/lib/i18n";
import { parseKeyboardKeys } from "@/lib/keyboardShortcut";

const CONTROL_LABELS = {
  image: "drawing.image",
  more: "drawing.moreTools",
  card: "drawing.card",
  pen: "drawing.pen",
  highlighter: "drawing.highlighter",
  thickness: "drawing.thickness",
  color: "drawing.color",
} as const;

const controlLabel = (anchor: HTMLElement) => {
  const key = anchor.dataset.leafdownLabel;
  return key && Object.hasOwn(CONTROL_LABELS, key)
    ? CONTROL_LABELS[key as keyof typeof CONTROL_LABELS]
    : undefined;
};

const tooltipAnchor = (tip: HTMLElement) => {
  const root = tip.getRootNode();
  return root instanceof ShadowRoot &&
    root.host instanceof HTMLElement &&
    root.host.hasAttribute("data-leafdown-tool")
    ? root.host
    : tip.parentElement;
};

interface NativeTip {
  tip: HTMLElement;
  signal: AbortSignal;
}

export function DrawingTooltips({ host }: { host: HTMLElement | null }) {
  const { t } = useLocalization();
  const [active, show] = useState<HTMLElement>();
  useLayoutEffect(() => {
    if (!host) return;
    const controller = new AbortController();
    let lastClosed = -Infinity;
    let current: HTMLElement | undefined;
    let timer: number | undefined;
    let pending: HTMLElement | undefined;
    const dismiss = (tip: HTMLElement) => {
      if (pending === tip) {
        window.clearTimeout(timer);
        pending = undefined;
      }
      if (current === tip) {
        lastClosed = performance.now();
        current = undefined;
        show(undefined);
      }
    };
    const register = (event: Event) => {
      const { tip, signal } = (event as CustomEvent<NativeTip>).detail;
      const anchor = tooltipAnchor(tip);
      if (!anchor) return;
      event.preventDefault();
      const id = controlLabel(anchor);
      if (id) {
        const update = () => anchor.setAttribute("aria-label", localizer.current.t(id));
        update();
        const subscription = localizer.onDidChange(update);
        signal.addEventListener("abort", () => subscription.dispose(), { once: true });
      }
      const stop = () => dismiss(tip);
      const open = () => {
        if (!anchor.isConnected || tip.hidden) return;
        if (current) dismiss(current);
        if (pending) dismiss(pending);
        current = tip;
        show(tip);
      };
      anchor.addEventListener(
        "pointerenter",
        (pointer) => {
          if (pointer.pointerType === "touch" || pointer.buttons) return;
          if (pending) dismiss(pending);
          pending = tip;
          timer = window.setTimeout(
            open,
            performance.now() - lastClosed < TOOLTIP_INSTANT_TIMEOUT ? 0 : TOOLTIP_DELAY,
          );
        },
        { signal },
      );
      anchor.addEventListener("focusin", open, { signal });
      for (const type of ["pointerleave", "focusout", "pointerdown", "click"])
        anchor.addEventListener(type, stop, { signal });
      signal.addEventListener("abort", stop, { once: true });
    };
    host.addEventListener("leafdown-tooltip", register, { signal: controller.signal });
    host.addEventListener(
      "keydown",
      (event) => {
        const target = event.composedPath()[0];
        if (
          target instanceof HTMLElement &&
          target.hasAttribute("data-leafdown-tool") &&
          (event.key === "Enter" || event.key === " ") &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          !event.isComposing
        ) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) target.click();
        }
        if (current) dismiss(current);
        if (pending) dismiss(pending);
      },
      { capture: true, signal: controller.signal },
    );
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [host]);
  const anchor = active && tooltipAnchor(active);
  if (!active || !anchor?.isConnected) return null;
  const id = controlLabel(anchor);
  const label = id
    ? t(id)
    : (active.querySelector(".tooltip__label")?.textContent ?? active.textContent?.trim());
  const shortcut = active.querySelector(".tooltip__shortcut")?.textContent?.trim();
  const postfix = active.querySelector(".tooltip__postfix")?.textContent;
  if (!label) return null;
  return (
    <Tooltip open>
      <TooltipContent side="top" sideOffset={8} anchor={anchor} className="flex items-center gap-2">
        {label}
        {shortcut && <ShortcutKeys size="sm" keys={parseKeyboardKeys(shortcut) ?? [shortcut]} />}
        {postfix}
      </TooltipContent>
    </Tooltip>
  );
}
