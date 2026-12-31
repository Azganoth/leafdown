import { editorViewCtx, serializerCtx } from "@milkdown/kit/core";
import { closeHistory } from "@milkdown/kit/prose/history";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";

import { handleUnexpectedError } from "@/lib/errors";
import { useLocalization } from "@/lib/i18n";
import { notifyWarning } from "@/lib/toast";

import {
  INACTIVE_EDITOR_COMMAND_STATE,
  READY_DISABLED_EDITOR_COMMAND_STATE,
  getEditorCommandState,
  runEditorCommand,
  type EditorCommandId,
  type EditorCommandState,
} from "../commands";
import {
  changeSearchQuery,
  chooseSearchMatch,
  closeSearch,
  findNext,
  findPrevious,
  focusChosenSearchMatch,
  applySearchReplacement,
  planSearchReplacement,
  readDocumentSearchMatches,
  replaceAllSearchMatches,
  replaceSearchMatch,
  setSearchMode,
} from "../commands/editing/search";
import {
  applyCalloutType as applyCalloutTypeToView,
  chooseCalloutType as chooseCalloutTypeInView,
  closeCalloutType as closeCalloutTypeInView,
  insertCalloutTypeAt,
  readCalloutTypeChoices,
  readCalloutTypeChoicesAt,
  type CalloutTypeChoice,
  type CalloutTypeChoices,
  type InsertCalloutChoice,
} from "../commands/formatting/callouts";
import {
  applyCodeBlockLanguage as applyCodeBlockLanguageToView,
  closeCodeBlockLanguage as closeCodeBlockLanguageInView,
} from "../commands/formatting/codeBlockLanguage";
import { insertBlockAtBoundary, type BoundaryInsertKind } from "../commands/inserting/blocks";
import { insertLinkTarget, prepareLinkDrop } from "../commands/inserting/links";
import type { BlockInsertionRequest } from "../plugins/blockSelectionInteraction";
import type { CalloutTypeRequest } from "../plugins/calloutType";
import { setCodeBlockSoftWrapEnabled, type CodeBlockSetting } from "../plugins/codeBlockControls";
import type { CodeBlockLanguageRequest } from "../plugins/codeBlockLanguage";
import { setCodeLineNumbersEnabled } from "../plugins/codeLineNumbers";
import { isContextPopupAdjustment, type ContextPopupRequest } from "../plugins/contextPopup";
import type { ControlTooltipRequest } from "../plugins/controlTooltip";
import type { FootnotePreviewRequest } from "../plugins/footnotePreview";
import type { HexPreviewRequest } from "../plugins/hexColorPreview";
import type { LinkPreviewRequest } from "../plugins/linkPreview";
import {
  CLOSED_EDITOR_SEARCH_STATE,
  type EditorSearchState,
  type SearchMode,
  type SearchQueryChange,
} from "../plugins/search";
import {
  finalizeSourceProjection,
  getSourceProjectionCanonicalState,
} from "../plugins/sourceProjection";
import type { HtmlExportSnapshot } from "../services/htmlExport";
import {
  createMilkdownEditor,
  getMilkdownEditorHtmlExportSnapshot,
  getMilkdownEditorMarkdown,
  getMilkdownEditorSettledMarkdown,
  type MilkdownEditorInstance,
} from "../utils/createMilkdownEditor";
import {
  getEditorDocumentStatus,
  INACTIVE_EDITOR_DOCUMENT_STATUS,
  type EditorDocumentStatus,
} from "../utils/documentStatus";
import {
  jumpToOutlineHeading,
  readHeadingOutline,
  type HeadingOutlineState,
} from "../utils/headingOutline";
import type { MarkdownLinkContext } from "../utils/linkActivation";
import type { MarkdownReferenceContext } from "../utils/markdownReferences";
import { findScrollingAncestor } from "../utils/scrollingAncestor";
import type { DocumentReplacementPlan } from "../utils/textReplacement";
import type {
  DocumentSearchMatches,
  SearchMatchTarget,
  TextSearchQuery,
} from "../utils/textSearch";
import { jumpToHeading, type HeadingTarget } from "../utils/wikiHeadings";

/** Carries the caret and focus across a remount that replaces the document text. */
export interface EditorViewState {
  scrollTop?: number;
  anchor: number;
  head: number;
  focused: boolean;
}

/** The search surface's view of the editor's search, and the actions it takes on it. */
export interface EditorSearchControls {
  state: EditorSearchState;
  replacement: string;
  changeQuery: (change: SearchQueryChange) => void;
  changeReplacement: (replacement: string) => void;
  close: () => void;
  findNext: () => void;
  findPrevious: () => void;
  replace: () => void;
  replaceAll: () => void;
  setMode: (mode: SearchMode) => void;
}

