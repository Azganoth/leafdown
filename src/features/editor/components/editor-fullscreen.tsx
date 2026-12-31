import { editorViewCtx, type Editor } from "@milkdown/kit/core";
import { NodeSelection, type EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { ListOrderedIcon, MinusIcon, PlusIcon, SquareCodeIcon, WrapTextIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useLocalization } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { isCodeBlockSoftWrapEnabled } from "../plugins/codeBlockControls";
import { mermaidSourceError } from "../plugins/codeBlockView";
import { areCodeLineNumbersEnabled, setCodeLineNumbersEnabled } from "../plugins/codeLineNumbers";
import { isMermaidCodeBlock } from "../plugins/mermaidMode";
import {
  getActiveSourceProjectionAdapterId,
  getActiveSourceProjectionRange,
  replaceProjectedMath,
} from "../plugins/sourceProjection";
import { renderMermaid } from "../services/mermaidRenderer";
import { onMermaidThemeChange, readMermaidTheme } from "../services/mermaidTheme";
import { readCodeFenced } from "../utils/codeMarkdown";
import { mountFullscreenEditor, type FullscreenBlock } from "../utils/fullscreenEditor";
import { describeMathError, isInTableCell, renderMath, renderMathTex } from "../utils/mathRender";
import { getRangeText } from "../utils/textRanges";
import { BlockTool, CopyTool, EditorTableTools } from "./editor-table-tools";

export type FullscreenRequest =
  | FullscreenBlock
  | { kind: "image"; image: HTMLImageElement }
  | { kind: "math"; element: HTMLElement };

function Diagram({ source }: { source: string }) {
  const { t } = useLocalization();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = root.current!;
    let url: string | undefined;
    let controller: AbortController;
    const draw = () => {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      const issue = mermaidSourceError(source);
      if (issue) {
        element.textContent = issue;
        return;
      }
      const timer = window.setTimeout(() => {
        void renderMermaid(source, readMermaidTheme(element).theme, signal)
          .then((svg) => {
            if (signal.aborted) return;
            const image = new Image();
            image.alt = t("editor.mermaid.diagramName");
            image.className = "max-w-none";
            url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
            image.src = url;
            element.replaceChildren(image);
          })
          .catch((error: unknown) => {
            if (!signal.aborted) element.textContent = String(error);
          });
      }, 150);
      signal.addEventListener(
        "abort",
        () => {
          window.clearTimeout(timer);
          if (url) URL.revokeObjectURL(url);
        },
        { once: true },
      );
    };
    draw();
    const stop = onMermaidThemeChange(draw);
    return () => {
      stop();
      controller.abort();
    };
  }, [source, t]);
  return <div ref={root}>{t("editor.mermaid.rendering")}</div>;
}

function Formula({ source, fenced, cell }: { source: string; fenced: boolean; cell: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const result = fenced ? renderMathTex(source, true) : renderMath(source, cell);
    ref.current!.replaceChildren(result.element ?? describeMathError(result.error));
  }, [source, cell, fenced]);
  return <div ref={ref} className="text-lg" />;
}

