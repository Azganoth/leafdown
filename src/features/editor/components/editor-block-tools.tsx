import { editorViewCtx, type Editor } from "@milkdown/kit/core";
import { NodeSelection, TextSelection, type EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { ExternalLinkIcon, PencilIcon, ReplaceIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { supportsNativeFiles } from "@/features/storage";
import { useLocalization } from "@/lib/i18n";

import { isReplaceableImage, replaceImage } from "../commands/editing/image";
import {
  finalizeSourceProjection,
  SOURCE_PROJECTION_ENTRY_SUPPRESSION_META,
  SOURCE_PROJECTION_IMAGE_POINTER_ENTRY_META,
} from "../plugins/sourceProjection";
import {
  getRenderedLinkAtTarget,
  getRenderedLinkTextRange,
  type RenderedLink,
} from "../utils/renderedLinks";
import { bindOverlayScroll, findScrollingAncestor } from "../utils/scrollingAncestor";
import { isStandaloneImage } from "../utils/sourceProjectionImageSyntax";
import { getSelectedTableRect, getTablePosition } from "../utils/tables";
import { EditorFullscreen, type FullscreenRequest } from "./editor-fullscreen";
import { BlockTool, CopyTool, EditorTableTools, FullscreenTool } from "./editor-table-tools";

type Hover =
  | { kind: "link"; link: RenderedLink; element: HTMLAnchorElement }
  | { kind: "image"; element: HTMLImageElement }
  | { kind: "math"; element: HTMLElement };
const readHover = (view: EditorView, event: MouseEvent): Hover | null => {
  if (event.buttons || event.ctrlKey || event.metaKey || !(event.target instanceof Element))
    return null;
  if (event.target instanceof HTMLImageElement && event.target.matches(".leafdown-markdown-image"))
    return { kind: "image", element: event.target };
  const math = event.target.closest<HTMLElement>(
    '[data-math-flow="block"],.leafdown-math-preview--block',
  );
  if (math) return { kind: "math", element: math };
  const link = getRenderedLinkAtTarget(view, event.target);
  return link ? { kind: "link", element: link.element, link } : null;
};

function FloatingBar({
  element,
  kind,
  children,
  enter,
  leave,
}: {
  element: HTMLElement;
  kind: Hover["kind"] | "table";
  children: ReactNode;
  enter: () => void;
  leave: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = ref.current!;
    const unbindScroll = bindOverlayScroll(bar, element);
    const pane = findScrollingAncestor(element.closest(".ProseMirror") ?? element);
    const place = () => {
      const box = element.getBoundingClientRect();
      const bounds = pane?.getBoundingClientRect();
      const top = Math.max(bounds?.top ?? 0, 0) + 4;
      const bottom = Math.min(bounds?.bottom ?? innerHeight, innerHeight) - 4;
      const left = Math.max(bounds?.left ?? 0, 0) + 4;
      const right = Math.min(bounds?.right ?? innerWidth, innerWidth) - 4;
      bar.style.maxWidth = Math.max(0, right - left) + "px";
      const inset = kind === "image" && box.height > 80;
      const beside =
        kind === "link" &&
        element.parentElement?.textContent === element.textContent &&
        box.right + 6 + bar.offsetWidth <= right;
      const x = beside
        ? box.right + 6
        : kind === "link"
          ? box.left
          : box.right - bar.offsetWidth - (inset ? 8 : 0);
      const above = box.top - bar.offsetHeight - (kind === "table" ? 26 : 6);
      const y = beside
        ? box.top + (box.height - bar.offsetHeight) / 2
        : inset
          ? box.top + 8
          : above < top && kind !== "table"
            ? box.bottom + 6
            : above;
      bar.style.left = Math.max(left, Math.min(right - bar.offsetWidth, x)) + "px";
      bar.style.top = Math.max(top, Math.min(bottom - bar.offsetHeight, y)) + "px";
      bar.style.visibility =
        element.isConnected && ((box.bottom > top && box.top < bottom) || !box.height)
          ? "visible"
          : "hidden";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(bar);
    observer.observe(element);
    if (pane) observer.observe(pane);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      unbindScroll();
      observer.disconnect();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [element, kind]);
  return createPortal(
    <div
      ref={ref}
      data-block-tools={kind}
      onMouseEnter={enter}
      onMouseLeave={leave}
      onMouseDown={(event) => event.preventDefault()}
      className="fixed z-40 flex items-center gap-0.5 overflow-x-auto rounded-lg border bg-popover p-1 text-[0.8125rem]/5 text-popover-foreground shadow-md"
    >
      {children}
    </div>,
    document.body,
  );
}

function ImageTools({
  editor,
  image,
  expand,
}: {
  editor: Editor;
  image: HTMLImageElement;
  expand: () => void;
}) {
  const { t } = useLocalization();
  const view = editor.ctx.get(editorViewCtx);
  const [width, setWidth] = useState(image.style.width);
  const wrapper = image.closest(".leafdown-image-view")!;
  const pos = view.posAtDOM(wrapper, 0);
  const node = view.state.doc.nodeAt(pos);
  const select = (replace: boolean) => {
    if (view.isDestroyed || view.state.doc.nodeAt(pos) !== node) return;
    view.dispatch(
      view.state.tr
        .setSelection(NodeSelection.create(view.state.doc, pos))
        .setMeta(
          replace
            ? SOURCE_PROJECTION_ENTRY_SUPPRESSION_META
            : SOURCE_PROJECTION_IMAGE_POINTER_ENTRY_META,
          true,
        ),
    );
    view.focus();
    if (replace) void replaceImage(editor);
  };
  return (
    <>
      <span className="px-2 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        {image.naturalWidth} × {image.naturalHeight}
      </span>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="h-7"
              onClick={() => {
                const next =
                  width === "50%"
                    ? "75%"
                    : width === "75%"
                      ? "100%"
                      : width === "100%"
                        ? ""
                        : "50%";
                image.style.setProperty("width", next);
                setWidth(next);
              }}
            >
              {width || t("editor.block.fit")}
            </Button>
          }
        />
        <TooltipContent>{t("editor.block.scale")}</TooltipContent>
      </Tooltip>
      {view.editable && isStandaloneImage(node) && (
        <BlockTool icon={PencilIcon} label={t("editor.block.alt")} run={() => select(false)} />
      )}
      {view.editable && supportsNativeFiles() && isReplaceableImage(node) && (
        <BlockTool
          icon={ReplaceIcon}
          label={t("command.edit.replaceImage")}
          run={() => select(true)}
        />
      )}
      <FullscreenTool open={expand} />
    </>
  );
}

export function EditorBlockTools({
  editor,
  hidden,
  openLink,
}: {
  editor: Editor;
  hidden: boolean;
  openLink: (target: string) => void;
}) {
  const { t } = useLocalization();
  const view = editor.ctx.get(editorViewCtx);
  const [hover, setHover] = useState<Hover | null>(null);
  const [active, setActive] = useState<EditorState | null>(null);
  const [request, setRequest] = useState<FullscreenRequest | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const enter = () => window.clearTimeout(timer.current);
  const leave = () => {
    enter();
    timer.current = window.setTimeout(() => setHover(null), 180);
  };
  useLayoutEffect(() => {
    const dom = view.dom;
    const sync = () => {
      if (!view.isDestroyed) setActive(getSelectedTableRect(view.state) ? view.state : null);
      setHover((current) => (current && !dom.contains(current.element) ? null : current));
    };
    const over = (event: MouseEvent) => {
      const target = readHover(view, event);
      if (target) {
        enter();
        setHover(target);
      }
    };
    const dismiss = () => {
      setHover(null);
      setActive(null);
    };
    const outside = (event: Event) => {
      if (
        event.target instanceof Element &&
        !dom.contains(event.target) &&
        !event.target.closest(
          "[data-block-tools],[data-slot^=dropdown-menu],[data-leafdown-table-grip]",
        )
      )
        dismiss();
    };
    const key = (event: KeyboardEvent) => {
      setHover(null);
      if (event.key === "Escape") setActive(null);
    };
    const fullscreen = (event: Event) => {
      const pos = (event as CustomEvent<number | undefined>).detail;
      if (pos === undefined) return;
      const node = view.state.doc.nodeAt(pos);
      if (node) {
        if (!finalizeSourceProjection(view)) {
          setRequest({ kind: "block", node, position: pos });
          return;
        }
        view.state.doc.descendants((candidate, position) => {
          if (candidate === node) setRequest({ kind: "block", node, position });
          return !candidate.isTextblock;
        });
      }
    };
    dom.addEventListener("leafdown-selection-change", sync);
    dom.addEventListener("leafdown-fullscreen", fullscreen);
    dom.addEventListener("focus", sync);
    dom.addEventListener("click", sync);
    dom.addEventListener("mouseover", over);
    dom.addEventListener("mouseout", leave);
    dom.addEventListener("keydown", key);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      enter();
      dom.removeEventListener("leafdown-selection-change", sync);
      dom.removeEventListener("leafdown-fullscreen", fullscreen);
      dom.removeEventListener("focus", sync);
      dom.removeEventListener("click", sync);
      dom.removeEventListener("mouseover", over);
      dom.removeEventListener("mouseout", leave);
      dom.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [view]);
  if (view.isDestroyed) return null;
  if (request)
    return (
      <EditorFullscreen
        editor={editor}
        request={request}
        close={() => {
          setRequest(null);
          setHover(null);
          if (!view.isDestroyed) view.focus();
        }}
      />
    );
  if (hidden) return null;
  if (hover && view.dom.contains(hover.element)) {
    const { element, kind } = hover;
    return (
      <FloatingBar element={element} kind={kind} enter={enter} leave={leave}>
        {hover.kind === "image" && (
          <ImageTools
            key={hover.element.src}
            editor={editor}
            image={hover.element}
            expand={() => setRequest({ kind: "image", image: hover.element })}
          />
        )}
        {hover.kind === "math" && (
          <FullscreenTool
            open={() => {
              setRequest({ kind: "math", element: hover.element });
            }}
          />
        )}
        {hover.kind === "link" && (
          <>
            <Tooltip>
              <TooltipTrigger
                whenCutShort
                render={
                  <span className="mr-1 max-w-60 truncate border-r px-2 text-xs text-muted-foreground">
                    {hover.link.target}
                  </span>
                }
              />
              <TooltipContent>{hover.link.target}</TooltipContent>
            </Tooltip>
            <BlockTool
              label={t("editor.block.open")}
              icon={ExternalLinkIcon}
              run={() => openLink(hover.link.target)}
            />
            {view.editable && (
              <BlockTool
                label={t("editor.block.edit")}
                icon={PencilIcon}
                run={() => {
                  const range = getRenderedLinkTextRange(view, hover.element);
                  if (range) {
                    view.dispatch(
                      view.state.tr.setSelection(TextSelection.create(view.state.doc, range.to)),
                    );
                    view.focus();
                  }
                  setHover(null);
                }}
              />
            )}
            <CopyTool
              label={t("command.edit.copyLinkDestination")}
              read={() => hover.link.target}
            />
          </>
        )}
      </FloatingBar>
    );
  }
  const rect = active && getSelectedTableRect(view.state);
  const anchor = rect && view.nodeDOM(getTablePosition(rect));
  if (!active || !(anchor instanceof HTMLElement)) return null;
  return (
    <FloatingBar kind="table" element={anchor} enter={enter} leave={leave}>
      <EditorTableTools
        editor={editor}
        view={view}
        state={active}
        open={() => {
          finalizeSourceProjection(view);
          const current = getSelectedTableRect(view.state);
          if (current)
            setRequest({ kind: "block", node: current.table, position: getTablePosition(current) });
        }}
      />
    </FloatingBar>
  );
}
