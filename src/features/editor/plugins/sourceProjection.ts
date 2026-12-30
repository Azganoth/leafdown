import {
  ParserReady,
  SerializerReady,
  parserCtx,
  remarkCtx,
  serializerCtx,
} from "@milkdown/kit/core";
import { customInputRulesKey } from "@milkdown/kit/prose";
import { closeHistory, isHistoryTransaction } from "@milkdown/kit/prose/history";
import { DOMParser, type Node as ProseMirrorNode, type Slice } from "@milkdown/kit/prose/model";
import type { EditorState, Selection, Transaction } from "@milkdown/kit/prose/state";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import { AddMarkStep, RemoveMarkStep } from "@milkdown/kit/prose/transform";
import type { EditorProps, EditorView } from "@milkdown/kit/prose/view";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { $prose, $proseAsync } from "@milkdown/kit/utils";

import { TEXT_HTML_MIME_TYPE, TEXT_PLAIN_MIME_TYPE } from "@/lib/mime";

import { hexColorDecorations } from "../utils/hexColor";
import {
  applyLiteralSourceProjectionEdit,
  createLiteralSourceProjectionSlice,
  createMarkSourceProjectionAdapter,
  createSourceProjectionProbeState,
  decodeSourceProjectionEscapes,
  findSourceProjectionInsertionCandidate,
  findSourceProjectionEscapedLiteralSourceCommit,
  findSourceProjectionLiteralSourceCommit,
  findSourceProjectionTarget,
  type LiteralSourceCommit,
  type SourceProjectionAdapter,
  type SourceProjectionEntryContext,
  type SourceProjectionEdit,
  type SourceProjectionPresentationPreview,
  type SourceProjectionTarget,
  type SourceProjectionTargetMatch,
} from "../utils/sourceProjectionAdapters";
import {
  createBoundarySourceProjectionAdapter,
  isBoundarySourceProjectionTarget,
} from "../utils/sourceProjectionBoundaryAdapter";
import { createCharacterReferenceSourceProjectionAdapter } from "../utils/sourceProjectionCharacterReferenceAdapter";
import { createCitationSourceProjectionAdapter } from "../utils/sourceProjectionCitationAdapter";
import { createEscapeSourceProjectionAdapter } from "../utils/sourceProjectionEscapeAdapter";
import { createFootnoteReferenceSourceProjectionAdapter } from "../utils/sourceProjectionFootnoteReferenceAdapter";
import { createHtmlSourceProjectionAdapter } from "../utils/sourceProjectionHtmlAdapter";
import { createImageSourceProjectionAdapter } from "../utils/sourceProjectionImageAdapter";
import { createLinkSourceProjectionAdapter } from "../utils/sourceProjectionLinkAdapter";
import { createMathSourceProjectionAdapter } from "../utils/sourceProjectionMathAdapter";
import { createWikiLinkSourceProjectionAdapter } from "../utils/sourceProjectionWikiLinkAdapter";
import { getRangeText, getTextBetween, type TextRange } from "../utils/textRanges";

const EMPTY_PROJECTION_STATE: SourceProjectionPluginState = {
  pendingCommit: null,
  protectedRanges: [],
  session: null,
  suppressedSelection: null,
  writtenRanges: [],
};

export const leafdownSourceProjectionPluginKey = new PluginKey<SourceProjectionPluginState>(
  "leafdownSourceProjection",
);
export const SOURCE_PROJECTION_ENTRY_SUPPRESSION_META = "leafdownSourceProjectionSkipEntry";
export const SOURCE_PROJECTION_HTML_POINTER_SOURCE_OFFSET_META =
  "leafdownSourceProjectionHtmlPointerSourceOffset";
export const SOURCE_PROJECTION_IMAGE_POINTER_ENTRY_META =
  "leafdownSourceProjectionImagePointerEntry";
export const SOURCE_PROJECTION_RESTRUCTURE_META = "leafdownSourceProjectionRestructure";
const SOURCE_PROJECTION_SUPPRESSED_HISTORY_META = "leafdownSourceProjectionSuppressedHistory";
const SOURCE_PROJECTION_DEFERRED_COMMIT_META = "leafdownSourceProjectionDeferredCommit";
const SOURCE_PROJECTION_APPENDED_META = "leafdownSourceProjectionAppended";

const INLINE_BREAK_NODE_NAME = "hardbreak";

interface ProjectionHistoryEntry {
  anchorOffset: number;
  headOffset: number;
  source: string;
}

interface ProjectionSession extends TextRange {
  adapter: SourceProjectionAdapter;
  redoStack: ProjectionHistoryEntry[];
  target: SourceProjectionTarget;
  undoStack: ProjectionHistoryEntry[];
}

interface PendingProjectionCommit extends TextRange {
  consumedEscape: boolean;
  replacement: Slice;
  selectionAnchor: number | null;
  selectionHead: number | null;
  suppressedSelection: SuppressedProjectionSelection | null;
}

interface SuppressedProjectionSelection {
  anchor: number;
  head: number;
}

interface SourceProvenance {
  protectedRanges: TextRange[];
  writtenRanges: TextRange[];
}

interface SourceProjectionPluginState extends SourceProvenance {
  pendingCommit: PendingProjectionCommit | null;
  session: ProjectionSession | null;
  suppressedSelection: SuppressedProjectionSelection | null;
}

type ProjectionSessionState = Omit<SourceProjectionPluginState, keyof SourceProvenance>;

type ProjectionHistoryDirection = "redo" | "undo";

type ProjectionMeta =
  | { type: "enter"; session: ProjectionSession }
  | { type: "enterFromUserEdit"; session: ProjectionSession }
  | { type: "userEdit"; previousEntry: ProjectionHistoryEntry }
  | { type: "localUndo"; currentEntry: ProjectionHistoryEntry }
  | { type: "localRedo"; currentEntry: ProjectionHistoryEntry }
  | {
      type: "restoreBeforeCommit";
      pendingCommit: PendingProjectionCommit | null;
      suppressedSelection: SuppressedProjectionSelection | null;
    }
  | {
      type: "commitAfterRestore";
      escapedRange: TextRange | null;
      suppressedSelection: SuppressedProjectionSelection | null;
    };