const origin = { x: 0, y: 0 };
function Preview({
  request,
  source,
  cell,
}: {
  request: FullscreenRequest;
  source: string;
  cell: boolean;
}) {
  const { t } = useLocalization();
  const stage = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLDivElement>(null);
  const drag = useRef<typeof origin | null>(null);
  const [fit, setFit] = useState(1);
  const [zoom, setZoom] = useState<number | null>(null);
  const [offset, setOffset] = useState(origin);
  const scale = zoom ?? fit;
  useLayoutEffect(() => {
    const area = stage.current!;
    const content = media.current!;
    const measure = () =>
      setFit(
        Math.max(
          0.01,
          Math.min(
            (area.clientWidth - 48) / (content.offsetWidth || 1),
            (area.clientHeight - 48) / (content.offsetHeight || 1),
            request.kind === "image" || !content.querySelector("img, .katex") ? 1 : 4,
          ),
        ),
      );
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    observer.observe(content);
    measure();
    return () => observer.disconnect();
  }, [request]);
  const reset = (value: number | null) => {
    setZoom(value);
    setOffset(origin);
  };
  const adjust = (ratio: number) => {
    const next = Math.min(16, Math.max(Math.min(fit, 0.1), scale * ratio));
    setZoom(next);
    setOffset({ x: (offset.x * next) / scale, y: (offset.y * next) / scale });
  };
  return (
    <div className="relative min-h-0 min-w-0 flex-1">
      <div
        ref={stage}
        className="absolute inset-0 bottom-14 flex cursor-grab touch-none items-center justify-center overflow-hidden select-none active:cursor-grabbing"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX - offset.x, y: event.clientY - offset.y };
        }}
        onPointerMove={(event) => {
          if (drag.current)
            setOffset({ x: event.clientX - drag.current.x, y: event.clientY - drag.current.y });
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onWheel={(event) => {
          if (!event.ctrlKey && !event.metaKey) adjust(event.deltaY < 0 ? 1.12 : 1 / 1.12);
        }}
      >
        <div
          ref={media}
          className="pointer-events-none w-max shrink-0"
          style={{
            transform: "translate(" + offset.x + "px," + offset.y + "px) scale(" + scale + ")",
          }}
        >
          {request.kind === "image" ? (
            <img
              className="max-w-none"
              src={request.image.src}
              alt={request.image.alt}
              width={request.image.naturalWidth || undefined}
              onLoad={({ currentTarget }) => {
                // A viewBox-only SVG can have a natural size and still collapse in a max-content box.
                currentTarget.width = currentTarget.naturalWidth;
              }}
            />
          ) : request.kind === "block" && isMermaidCodeBlock(request.node) ? (
            <Diagram source={source} />
          ) : (
            <Formula source={source} fenced={request.kind === "block"} cell={cell} />
          )}
        </div>
      </div>
      <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center rounded-lg border bg-popover p-1 shadow-sm">
        <BlockTool label={t("command.view.zoomOut")} icon={MinusIcon} run={() => adjust(0.8)} />
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className="w-15 tabular-nums"
                onClick={() => reset(1)}
              >
                {Math.round(scale * 100)}%
              </Button>
            }
          />
          <TooltipContent>{t("editor.block.actual")}</TooltipContent>
        </Tooltip>
        <BlockTool label={t("command.view.zoomIn")} icon={PlusIcon} run={() => adjust(1.25)} />
        <span className="mx-1 h-4 border-l" />
        <Button size="sm" variant="ghost" onClick={() => reset(null)}>
          {t("editor.block.fit")}
        </Button>
      </div>
    </div>
  );
}

export function EditorFullscreen({
  editor,
  request,
  close,
}: {
  editor: Editor;
  request: FullscreenRequest;
  close: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        finalFocus={false}
        initialFocus={
          request.kind !== "block" ||
          isMermaidCodeBlock(request.node) ||
          request.node.attrs.language === "math"
        }
        className="leafdown-fullscreen flex flex-col overflow-hidden border bg-background"
        style={
          request.kind === "image"
            ? { width: `clamp(22rem, calc(${request.image.naturalWidth}px + 3rem), 52rem)` }
            : undefined
        }
      >
        <FullscreenContent editor={editor} request={request} />
      </DialogContent>
    </Dialog>
  );
}

