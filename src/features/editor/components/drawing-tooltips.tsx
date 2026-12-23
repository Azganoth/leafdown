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

const MENU_LABELS = {
  "Add caption": "drawing.control.addCaption",
  "Add text": "drawing.text",
  "Align bottom": "drawing.control.alignBottom",
  "Align horizontally": "drawing.control.alignHorizontally",
  "Align left": "drawing.control.alignLeft",
  "Align objects": "drawing.control.alignObjects",
  "Align right": "drawing.control.alignRight",
  "Align top": "drawing.control.alignTop",
  "Align vertically": "drawing.control.alignVertically",
  Alignment: "drawing.control.alignment",
  Arrow: "drawing.arrow",
  "Auto arrange": "drawing.control.autoArrange",
  "Auto height": "drawing.control.autoHeight",
  Background: "drawing.control.background",
  "Border colors": "drawing.control.borderColors",
  "Border style": "drawing.control.borderStyle",
  Both: "drawing.control.both",
  "Box shadow": "drawing.control.boxShadow",
  "Bring Forward": "drawing.control.bringForward",
  "Bring to Front": "drawing.control.bringToFront",
  "Bulleted List": "drawing.control.bulletedList",
  "Card style": "drawing.control.cardStyle",
  "Card view": "drawing.control.cardView",
  Center: "drawing.control.center",
  Circle: "drawing.circle",
  "Click link": "drawing.control.clickLink",
  "Click to unlock": "drawing.control.clickToUnlock",
  "Code Block": "drawing.control.codeBlock",
  Color: "drawing.control.color",
  "Connector shape": "drawing.control.connectorShape",
  Copy: "drawing.control.copy",
  Corners: "drawing.control.corners",
  Curve: "drawing.curve",
  Custom: "drawing.custom",
  "Customized height": "drawing.control.customizedHeight",
  "Cutting mode": "drawing.control.cuttingMode",
  Dash: "drawing.control.dash",
  Delete: "drawing.control.delete",
  Diamond: "drawing.diamond",
  "Display mode": "drawing.control.displayMode",
  "Distribute horizontally": "drawing.control.distributeHorizontally",
  "Distribute vertically": "drawing.control.distributeVertically",
  "Doc title": "drawing.control.docTitle",
  Download: "drawing.control.download",
  "Draw connector": "drawing.control.drawConnector",
  Duplicate: "drawing.control.duplicate",
  Edgeless: "drawing.control.edgeless",
  Edit: "drawing.control.edit",
  Elbowed: "drawing.elbow",
  Ellipse: "drawing.ellipse",
  "Embed view": "drawing.control.embedView",
  "End point style": "drawing.control.endPointStyle",
  "Fill color": "drawing.control.fillColor",
  "Fill colors": "drawing.control.fillColors",
  "Film shadow": "drawing.control.filmShadow",
  "Fit to screen": "drawing.control.fitToScreen",
  "Flip direction": "drawing.flip",
  "Floation shadow": "drawing.control.floationShadow",
  Font: "drawing.control.font",
  "Font size": "drawing.control.fontSize",
  "Font style": "drawing.control.fontStyle",
  Frame: "drawing.frame",
  "Frame section": "drawing.control.frameSection",
  General: "drawing.control.general",
  "Heading 1": "drawing.control.heading1",
  "Heading 2": "drawing.control.heading2",
  "Heading 3": "drawing.control.heading3",
  "Heading 4": "drawing.control.heading4",
  "Heading 5": "drawing.control.heading5",
  "Heading 6": "drawing.control.heading6",
  Huge: "drawing.control.huge",
  "In Both": "drawing.control.inBoth",
  "In Edgeless Only": "drawing.control.inEdgelessOnly",
  "In Page Only": "drawing.control.inPageOnly",
  "Insert into Page": "drawing.control.insertIntoPage",
  Large: "drawing.control.large",
  "Large horizontal style": "drawing.control.largeHorizontalStyle",
  "Large vertical style": "drawing.control.largeVerticalStyle",
  Left: "drawing.x",
  Lock: "drawing.control.lock",
  Medium: "drawing.control.medium",
  Mode: "drawing.control.mode",
  More: "drawing.control.more",
  "No shadow": "drawing.control.noShadow",
  None: "drawing.none",
  Note: "drawing.note",
  "Numbered List": "drawing.control.numberedList",
  Open: "drawing.control.open",
  "Open in center peek": "drawing.control.openInCenterPeek",
  "Open this doc": "drawing.control.openThisDoc",
  Page: "drawing.control.page",
  "Paper shadow": "drawing.control.paperShadow",
  Quote: "drawing.control.quote",
  Rect: "drawing.rectangle",
  Rename: "drawing.control.rename",
  "Reset zoom": "drawing.control.resetZoom",
  "Resize & Align": "drawing.control.resizeAlign",
  Right: "drawing.control.right",
  "Rounded rectangle": "drawing.rounded",
  RoundedRect: "drawing.rounded",
  Scale: "drawing.control.scale",
  Scribbled: "drawing.control.scribbled",
  "Send Backward": "drawing.control.sendBackward",
  "Send to Back": "drawing.control.sendToBack",
  "Shadow style": "drawing.control.shadowStyle",
  Shape: "drawing.shape",
  "Show in": "drawing.control.showIn",
  Size: "drawing.control.size",
  Slicer: "drawing.control.slicer",
  Small: "drawing.control.small",
  "Small horizontal style": "drawing.control.smallHorizontalStyle",
  "Small vertical style": "drawing.control.smallVerticalStyle",
  Solid: "drawing.solid",
  Square: "drawing.control.square",
  "Start point style": "drawing.control.startPointStyle",
  "Sticker shadow": "drawing.control.stickerShadow",
  Straight: "drawing.straight",
  "Stroke style": "drawing.control.strokeStyle",
  Style: "drawing.control.style",
  "Switch type": "drawing.control.switchType",
  "Switch view": "drawing.control.switchView",
  Text: "drawing.control.text",
  "Text color": "drawing.control.textColor",
  "To-do List": "drawing.control.toDoList",
  "Toggle Zoom Tool Bar": "drawing.control.toggleZoomToolBar",
  Triangle: "drawing.triangle",
  Unlock: "drawing.control.unlock",
  "Zoom in": "drawing.in",
  "Zoom out": "drawing.out",
} as const;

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
    host.addEventListener(
      "leafdown-label",
      (event) => {
        const { detail } = event as CustomEvent<{ key: string; label: string }>;
        if (Object.hasOwn(MENU_LABELS, detail.key)) {
          detail.label = localizer.current.t(MENU_LABELS[detail.key as keyof typeof MENU_LABELS]);
        }
      },
      { signal: controller.signal },
    );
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