export const createSourceProjectionProsePlugin = (adapters: readonly SourceProjectionAdapter[]) => {
  let compositionSource: string | null = null;
  let keyboardEntryDirection: SourceProjectionEntryContext["direction"] = null;

  return new Plugin<SourceProjectionPluginState>({
    key: leafdownSourceProjectionPluginKey,
    appendTransaction: (transactions, oldState, newState) => {
      const transaction = appendProjectionTransaction(
        transactions,
        oldState,
        newState,
        adapters,
        keyboardEntryDirection,
      );

      return transaction?.setMeta(SOURCE_PROJECTION_APPENDED_META, true) ?? null;
    },
    // A change captured in native history while the document holds projected source replays
    // against coordinates the commit discards. `filterTransaction` is the only hook that runs
    // before the history plugin reads the meta.
    filterTransaction: (transaction, state) => {
      // Consecutive history steps can restore a caret at the end of a mark. If it spans the
      // selection, keep the range so projecting its delimiters cannot remap the next step.
      const { selection } = state;
      if (
        isHistoryTransaction(transaction) &&
        selection instanceof TextSelection &&
        !selection.empty &&
        transaction.selection.empty &&
        transaction.selection.head === selection.to &&
        transaction.steps.length > 0 &&
        transaction.steps.every(
          (step) =>
            (step instanceof AddMarkStep || step instanceof RemoveMarkStep) &&
            step.from === selection.from &&
            step.to === selection.to,
        )
      ) {
        transaction.setSelection(
          TextSelection.create(transaction.doc, selection.anchor, selection.head),
        );
      }

      if (transaction.docChanged && hasActiveSourceProjection(state)) {
        const { session } = getSourceProjectionState(state);

        // The appended clean restore maps this native history event onto canonical content.
        if (session && shouldFinalizeProjectionAfterTransaction(transaction, state, session)) {
          return true;
        }

        transaction.setMeta("addToHistory", false);

        if (!getProjectionMeta(transaction)) {
          transaction.setMeta(SOURCE_PROJECTION_SUPPRESSED_HISTORY_META, true);
        }
      }

      return true;
    },
    props: {
      decorations: (state) => createProjectionDecorations(state),
      handleDOMEvents: {
        compositionend: (view) => {
          const previousSource = compositionSource;

          compositionSource = null;

          if (previousSource !== null) {
            normalizeProjectionComposition(view, previousSource);
          }

          return false;
        },
        compositionstart: (view) => {
          const { session } = getSourceProjectionState(view.state);

          compositionSource = session ? getProjectionSource(view.state, session) : null;

          return false;
        },
        keyup: (_view, event) => {
          if (getKeyboardEntryDirection(event.key)) {
            keyboardEntryDirection = null;
          }

          return false;
        },
        paste: (view, event) => handleProjectionPaste(view, event),
      },
      handleDrop: handleProjectionDrop,
      handleKeyDown: (view, event) => {
        keyboardEntryDirection = getKeyboardEntryDirection(event.key);
        const handled = handleProjectionKeyDown(view, event);

        if (handled) {
          keyboardEntryDirection = null;
        }

        return handled;
      },
      handlePaste: (view, event, slice) => handleProjectionPaste(view, event, slice),
      handleTextInput: (view, from, to, text) =>
        handleProjectionTextInput(view, from, to, text, adapters),
    },
    state: {
      init: () => EMPTY_PROJECTION_STATE,
      apply: (transaction, pluginState, oldState, newState) =>
        applyProjectionTransaction(transaction, pluginState, oldState, newState, adapters),
    },
  });
};

export const createLeafdownSourceProjectionPlugin = () =>
  $proseAsync(async (ctx) => {
    await Promise.all([ctx.wait(ParserReady), ctx.wait(SerializerReady)]);

    const parser = ctx.get(parserCtx);
    const remark = ctx.get(remarkCtx);
    const serializer = ctx.get(serializerCtx);

    const objectAdapters = [
      createWikiLinkSourceProjectionAdapter(parser),
      createLinkSourceProjectionAdapter({
        parser,
        remark,
        serializer,
      }),
      createMarkSourceProjectionAdapter({
        parser,
        remark,
        serializer,
      }),
      createImageSourceProjectionAdapter({
        parser,
        serializer,
      }),
      createFootnoteReferenceSourceProjectionAdapter({
        parser,
        serializer,
      }),
      createHtmlSourceProjectionAdapter(parser),
      createMathSourceProjectionAdapter(parser),
      createCitationSourceProjectionAdapter(parser),
    ];

    const findLiteralSourceCommit = (state: EditorState, range: TextRange) =>
      findSourceProjectionEscapedLiteralSourceCommit(state, range, objectAdapters);
    const sideAdapters = [
      ...objectAdapters,
      createCharacterReferenceSourceProjectionAdapter(),
      createEscapeSourceProjectionAdapter({ findLiteralSourceCommit, serializer }),
    ];

    // A boundary owns the pair before either side owns itself, and it only claims a caret that two
    // objects meet on, so ordinary precedence still answers everywhere else.
    return createSourceProjectionProsePlugin([
      createBoundarySourceProjectionAdapter({
        findLiteralSourceCommit,
        findSideTarget: (state) => findSourceProjectionTarget(state, sideAdapters),
        parser,
        remark,
      }),
      ...sideAdapters,
    ]);
  });

// Entering, restoring, and committing a projection each land as their own transaction, and each one
// is decided from the state the one before it produced. ProseMirror stops calling a plugin's
// `appendTransaction` once the only new transactions are the ones that plugin appended itself, so
// the projection needs another plugin to append something before it is asked again. An empty
// transaction, which carries no marker of its own and so cannot answer itself, gives it that pass
// without adding a step.
export const createLeafdownSourceProjectionContinuationPlugin = () =>
  $prose(
    () =>
      new Plugin({
        appendTransaction: (transactions, _oldState, state) => {
          if (
            !transactions.some(
              (transaction) =>
                transaction.getMeta(SOURCE_PROJECTION_APPENDED_META) === true &&
                transaction.getMeta(SOURCE_PROJECTION_ENTRY_SUPPRESSION_META) !== true,
            )
          ) {
            return null;
          }

          return preservePointerEntryIntent(state.tr, getPointerEntryIntent(transactions));
        },
      }),
  );

const hasDeferredProjectionCommit = (transactions: readonly Transaction[]) =>
  transactions.some(
    (transaction) => transaction.getMeta(SOURCE_PROJECTION_DEFERRED_COMMIT_META) === true,
  );

const finalizeProjectionInPlace = (view: EditorView) => {
  const { session } = getSourceProjectionState(view.state);

  if (!session?.adapter.shouldFinalizeInPlace?.(view.state, session)) {
    return;
  }

  const restore = createFinalizeProjectionTransaction(view.state, session, true);

  if (!restore) {
    return;
  }

  view.dispatch(restore.setMeta(SOURCE_PROJECTION_DEFERRED_COMMIT_META, true));

  const { pendingCommit } = getSourceProjectionState(view.state);

  if (pendingCommit) {
    view.dispatch(createCommitAfterRestoreTransaction(view.state, pendingCommit));
  }
};

export const finalizeSourceProjection = (view: EditorView) => {
  const projectionState = getSourceProjectionState(view.state);

  if (!projectionState.session) {
    return false;
  }

  const transaction = createFinalizeProjectionTransaction(view.state, projectionState.session);

  if (!transaction) {
    return false;
  }

  // A commit appended to the non-history restore would inherit its history exclusion.
  view.dispatch(transaction.setMeta(SOURCE_PROJECTION_DEFERRED_COMMIT_META, true));
  const { pendingCommit } = getSourceProjectionState(view.state);
  if (pendingCommit) {
    view.dispatch(createCommitAfterRestoreTransaction(view.state, pendingCommit));
  }

  return true;
};

/** The state `finalizeSourceProjection` would leave, computed without dispatching to a view. */
export const settleSourceProjection = (state: EditorState) => {
  const { session } = getSourceProjectionState(state);
  const transaction = session ? createFinalizeProjectionTransaction(state, session) : null;

  if (!transaction) {
    return state;
  }

  const restored = state.apply(transaction.setMeta(SOURCE_PROJECTION_DEFERRED_COMMIT_META, true));
  const { pendingCommit } = getSourceProjectionState(restored);

  return pendingCommit
    ? restored.apply(createCommitAfterRestoreTransaction(restored, pendingCommit))
    : restored;
};

export const hasActiveSourceProjection = (state: EditorState) =>
  getSourceProjectionState(state).session !== null;

/** The document range an active projection is showing source in, for readers that need its text. */
export const getActiveSourceProjectionRange = (state: EditorState): TextRange | null => {
  const { session } = getSourceProjectionState(state);

  return session ? { from: session.from, to: session.to } : null;
};

/** The adapter an active projection belongs to, which names the kind of object it shows. */
export const getActiveSourceProjectionAdapterId = (state: EditorState): string | null =>
  getSourceProjectionState(state).session?.adapter.id ?? null;