function FullscreenContent({ editor, request }: { editor: Editor; request: FullscreenRequest }) {
  const { t } = useLocalization();
  const outer = editor.ctx.get(editorViewCtx);
  const host = useRef<HTMLDivElement>(null);
  const [inner, setInner] = useState<EditorView | null>(null);
  const [state, setState] = useState<EditorState | null>(null);
  const [wrap, setWrap] = useState(() => isCodeBlockSoftWrapEnabled(outer.state));
  const [split, setSplit] = useState(false);
  const node = request.kind === "block" ? request.node : null;
  const table = node?.type.name === "table";
  const diagram = isMermaidCodeBlock(node);
  const math =
    request.kind === "math" ||
    (!!node && readCodeFenced(node.attrs) && node.attrs.language === "math");
  const image = request.kind === "image";
  const preview = image || diagram || math;
  const range =
    getActiveSourceProjectionAdapterId(outer.state) === "math"
      ? getActiveSourceProjectionRange(outer.state)
      : null;
  const [latex, setLatex] = useState(() =>
    request.kind === "math"
      ? (request.element.dataset.value ?? (range ? getRangeText(outer.state.doc, range) : ""))
      : "",
  );
  const source = state?.doc.firstChild?.textContent ?? node?.textContent ?? latex;
  const title = table
    ? t("editor.block.table")
    : image
      ? request.image.alt || t("editor.block.image")
      : math
        ? t("editor.block.math")
        : diagram
          ? t("editor.mermaid.diagramName")
          : String(node?.attrs.language || t("editor.block.code"));
  useLayoutEffect(() => {
    if (!host.current || request.kind !== "block") return;
    const view = mountFullscreenEditor(host.current, outer, request, setState);
    setInner(view);
    setState(view.state);
    if (!preview) view.focus();
    return () => view.destroy();
  }, [outer, request, preview]);
  return (
    <>
      <div
        className="flex min-h-16 shrink-0 items-center gap-1 border-b px-5 pr-16 max-sm:flex-wrap max-sm:gap-0 max-sm:px-2 max-sm:pb-1"
        onMouseDown={(event) => event.preventDefault()}
      >
        <DialogTitle className="mr-auto truncate pr-3 text-sm font-medium max-sm:basis-full max-sm:py-4 max-sm:pr-12 max-sm:pl-2">
          {title}
        </DialogTitle>
        {table && inner && state && <EditorTableTools view={inner} state={state} editor={editor} />}
        {(diagram || math) && (
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={split}
            className="aria-pressed:bg-accent"
            onClick={() => {
              if (
                !split &&
                request.kind === "math" &&
                request.element.matches("[data-math-flow]") &&
                outer.dom.contains(request.element) &&
                outer.editable
              ) {
                const pos = outer.posAtDOM(request.element, 0);
                outer.dispatch(
                  outer.state.tr.setSelection(NodeSelection.create(outer.state.doc, pos)),
                );
              }
              setSplit(!split);
            }}
          >
            <SquareCodeIcon />
            {t("editor.block.source")}
          </Button>
        )}
        {inner && !table && (!preview || split) && (
          <>
            <BlockTool
              label={t("editor.block.numbers")}
              icon={ListOrderedIcon}
              pressed={!!state && areCodeLineNumbersEnabled(state)}
              run={() => setCodeLineNumbersEnabled(inner, !areCodeLineNumbersEnabled(inner.state))}
            />
            <BlockTool
              label={t("editor.block.wrap")}
              icon={WrapTextIcon}
              pressed={wrap}
              run={() => setWrap(!wrap)}
            />
          </>
        )}
        {!table && !image && <CopyTool label={t("command.edit.copyCode")} read={() => source} />}
      </div>
      <div
        data-preview={preview || undefined}
        data-wide={table || split || undefined}
        className={cn(
          "flex min-h-0 flex-auto flex-col md:flex-row",
          preview && (math && !split ? "h-48" : "h-[min(52dvh,32rem)]"),
        )}
        style={
          image
            ? {
                height: `clamp(11rem, calc(${request.image.naturalHeight}px + 6.5rem), min(55dvh, 32rem))`,
              }
            : undefined
        }
      >
        {!image && (
          <div
            hidden={preview && !split}
            className="min-h-0 min-w-0 flex-1 overflow-auto border-border not-only:border-b only:border-0 md:not-only:border-r md:not-only:border-b-0"
          >
            {request.kind === "math" ? (
              <Textarea
                variant="editor"
                className="size-full p-6"
                aria-label={t("editor.block.source")}
                value={latex}
                readOnly={!outer.editable || !range}
                onChange={(event) => {
                  setLatex(event.target.value);
                  replaceProjectedMath(outer, event.target.value);
                }}
              />
            ) : (
              <div
                ref={host}
                className="leafdown-editor leafdown-fullscreen-editor"
                data-code-block-soft-wrap={wrap}
              />
            )}
          </div>
        )}
        {preview && (
          <Preview
            request={request}
            source={source}
            cell={!!range && isInTableCell(outer.state.doc.resolve(range.from))}
          />
        )}
      </div>
    </>
  );
}