export interface MilkdownEditorBridge {
  getMarkdown: () => string | null;
  /** The Markdown `getMarkdown` would return, read without finalizing or committing anything. */
  getSettledMarkdown?: () => string | null;
  getHtmlExportSnapshot?: () => HtmlExportSnapshot | null;
  getCommandState?: () => EditorCommandState;
  getDocumentStatus?: () => EditorDocumentStatus;
  getViewState?: (options?: { navigation: boolean }) => EditorViewState | null;
  restoreLocation?: (location: EditorViewState) => void;
  /** Focuses the editor where its selection is, without scrolling. */
  focus?: () => void;
  prepareLinkDrop?: (left: number, top: number) => ReturnType<typeof prepareLinkDrop>;
  insertLink?: (label: string, target: string) => boolean;
  navigateToHeading?: (heading: HeadingTarget) => void;
  navigateToOutlineHeading?: (position: number) => boolean;
  runCommand?: (commandId: EditorCommandId) => boolean | Promise<boolean>;
  readCalloutTypes?: (choice: CalloutTypeChoice) => CalloutTypeChoices | null;
  chooseCalloutType?: (choice: CalloutTypeChoice, token: string) => boolean;
  /** The document's matches, or `null` while the editor is not ready. */
  readSearchMatches?: (
    query: TextSearchQuery,
    options: { finalizeProjection: boolean },
  ) => DocumentSearchMatches | null;
  /** Resolves once the editor is ready, to the chosen match's place, or `null` when it is gone. */
  chooseSearchMatch?: (query: TextSearchQuery, target: SearchMatchTarget) => Promise<number | null>;
  focusChosenSearchMatch?: () => void;
  /** What replacing every match would make of the document, or `null` while the editor is not ready. */
  planSearchReplacement?: (
    query: TextSearchQuery,
    replacement: string,
  ) => DocumentReplacementPlan | null;
  /** Replaces every match while the document still saves as `baseline`; see `applySearchReplacement`. */
  applySearchReplacement?: (
    query: TextSearchQuery,
    replacement: string,
    baseline: string,
  ) => number | null;
}

interface PendingSearchMatch {
  query: TextSearchQuery;
  target: SearchMatchTarget;
  resolve: (ordinal: number | null) => void;
}

interface UseMilkdownEditorInstanceOptions extends Partial<MarkdownReferenceContext> {
  autoPairBracketsAndQuotes?: boolean;
  displayCodeBlockLineNumbers?: boolean;
  readOnly?: boolean;
  initialMarkdown: string;
  initialViewState?: EditorViewState | null;
  localCodeSettings?: boolean;
  onCodeBlockSettingChange?: (setting: CodeBlockSetting, enabled: boolean) => void;
  onCommandStateChanged?: () => void;
  onContentChanged?: () => void;
  onDocumentStatusChanged?: () => void;
  onHeadingOutlineChanged?: (outline: HeadingOutlineState) => void;
  onBeforeHeadingJump?: () => void;
  onOpenMarkdownPath?: MarkdownLinkContext["onOpenMarkdownPath"];
  onReadMarkdownPath?: MarkdownLinkContext["onReadMarkdownPath"];
  softWrapCodeBlocks?: boolean;
  wikiCompletionPaths?: string[];
  ref?: Ref<MilkdownEditorBridge>;
}

const DEFAULT_OPEN_MARKDOWN_PATH: MarkdownLinkContext["onOpenMarkdownPath"] = () => false;