export const getSourceProjectionClipboardSlice = (state: EditorState): Slice | null => {
  const { session } = getSourceProjectionState(state);
  const { selection } = state;

  if (!session || selection.empty || !isRangeInside(selection, session)) {
    return null;
  }

  const semantic = parseProjectionSemantics(state, session);

  if (
    session.adapter.canCopySelectionSemantically &&
    !session.adapter.canCopySelectionSemantically(selection, session, semantic)
  ) {
    return null;
  }

  const mappedSelection = session.adapter.mapSelectionFromSource(selection, session, semantic);

  if (mappedSelection.anchor === mappedSelection.head) {
    return null;
  }

  const transaction = replaceProjectionRange(
    state.tr,
    session.from,
    session.to,
    semantic.replacement,
  );
  const selectionInCanonicalDocument = TextSelection.create(
    transaction.doc,
    mappedSelection.anchor,
    mappedSelection.head,
  );

  return selectionInCanonicalDocument.content();
};

/** The document and selection an active projection stands for once its source is read back. */
export const getSourceProjectionCanonicalState = (
  state: EditorState,
): { doc: ProseMirrorNode; anchor: number; head: number } | null => {
  const { session } = getSourceProjectionState(state);

  if (!session) {
    return null;
  }

  const semantic = parseProjectionSemantics(state, session);
  const { anchor, head } = session.adapter.mapSelectionFromSource(
    state.selection,
    session,
    semantic,
  );
  // Content a projection keeps beside its source, such as a linked image, is part of what the
  // source commits to.
  const restoreRange = session.adapter.getRestoreRange?.(session) ?? session;
  const transaction = replaceProjectionRange(
    state.tr,
    restoreRange.from,
    restoreRange.to,
    semantic.replacement,
  );

  return { doc: transaction.doc, anchor, head };
};

export const canUndoSourceProjection = (state: EditorState) => {
  const { session } = getSourceProjectionState(state);

  return session !== null && session.undoStack.length > 0;
};

export const canRedoSourceProjection = (state: EditorState) => {
  const { session } = getSourceProjectionState(state);

  return session !== null && session.redoStack.length > 0;
};

export const canDeferSourceProjectionToNativeHistory = (state: EditorState) => {
  const { session } = getSourceProjectionState(state);

  return session !== null && isCleanProjectionSession(state, session);
};

export const undoSourceProjection = (view: EditorView) => runProjectionLocalHistory(view, "undo");

export const redoSourceProjection = (view: EditorView) => runProjectionLocalHistory(view, "redo");

const runProjectionLocalHistory = (view: EditorView, direction: ProjectionHistoryDirection) => {
  const { session } = getSourceProjectionState(view.state);

  if (!session) {
    return false;
  }

  const entry = direction === "undo" ? session.undoStack.at(-1) : session.redoStack.at(-1);

  if (entry === undefined) {
    if (isCleanProjectionSession(view.state, session)) {
      finalizeSourceProjection(view);

      return false;
    }

    return true;
  }

  const currentEntry = createProjectionHistoryEntry(view.state, session);
  const transaction = replaceProjectionSource(view.state, session, entry);
  const metaType = direction === "undo" ? "localUndo" : "localRedo";

  transaction.setMeta("addToHistory", false).setMeta(leafdownSourceProjectionPluginKey, {
    currentEntry,
    type: metaType,
  } satisfies ProjectionMeta);

  view.focus();
  view.dispatch(transaction);

  return true;
};

export const pasteIntoSourceProjection = (view: EditorView, text: string) => {
  const session = getSourceProjectionState(view.state).session;
  const { selection } = view.state;

  if (!session || !isRangeInside(selection, session)) {
    return false;
  }

  if (text.length === 0) {
    return true;
  }

  view.focus();
  dispatchProjectionEdit(view, selection.from, selection.to, text);

  return true;
};

export const deleteSourceProjectionSelection = (view: EditorView) =>
  deleteSourceProjectionRange(view, view.state.selection);

export const deleteSourceProjectionRange = (view: EditorView, range: TextRange) => {
  const session = getSourceProjectionState(view.state).session;

  if (!session || range.from === range.to || !isRangeInside(range, session)) {
    return false;
  }

  view.focus();
  dispatchProjectionEdit(view, range.from, range.to, "");

  return true;
};

export const isSourceProjectionDirtyTransaction = (transaction: Transaction) => {
  const meta = getProjectionMeta(transaction);

  return meta?.type === "userEdit";
};

// A write the projection did not author keeps its history capture suppressed, but it is still a
// content change. Without this the dirty tracker reads the suppression as "nothing happened" and
// the document reports itself clean.
export const isSourceProjectionSuppressedHistoryTransaction = (transaction: Transaction) =>
  transaction.getMeta(SOURCE_PROJECTION_SUPPRESSED_HISTORY_META) === true;

export const isSourceProjectionHousekeepingTransaction = (transaction: Transaction) => {
  const meta = getProjectionMeta(transaction);

  return (
    meta?.type === "enter" ||
    meta?.type === "restoreBeforeCommit" ||
    meta?.type === "commitAfterRestore"
  );
};

const getSourceProjectionState = (state: EditorState) =>
  leafdownSourceProjectionPluginKey.getState(state) ?? EMPTY_PROJECTION_STATE;

const getProjectionMeta = (transaction: Transaction) =>
  transaction.getMeta(leafdownSourceProjectionPluginKey) as ProjectionMeta | undefined;

const appendProjectionTransaction = (
  transactions: readonly Transaction[],
  oldState: EditorState,
  state: EditorState,
  adapters: readonly SourceProjectionAdapter[],
  keyboardEntryDirection: SourceProjectionEntryContext["direction"],
) => {
  const projectionState = getSourceProjectionState(state);
  const pointerEntry = getPointerEntryIntent(transactions);
  const pointer = pointerEntry.image || pointerEntry.htmlSourceOffset !== null;

  if (projectionState.pendingCommit) {
    const transaction = hasDeferredProjectionCommit(transactions)
      ? null
      : createCommitAfterRestoreTransaction(state, projectionState.pendingCommit);

    return preservePointerEntryIntent(transaction, pointerEntry);
  }

  if (projectionState.session) {
    if (!isRangeInside(state.selection, projectionState.session)) {
      return preservePointerEntryIntent(
        createFinalizeProjectionTransaction(state, projectionState.session),
        pointerEntry,
      );
    }

    // A session the caret has moved off gives way where it stands, rather than on the caret
    // leaving its range, so what the caret moved onto opens in its place.
    const transaction = shouldKeepProjection(state, projectionState.session, transactions, adapters)
      ? null
      : createFinalizeProjectionTransaction(state, projectionState.session, true);

    return preservePointerEntryIntent(transaction, pointerEntry);
  }

  if (!pointer && areSelectionsEqual(projectionState.suppressedSelection, state.selection)) {
    return null;
  }

  if (
    transactions.some(
      (transaction) => transaction.getMeta(SOURCE_PROJECTION_ENTRY_SUPPRESSION_META) === true,
    )
  ) {
    return null;
  }

  // An input rule leaves the caret against the mark it just built, which reads the same as a caret
  // moved there. Projecting it would take the author's next character into the construct they just
  // closed, so the run they typed stands as the object it produced until they go back to it.
  if (transactions.some((transaction) => transaction.getMeta(customInputRulesKey) != null)) {
    return null;
  }

  const literalSourceCommit = findExitedLiteralSourceCommit(
    transactions,
    oldState,
    state,
    adapters,
  );

  if (literalSourceCommit) {
    return state.tr.replace(
      literalSourceCommit.from,
      literalSourceCommit.to,
      literalSourceCommit.replacement,
    );
  }

  const match = findSourceProjectionTarget(state, adapters);
  if (!match || !isProjectableTarget(match, projectionState)) {
    return null;
  }

  // Inserting delimiters around a restored text selection shortens the range of the next
  // undo or redo by the marker width, even after the formatting popup has closed.
  if (
    match.adapter.id === "mark" &&
    !state.selection.empty &&
    transactions.some(isHistoryTransaction)
  ) {
    return null;
  }

  // Undoing text typed after an inserted link lands at its end. Replacing that link
  // with source here remaps the preceding insertion's undo step into its label.
  if (
    match.adapter.id === "link" &&
    state.selection.empty &&
    state.selection.from === match.target.to &&
    transactions.some(isHistoryTransaction)
  ) {
    return state.tr.setStoredMarks([]).setMeta(SOURCE_PROJECTION_ENTRY_SUPPRESSION_META, true);
  }

  return createEnterProjectionTransaction(state, match, {
    direction: keyboardEntryDirection,
    pointer,
    pointerSourceOffset:
      match.adapter.id === "html" || match.adapter.id === "math" || match.adapter.id === "citation"
        ? pointerEntry.htmlSourceOffset
        : null,
  });
};

