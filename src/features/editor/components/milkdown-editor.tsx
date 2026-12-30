import "@milkdown/kit/prose/tables/style/tables.css";
import "@milkdown/kit/prose/view/style/prosemirror.css";
import "katex/dist/katex.min.css";
import "./milkdown-editor.css";
import { editorViewCtx } from "@milkdown/kit/core";
import { ExternalLinkIcon, LinkIcon, UnlinkIcon, TypeIcon } from "lucide-react";
import { useLayoutEffect, useState, type Ref } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import type { DrawingState, DrawingScene } from "@/features/document";
import { supportsNativeFiles } from "@/features/storage";
import { useLocalization } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import {
  useMilkdownEditorInstance,
  type EditorViewState,
  type MilkdownEditorBridge,
} from "../hooks/useMilkdownEditorInstance";

import "./drawing.css";

import type { CodeBlockSetting } from "../plugins/codeBlockControls";
import type { DrawingRequest, DrawingRoot, FrameActions } from "../plugins/drawing";
import { openMarkdownLink } from "../plugins/linkActivation";
import type {
  DocumentFont,
  DocumentLineSpacing,
  DocumentTextSize,
} from "../utils/documentTypography";
import { DrawingHistory } from "../utils/drawingGeometry";
import type { HeadingOutlineState } from "../utils/headingOutline";
import { activateMarkdownLink, type MarkdownLinkContext } from "../utils/linkActivation";
import type { MarkdownReferenceContext } from "../utils/markdownReferences";
import { DrawingDialog, type DrawingDialogProps } from "./drawing-dialog";
import { EditorBlockInsertionMenu } from "./editor-block-insertion-menu";
import { EditorBlockTools } from "./editor-block-tools";
import { EditorCalloutTypePicker } from "./editor-callout-type-picker";
import { EditorCodeBlockLanguagePicker } from "./editor-code-block-language-picker";
import { EditorContextPopup } from "./editor-context-popup";
import { EditorControlTooltip } from "./editor-control-tooltip";
import { EditorFootnotePreview } from "./editor-footnote-preview";
import { EditorHexPreview } from "./editor-hex-preview";
import { EditorLinkPreview } from "./editor-link-preview";
import { EditorSearchPanel } from "./editor-search-panel";

export type { EditorViewState, MilkdownEditorBridge } from "../hooks/useMilkdownEditorInstance";

export interface MilkdownEditorProps extends Partial<MarkdownReferenceContext> {
  onRetryDrawing?: DrawingDialogProps["retry"];
  onSaveDrawing?: DrawingDialogProps["save"];
  onRemoveDrawing?: () => void;
  drawing?: DrawingState;
  onDrawingChange?: (scene: DrawingScene) => void;
  readOnly?: boolean;
  initialMarkdown: string;
  initialViewState?: EditorViewState | null;
  onBeforeHeadingJump?: () => void;
  onOpenMarkdownPath?: MarkdownLinkContext["onOpenMarkdownPath"];
  onReadMarkdownPath?: MarkdownLinkContext["onReadMarkdownPath"];
  wikiCompletionPaths?: string[];
  drawingPaths?: string[];
  className?: string;
  ref?: Ref<MilkdownEditorBridge>;
  onContentChanged?: () => void;
  onCommandStateChanged?: () => void;
  onDocumentStatusChanged?: () => void;
  onHeadingOutlineChanged?: (outline: HeadingOutlineState) => void;
  onCodeBlockSettingChange?: (setting: CodeBlockSetting, enabled: boolean) => void;
  autoPairBracketsAndQuotes?: boolean;
  displayCodeBlockLineNumbers?: boolean;
  hexColorPreview?: "underline" | "mixed";
  softWrapCodeBlocks?: boolean;
  documentFont?: DocumentFont;
  textSize?: DocumentTextSize;
  fullWidth?: boolean;
  lineSpacing?: DocumentLineSpacing;
}

