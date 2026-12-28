import { useLayoutEffect, useState } from "react";

import { ShortcutKeys } from "@/components/ui/shortcut-keys";
import {
  TOOLTIP_DELAY,
  TOOLTIP_INSTANT_TIMEOUT,
  Tooltip,
  TooltipContent,
} from "@/components/ui/tooltip";
import { localizer } from "@/lib/i18n";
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
  Caption: "drawing.control.addCaption",
  "Card style": "drawing.control.cardStyle",
  "Card view": "drawing.control.cardView",
  Center: "drawing.control.center",
  Circle: "drawing.circle",
  "Click link": "drawing.control.clickLink",
  "Click to unlock": "drawing.control.clickToUnlock",
  "Code Block": "drawing.control.codeBlock",
  Color: "drawing.control.color",
  Connector: "drawing.connector",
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
  Eraser: "drawing.eraser",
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
  Hand: "drawing.hand",
  "Heading 1": "drawing.control.heading1",
  "Heading 2": "drawing.control.heading2",
  "Heading 3": "drawing.control.heading3",
  "Heading 4": "drawing.control.heading4",
  "Heading 5": "drawing.control.heading5",
  "Heading 6": "drawing.control.heading6",
  Highlighter: "drawing.highlighter",
  Huge: "drawing.control.huge",
  Image: "drawing.image",
  "In Both": "drawing.control.inBoth",
  "In Edgeless Only": "drawing.control.inEdgelessOnly",
  "In Page Only": "drawing.control.inPageOnly",
  "Insert into Page": "drawing.control.insertIntoPage",
  Large: "drawing.control.large",
  "Large horizontal style": "drawing.control.largeHorizontalStyle",
  "Large vertical style": "drawing.control.largeVerticalStyle",
  Left: "drawing.x",
  Link: "drawing.card",
  Lock: "drawing.control.lock",
  Medium: "drawing.control.medium",
  Mode: "drawing.control.mode",
  More: "drawing.control.more",
  "No shadow": "drawing.control.noShadow",
  None: "drawing.none",
  Note: "drawing.note",
  "Note Style": "drawing.control.style",
  "Numbered List": "drawing.control.numberedList",
  Open: "drawing.control.open",
  "Open doc": "drawing.openCard",
  "Open in center peek": "drawing.control.openInCenterPeek",
  "Open this doc": "drawing.control.openThisDoc",
  Page: "drawing.control.page",
  "Paper shadow": "drawing.control.paperShadow",
  Pen: "drawing.pen",
  Quote: "drawing.control.quote",
  Rect: "drawing.rectangle",
  Reload: "drawing.reload",
  Rename: "drawing.control.rename",
  "Reset zoom": "drawing.control.resetZoom",
  "Resize & Align": "drawing.control.resizeAlign",
  Right: "drawing.control.right",
  "Rounded rectangle": "drawing.rounded",
  RoundedRect: "drawing.rounded",
  Scale: "drawing.control.scale",
  Scribbled: "drawing.control.scribbled",
  Select: "drawing.select",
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
  "Switch shape type": "drawing.control.switchType",
  "Switch type": "drawing.control.switchType",
  "Switch view": "drawing.control.switchView",
  Text: "drawing.control.text",
  "Text color": "drawing.control.textColor",
  "To-do List": "drawing.control.toDoList",
  "Toggle Zoom Tool Bar": "drawing.control.toggleZoomToolBar",
  Triangle: "drawing.triangle",
  Unlock: "drawing.control.unlock",
  Untitled: "drawing.untitled",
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

const menuLabel = (key: string) =>
  Object.hasOwn(MENU_LABELS, key)
    ? localizer.current.t(MENU_LABELS[key as keyof typeof MENU_LABELS])
    : key;

const readTooltip = (anchor: HTMLElement, tip: HTMLElement) => {
  const key = anchor.dataset.leafdownLabel;
  const content = tip.querySelector<HTMLElement>("affine-tooltip-content-with-shortcut")?.dataset;
  const nativeLabel = content?.tip ?? tip.textContent.trim();
  const label =
    key && Object.hasOwn(CONTROL_LABELS, key)
      ? localizer.current.t(CONTROL_LABELS[key as keyof typeof CONTROL_LABELS])
      : anchor.hasAttribute("data-leafdown-title")
        ? nativeLabel
        : menuLabel(nativeLabel);
  return { anchor, label, shortcut: content?.shortcut, postfix: content?.postfix };
};

const tooltipAnchor = (tip: HTMLElement) => {
  const root = tip.getRootNode();
  return root instanceof ShadowRoot &&
    root.host instanceof HTMLElement &&
    root.host.matches("[data-leafdown-tool], editor-icon-button")
    ? root.host
    : tip.parentElement;
};

interface NativeTip {
  tip: HTMLElement;
  signal: AbortSignal;
}

export function DrawingTooltips({ host }: { host: HTMLElement | null }) {
  const [active, show] = useState<ReturnType<typeof readTooltip>>();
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
      const { tip, signal: nativeSignal } = (event as CustomEvent<NativeTip>).detail;
      const anchor = tooltipAnchor(tip);
      if (!anchor) return;
      event.preventDefault();
      const signal = AbortSignal.any([controller.signal, nativeSignal]);
      const update = () => {
        const content = readTooltip(anchor, tip);
        if (
          content.label &&
          !anchor.hasAttribute("data-leafdown-title") &&
          anchor.matches("button, [role=button], [data-leafdown-tool], [data-leafdown-label]")
        )
          anchor.setAttribute("aria-label", content.label);
        if (current === tip) show(content);
      };
      update();
      const subscription = localizer.onDidChange(update);
      const observer = new MutationObserver(update);
      observer.observe(tip, {
        subtree: true,
        childList: true,
        characterData: true,
        attributeFilter: ["data-tip", "data-shortcut", "data-postfix"],
      });
      const stop = () => dismiss(tip);
      const open = () => {
        if (!anchor.isConnected || tip.hidden) return;
        if (current) dismiss(current);
        if (pending) dismiss(pending);
        current = tip;
        update();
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
      signal.addEventListener(
        "abort",
        () => {
          observer.disconnect();
          subscription.dispose();
          stop();
        },
        { once: true },
      );
    };
    host.addEventListener(
      "leafdown-label",
      (event) => {
        const { detail } = event as CustomEvent<{ key: string; label: string }>;
        detail.label = menuLabel(detail.key);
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
          if (!event.repeat && !Reflect.get(target, "disabled")) target.click();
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
  if (!active?.anchor.isConnected || !active.label) return null;
  const { anchor, label, shortcut, postfix } = active;
  const keys =
    shortcut &&
    (parseKeyboardKeys(shortcut) ??
      shortcut.split(" ").map((key) => (key === "⇧" ? "Shift" : key)));
  return (
    <Tooltip open>
      <TooltipContent side="top" sideOffset={8} anchor={anchor} className="flex items-center gap-2">
        {label}
        {keys && <ShortcutKeys size="sm" keys={keys} />}
        {postfix}
      </TooltipContent>
    </Tooltip>
  );
}