interface PointerEntryIntent {
  htmlSourceOffset: number | null;
  image: boolean;
}

const getPointerEntryIntent = (transactions: readonly Transaction[]): PointerEntryIntent => {
  let htmlSourceOffset: number | null = null;

  for (const transaction of transactions) {
    const offset = transaction.getMeta(SOURCE_PROJECTION_HTML_POINTER_SOURCE_OFFSET_META);

    if (typeof offset === "number") {
      htmlSourceOffset = offset;
    }
  }

  return {
    htmlSourceOffset,
    image: hasImagePointerEntryIntent(transactions),
  };
};

const hasImagePointerEntryIntent = (transactions: readonly Transaction[]) =>
  transactions.some(
    (transaction) => transaction.getMeta(SOURCE_PROJECTION_IMAGE_POINTER_ENTRY_META) === true,
  );

const preservePointerEntryIntent = (
  transaction: Transaction | null,
  { htmlSourceOffset, image }: PointerEntryIntent,
) => {
  if (!transaction) {
    return null;
  }

  if (image) {
    transaction.setMeta(SOURCE_PROJECTION_IMAGE_POINTER_ENTRY_META, true);
  }

  if (htmlSourceOffset !== null) {
    transaction.setMeta(SOURCE_PROJECTION_HTML_POINTER_SOURCE_OFFSET_META, htmlSourceOffset);
  }

  return transaction;
};

// An escaped run spells out source the file already holds, so the engine neither treats entering
// it as authoring nor offers it over a run this session wrote. A boundary holding one carries the
// same rules, because the same characters reach the document either way.
const isEscapeSourceProjection = (target: SourceProjectionTarget) =>
  target.adapterId === "escape" || (isBoundarySourceProjectionTarget(target) && target.holdsEscape);

const shouldKeepProjection = (
  state: EditorState,
  session: ProjectionSession,
  transactions: readonly Transaction[],
  adapters: readonly SourceProjectionAdapter[],
) => {
  // A write moves the caret without moving the author, so only a caret the author moved can leave
  // a session standing. A selection is left to the range gate, which is what the copy and crossing
  // rules already read.
  if (!state.selection.empty || transactions.some((transaction) => transaction.docChanged)) {
    return true;
  }

  const ownsSelection =
    session.adapter.ownsSelection?.(
      state.selection,
      session,
      getProjectionSource(state, session),
    ) !== false;

  return ownsSelection && !givesWayToDiscovery(state, session, adapters);
};

// A caret on a session's own edge is inside its range, so discovery never runs there, and that
// edge is the only place a caret ever arrives at where two objects meet: reaching one of them
// projects it before the caret can stand between them. The session gives way where it stands when
// the ordinary precedence, put to the document the session is holding out of view, answers with a
// range that takes in everything this one covers and more. Asking discovery rather than asking
// whether a neighbour is there keeps the rule adapter-agnostic, and asking for a range that
// contains this one keeps the caret from being handed sideways to the neighbour itself, which
// would swap which of two objects reads as source rather than opening both.
const givesWayToDiscovery = (
  state: EditorState,
  session: ProjectionSession,
  adapters: readonly SourceProjectionAdapter[],
) => {
  const { selection } = state;

  if (
    (selection.from !== session.from && selection.from !== session.to) ||
    !isCleanProjectionSession(state, session)
  ) {
    return false;
  }

  const restoreRange = session.adapter.getRestoreRange?.(session) ?? session;
  const restored = state.tr.replace(
    restoreRange.from,
    restoreRange.to,
    session.target.originalContent,
  ).doc;
  const to = session.from + session.target.originalContentSize;
  const probe = createSourceProjectionProbeState(
    restored,
    selection.from === session.from ? session.from : to,
  );
  const match = probe ? findSourceProjectionTarget(probe, adapters) : null;

  return (
    match !== null &&
    match.target.from <= session.from &&
    to <= match.target.to &&
    match.target.to - match.target.from > to - session.from
  );
};

const isProjectableTarget = (
  { target }: SourceProjectionTargetMatch,
  { protectedRanges, writtenRanges }: SourceProjectionPluginState,
) =>
  !isEscapeSourceProjection(target) ||
  !overlapsRange(writtenRanges, target) ||
  overlapsRange(protectedRanges, target);

const mapRangeThroughTransactions = (
  transactions: readonly Transaction[],
  range: TextRange,
): TextRange =>
  transactions.reduce(
    (mapped, transaction) => ({
      from: transaction.mapping.map(mapped.from, -1),
      to: transaction.mapping.map(mapped.to, -1),
    }),
    { from: range.from, to: range.to },
  );

// A character written against a run can still move where its source ends, as every character a
// bare URL absorbs does, so only whitespace stands for the caret having left.
const isSelectionSeparatedFrom = (state: EditorState, range: TextRange) => {
  const { selection } = state;

  if (range.to <= selection.from) {
    return /\s/u.test(getTextBetween(state.doc, range.to, selection.from));
  }

  if (selection.to <= range.from) {
    return /\s/u.test(getTextBetween(state.doc, selection.to, range.from));
  }

  return false;
};

const overlapsRange = (ranges: readonly TextRange[], range: TextRange) =>
  ranges.some((candidate) => candidate.from < range.to && range.from < candidate.to);

// The run holds the previous selection, so the separator measured here contains the run's own:
// nothing that fails it can pass the check on the run.
const findExitedLiteralSourceCommit = (
  transactions: readonly Transaction[],
  oldState: EditorState,
  state: EditorState,
  adapters: readonly SourceProjectionAdapter[],
): LiteralSourceCommit | null => {
  const { protectedRanges, writtenRanges } = getSourceProjectionState(state);
  const previousRange = mapRangeThroughTransactions(transactions, oldState.selection);

  if (!writtenRanges.length || !isSelectionSeparatedFrom(state, previousRange)) {
    return null;
  }

  const commit = findSourceProjectionLiteralSourceCommit(state, previousRange, adapters);

  return commit &&
    isSelectionSeparatedFrom(state, commit) &&
    overlapsRange(writtenRanges, commit) &&
    !overlapsRange(protectedRanges, commit)
    ? commit
    : null;
};

const applyProjectionTransaction = (
  transaction: Transaction,
  pluginState: SourceProjectionPluginState,
  oldState: EditorState,
  newState: EditorState,
  adapters: readonly SourceProjectionAdapter[],
): SourceProjectionPluginState => ({
  ...applyProjectionSessionState(transaction, pluginState, oldState, newState),
  ...getUpdatedSourceProvenance(pluginState, transaction, oldState, adapters),
});

const mergeTextRanges = (ranges: TextRange[]) =>
  ranges
    .toSorted((left, right) => left.from - right.from || left.to - right.to)
    .reduce<TextRange[]>((merged, range) => {
      const previous = merged.at(-1);

      if (previous && range.from <= previous.to) {
        previous.to = Math.max(previous.to, range.to);
      } else {
        merged.push({ ...range });
      }

      return merged;
    }, []);