export function MilkdownEditor({
  drawing,
  onRetryDrawing,
  onSaveDrawing,
  onRemoveDrawing,
  onDrawingChange,
  readOnly = false,
  initialMarkdown,
  initialViewState = null,
  documentPath = null,
  folderContextPath = null,
  onBeforeHeadingJump,
  onOpenMarkdownPath,
  onReadMarkdownPath,
  wikiCompletionPaths = [],
  drawingPaths = wikiCompletionPaths,
  className,
  ref,
  onContentChanged,
  onCommandStateChanged,
  onDocumentStatusChanged,
  onHeadingOutlineChanged,
  onCodeBlockSettingChange,
  autoPairBracketsAndQuotes = true,
  hexColorPreview = "underline",
  displayCodeBlockLineNumbers: numbered = false,
  softWrapCodeBlocks: wrapped = false,
  documentFont = "inter",
  textSize = 16,
  fullWidth,
  lineSpacing = "default",
}: MilkdownEditorProps) {
  const [local, setLocal] = useState<Partial<Record<CodeBlockSetting, boolean>>>({});
  const displayCodeBlockLineNumbers = onCodeBlockSettingChange
    ? numbered
    : (local.displayCodeBlockLineNumbers ?? numbered);
  const softWrapCodeBlocks = onCodeBlockSettingChange
    ? wrapped
    : (local.softWrapCodeBlocks ?? wrapped);
  const {
    toolsEditor,
    hexPreview,
    setHexPreview,
    applyCalloutType,
    applyCodeBlockLanguage,
    blockInsertionRequest,
    calloutTypeRequest,
    cancelCalloutType,
    cancelCodeBlockLanguage,
    chooseBlockInsertionCalloutType,
    chooseContextCalloutType,
    closeBlockInsertion,
    codeBlockLanguageRequest,
    closeContextPopup,
    commandState,
    contextPopupRequest,
    controlTooltipRequest,
    executeContextCommand,
    executeBlockInsertion,
    focusEditor,
    footnotePreviewRequest,
    linkPreviewRequest,
    readBlockInsertionCalloutTypes,
    readContextCalloutTypes,
    rootRef,
    search,
  } = useMilkdownEditorInstance({
    autoPairBracketsAndQuotes,
    displayCodeBlockLineNumbers,
    documentPath,
    folderContextPath,
    readOnly,
    initialMarkdown,
    initialViewState,
    localCodeSettings: !onCodeBlockSettingChange,
    onCodeBlockSettingChange:
      onCodeBlockSettingChange ??
      ((key, value) => setLocal((current) => ({ ...current, [key]: value }))),
    onContentChanged,
    onCommandStateChanged,
    onDocumentStatusChanged,
    onHeadingOutlineChanged,
    onBeforeHeadingJump,
    onOpenMarkdownPath,
    onReadMarkdownPath,
    softWrapCodeBlocks,
    wikiCompletionPaths,
    ref,
  });

  const canEditDrawing = !!onDrawingChange && supportsNativeFiles();
  const [history] = useState(() => new DrawingHistory());
  const { t } = useLocalization();
  const [actions, setActions] = useState<FrameActions | null>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !canEditDrawing) return;
    const show = (event: Event) => setActions((event as CustomEvent<FrameActions>).detail);
    const hide = (event: Event) =>
      setActions((current) =>
        current === (event as CustomEvent<FrameActions>).detail ? null : current,
      );
    root.addEventListener("drawing-select", show);
    root.addEventListener("drawing-deselect", hide);
    return () => {
      root.removeEventListener("drawing-select", show);
      root.removeEventListener("drawing-deselect", hide);
    };
  }, [rootRef, canEditDrawing]);
  const [request, setRequest] = useState<DrawingRequest | null>(null);
  useLayoutEffect(() => {
    const root = rootRef.current as DrawingRoot | null;
    if (!root || !canEditDrawing) return;
    root.changeDrawing =
      onDrawingChange &&
      ((next) => {
        if (root.drawing?.scene) history.addFromProse(root.drawing.scene, next);
        onDrawingChange(next);
      });
    return () => {
      root.changeDrawing = undefined;
    };
  }, [rootRef, onDrawingChange, history, canEditDrawing]);
  useLayoutEffect(() => {
    const root = rootRef.current as DrawingRoot | null;
    if (!root) return;
    root.drawing = drawing;
    root.dispatchEvent(new Event("drawing-refresh"));
    if (!canEditDrawing) return;
    const handle = (event: Event) => {
      event.preventDefault();
      setRequest((event as CustomEvent<DrawingRequest>).detail);
    };
    root.addEventListener("leafdown-drawing", handle);
    return () => {
      root.removeEventListener("leafdown-drawing", handle);
    };
  }, [rootRef, drawing, canEditDrawing]);
  return (
    <div
      className={cn("leafdown-editor", className)}
      data-read-only={readOnly || undefined}
      data-hex-preview={hexColorPreview}
      data-code-block-soft-wrap={softWrapCodeBlocks}
      data-document-font={documentFont}
      data-text-size={textSize}
      data-full-width={fullWidth || undefined}
      data-line-spacing={lineSpacing}
      data-search-open={search.state.open || undefined}
      data-testid="milkdown-editor-host"
    >
      <EditorSearchPanel search={search} />
      {canEditDrawing &&
        actions &&
        createPortal(
          (
            [
              ["surface", "drawing.open", ExternalLinkIcon],
              ["description", "drawing.describe", TypeIcon],
              ["relink", "drawing.relink", LinkIcon],
              ["unlink", "drawing.unlink", UnlinkIcon],
            ] as const
          ).map(([mode, label, Icon]) => (
            <Tooltip key={mode}>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t(label)}
                    onClick={(event) => {
                      event.stopPropagation();
                      actions.run(mode);
                    }}
                  >
                    <Icon />
                  </Button>
                }
              />
              <TooltipContent>{t(label)}</TooltipContent>
            </Tooltip>
          )),
          actions.container,
        )}
      {canEditDrawing && request && onDrawingChange && (
        <DrawingDialog
          save={onSaveDrawing}
          retry={onRetryDrawing}
          removeDrawing={onRemoveDrawing}
          paths={drawingPaths}
          documentPath={documentPath}
          openCard={(target) => {
            if (onOpenMarkdownPath)
              void activateMarkdownLink({
                documentPath,
                folderContextPath,
                onBeforeHeadingJump,
                onOpenMarkdownPath,
                target,
              });
          }}
          history={history}
          request={request}
          drawing={drawing}
          change={onDrawingChange}
          close={() => {
            setRequest(null);
            requestAnimationFrame(request.focus);
          }}
        />
      )}
      <div data-drawing-host="" ref={rootRef} className="min-h-full w-full" />
      <EditorContextPopup
        commandState={commandState}
        onChooseCalloutType={chooseContextCalloutType}
        onClose={closeContextPopup}
        onExecute={executeContextCommand}
        readCalloutTypes={readContextCalloutTypes}
        onReturnFocus={focusEditor}
        request={contextPopupRequest}
      />
      <EditorBlockInsertionMenu
        request={blockInsertionRequest}
        onChooseCalloutType={chooseBlockInsertionCalloutType}
        onClose={closeBlockInsertion}
        onExecute={executeBlockInsertion}
        onReturnFocus={focusEditor}
        readCalloutTypes={readBlockInsertionCalloutTypes}
      />
      <EditorCodeBlockLanguagePicker
        request={codeBlockLanguageRequest}
        onApply={applyCodeBlockLanguage}
        onCancel={cancelCodeBlockLanguage}
        onReturnFocus={focusEditor}
      />
      <EditorCalloutTypePicker
        request={calloutTypeRequest}
        onApply={applyCalloutType}
        onCancel={cancelCalloutType}
        onReturnFocus={focusEditor}
      />
      <EditorFootnotePreview request={footnotePreviewRequest} />
      {hexPreview && <EditorHexPreview request={hexPreview} onClose={() => setHexPreview(null)} />}
      {toolsEditor?.ctx && (
        <EditorBlockTools
          editor={toolsEditor}
          hidden={!!contextPopupRequest}
          openLink={(target) => void openMarkdownLink(toolsEditor.ctx.get(editorViewCtx), target)}
        />
      )}
      <EditorLinkPreview request={linkPreviewRequest} />
      <EditorControlTooltip request={controlTooltipRequest} />
    </div>
  );
}