export const useMilkdownEditorInstance = ({
  autoPairBracketsAndQuotes = true,
  displayCodeBlockLineNumbers = false,
  documentPath = null,
  folderContextPath = null,
  readOnly = false,
  initialMarkdown,
  initialViewState = null,
  localCodeSettings,
  onCodeBlockSettingChange,
  onCommandStateChanged,
  onContentChanged,
  onDocumentStatusChanged,
  onHeadingOutlineChanged,
  onBeforeHeadingJump,
  onOpenMarkdownPath = DEFAULT_OPEN_MARKDOWN_PATH,
  onReadMarkdownPath,
  softWrapCodeBlocks = false,
  wikiCompletionPaths = [],
  ref,
}: UseMilkdownEditorInstanceOptions) => {
  const { t } = useLocalization();
  const translationRef = useRef(t);
  const rootRef = useRef<HTMLDivElement>(null);
  const [toolsEditor, setToolsEditor] = useState<MilkdownEditorInstance | null>(null);
  const editorRef = useRef<MilkdownEditorInstance | null>(null);
  const pendingNavigationRef = useRef<HeadingTarget | EditorViewState | null>(null);
  const pendingSearchMatchRef = useRef<PendingSearchMatch | null>(null);
  const [commandState, setCommandState] = useState<EditorCommandState>(
    INACTIVE_EDITOR_COMMAND_STATE,
  );
  const [contextPopupRequest, setContextPopupRequest] = useState<ContextPopupRequest | null>(null);
  const [blockInsertionRequest, setBlockInsertionRequest] = useState<BlockInsertionRequest | null>(
    null,
  );
  const blockInsertionRequestRef = useRef<BlockInsertionRequest | null>(null);
  const [footnotePreviewRequest, setFootnotePreviewRequest] =
    useState<FootnotePreviewRequest | null>(null);
  const [hexPreview, setHexPreview] = useState<HexPreviewRequest | null>(null);
  const [linkPreviewRequest, setLinkPreviewRequest] = useState<LinkPreviewRequest | null>(null);
  const [controlTooltipRequest, setControlTooltipRequest] = useState<ControlTooltipRequest | null>(
    null,
  );
  const [codeBlockLanguageRequest, setCodeBlockLanguageRequest] =
    useState<CodeBlockLanguageRequest | null>(null);
  const codeBlockLanguageOpenRef = useRef(false);
  const [calloutTypeRequest, setCalloutTypeRequest] = useState<CalloutTypeRequest | null>(null);
  const calloutTypeOpenRef = useRef(false);
  const [searchState, setSearchState] = useState<EditorSearchState>(CLOSED_EDITOR_SEARCH_STATE);
  const [searchReplacement, setSearchReplacement] = useState("");
  const searchFocusRequestRef = useRef<EditorSearchState["focusRequest"]>(null);
  const focusOriginRef = useRef<Element | null>(null);

  const commandStateRef = useRef<EditorCommandState>(INACTIVE_EDITOR_COMMAND_STATE);
  const documentStatusRef = useRef<EditorDocumentStatus>(INACTIVE_EDITOR_DOCUMENT_STATUS);
  const liveOptionsRef = useRef({
    autoPairBracketsAndQuotes,
    displayCodeBlockLineNumbers,
    documentPath,
    folderContextPath,
    initialMarkdown,
    initialViewState,
    localCodeSettings,
    onCodeBlockSettingChange,
    onCommandStateChanged,
    onContentChanged,
    onDocumentStatusChanged,
    onHeadingOutlineChanged,
    onBeforeHeadingJump,
    onOpenMarkdownPath,
    onReadMarkdownPath,
    softWrapCodeBlocks,
    wikiCompletionPaths,
  });
  const contextPopupOpenRef = useRef(false);
  const adjustingContextPopupRef = useRef(false);

  useLayoutEffect(() => {
    translationRef.current = t;
  }, [t]);

  useLayoutEffect(() => {
    liveOptionsRef.current = {
      autoPairBracketsAndQuotes,
      displayCodeBlockLineNumbers,
      documentPath,
      folderContextPath,
      initialMarkdown,
      initialViewState,
      localCodeSettings,
      onCodeBlockSettingChange,
      onCommandStateChanged,
      onContentChanged,
      onDocumentStatusChanged,
      onHeadingOutlineChanged,
      onBeforeHeadingJump,
      onOpenMarkdownPath,
      onReadMarkdownPath,
      softWrapCodeBlocks,
      wikiCompletionPaths,
    };
  }, [
    autoPairBracketsAndQuotes,
    displayCodeBlockLineNumbers,
    initialMarkdown,
    initialViewState,
    localCodeSettings,
    documentPath,
    folderContextPath,
    onCodeBlockSettingChange,
    onCommandStateChanged,
    onContentChanged,
    onDocumentStatusChanged,
    onHeadingOutlineChanged,
    onBeforeHeadingJump,
    onOpenMarkdownPath,
    onReadMarkdownPath,
    softWrapCodeBlocks,
    wikiCompletionPaths,
  ]);

  useLayoutEffect(() => {
    editorRef.current?.ctx
      ?.get(editorViewCtx)
      .dom.dispatchEvent(new Event("leafdown-reference-change"));
  }, [documentPath, folderContextPath]);

  useLayoutEffect(() => {
    const surface = toolsEditor?.ctx?.get(editorViewCtx).dom;
    if (!surface) return;
    surface.setAttribute(
      "aria-label",
      documentPath?.split(/[\\/]/u).pop() || t("session.untitledFileName"),
    );
    surface.setAttribute("role", "textbox");
    surface.setAttribute("aria-multiline", "true");
  }, [toolsEditor, documentPath, t]);

  useImperativeHandle(
    ref,
    () => ({
      getMarkdown: () => (editorRef.current ? getMilkdownEditorMarkdown(editorRef.current) : null),
      getSettledMarkdown: () =>
        editorRef.current?.ctx ? getMilkdownEditorSettledMarkdown(editorRef.current) : null,
      getHtmlExportSnapshot: () =>
        editorRef.current?.ctx ? getMilkdownEditorHtmlExportSnapshot(editorRef.current) : null,
      getCommandState: () => commandStateRef.current,
      getDocumentStatus: () => documentStatusRef.current,
      getViewState: (options) => {
        if (!editorRef.current?.ctx) {
          return null;
        }

        const view = editorRef.current.ctx.get(editorViewCtx);
        if (options?.navigation) {
          const { anchor, head } =
            getSourceProjectionCanonicalState(view.state) ?? view.state.selection;
          return {
            anchor,
            head,
            focused: true,
            scrollTop: findScrollingAncestor(view.dom)?.scrollTop,
          };
        }
        const { anchor, head } = view.state.selection;
        return { anchor, head, focused: view.hasFocus() };
      },
      prepareLinkDrop: (left, top) =>
        editorRef.current?.ctx
          ? prepareLinkDrop(editorRef.current.ctx.get(editorViewCtx), left, top)
          : null,
      insertLink: (label, target) => {
        if (!editorRef.current?.ctx) {
          return false;
        }

        return insertLinkTarget(editorRef.current.ctx.get(editorViewCtx), { label, target });
      },
      restoreLocation: (location) => {
        if (!editorRef.current?.ctx) {
          pendingNavigationRef.current = location;
          return;
        }
        finalizeSourceProjection(editorRef.current.ctx.get(editorViewCtx));
        restoreViewState(editorRef.current, location);
      },
      navigateToHeading: (heading) => {
        if (!editorRef.current?.ctx) {
          pendingNavigationRef.current = heading;
          return;
        }
        if (!jumpToHeading(editorRef.current.ctx.get(editorViewCtx), heading)) {
          notifyWarning(
            translationRef.current("editor.link.missingHeading"),
            typeof heading === "string" ? heading : heading.fragment,
          );
        }
      },
      navigateToOutlineHeading: (position) => {
        if (!editorRef.current?.ctx) return false;
        return jumpToOutlineHeading(editorRef.current.ctx.get(editorViewCtx), position);
      },
      runCommand: (commandId) => {
        if (!editorRef.current) {
          return false;
        }

        return runEditorCommand(editorRef.current, commandId);
      },
      readCalloutTypes: (choice) =>
        editorRef.current?.ctx
          ? readCalloutTypeChoices(editorRef.current.ctx.get(editorViewCtx).state, choice)
          : null,
      chooseCalloutType: (choice, token) => {
        if (!editorRef.current?.ctx) {
          return false;
        }

        const view = editorRef.current.ctx.get(editorViewCtx);

        view.focus();

        return chooseCalloutTypeInView(view, choice, token);
      },
      readSearchMatches: (query, options) => {
        if (!editorRef.current?.ctx) {
          return null;
        }

        return readDocumentSearchMatches(editorRef.current.ctx.get(editorViewCtx), query, options);
      },
      chooseSearchMatch: (query, target) => {
        if (editorRef.current?.ctx) {
          return Promise.resolve(
            chooseSearchMatch(editorRef.current.ctx.get(editorViewCtx), query, target),
          );
        }

        pendingSearchMatchRef.current?.resolve(null);

        return new Promise((resolve) => {
          pendingSearchMatchRef.current = { query, target, resolve };
        });
      },
      focus: () => {
        if (editorRef.current?.ctx) {
          editorRef.current.ctx.get(editorViewCtx).focus();
        } else {
          focusOriginRef.current = document.activeElement;
        }
      },
      focusChosenSearchMatch: () => {
        if (editorRef.current?.ctx) {
          focusChosenSearchMatch(editorRef.current.ctx.get(editorViewCtx));
        }
      },
      planSearchReplacement: (query, replacement) => {
        const ctx = editorRef.current?.ctx;

        return ctx
          ? planSearchReplacement(
              ctx.get(editorViewCtx),
              query,
              replacement,
              ctx.get(serializerCtx),
            )
          : null;
      },
      applySearchReplacement: (query, replacement, baseline) => {
        const ctx = editorRef.current?.ctx;

        return ctx
          ? applySearchReplacement(
              ctx.get(editorViewCtx),
              query,
              replacement,
              baseline,
              ctx.get(serializerCtx),
            )
          : null;
      },
    }),
    [],
  );

  const closeContextPopup = useCallback(() => {
    contextPopupOpenRef.current = false;
    setContextPopupRequest(null);
  }, []);

  const requestContextPopup = useCallback((request: ContextPopupRequest) => {
    contextPopupOpenRef.current = true;
    setContextPopupRequest(request);
  }, []);

  const closeBlockInsertion = useCallback(() => {
    blockInsertionRequestRef.current?.onDismiss();
    blockInsertionRequestRef.current = null;
    setBlockInsertionRequest(null);
  }, []);

  const executeBlockInsertion = useCallback(
    (kind: BoundaryInsertKind) => {
      const request = blockInsertionRequest;
      const editor = editorRef.current;
      closeBlockInsertion();
      if (!request || !editor?.ctx) return;
      const view = editor.ctx.get(editorViewCtx);
      if (view.state.doc === request.document) {
        insertBlockAtBoundary(view, request.boundary, kind);
      }
      view.focus();
    },
    [blockInsertionRequest, closeBlockInsertion],
  );

  const readBlockInsertionCalloutTypes = useCallback(() => {
    const editor = editorRef.current;
    if (!blockInsertionRequest || !editor?.ctx) return null;
    const { state } = editor.ctx.get(editorViewCtx);
    return state.doc === blockInsertionRequest.document
      ? readCalloutTypeChoicesAt(state, blockInsertionRequest.boundary)
      : null;
  }, [blockInsertionRequest]);

  const chooseBlockInsertionCalloutType = useCallback(
    (choice: InsertCalloutChoice, token: string) => {
      const request = blockInsertionRequest;
      const editor = editorRef.current;
      closeBlockInsertion();
      if (!request || !editor?.ctx) return;
      const view = editor.ctx.get(editorViewCtx);
      if (view.state.doc === request.document) {
        insertCalloutTypeAt(view, request.boundary, choice, token);
      }
      view.focus();
    },
    [blockInsertionRequest, closeBlockInsertion],
  );

  const closeFootnotePreview = useCallback(() => setFootnotePreviewRequest(null), []);
  const closeLinkPreview = useCallback(() => setLinkPreviewRequest(null), []);
  const closeControlTooltip = useCallback(() => setControlTooltipRequest(null), []);

  const requestCodeBlockLanguage = useCallback(
    (request: CodeBlockLanguageRequest) => {
      closeContextPopup();
      codeBlockLanguageOpenRef.current = true;
      setCodeBlockLanguageRequest(request);
    },
    [closeContextPopup],
  );

  const releaseCodeBlockLanguage = useCallback(() => {
    codeBlockLanguageOpenRef.current = false;
    setCodeBlockLanguageRequest(null);
  }, []);

  const cancelCodeBlockLanguage = useCallback(() => {
    const editor = editorRef.current;

    if (editor?.ctx) {
      closeCodeBlockLanguageInView(editor.ctx.get(editorViewCtx));
    }

    releaseCodeBlockLanguage();
  }, [releaseCodeBlockLanguage]);

  const applyCodeBlockLanguage = useCallback(
    (language: string) => {
      const request = codeBlockLanguageRequest;
      const editor = editorRef.current;

      if (!request || !editor?.ctx) {
        return false;
      }

      return applyCodeBlockLanguageToView(editor.ctx.get(editorViewCtx), request, language);
    },
    [codeBlockLanguageRequest],
  );

  const requestCalloutType = useCallback(
    (request: CalloutTypeRequest) => {
      closeContextPopup();
      calloutTypeOpenRef.current = true;
      setCalloutTypeRequest(request);
    },
    [closeContextPopup],
  );

  const releaseCalloutType = useCallback(() => {
    calloutTypeOpenRef.current = false;
    setCalloutTypeRequest(null);
  }, []);

  const cancelCalloutType = useCallback(() => {
    const editor = editorRef.current;

    if (editor?.ctx) {
      closeCalloutTypeInView(editor.ctx.get(editorViewCtx));
    }

    releaseCalloutType();
  }, [releaseCalloutType]);

  const applyCalloutType = useCallback(
    (token: string) => {
      const request = calloutTypeRequest;
      const editor = editorRef.current;

      if (!request || !editor?.ctx) {
        return false;
      }

      return applyCalloutTypeToView(editor.ctx.get(editorViewCtx), request, token);
    },
    [calloutTypeRequest],
  );

  // A footnote reference can sit in a link label, so the two previews replace rather than stack.
  const requestFootnotePreview = useCallback((request: FootnotePreviewRequest) => {
    setLinkPreviewRequest(null);
    setFootnotePreviewRequest(request);
  }, []);

  const requestLinkPreview = useCallback((request: LinkPreviewRequest) => {
    setFootnotePreviewRequest(null);
    setLinkPreviewRequest(request);
  }, []);

  const focusEditor = useCallback(() => {
    const editor = editorRef.current;

    if (!editor?.ctx) {
      return;
    }

    try {
      editor.ctx.get(editorViewCtx).focus();
    } catch (error) {
      handleUnexpectedError(error, "focusEditor");
    }
  }, []);

  const updateCommandState = useCallback((nextCommandState: EditorCommandState) => {
    commandStateRef.current = nextCommandState;
    setCommandState(nextCommandState);
    liveOptionsRef.current.onCommandStateChanged?.();
  }, []);

  const updateDocumentStatus = useCallback((nextDocumentStatus: EditorDocumentStatus) => {
    documentStatusRef.current = nextDocumentStatus;
    liveOptionsRef.current.onDocumentStatusChanged?.();
  }, []);

  const runFromContextPopup = useCallback(
    (
      run: (editor: MilkdownEditorInstance) => boolean | Promise<boolean>,
      operation: string,
      keepOpen = false,
    ) => {
      const editor = editorRef.current;

      if (!editor) {
        return;
      }

      const execute = () => {
        void Promise.resolve(run(editor)).catch((error) => handleUnexpectedError(error, operation));
      };
      if (keepOpen) {
        const view = editor.ctx.get(editorViewCtx);
        adjustingContextPopupRef.current = true;
        try {
          view.dispatch(closeHistory(view.state.tr));
          execute();
          view.dispatch(closeHistory(view.state.tr));
        } finally {
          adjustingContextPopupRef.current = false;
        }
        return;
      }
      closeContextPopup();
      execute();
      window.requestAnimationFrame(() => {
        if (
          editorRef.current === editor &&
          !contextPopupOpenRef.current &&
          !codeBlockLanguageOpenRef.current &&
          !calloutTypeOpenRef.current &&
          document.activeElement === document.body
        ) {
          focusEditor();
        }
      });
    },
    [closeContextPopup, focusEditor],
  );

  const executeContextCommand = useCallback(
    (commandId: EditorCommandId) =>
      runFromContextPopup(
        (editor) => runEditorCommand(editor, commandId),
        "runEditorContextCommand",
        isContextPopupAdjustment(commandId),
      ),
    [runFromContextPopup],
  );

  const readContextCalloutTypes = useCallback((choice: CalloutTypeChoice) => {
    const editor = editorRef.current;

    return editor?.ctx ? readCalloutTypeChoices(editor.ctx.get(editorViewCtx).state, choice) : null;
  }, []);

  const chooseContextCalloutType = useCallback(
    (choice: CalloutTypeChoice, token: string) =>
      runFromContextPopup(
        (editor) => chooseCalloutTypeInView(editor.ctx.get(editorViewCtx), choice, token),
        "chooseEditorContextCalloutType",
      ),
    [runFromContextPopup],
  );

  useEffect(() => {
    const root = rootRef.current;

    if (!root) {
      return undefined;
    }

    let disposed = false;
    let activeEditor: MilkdownEditorInstance | null = null;
    const isActiveEditorCallback = () => !disposed && editorRef.current === activeEditor;

    const createEditor = async () => {
      if (disposed) return;

      const editor = await createMilkdownEditor({
        root,
        readOnly,
        initialMarkdown: liveOptionsRef.current.initialMarkdown,
        contextPopup: {
          isAdjusting: () => adjustingContextPopupRef.current,
          isOpen: () => contextPopupOpenRef.current,
          onClose: closeContextPopup,
          onRequest: requestContextPopup,
        },
        blockInsertion: {
          onRequest: (request) => {
            closeContextPopup();
            blockInsertionRequestRef.current?.onDismiss();
            blockInsertionRequestRef.current = request;
            setBlockInsertionRequest(request);
          },
        },
        footnotePreview: {
          onClose: closeFootnotePreview,
          onRequest: requestFootnotePreview,
        },
        onHexPreview: setHexPreview,
        localCodeSettings: () => liveOptionsRef.current.localCodeSettings ?? false,
        linkPreview: {
          onClose: closeLinkPreview,
          onRequest: requestLinkPreview,
        },
        controlTooltip: {
          onClose: closeControlTooltip,
          onRequest: setControlTooltipRequest,
        },
        codeBlockLanguage: {
          onClose: releaseCodeBlockLanguage,
          onRequest: requestCodeBlockLanguage,
        },
        calloutType: {
          onClose: releaseCalloutType,
          onRequest: requestCalloutType,
        },
        search: {
          onStateChanged: (nextSearchState) => {
            if (!isActiveEditorCallback()) {
              return;
            }

            // Search takes focus into its own surface, which a popup on the selection would
            // otherwise stand over.
            if (nextSearchState.focusRequest !== searchFocusRequestRef.current) {
              searchFocusRequestRef.current = nextSearchState.focusRequest;
              closeContextPopup();
            }

            setSearchState(nextSearchState);
          },
        },
        getMarkdownReferenceContext: () => ({
          documentPath: liveOptionsRef.current.documentPath,
          folderContextPath: liveOptionsRef.current.folderContextPath,
        }),
        isAutoPairEnabled: () => liveOptionsRef.current.autoPairBracketsAndQuotes,
        areCodeLineNumbersEnabled: () => liveOptionsRef.current.displayCodeBlockLineNumbers,
        isCodeBlockSoftWrapEnabled: () => liveOptionsRef.current.softWrapCodeBlocks,
        onCodeBlockSettingChange: (setting, enabled) =>
          liveOptionsRef.current.onCodeBlockSettingChange?.(setting, enabled),
        onContentChanged: () => {
          if (isActiveEditorCallback()) {
            liveOptionsRef.current.onContentChanged?.();
          }
        },
        onCommandStateChanged: (nextCommandState) => {
          if (isActiveEditorCallback()) {
            updateCommandState(nextCommandState);
          }
        },
        onDocumentStatusChanged: (nextDocumentStatus) => {
          if (isActiveEditorCallback()) {
            updateDocumentStatus(nextDocumentStatus);
          }
        },
        onHeadingOutlineChanged: (outline) => {
          if (isActiveEditorCallback()) {
            liveOptionsRef.current.onHeadingOutlineChanged?.(outline);
          }
        },
        onBeforeHeadingJump: () => {
          if (isActiveEditorCallback()) liveOptionsRef.current.onBeforeHeadingJump?.();
        },
        onOpenMarkdownPath: (path, heading) => {
          if (!isActiveEditorCallback()) {
            return false;
          }

          return heading
            ? liveOptionsRef.current.onOpenMarkdownPath(path, heading)
            : liveOptionsRef.current.onOpenMarkdownPath(path);
        },
        onReadMarkdownPath: (path, live) =>
          liveOptionsRef.current.onReadMarkdownPath?.(path, live) ??
          Promise.reject(new Error("Markdown reader is unavailable.")),
        getWikiCompletionPaths: () => liveOptionsRef.current.wikiCompletionPaths,
      });

      activeEditor = editor;

      if (disposed) {
        void editor.destroy();
        return;
      }

      await editor.create();

      if (disposed) {
        void editor.destroy();
        return;
      }

      editorRef.current = editor;
      setToolsEditor(editor);
      syncCodeBlockSettings(
        editor,
        liveOptionsRef.current.displayCodeBlockLineNumbers,
        liveOptionsRef.current.softWrapCodeBlocks,
      );
      restoreViewState(editor, liveOptionsRef.current.initialViewState);
      const origin = focusOriginRef.current;
      focusOriginRef.current = null;
      if (
        origin &&
        !root.closest("[hidden], [inert]") &&
        (document.activeElement === origin ||
          document.activeElement === document.body ||
          document.activeElement?.closest('[role="menubar"]'))
      ) {
        editor.ctx.get(editorViewCtx).focus();
      }
      if (pendingNavigationRef.current) {
        const heading = pendingNavigationRef.current;
        pendingNavigationRef.current = null;
        if (typeof heading === "object" && "anchor" in heading) {
          restoreViewState(editor, heading);
        } else if (!jumpToHeading(editor.ctx.get(editorViewCtx), heading)) {
          notifyWarning(
            translationRef.current("editor.link.missingHeading"),
            typeof heading === "string" ? heading : heading.fragment,
          );
        }
      }
      if (pendingSearchMatchRef.current) {
        const { query, resolve, target } = pendingSearchMatchRef.current;
        pendingSearchMatchRef.current = null;
        resolve(chooseSearchMatch(editor.ctx.get(editorViewCtx), query, target));
      }
      updateCommandState(readEditorCommandState(editor));
      updateDocumentStatus(readEditorDocumentStatus(editor));
      liveOptionsRef.current.onHeadingOutlineChanged?.(
        readHeadingOutline(editor.ctx.get(editorViewCtx)),
      );
    };

    void createEditor().catch((error) => handleUnexpectedError(error, "createMilkdownEditor"));

    return () => {
      disposed = true;
      pendingSearchMatchRef.current?.resolve(null);
      pendingSearchMatchRef.current = null;

      if (editorRef.current) {
        void editorRef.current.destroy();
        editorRef.current = null;
        setToolsEditor(null);
      }

      closeContextPopup();
      closeBlockInsertion();
      closeFootnotePreview();
      closeLinkPreview();
      closeControlTooltip();
      releaseCodeBlockLanguage();
      releaseCalloutType();
      setSearchState(CLOSED_EDITOR_SEARCH_STATE);
    };
  }, [
    closeContextPopup,
    closeBlockInsertion,
    closeFootnotePreview,
    closeLinkPreview,
    closeControlTooltip,
    releaseCalloutType,
    releaseCodeBlockLanguage,
    readOnly,
    requestCalloutType,
    requestCodeBlockLanguage,
    requestContextPopup,
    requestFootnotePreview,
    requestLinkPreview,
    updateCommandState,
    updateDocumentStatus,
  ]);

  useEffect(() => {
    if (editorRef.current) {
      syncCodeBlockSettings(editorRef.current, displayCodeBlockLineNumbers, softWrapCodeBlocks);
    }
  }, [displayCodeBlockLineNumbers, softWrapCodeBlocks]);

  const runSearch = (run: (view: EditorView) => unknown) => {
    const editor = editorRef.current;

    if (!editor?.ctx) {
      return;
    }

    try {
      run(editor.ctx.get(editorViewCtx));
    } catch (error) {
      handleUnexpectedError(error, "runEditorSearch");
    }
  };

  const search: EditorSearchControls = {
    state: searchState,
    replacement: searchReplacement,
    changeQuery: (change) => runSearch((view) => changeSearchQuery(view, change)),
    changeReplacement: setSearchReplacement,
    close: () => runSearch(closeSearch),
    findNext: () => runSearch(findNext),
    findPrevious: () => runSearch(findPrevious),
    replace: () => runSearch((view) => replaceSearchMatch(view, searchReplacement)),
    replaceAll: () => runSearch((view) => replaceAllSearchMatches(view, searchReplacement)),
    setMode: (mode) => runSearch((view) => setSearchMode(view, mode)),
  };

  return {
    toolsEditor,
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
    executeContextCommand,
    executeBlockInsertion,
    focusEditor,
    footnotePreviewRequest,
    hexPreview,
    setHexPreview,
    linkPreviewRequest,
    controlTooltipRequest,
    readBlockInsertionCalloutTypes,
    readContextCalloutTypes,
    rootRef,
    search,
  };
};