// A region reads as the file wrote it only until the first write lands in it.
const findLoadedSourceRanges = (
  oldState: EditorState,
  transaction: Transaction,
  writtenRanges: readonly TextRange[],
  adapters: readonly SourceProjectionAdapter[],
) => {
  const changedFrom = oldState.doc.content.findDiffStart(transaction.doc.content);

  if (changedFrom === null) {
    return [];
  }

  const changedTo = oldState.doc.content.findDiffEnd(transaction.doc.content)?.a;
  const positions =
    changedTo === undefined || changedTo === changedFrom ? [changedFrom] : [changedFrom, changedTo];

  return positions.flatMap((position) => {
    if (writtenRanges.some((range) => range.from <= position && position <= range.to)) {
      return [];
    }

    const loadedSource = findSourceProjectionLiteralSourceCommit(
      oldState,
      { from: position, to: position },
      adapters,
    );

    return loadedSource ? [loadedSource] : [];
  });
};

// Protected ranges map inward, so a deletion drops them and the escape can be spent deliberately,
// while written ranges map outward to take in what extends them.
const getUpdatedSourceProvenance = (
  { protectedRanges, session, writtenRanges }: SourceProjectionPluginState,
  transaction: Transaction,
  oldState: EditorState,
  adapters: readonly SourceProjectionAdapter[],
): SourceProvenance => {
  if (isHistoryTransaction(transaction)) {
    return { protectedRanges: [], writtenRanges: [] };
  }

  if (!transaction.docChanged) {
    return { protectedRanges, writtenRanges };
  }

  const { mapping } = transaction;
  const meta = getProjectionMeta(transaction);
  // A change that only moves content the document already held authors nothing, but its steps
  // re-insert what they took, which the step maps alone read as text the session wrote.
  const isRestructure = transaction.getMeta(SOURCE_PROJECTION_RESTRUCTURE_META) === true;
  const escapeSessionTarget = (meta?.type === "enter" ? meta.session : session)?.target;
  const isEscapeSession = escapeSessionTarget
    ? isEscapeSourceProjection(escapeSessionTarget)
    : false;
  const written = writtenRanges.map((range) => ({
    from: mapping.map(range.from, -1),
    to: mapping.map(range.to, 1),
  }));
  const loaded = protectedRanges.map((range) => ({
    from: mapping.map(range.from, 1),
    to: mapping.map(range.to, -1),
  }));

  if (!isRestructure && !isEscapeSession) {
    mapping.maps.forEach((stepMap, index) => {
      const remaining = mapping.slice(index + 1);

      stepMap.forEach((_stepFrom, _stepTo, insertedFrom, insertedTo) => {
        if (insertedFrom < insertedTo) {
          written.push({ from: remaining.map(insertedFrom, -1), to: remaining.map(insertedTo, 1) });
        }
      });
    });
  }

  if (meta?.type === "commitAfterRestore" && meta.escapedRange) {
    loaded.push(meta.escapedRange);
  }

  // Text under an active projection is source the engine placed there, not source the file holds.
  const loadedSources =
    session || isRestructure
      ? []
      : findLoadedSourceRanges(oldState, transaction, writtenRanges, adapters);

  for (const loadedSource of loadedSources) {
    loaded.push({ from: mapping.map(loadedSource.from, 1), to: mapping.map(loadedSource.to, -1) });
  }

  return {
    protectedRanges: mergeTextRanges(loaded.filter((range) => range.from < range.to)),
    writtenRanges: mergeTextRanges(written),
  };
};

const applyProjectionSessionState = (
  transaction: Transaction,
  pluginState: SourceProjectionPluginState,
  oldState: EditorState,
  newState: EditorState,
): ProjectionSessionState => {
  const meta = getProjectionMeta(transaction);

  if (meta?.type === "enter" || meta?.type === "enterFromUserEdit") {
    return {
      pendingCommit: null,
      session: meta.session,
      suppressedSelection: null,
    };
  }

  if (meta?.type === "restoreBeforeCommit") {
    return {
      pendingCommit: meta.pendingCommit,
      session: null,
      suppressedSelection: meta.suppressedSelection,
    };
  }

  if (meta?.type === "commitAfterRestore") {
    return {
      pendingCommit: null,
      session: null,
      suppressedSelection: meta.suppressedSelection,
    };
  }

  const suppressedSelection = getMappedSuppressedSelection(
    pluginState.suppressedSelection,
    transaction,
  );

  if (!pluginState.session) {
    return {
      ...pluginState,
      suppressedSelection,
    };
  }

  const session = mapProjectionSession(pluginState.session, transaction);

  if (meta?.type === "userEdit") {
    const nextSource = getProjectionSource(newState, session);

    return {
      pendingCommit: null,
      session: {
        ...session,
        redoStack: [],
        undoStack:
          meta.previousEntry.source === nextSource
            ? session.undoStack
            : [...session.undoStack, meta.previousEntry],
      },
      suppressedSelection,
    };
  }

  if (meta?.type === "localUndo") {
    return {
      pendingCommit: null,
      session: {
        ...session,
        redoStack: [...session.redoStack, meta.currentEntry],
        undoStack: session.undoStack.slice(0, -1),
      },
      suppressedSelection,
    };
  }

  if (meta?.type === "localRedo") {
    return {
      pendingCommit: null,
      session: {
        ...session,
        redoStack: session.redoStack.slice(0, -1),
        undoStack: [...session.undoStack, meta.currentEntry],
      },
      suppressedSelection,
    };
  }

  if (transaction.docChanged && !isProjectionRangeFlatText(newState, session)) {
    return {
      pendingCommit: null,
      session: null,
      suppressedSelection,
    };
  }

  if (isSourceProjectionSuppressedHistoryTransaction(transaction)) {
    const previousEntry = createProjectionHistoryEntry(oldState, pluginState.session);

    return {
      pendingCommit: null,
      session: {
        ...session,
        redoStack: [],
        undoStack:
          previousEntry.source === getProjectionSource(newState, session)
            ? session.undoStack
            : [...session.undoStack, previousEntry],
      },
      suppressedSelection,
    };
  }

  return {
    ...pluginState,
    session,
    suppressedSelection,
  };
};

const getMappedSuppressedSelection = (
  suppressedSelection: SuppressedProjectionSelection | null,
  transaction: Transaction,
) => {
  if (!suppressedSelection || transaction.docChanged) {
    return null;
  }

  if (transaction.selectionSet && !areSelectionsEqual(suppressedSelection, transaction.selection)) {
    return null;
  }

  return suppressedSelection;
};

const areSelectionsEqual = (
  suppressedSelection: SuppressedProjectionSelection | null,
  selection: Selection,
) =>
  suppressedSelection?.anchor === selection.anchor && suppressedSelection.head === selection.head;

const createProjectionDecorations = (state: EditorState) => {
  const projectionState = getSourceProjectionState(state);
  const { session } = projectionState;

  if (!session) {
    return DecorationSet.empty;
  }

  const source = getProjectionSource(state, session);
  const presentation = session.adapter.getPresentation(session.target, source);
  const decorations = [
    Decoration.inline(session.from, session.to, {
      class: "leafdown-source-projection",
      "data-leafdown-source": presentation.sourceTypes.join(" "),
    }),
  ];

  if (presentation.sourceTypes.includes("image")) {
    const $from = state.doc.resolve(session.from);
    const parentStart = $from.start();

    $from.parent.forEach((node, offset) => {
      if (!node.isText) return;

      const from = parentStart + offset;
      const to = from + node.nodeSize;
      const surrounding = { class: "leafdown-source-projection__surrounding" };

      if (from < session.from) {
        decorations.push(Decoration.inline(from, Math.min(to, session.from), surrounding));
      }
      if (to > session.to) {
        decorations.push(Decoration.inline(Math.max(from, session.to), to, surrounding));
      }
    });
  }

  for (const span of presentation.spans) {
    const from = session.from + Math.min(Math.max(span.from, 0), source.length);
    const to = session.from + Math.min(Math.max(span.to, 0), source.length);

    if (from < to) {
      if (span.className.includes("leafdown-source-projection__content--inline-code")) {
        decorations.push(...hexColorDecorations(source.slice(span.from, span.to), from));
      }
      decorations.push(
        Decoration.inline(from, to, {
          class: span.className,
        }),
      );
    }
  }

  for (const preview of presentation.previews) {
    decorations.push(
      Decoration.widget(
        preview.afterBlock
          ? state.doc.resolve(session.from).after()
          : session.from + Math.min(Math.max(preview.offset, 0), source.length),
        () => createProjectionPreviewElement(preview),
        // The character and the `&` it opens read as one, so the caret at that offset rests on the
        // near side of both rather than between them, which a positive side draws it as. The widget
        // carries no marks because it is not the document's text; its styling arrives as a class.
        {
          ignoreSelection: preview.render !== undefined,
          key: `projection-preview:${preview.offset}:${preview.text}`,
          marks: [],
          side: 1,
        },
      ),
    );
  }

  return DecorationSet.create(state.doc, decorations);
};

// The character rides in an attribute the stylesheet draws, as a block marker already does, which
// is what keeps it out of every reading of the document: it is in no text node, so no selection
// covers it, no copy carries it, and nothing serializes it.
const createProjectionPreviewElement = ({
  className,
  render,
  text,
}: SourceProjectionPresentationPreview) => {
  if (render) {
    const element = render();
    element.className = className;
    return element;
  }

  const element = document.createElement("span");

  element.className = `leafdown-source-projection__preview ${className}`.trimEnd();
  element.dataset.leafdownPreview = text;

  return element;
};

const handleProjectionTextInput = (
  view: EditorView,
  from: number,
  to: number,
  text: string,
  adapters: readonly SourceProjectionAdapter[],
) => {
  const session = getSourceProjectionState(view.state).session;

  if (!session) {
    return handleProjectionSourceTextInput(view, from, to, text, adapters);
  }

  if (!isRangeInside({ from, to }, session)) {
    return false;
  }

  // ProseMirror keeps the node an IME composes into alive only across a minimal change, and
  // the projection's edit path replaces its whole range.
  if (view.composing) {
    return false;
  }

  const edit = getRelativeProjectionEdit(session, from, to, text);
  const source = getProjectionSource(view.state, session);

  if (session.adapter.shouldHandleTextInput?.(source, edit) === false) {
    return applyProjectionInputAfterSource(view, edit, text, source);
  }

  dispatchProjectionEdit(view, from, to, text);

  return true;
};

const applyProjectionInputAfterSource = (
  view: EditorView,
  edit: SourceProjectionEdit,
  text: string,
  source: string,
) => {
  if (edit.from !== source.length || edit.to !== source.length) {
    return false;
  }

  if (!finalizeSourceProjection(view)) {
    return false;
  }

  view.dispatch(view.state.tr.insertText(text).scrollIntoView());

  return true;
};

const handleProjectionSourceTextInput = (
  view: EditorView,
  from: number,
  to: number,
  text: string,
  adapters: readonly SourceProjectionAdapter[],
) => {
  if (from !== to) {
    return false;
  }

  const match = findSourceProjectionInsertionCandidate(view.state, from, text, adapters);

  if (!match) {
    return false;
  }

  const { adapter, candidate } = match;

  const transaction = replaceProjectionRange(
    view.state.tr,
    candidate.from,
    candidate.to,
    createLiteralSourceProjectionSlice(view.state, candidate.target.originalSource),
  );

  transaction
    .setSelection(TextSelection.create(transaction.doc, candidate.from + candidate.selectionOffset))
    .setStoredMarks([])
    .setMeta(leafdownSourceProjectionPluginKey, {
      session: createProjectionSession(adapter, candidate.target),
      type: "enterFromUserEdit",
    } satisfies ProjectionMeta)
    .scrollIntoView();

  view.dispatch(candidate.closesHistory ? closeHistory(transaction) : transaction);

  return true;
};

const handleProjectionDrop: NonNullable<EditorProps["handleDrop"]> = (
  view,
  event,
  slice,
  moved,
) => {
  const session = getSourceProjectionState(view.state).session;

  if (!session || moved) {
    return false;
  }

  const dropPosition = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;

  if (dropPosition === undefined || dropPosition < session.from || session.to < dropPosition) {
    return false;
  }

  const text = getSliceSourceText(view.state, session.adapter, slice);

  event.preventDefault();

  if (text) {
    dispatchProjectionEdit(view, dropPosition, dropPosition, text);
  }

  return true;
};

const handleProjectionPaste = (view: EditorView, event: ClipboardEvent, slice?: Slice) => {
  const session = getSourceProjectionState(view.state).session;
  const { selection } = view.state;

  if (!session || !isRangeInside(selection, session)) {
    return false;
  }

  const pastedSlice = slice ?? parseProjectionPasteSlice(view, event);
  const text =
    event.clipboardData?.getData(TEXT_PLAIN_MIME_TYPE) ||
    (pastedSlice ? getSliceSourceText(view.state, session.adapter, pastedSlice) : "");

  if (!text && !event.clipboardData && !slice) {
    return false;
  }

  event.preventDefault();

  if (text) {
    dispatchProjectionEdit(view, selection.from, selection.to, text);
  }

  return true;
};

// Milkdown's clipboard plugin claims the paste at `handlePaste` before the projection sees a
// slice there, and the DOM event, the only hook that runs earlier, arrives before ProseMirror
// parses anything.
const parseProjectionPasteSlice = (view: EditorView, event: ClipboardEvent) => {
  const html = event.clipboardData?.getData(TEXT_HTML_MIME_TYPE);

  if (!html) {
    return null;
  }

  const transformed =
    view.someProp("transformPastedHTML", (transform) => transform(html, view)) ?? html;
  const template = document.createElement("template");

  template.innerHTML = transformed;

  return DOMParser.fromSchema(view.state.schema).parseSlice(template.content);
};

// A projected range holds one flat run of inline source, so only a slice that is itself one such
// run has a faithful source form. An open textblock is how a parse delivers inline content rather
// than block structure.
const getSliceSourceText = (state: EditorState, adapter: SourceProjectionAdapter, slice: Slice) => {
  const { content } = slice;
  const wrapper = content.childCount === 1 ? content.firstChild : null;
  const inlineContent =
    wrapper?.isTextblock && slice.openStart > 0 && slice.openEnd > 0 ? wrapper.content : content;

  return adapter.serializeInlineSource?.(state, inlineContent) ?? "";
};

const handleProjectionKeyDown = (view: EditorView, event: KeyboardEvent) => {
  const session = getSourceProjectionState(view.state).session;

  if (!session) {
    return false;
  }

  const restoreRange = session.adapter.getRestoreRange?.(session) ?? session;
  const retainsOriginalContent = restoreRange.to > session.to;
  const { selection } = view.state;

  // Chromium can keep the DOM caret in adjacent text at a math source edge, so move the model
  // selection into its first or last character before the browser handles the arrow.
  if (
    session.adapter.id === "math" &&
    selection instanceof TextSelection &&
    selection.empty &&
    ((event.key === "ArrowRight" && selection.from === session.from) ||
      (event.key === "ArrowLeft" && selection.from === session.to))
  ) {
    event.preventDefault();
    const position = selection.from + (event.key === "ArrowRight" ? 1 : -1);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, position)));
    return true;
  }

  if (
    retainsOriginalContent &&
    selection instanceof TextSelection &&
    selection.empty &&
    ((event.key === "ArrowLeft" && selection.from === session.from) ||
      (event.key === "ArrowRight" && selection.from === session.to))
  ) {
    event.preventDefault();
    finalizeSourceProjection(view);

    return true;
  }

  if (event.key === "Enter") {
    const text = session.adapter.getEnterKeyText?.(event);
    if (text != null) {
      event.preventDefault();
      dispatchProjectionEdit(view, selection.from, selection.to, text);
      return true;
    }
    finalizeSourceProjection(view);

    return false;
  }

  if (event.key !== "Backspace" && event.key !== "Delete") {
    return false;
  }

  const range = getDeletionRange(view.state, session, event.key);

  if (!range) {
    return false;
  }

  event.preventDefault();
  dispatchProjectionEdit(view, range.from, range.to, "");

  return true;
};