// A setting can change while the editor is still being created, after its state has read the
// value it started with, so the value in effect is applied again once the editor is ready.
const syncCodeBlockSettings = (
  editor: MilkdownEditorInstance,
  lineNumbers: boolean,
  softWrap: boolean,
) => {
  if (!editor.ctx) {
    return;
  }

  try {
    const view = editor.ctx.get(editorViewCtx);
    setCodeLineNumbersEnabled(view, lineNumbers);
    setCodeBlockSoftWrapEnabled(view, softWrap);
  } catch (error) {
    handleUnexpectedError(error, "syncCodeBlockSettings");
  }
};

// The replacement text can be shorter or shaped differently, so each end moves to the nearest
// position that can hold a text selection.
const restoreViewState = (editor: MilkdownEditorInstance, viewState: EditorViewState | null) => {
  if (!viewState || !editor.ctx) {
    return;
  }

  try {
    const view = editor.ctx.get(editorViewCtx);
    const { doc } = view.state;
    const resolve = (position: number) =>
      doc.resolve(Math.min(Math.max(position, 0), doc.content.size));

    if (viewState.focused) {
      view.focus();
    }

    const transaction = view.state.tr.setSelection(
      TextSelection.between(resolve(viewState.anchor), resolve(viewState.head)),
    );
    const viewport = findScrollingAncestor(view.dom);
    if (viewport && viewState.scrollTop !== undefined) {
      view.dispatch(transaction);
      viewport.scrollTop = viewState.scrollTop;
    } else {
      view.dispatch(transaction.scrollIntoView());
    }
  } catch (error) {
    handleUnexpectedError(error, "restoreEditorViewState");
  }
};

const readEditorCommandState = (editor: MilkdownEditorInstance) => {
  if (!editor.ctx) {
    return READY_DISABLED_EDITOR_COMMAND_STATE;
  }

  try {
    return getEditorCommandState(editor.ctx.get(editorViewCtx));
  } catch (error) {
    handleUnexpectedError(error, "readEditorCommandState");
    return READY_DISABLED_EDITOR_COMMAND_STATE;
  }
};

const readEditorDocumentStatus = (editor: MilkdownEditorInstance) => {
  if (!editor.ctx) {
    return INACTIVE_EDITOR_DOCUMENT_STATUS;
  }

  try {
    return getEditorDocumentStatus(editor.ctx.get(editorViewCtx).state);
  } catch (error) {
    handleUnexpectedError(error, "readEditorDocumentStatus");
    return INACTIVE_EDITOR_DOCUMENT_STATUS;
  }
};