const getKeyboardEntryDirection = (key: string): SourceProjectionEntryContext["direction"] => {
  if (key === "ArrowLeft" || key === "ArrowUp") {
    return "backward";
  }

  return key === "ArrowRight" || key === "ArrowDown" ? "forward" : null;
};

export const replaceProjectedMath = (view: EditorView, source: string) => {
  const { session } = getSourceProjectionState(view.state);
  if (view.editable && session?.adapter.id === "math")
    dispatchProjectionEdit(view, session.from, session.to, source);
};

const dispatchProjectionEdit = (view: EditorView, from: number, to: number, text: string) => {
  const session = getSourceProjectionState(view.state).session;

  if (!session) {
    return;
  }

  const previousEntry = createProjectionHistoryEntry(view.state, session);
  const edit = getRelativeProjectionEdit(session, from, to, text);
  const result = (session.adapter.applyEdit ?? applyLiteralSourceProjectionEdit)(
    previousEntry.source,
    edit,
  );
  const transaction = replaceProjectionRange(
    view.state.tr,
    session.from,
    session.to,
    createLiteralSourceProjectionSlice(view.state, result.source),
  );
  const nextPosition = session.from + result.selectionOffset;

  transaction
    .setSelection(
      TextSelection.create(
        transaction.doc,
        Math.min(Math.max(nextPosition, session.from), transaction.doc.content.size),
      ),
    )
    .setStoredMarks([])
    .setMeta("addToHistory", false)
    .setMeta(leafdownSourceProjectionPluginKey, {
      previousEntry,
      type: "userEdit",
    } satisfies ProjectionMeta);

  view.dispatch(transaction);
  finalizeProjectionInPlace(view);
};

// `handleTextInput` declines while a composition is in flight, so a composed character misses the
// remapping that keeps an insertion out of a delimiter. Correcting it before the browser finishes
// ends the composition.
const normalizeProjectionComposition = (view: EditorView, previousSource: string) => {
  const session = getSourceProjectionState(view.state).session;

  if (!session) {
    return;
  }

  const composedSource = getProjectionSource(view.state, session);
  const edit = getProjectionSourceEdit(previousSource, composedSource);

  if (!edit || session.adapter.shouldHandleTextInput?.(previousSource, edit) === false) {
    return;
  }

  const result = (session.adapter.applyEdit ?? applyLiteralSourceProjectionEdit)(
    previousSource,
    edit,
  );

  if (result.source === composedSource) {
    return;
  }

  const transaction = replaceProjectionRange(
    view.state.tr,
    session.from,
    session.to,
    createLiteralSourceProjectionSlice(view.state, result.source),
  );
  const nextPosition = session.from + result.selectionOffset;

  transaction
    .setSelection(
      TextSelection.create(
        transaction.doc,
        Math.min(Math.max(nextPosition, session.from), transaction.doc.content.size),
      ),
    )
    .setStoredMarks([])
    .setMeta("addToHistory", false)
    .setMeta(leafdownSourceProjectionPluginKey, {
      // The composed write already recorded the source it replaced, so this correction must not
      // leave a second entry to undo.
      previousEntry: {
        ...createProjectionHistoryEntry(view.state, session),
        source: result.source,
      },
      type: "userEdit",
    } satisfies ProjectionMeta);

  view.dispatch(transaction);
};

const getProjectionSourceEdit = (
  previousSource: string,
  nextSource: string,
): SourceProjectionEdit | null => {
  if (previousSource === nextSource) {
    return null;
  }

  let from = 0;

  while (
    from < previousSource.length &&
    from < nextSource.length &&
    previousSource[from] === nextSource[from]
  ) {
    from += 1;
  }

  let suffixLength = 0;

  while (
    suffixLength < previousSource.length - from &&
    suffixLength < nextSource.length - from &&
    previousSource.at(-1 - suffixLength) === nextSource.at(-1 - suffixLength)
  ) {
    suffixLength += 1;
  }

  return {
    from,
    text: nextSource.slice(from, nextSource.length - suffixLength),
    to: previousSource.length - suffixLength,
  };
};

const getRelativeProjectionEdit = (
  session: ProjectionSession,
  from: number,
  to: number,
  text: string,
): SourceProjectionEdit => ({
  from: from - session.from,
  text,
  to: to - session.from,
});

const createProjectionSession = (
  adapter: SourceProjectionAdapter,
  target: SourceProjectionTarget,
): ProjectionSession => ({
  adapter,
  from: target.from,
  redoStack: [],
  target,
  to: target.from + target.originalSource.length,
  undoStack: [],
});

const getDeletionRange = (
  state: EditorState,
  session: ProjectionSession,
  key: "Backspace" | "Delete",
): TextRange | null => {
  const { selection } = state;

  if (!isRangeInside(selection, session)) {
    return null;
  }

  if (!selection.empty) {
    return selection;
  }

  if (key === "Backspace") {
    return getPreviousCharacterRange(state, session, selection.from);
  }

  return getNextCharacterRange(state, session, selection.from);
};

const getPreviousCharacterRange = (
  state: EditorState,
  session: ProjectionSession,
  position: number,
): TextRange | null => {
  if (position <= session.from) {
    return null;
  }

  const textBefore = getTextBetween(state.doc, session.from, position);
  const character = Array.from(textBefore).at(-1);

  if (!character) {
    return null;
  }

  return {
    from: position - character.length,
    to: position,
  };
};

const getNextCharacterRange = (
  state: EditorState,
  session: ProjectionSession,
  position: number,
): TextRange | null => {
  if (position >= session.to) {
    return null;
  }

  const textAfter = getTextBetween(state.doc, position, session.to);
  const character = Array.from(textAfter)[0];

  if (!character) {
    return null;
  }

  return {
    from: position,
    to: position + character.length,
  };
};

const createEnterProjectionTransaction = (
  state: EditorState,
  { adapter, target }: SourceProjectionTargetMatch,
  context: SourceProjectionEntryContext,
) => {
  const selection = adapter.mapSelectionToSource(state.selection, target, context);
  const session = createProjectionSession(adapter, target);
  const transaction = adapter.createEnterTransaction(state, target);

  transaction
    .setSelection(TextSelection.create(transaction.doc, selection.anchor, selection.head))
    .setStoredMarks([])
    .setMeta("addToHistory", false)
    .setMeta(leafdownSourceProjectionPluginKey, {
      session,
      type: "enter",
    } satisfies ProjectionMeta)
    .scrollIntoView();

  return transaction;
};

const createFinalizeProjectionTransaction = (
  state: EditorState,
  session: ProjectionSession,
  isInPlace = false,
): Transaction | null => {
  const source = getProjectionSource(state, session);
  const { adapter } = session;
  const parsed = adapter.parseSource(state, source, session.target);
  const restoreRange = adapter.getRestoreRange?.(session) ?? session;
  const original = {
    ...adapter.parseSource(state, session.target.originalSource, session.target),
    replacement: session.target.originalContent,
    replacementSize: session.target.originalContentSize,
  };
  const shouldSuppressProjectionAtSelection =
    isRangeInside(state.selection, session) ||
    (state.selection instanceof TextSelection && isRangeInside(state.selection, restoreRange));
  const shouldMapCrossingTextSelection =
    state.selection instanceof TextSelection &&
    state.selection.from < session.to &&
    session.from < state.selection.to;
  const shouldMapSelection = shouldSuppressProjectionAtSelection || shouldMapCrossingTextSelection;
  const restoreSelection = shouldMapSelection
    ? adapter.mapSelectionFromSource(state.selection, session, original)
    : null;
  const commitSelection = shouldMapSelection
    ? adapter.mapSelectionFromSource(state.selection, session, parsed)
    : null;
  const suppressedSelection =
    shouldSuppressProjectionAtSelection && !isInPlace ? restoreSelection : null;

  if (source === session.target.originalSource) {
    return createCleanFinalizeProjectionTransaction(
      state,
      session,
      restoreSelection,
      suppressedSelection,
    );
  }

  return createRestoreBeforeCommitTransaction({
    commitSelection,
    consumedEscape: decodeSourceProjectionEscapes(source) !== source,
    isInPlace,
    replacement: parsed.replacement,
    restoreSelection,
    session,
    source,
    state,
    suppressedSelection,
  });
};

interface RestoreBeforeCommitTransactionInput {
  commitSelection: { anchor: number; head: number } | null;
  consumedEscape: boolean;
  isInPlace: boolean;
  replacement: Slice;
  restoreSelection: { anchor: number; head: number } | null;
  session: ProjectionSession;
  source: string;
  state: EditorState;
  suppressedSelection: SuppressedProjectionSelection | null;
}

const createRestoreBeforeCommitTransaction = ({
  commitSelection,
  consumedEscape,
  isInPlace,
  replacement,
  restoreSelection,
  session,
  source,
  state,
  suppressedSelection,
}: RestoreBeforeCommitTransactionInput) => {
  const pendingCommit =
    source === session.target.originalSource
      ? null
      : {
          consumedEscape,
          from: session.from,
          replacement,
          selectionAnchor: commitSelection?.anchor ?? null,
          selectionHead: commitSelection?.head ?? null,
          suppressedSelection: isInPlace ? null : commitSelection,
          to: session.from + session.target.originalContentSize,
        };
  const restoreRange = session.adapter.getRestoreRange?.(session) ?? session;
  const transaction = replaceProjectionRange(
    state.tr,
    restoreRange.from,
    restoreRange.to,
    session.target.originalContent,
  );

  if (restoreSelection) {
    transaction.setSelection(
      TextSelection.create(transaction.doc, restoreSelection.anchor, restoreSelection.head),
    );
  }

  transaction
    .setStoredMarks([])
    .setMeta("addToHistory", false)
    .setMeta(leafdownSourceProjectionPluginKey, {
      pendingCommit,
      suppressedSelection,
      type: "restoreBeforeCommit",
    } satisfies ProjectionMeta)
    .scrollIntoView();

  return transaction;
};

const createCleanFinalizeProjectionTransaction = (
  state: EditorState,
  session: ProjectionSession,
  restoreSelection: { anchor: number; head: number } | null,
  suppressedSelection: SuppressedProjectionSelection | null,
) => {
  const transaction = session.adapter.restoreCleanTarget(state, session);

  if (restoreSelection) {
    transaction.setSelection(
      TextSelection.create(transaction.doc, restoreSelection.anchor, restoreSelection.head),
    );
  }

  transaction
    .setStoredMarks([])
    .setMeta("addToHistory", false)
    .setMeta(leafdownSourceProjectionPluginKey, {
      pendingCommit: null,
      suppressedSelection,
      type: "restoreBeforeCommit",
    } satisfies ProjectionMeta)
    .scrollIntoView();

  return transaction;
};

const createCommitAfterRestoreTransaction = (
  state: EditorState,
  pendingCommit: PendingProjectionCommit,
) => {
  const transaction = replaceProjectionRange(
    state.tr,
    pendingCommit.from,
    pendingCommit.to,
    pendingCommit.replacement,
  );

  if (pendingCommit.selectionAnchor !== null && pendingCommit.selectionHead !== null) {
    transaction.setSelection(
      TextSelection.create(
        transaction.doc,
        pendingCommit.selectionAnchor,
        pendingCommit.selectionHead,
      ),
    );
  }

  transaction
    .setStoredMarks([])
    .setMeta(leafdownSourceProjectionPluginKey, {
      escapedRange: pendingCommit.consumedEscape
        ? { from: pendingCommit.from, to: pendingCommit.from + pendingCommit.replacement.size }
        : null,
      suppressedSelection: pendingCommit.suppressedSelection,
      type: "commitAfterRestore",
    } satisfies ProjectionMeta)
    .scrollIntoView();

  return closeHistory(transaction);
};

const replaceProjectionSource = (
  state: EditorState,
  session: ProjectionSession,
  entry: ProjectionHistoryEntry,
) => {
  const transaction = replaceProjectionRange(
    state.tr,
    session.from,
    session.to,
    createLiteralSourceProjectionSlice(state, entry.source),
  );
  const resolveOffset = (offset: number) =>
    session.from + Math.min(Math.max(offset, 0), entry.source.length);

  return transaction
    .setSelection(
      TextSelection.create(
        transaction.doc,
        resolveOffset(entry.anchorOffset),
        resolveOffset(entry.headOffset),
      ),
    )
    .setStoredMarks([])
    .scrollIntoView();
};

const replaceProjectionRange = (
  transaction: Transaction,
  from: number,
  to: number,
  replacement: Slice,
) => transaction.replace(from, to, replacement);

const isRangeInside = (range: TextRange, bounds: TextRange) =>
  bounds.from <= range.from && range.to <= bounds.to;

// The projected range is modelled as flat literal text, and `getTextBetween` reads every leaf
// node back as a newline. A hard break is the only node that survives that reading, since it
// already stands for the newline it reports; any other node would commit as a line break the
// author never wrote.
const isProjectionRangeFlatText = (state: Pick<EditorState, "doc">, { from, to }: TextRange) => {
  let isFlatText = state.doc.resolve(from).sameParent(state.doc.resolve(to));

  state.doc.nodesBetween(from, to, (node) => {
    if (node.isInline && !node.isText && node.type.name !== INLINE_BREAK_NODE_NAME) {
      isFlatText = false;
    }

    return isFlatText;
  });

  return isFlatText;
};

const shouldFinalizeProjectionAfterTransaction = (
  transaction: Transaction,
  state: EditorState,
  session: ProjectionSession,
) => {
  const mappedSession = mapProjectionSession(session, transaction);

  return (
    !isRangeInside(transaction.selection, mappedSession) &&
    isProjectionRangeFlatText(transaction, mappedSession) &&
    getProjectionSource(state, session) ===
      getTextBetween(transaction.doc, mappedSession.from, mappedSession.to)
  );
};

const mapProjectionSession = (session: ProjectionSession, transaction: Transaction) => {
  if (!transaction.docChanged) {
    return session;
  }

  return {
    ...session,
    from: transaction.mapping.map(session.from, 1),
    to: transaction.mapping.map(session.to, -1),
  };
};

const getProjectionSource = (state: EditorState, session: ProjectionSession) =>
  getRangeText(state.doc, session);

const parseProjectionSemantics = (state: EditorState, session: ProjectionSession) => {
  const source = getProjectionSource(state, session);
  const parsed = session.adapter.parseSource(state, source, session.target);

  return source === session.target.originalSource
    ? {
        ...parsed,
        replacement: session.target.originalContent,
        replacementSize: session.target.originalContentSize,
      }
    : parsed;
};

const createProjectionHistoryEntry = (
  state: EditorState,
  session: ProjectionSession,
): ProjectionHistoryEntry => {
  const { selection } = state;
  const toOffset = (position: number) =>
    Math.min(Math.max(position, session.from), session.to) - session.from;

  return {
    anchorOffset: toOffset(selection.anchor),
    headOffset: toOffset(selection.head),
    source: getProjectionSource(state, session),
  };
};

const isCleanProjectionSession = (state: EditorState, session: ProjectionSession) =>
  getProjectionSource(state, session) === session.target.originalSource;
