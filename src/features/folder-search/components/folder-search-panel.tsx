import type { BaseUIEvent } from "@base-ui/react/types";
import {
  CaseSensitiveIcon,
  ChevronRightIcon,
  ListFilterIcon,
  ReplaceAllIcon,
  ReplaceIcon,
  TriangleAlertIcon,
  WholeWordIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type SyntheticEvent,
} from "react";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Toggle } from "@/components/ui/toggle";
import {
  createTooltipHandle,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  type TooltipHandle,
} from "@/components/ui/tooltip";
import {
  VirtualList,
  VirtualListContent,
  VirtualListItem,
  VirtualListItems,
  type VirtualItem,
  type VirtualListHandle,
} from "@/components/ui/virtual-list";
import { handleRowContextMenuKey } from "@/lib/contextMenu";
import { useLocalization, type Localization } from "@/lib/i18n";
import { isPrimaryModifierEvent } from "@/lib/input";
import { getRelativePath } from "@/lib/path";
import { cn } from "@/lib/utils";

import { useFolderSearchDisclosure } from "../hooks/useFolderSearchDisclosure";
import type { FolderReplaceApplyState, FolderReplaceReport } from "../services/folderReplaceReport";
import {
  hasCompleteReplacementPlan,
  type FolderSearchResults,
} from "../services/folderSearchEngine";
import { useFolderSearchStore } from "../stores/folderSearch";
import {
  getFolderSearchRows,
  getFolderSearchTraversalAction,
  getMatchSnippet,
  isFolderSearchTraversalKey,
  type FolderSearchFileRow,
  type FolderSearchRow,
} from "../utils/folderSearchRows";
import { NoResultsArt } from "./folder-search-art";
import { FolderSearchDisclosure, FolderSearchField } from "./folder-search-controls";
import { FolderSearchFilters } from "./folder-search-filters";
import { FolderSearchMenu, type FolderSearchActions } from "./folder-search-menu";

const MIDDLE_MOUSE_BUTTON = 1;
const ROW_HEIGHT = 28;
const SKIPPED_FILES_SHOWN = 100;

export interface FolderSearchPanelProps {
  folderSelector?: ReactNode;
  scopeMenu?: ReactNode;
  folderName: string;
  folderPath: string;
  actions: FolderSearchActions;
  onApply: () => void;
  onCancel: () => void;
  onClose: () => void;
  onSearchFurther: () => void;
  onSubmit: () => void;
}

const isComposing = (event: KeyboardEvent) => event.nativeEvent.isComposing;

export function FolderSearchPanel({
  folderSelector,
  scopeMenu,
  folderName,
  folderPath,
  actions,
  onApply,
  onCancel,
  onClose,
  onSearchFurther,
  onSubmit,
}: FolderSearchPanelProps) {
  const localization = useLocalization();
  const { t } = localization;
  const panelRef = useRef<HTMLDivElement>(null);
  const queryRef = useRef<HTMLInputElement>(null);
  const resultRowsRef = useRef<FolderSearchResultRowsHandle>(null);
  const query = useFolderSearchStore((state) => state.query);
  const caseSensitive = useFolderSearchStore((state) => state.caseSensitive);
  const wholeWord = useFolderSearchStore((state) => state.wholeWord);
  const globs = useFolderSearchStore((state) => state.globs);
  const results = useFolderSearchStore((state) => state.results);
  const focusRequestId = useFolderSearchStore((state) => state.focusRequestId);
  const replaceOpen = useFolderSearchStore((state) => state.replaceOpen);
  const replacement = useFolderSearchStore((state) => state.replacement);
  const apply = useFolderSearchStore((state) => state.apply);
  const setQuery = useFolderSearchStore((state) => state.setQuery);
  const setCaseSensitive = useFolderSearchStore((state) => state.setCaseSensitive);
  const setWholeWord = useFolderSearchStore((state) => state.setWholeWord);
  const setReplaceOpen = useFolderSearchStore((state) => state.setReplaceOpen);
  const setReplacement = useFolderSearchStore((state) => state.setReplacement);
  const setApplyState = useFolderSearchStore((state) => state.setApplyState);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const replaceDisclosureId = useId();
  const applyHintId = useId();
  const filtersDisclosureId = useId();
  const {
    inputRef: replacementRef,
    triggerRef: replaceToggleRef,
    setExpanded: toggleReplace,
  } = useFolderSearchDisclosure(replaceOpen, setReplaceOpen);
  const {
    inputRef: includeRef,
    triggerRef: filtersToggleRef,
    setExpanded: toggleFilters,
  } = useFolderSearchDisclosure(filtersOpen, setFiltersOpen);
  const filterCount = Number(globs.include.trim() !== "") + Number(globs.exclude.trim() !== "");
  const canApply =
    replaceOpen &&
    apply.status !== "applying" &&
    hasCompleteReplacementPlan(results, {
      query: { caseSensitive, text: query, wholeWord },
      replacement,
    });
  const title = t("folderSearch.title", { folder: folderName || folderPath });

  useEffect(() => {
    if (focusRequestId === 0) {
      return undefined;
    }

    const focusQuery = () => {
      // The field is the one this request named, read as it is handled rather than followed.
      const field =
        useFolderSearchStore.getState().focusTarget === "replacement"
          ? replacementRef.current
          : queryRef.current;

      field?.focus();
      field?.select();
    };

    focusQuery();

    // A menu that ran the command hands focus back to its trigger as it closes, after this effect.
    const frame = window.requestAnimationFrame(() => {
      if (!panelRef.current?.contains(document.activeElement)) {
        focusQuery();
      }
    });

    return () => window.cancelAnimationFrame(frame);
  }, [focusRequestId, replacementRef]);

  const handlePanelKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.key === "Escape" &&
      !isComposing(event) &&
      !event.defaultPrevented &&
      event.currentTarget.contains(event.target as Node)
    ) {
      event.preventDefault();
      onClose();
    }
  };

  const handleQueryKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposing(event)) {
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      onSubmit();
    } else if (event.key === "ArrowDown" && results && results.files.length > 0) {
      event.preventDefault();
      resultRowsRef.current?.focusFirstRow();
    }
  };

  const handleReplacementKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposing(event) || event.key !== "Enter") {
      return;
    }

    event.preventDefault();

    if (isPrimaryModifierEvent(event.nativeEvent) && event.altKey) {
      if (canApply) {
        onApply();
      }
    } else {
      onSubmit();
    }
  };

  return (
    <Card
      aria-label={title}
      className="min-h-0 min-w-0 flex-1 gap-3 max-[34rem]:gap-1 max-[34rem]:py-1"
      data-testid="folder-search-panel"
      onKeyDown={handlePanelKeyDown}
      onKeyDownCapture={(event) => {
        // A truncated result's tooltip would otherwise consume Escape before the panel sees it.
        if (event.target instanceof Element && event.target.closest('[role="treeitem"]')) {
          handlePanelKeyDown(event);
        }
      }}
      ref={panelRef}
      role="search"
      size="sm"
    >
      <CardHeader className="shrink-0 px-3">
        <CardTitle className="flex min-w-0 items-center gap-2">
          {folderSelector ?? (
            <Tooltip>
              <TooltipTrigger render={<span className="min-w-0 flex-1 truncate" />}>
                {title}
              </TooltipTrigger>
              <TooltipContent side="bottom">{folderPath}</TooltipContent>
            </Tooltip>
          )}
          <PanelButton
            className="size-7"
            label={t("folderSearch.close")}
            onClick={onClose}
            tooltip={false}
          >
            <XIcon />
          </PanelButton>
        </CardTitle>
      </CardHeader>

      <CardContent className="min-h-0 flex-1 gap-3 overflow-y-auto px-3 pt-1">
        <div className="flex min-w-0 shrink-0 flex-col">
          <FolderSearchField
            actions={
              <div
                aria-label={t("folderSearch.options")}
                className="ms-auto flex items-center gap-1 @min-[12rem]/search-field:gap-1.5"
                role="group"
              >
                <PanelToggle
                  label={t("folderSearch.matchCase")}
                  onPressedChange={setCaseSensitive}
                  pressed={caseSensitive}
                >
                  <CaseSensitiveIcon />
                </PanelToggle>
                <PanelToggle
                  label={t("folderSearch.wholeWord")}
                  onPressedChange={setWholeWord}
                  pressed={wholeWord}
                >
                  <WholeWordIcon />
                </PanelToggle>
                <PanelToggle
                  aria-controls={replaceDisclosureId}
                  aria-expanded={replaceOpen}
                  label={t("folderSearch.replaceLabel")}
                  onPressedChange={toggleReplace}
                  pressed={replaceOpen}
                  ref={replaceToggleRef}
                >
                  <ReplaceIcon />
                </PanelToggle>
                <PanelToggle
                  aria-controls={filtersDisclosureId}
                  aria-expanded={filtersOpen}
                  label={t("folderSearch.filters.trigger", { count: filterCount })}
                  onPressedChange={toggleFilters}
                  pressed={filtersOpen}
                  ref={filtersToggleRef}
                >
                  <ListFilterIcon />
                  {filterCount > 0 && (
                    <Badge
                      aria-hidden="true"
                      className="pointer-events-none absolute -end-1 -top-1 h-3 min-w-3 px-0 text-[0.5625rem]"
                      variant="secondary"
                    >
                      {filterCount}
                    </Badge>
                  )}
                </PanelToggle>
              </div>
            }
            ariaLabel={t("folderSearch.query")}
            clearLabel={t("folderSearch.clearQuery")}
            inputRef={queryRef}
            scopeMenu={scopeMenu}
            label={t("folderSearch.findLabel")}
            onKeyDown={handleQueryKeyDown}
            onValueChange={setQuery}
            placeholder={t("folderSearch.placeholder")}
            value={query}
          />
          <FolderSearchDisclosure id={replaceDisclosureId} open={replaceOpen}>
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5">
              <FolderSearchField
                ariaLabel={t("folderSearch.replacement")}
                clearLabel={t("folderSearch.clearReplacement")}
                inputRef={replacementRef}
                onKeyDown={handleReplacementKeyDown}
                onValueChange={setReplacement}
                placeholder={t("folderSearch.replacementPlaceholder")}
                value={replacement}
              />
              <PanelButton
                aria-describedby={replaceOpen ? applyHintId : undefined}
                className="size-8 aria-disabled:opacity-50"
                data-testid="folder-replace-all"
                disabled={!canApply}
                focusableWhenDisabled
                label={t("folderSearch.replaceAll")}
                onClick={onApply}
                variant="outline"
              >
                <ReplaceAllIcon />
              </PanelButton>
            </div>
            {replaceOpen && (
              <p className="text-xs text-muted-foreground" id={applyHintId}>
                {t(replacement === "" ? "folderSearch.removeHint" : "folderSearch.applyHint")}
              </p>
            )}
          </FolderSearchDisclosure>
          <FolderSearchFilters
            id={filtersDisclosureId}
            inputRef={includeRef}
            onClose={() => toggleFilters(false)}
            open={filtersOpen}
          />
        </div>

        <FolderSearchStatus
          apply={apply}
          localization={localization}
          onCancel={onCancel}
          onSearchFurther={onSearchFurther}
          query={query}
          replaceOpen={replaceOpen}
          results={results}
        />

        {apply.status === "done" && (
          <FolderReplaceReportView
            folderPath={folderPath}
            onDismiss={() => {
              queryRef.current?.focus();
              setApplyState({ status: "idle" });
            }}
            report={apply.report}
          />
        )}

        {results && results.skipped.length > 0 && (
          <SkippedFiles folderPath={folderPath} results={results} />
        )}

        {results && results.files.length > 0 && (
          <FolderSearchResultRows actions={actions} ref={resultRowsRef} results={results} />
        )}
      </CardContent>
    </Card>
  );
}

interface FolderSearchStatusProps {
  apply: FolderReplaceApplyState;
  localization: Localization;
  onCancel: () => void;
  onSearchFurther: () => void;
  query: string;
  replaceOpen: boolean;
  results: FolderSearchResults | null;
}

const describeResults = ({ formatNumber, t }: Localization, results: FolderSearchResults) => {
  const replacing = results.replacement !== null;
  const summary = replacing
    ? t("folderSearch.replaceSummary", {
        files: results.files.length,
        matches: results.matchCount,
      })
    : t("folderSearch.summary", {
        files: results.files.length,
        matches: results.matchCount,
      });
  const noResults = t(replacing ? "folderSearch.nothingToReplace" : "folderSearch.noResults");

  switch (results.status) {
    case "searching":
      return {
        text: replacing
          ? t("folderSearch.planning", {
              searched: formatNumber(results.searchedFileCount),
              total: results.articleCount,
            })
          : t("folderSearch.searching", {
              searched: formatNumber(results.searchedFileCount),
              total: results.articleCount,
            }),
        detail: results.matchCount > 0 ? summary : null,
        announcement: t(
          replacing ? "folderSearch.planningAnnouncement" : "folderSearch.searchingAnnouncement",
        ),
      };
    case "cancelled":
      return {
        text: t("folderSearch.cancelled"),
        detail: summary,
        announcement: `${t("folderSearch.cancelled")} ${summary}`,
      };
    case "limited":
      return {
        text: t("folderSearch.limited", { matches: results.matchCount }),
        detail: summary,
        announcement: t("folderSearch.limited", { matches: results.matchCount }),
      };
    case "completed":
      return results.matchCount === 0
        ? { text: noResults, detail: null, announcement: noResults }
        : { text: summary, detail: null, announcement: summary };
  }
};

function FolderSearchStatus({
  apply,
  localization,
  onCancel,
  onSearchFurther,
  query,
  replaceOpen,
  results,
}: FolderSearchStatusProps) {
  const { formatNumber, t } = localization;

  if (apply.status === "applying") {
    return (
      <div className="shrink-0 px-1 text-[0.8125rem]/5 text-muted-foreground">
        <p data-testid="folder-search-status">
          {t("folderSearch.applying", {
            phase: apply.phase,
            completed: formatNumber(apply.completed),
            total: apply.total,
          })}
        </p>
        <p aria-live="polite" className="sr-only" role="status">
          {t("folderSearch.applyingAnnouncement")}
        </p>
      </div>
    );
  }

  if (query === "" || !results) {
    return replaceOpen ? null : (
      <p className="shrink-0 px-1 text-[0.8125rem]/5 text-muted-foreground">
        {t("folderSearch.hint")}
      </p>
    );
  }

  const { announcement, detail, text } = describeResults(localization, results);
  const noResults = results.status === "completed" && results.matchCount === 0;

  // The live region stays the same element when no results are found, so the outcome is announced.
  return (
    <div
      className={
        noResults
          ? "sidebar-empty-state"
          : "flex shrink-0 items-start gap-2 px-1 text-[0.8125rem]/5 text-muted-foreground"
      }
    >
      {noResults && <NoResultsArt />}
      <div className={noResults ? undefined : "min-w-0 flex-1"}>
        <p data-testid="folder-search-status">{text}</p>
        {detail && <p>{detail}</p>}
        {/* Progress changes the visible text continually; only the outcome is announced. */}
        <p aria-live="polite" className="sr-only" role="status">
          {announcement}
        </p>
      </div>
      {results.status === "searching" && (
        <Button
          className="h-5 px-1.5 text-[0.8125rem]/5"
          onClick={onCancel}
          size="xs"
          type="button"
          variant="ghost"
        >
          {t("folderSearch.cancel")}
        </Button>
      )}
      {results.status === "limited" && (
        <Button
          className="h-5 px-1.5 text-[0.8125rem]/5"
          onClick={onSearchFurther}
          size="xs"
          type="button"
          variant="ghost"
        >
          {t("folderSearch.searchFurther")}
        </Button>
      )}
    </div>
  );
}

function FolderReplaceReportView({
  folderPath,
  onDismiss,
  report,
}: {
  folderPath: string;
  onDismiss: () => void;
  report: FolderReplaceReport;
}) {
  const { t } = useLocalization();
  const displayPath = (path: string) => getRelativePath(folderPath, path) ?? path;
  const summary = t("folderSearch.report.written", {
    files: report.written.length,
    matches: report.written.reduce((count, { matchCount }) => count + matchCount, 0),
  });

  return (
    <div
      className="flex shrink-0 items-start gap-2 rounded-md bg-muted/60 px-2 py-1 text-[0.8125rem]/5"
      data-testid="folder-replace-report"
    >
      <div className="min-w-0 flex-1">
        <p aria-live="polite" role="status">
          {summary}
        </p>
        {report.stale.length > 0 && (
          <ReportList
            items={report.stale.map(({ path, reason, unsavedInEditor }) => ({
              path,
              text: t("folderSearch.report.staleFile", {
                path: displayPath(path),
                reason,
                unsaved: unsavedInEditor ? "yes" : "no",
              }),
            }))}
            label={t("folderSearch.report.stale", { count: report.stale.length })}
            testId="folder-replace-stale"
          />
        )}
        {report.failed.length > 0 && (
          <ReportList
            items={report.failed.map(({ detail, encoding, path, reason, unsavedInEditor }) => ({
              path,
              text: t("folderSearch.report.failedFile", {
                path: displayPath(path),
                reason,
                encoding: encoding ?? "",
                detail: detail ?? "",
                unsaved: unsavedInEditor ? "yes" : "no",
              }),
            }))}
            label={t("folderSearch.report.failed", { count: report.failed.length })}
            testId="folder-replace-failed"
          />
        )}
        {report.notAttempted.length > 0 && (
          <ReportList
            items={report.notAttempted.map((path) => ({ path, text: displayPath(path) }))}
            label={t("folderSearch.report.notAttempted", { count: report.notAttempted.length })}
            testId="folder-replace-not-attempted"
          />
        )}
      </div>
      <PanelButton label={t("folderSearch.report.dismiss")} onClick={onDismiss} tooltip={false}>
        <XIcon />
      </PanelButton>
    </div>
  );
}

function ReportList({
  items,
  label,
  testId,
}: {
  items: { path: string; text: string }[];
  label: string;
  testId: string;
}) {
  return (
    <Collapsible defaultOpen>
      <CollapsibleTrigger className="group flex items-center gap-1 rounded-sm text-muted-foreground hover:text-foreground">
        <ChevronRightIcon className="size-3.5 transition-transform group-data-panel-open:rotate-90" />
        {label}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul
          className="mt-1 max-h-32 overflow-y-auto pl-4 text-muted-foreground"
          data-testid={testId}
        >
          {items.map(({ path, text }) => (
            <CutShortListItem key={path} text={text} />
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

function CutShortListItem({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger whenCutShort render={<li className="truncate" />}>
        {text}
      </TooltipTrigger>
      <TooltipContent side="right">{text}</TooltipContent>
    </Tooltip>
  );
}

function SkippedFiles({
  folderPath,
  results,
}: {
  folderPath: string;
  results: FolderSearchResults;
}) {
  const { t } = useLocalization();
  const shown = results.skipped.slice(0, SKIPPED_FILES_SHOWN);
  const hiddenCount = results.skipped.length - shown.length;

  return (
    <Collapsible className="shrink-0 px-1 text-[0.8125rem]/5 text-muted-foreground">
      <CollapsibleTrigger className="group flex items-center gap-1 rounded-sm hover:text-foreground">
        <ChevronRightIcon className="size-3.5 transition-transform group-data-panel-open:rotate-90" />
        {t("folderSearch.skipped", { count: results.skipped.length })}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="mt-1 max-h-32 overflow-y-auto pl-4" data-testid="folder-search-skipped">
          {shown.map(({ path, reason }) => (
            <CutShortListItem
              key={path}
              text={t("folderSearch.skippedFile", {
                path: getRelativePath(folderPath, path) ?? path,
                reason,
              })}
            />
          ))}
          {hiddenCount > 0 && <li>{t("folderSearch.skippedMore", { count: hiddenCount })}</li>}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

interface FolderSearchResultRowsHandle {
  focusFirstRow: () => void;
}

interface FolderSearchResultRowsProps {
  actions: FolderSearchActions;
  ref?: Ref<FolderSearchResultRowsHandle>;
  results: FolderSearchResults;
}

function FolderSearchResultRows({ actions, ref, results }: FolderSearchResultRowsProps) {
  const { t } = useLocalization();
  const collapsedPaths = useFolderSearchStore((state) => state.collapsedPaths);
  const unavailableMatches = useFolderSearchStore((state) => state.unavailableMatches);
  const chosenMatch = useFolderSearchStore((state) => state.chosenMatch);
  const toggleFileCollapsed = useFolderSearchStore((state) => state.toggleFileCollapsed);
  const virtualListRef = useRef<VirtualListHandle>(null);
  const rowElementsRef = useRef(new Map<string, HTMLLIElement>());
  const menuTrigger = useRef<FolderSearchRow | null>(null);
  const [menuTarget, setMenuTarget] = useState<FolderSearchRow | null>(null);
  const hasRowFocusRef = useRef(false);
  const [rowTooltip] = useState(() => createTooltipHandle<string>());
  // The index keeps the tab stop near where it was when results replace the focused row.
  const [focus, setFocus] = useState<{ index: number; key: string | null; requestId: number }>({
    index: 0,
    key: null,
    requestId: 0,
  });
  // React Compiler leaves this unmemoized, which would rebuild every row on each focus change.
  const rows = useMemo(
    () => getFolderSearchRows({ chosenMatch, collapsedPaths, results, unavailableMatches }),
    [chosenMatch, collapsedPaths, results, unavailableMatches],
  );
  const keyedIndex = focus.key === null ? -1 : rows.findIndex((row) => row.key === focus.key);
  const focusedIndex = keyedIndex === -1 ? Math.min(focus.index, rows.length - 1) : keyedIndex;
  const focusedKey = rows[focusedIndex]?.key;

  const menuIndex = menuTarget ? rows.findIndex((row) => row.key === menuTarget.key) : -1;
  const menuRow = rows[menuIndex];
  const menuFile = menuRow?.kind === "match" ? rows[menuRow.parentIndex] : menuRow;
  const prepareMenu = (event: BaseUIEvent<SyntheticEvent>) => {
    const element =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-search-index]")
        : null;
    menuTrigger.current = element ? rows[Number(element.dataset.searchIndex)] : null;
    if (!menuTrigger.current) event.preventBaseUIHandler();
  };

  // A requested row may sit outside the rendered window, so it is pinned first and focused once
  // that render commits.
  useEffect(() => {
    if (focus.requestId === 0 || focus.key === null) {
      return;
    }

    rowElementsRef.current.get(focus.key)?.focus();
  }, [focus]);

  // Results arriving or being refreshed can replace the focused row, which leaves focus on the body.
  useEffect(() => {
    if (
      focusedKey === undefined ||
      !hasRowFocusRef.current ||
      document.activeElement !== document.body
    ) {
      return;
    }

    rowElementsRef.current.get(focusedKey)?.focus();
  }, [focusedKey]);

  const focusRow = (index: number) => {
    const key = rows[index]?.key;

    if (key === undefined) {
      return;
    }

    virtualListRef.current?.scrollToIndex(index, { align: "auto" });
    setFocus((current) => ({ index, key, requestId: current.requestId + 1 }));
  };

  useImperativeHandle(ref, () => ({ focusFirstRow: () => focusRow(0) }));

  const activateRow = (index: number) => {
    const row = rows[index];

    if (row?.kind === "match" && !row.unavailable) {
      actions.openMatch({ path: row.path, ordinal: row.match.ordinal });
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || !isFolderSearchTraversalKey(event.key)) {
      return;
    }

    event.preventDefault();

    const action = getFolderSearchTraversalAction(rows, focusedIndex, event.key);

    switch (action?.type) {
      case "activateMatch":
        activateRow(action.index);
        break;
      case "focusRow":
        focusRow(action.index);
        break;
      case "toggleFile":
        toggleFileCollapsed(action.path);
        break;
    }
  };

  return (
    <VirtualList
      className="-mx-1 min-h-14 flex-1"
      estimateHeight={ROW_HEIGHT}
      getItemKey={(row) => row.key}
      items={rows}
      pinnedIndexes={menuIndex < 0 ? [focusedIndex] : [focusedIndex, menuIndex]}
      virtualListRef={virtualListRef}
    >
      <ContextMenu
        open={
          !!menuRow &&
          (menuRow.kind === "file" ||
            (menuTarget?.kind === "match" && menuRow.match === menuTarget.match))
        }
        onOpenChange={(open) => setMenuTarget(open ? menuTrigger.current : null)}
      >
        <ContextMenuTrigger
          onContextMenu={prepareMenu}
          onTouchStart={prepareMenu}
          render={
            <VirtualListContent
              aria-label={t("folderSearch.results")}
              className="mx-1"
              onBlur={() => {
                hasRowFocusRef.current = false;
              }}
              onKeyDown={handleKeyDown}
              role="tree"
            />
          }
        >
          <VirtualListItems<FolderSearchRow>>
            {(row, virtualRow, index) => (
              <FolderSearchTreeItem
                index={index}
                onOpenBackground={() => actions.openBackground(row.path)}
                isTabStop={index === focusedIndex}
                key={row.key}
                onActivate={() => {
                  focusRow(index);

                  if (row.kind === "file") {
                    toggleFileCollapsed(row.path);
                  } else {
                    activateRow(index);
                  }
                }}
                onFocus={() => {
                  hasRowFocusRef.current = true;
                  setFocus((current) => ({ ...current, index, key: row.key }));
                }}
                registerElement={(element) => {
                  if (element) {
                    rowElementsRef.current.set(row.key, element);
                  } else {
                    rowElementsRef.current.delete(row.key);
                  }
                }}
                replacement={results.replacement}
                row={row}
                tooltip={rowTooltip}
                virtualRow={virtualRow}
              />
            )}
          </VirtualListItems>
        </ContextMenuTrigger>
        <ContextMenuContent
          finalFocus={() => {
            const key = menuTrigger.current?.key;
            return (
              (key && rowElementsRef.current.get(key)) ||
              (focusedKey && rowElementsRef.current.get(focusedKey)) ||
              false
            );
          }}
        >
          {menuRow && menuFile?.kind === "file" && (
            <FolderSearchMenu
              actions={actions}
              row={menuRow}
              relativePath={menuFile.relativePath}
            />
          )}
        </ContextMenuContent>
      </ContextMenu>
      <Tooltip handle={rowTooltip}>
        {({ payload }) => (
          <TooltipContent className="wrap-anywhere whitespace-pre-wrap" side="right">
            {payload}
          </TooltipContent>
        )}
      </Tooltip>
    </VirtualList>
  );
}

interface FolderSearchTreeItemProps {
  index: number;
  onOpenBackground: () => void;
  isTabStop: boolean;
  onActivate: () => void;
  onFocus: () => void;
  registerElement: (element: HTMLLIElement | null) => void;
  replacement: string | null;
  row: FolderSearchRow;
  tooltip: TooltipHandle<string>;
  virtualRow: VirtualItem;
}

function FolderSearchTreeItem({
  index,
  onOpenBackground,
  isTabStop,
  onActivate,
  onFocus,
  registerElement,
  replacement,
  row,
  tooltip,
  virtualRow,
}: FolderSearchTreeItemProps) {
  const { formatNumber, t } = useLocalization();
  const isFile = row.kind === "file";
  const snippet = isFile ? null : getMatchSnippet(row.match.context);
  const matchLabel = snippet
    ? replacement === null
      ? getSnippetText(snippet)
      : getReplacementLabel(t, snippet, replacement)
    : undefined;
  const tooltipText = isFile
    ? row.relativePath
    : row.unavailable
      ? t("folderSearch.unavailable")
      : matchLabel;

  return (
    <TooltipTrigger
      handle={tooltip}
      payload={tooltipText}
      whenCutShort={isFile || !row.unavailable}
      render={
        <VirtualListItem
          aria-description={
            isFile && row.rewritesOtherText ? t("folderSearch.rewritesOtherText") : undefined
          }
          aria-disabled={row.kind === "match" && row.unavailable ? true : undefined}
          aria-label={
            isFile
              ? t(
                  replacement === null ? "folderSearch.fileLabel" : "folderSearch.replaceFileLabel",
                  {
                    count: row.matchCount,
                    path: row.relativePath,
                  },
                )
              : matchLabel
          }
          aria-expanded={isFile ? row.expanded : undefined}
          aria-level={isFile ? 1 : 2}
          aria-posinset={row.posInSet}
          aria-selected={row.kind === "match" && row.chosen}
          aria-setsize={row.setSize}
          className={cn(
            buttonVariants({ variant: "ghost" }),
            "h-7 w-full justify-start gap-1 rounded-md pr-2 text-[0.8125rem]/5 font-normal hover:bg-muted/70 aria-expanded:bg-transparent aria-expanded:text-inherit dark:aria-expanded:bg-transparent",
            "aria-selected:bg-accent/80 aria-selected:text-foreground aria-selected:hover:bg-accent",
            "aria-disabled:text-muted-foreground aria-disabled:line-through aria-disabled:opacity-70",
          )}
          data-testid={isFile ? "folder-search-file" : "folder-search-match"}
          data-search-index={index}
          onKeyDown={handleRowContextMenuKey}
          onMouseDown={(event) => {
            if (event.button === MIDDLE_MOUSE_BUTTON) event.preventDefault();
          }}
          onAuxClick={(event) => {
            if (event.button !== MIDDLE_MOUSE_BUTTON) return;
            event.preventDefault();
            if (isFile || !row.unavailable) onOpenBackground();
          }}
          onClick={onActivate}
          onFocus={onFocus}
          ref={registerElement}
          role="treeitem"
          style={{ paddingLeft: isFile ? "6px" : "30px" }}
          tabIndex={isTabStop ? 0 : -1}
          virtualRow={virtualRow}
        />
      }
    >
      {isFile ? (
        <FileRowContent formatCount={formatNumber} row={row} />
      ) : (
        snippet && <MatchRowContent replacement={replacement} snippet={snippet} />
      )}
    </TooltipTrigger>
  );
}

function FileRowContent({
  formatCount,
  row,
}: {
  formatCount: (value: number) => string;
  row: FolderSearchFileRow;
}) {
  return (
    <>
      <ChevronRightIcon
        className={cn(
          "size-3.5 shrink-0 text-muted-foreground transition-transform",
          row.expanded && "rotate-90",
        )}
      />
      <span className="min-w-0 truncate font-medium">{row.name}</span>
      {row.directory && (
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{row.directory}</span>
      )}
      {row.rewritesOtherText && <RewritesOtherTextMarker />}
      <Badge className="ml-auto shrink-0 tabular-nums" variant="secondary">
        {formatCount(row.matchCount)}
        {row.clipped && "+"}
      </Badge>
    </>
  );
}

type MatchSnippet = ReturnType<typeof getMatchSnippet>;

const getSnippetText = ({ before, match, after }: MatchSnippet) => `${before}${match}${after}`;

const getReplacementLabel = (t: Localization["t"], snippet: MatchSnippet, replacement: string) =>
  t("folderSearch.replaceMatchLabel", {
    text: getSnippetText(snippet),
    match: snippet.match,
    replacement,
    removed: replacement === "" ? "yes" : "no",
  });

function RewritesOtherTextMarker() {
  const { t } = useLocalization();
  const label = t("folderSearch.rewritesOtherText");

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            aria-label={label}
            className="flex shrink-0 text-muted-foreground"
            data-testid="folder-search-rewrites-other-text"
            role="img"
          />
        }
      >
        <TriangleAlertIcon aria-hidden="true" className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function MatchRowContent({
  replacement,
  snippet,
}: {
  replacement: string | null;
  snippet: MatchSnippet;
}) {
  const highlight =
    "truncate rounded-[0.125rem] bg-[oklch(0.88_0.12_90)] whitespace-pre text-inherit dark:bg-[oklch(0.5_0.09_90)]";

  return (
    <span className="flex min-w-0 flex-1 items-center">
      <span className="max-w-[35%] shrink-0 truncate whitespace-pre" dir="rtl">
        <bdi className="after:inline-block after:content-['']">
          {snippet.clippedBefore && "…"}
          {snippet.before}
        </bdi>
      </span>
      {replacement === null ? (
        <mark className={highlight}>{snippet.match}</mark>
      ) : (
        <>
          <del className="truncate rounded-[0.125rem] bg-destructive/15 whitespace-pre">
            {snippet.match}
          </del>
          {replacement !== "" && (
            <ins className="ms-0.5 truncate rounded-[0.125rem] bg-[oklch(0.9_0.1_150)] whitespace-pre no-underline dark:bg-[oklch(0.45_0.08_150)]">
              {replacement}
            </ins>
          )}
        </>
      )}
      <span className="flex-1 truncate whitespace-pre">
        {snippet.after}
        {snippet.clippedAfter && "…"}
      </span>
    </span>
  );
}

interface PanelControlProps {
  children: ReactNode;
  label: string;
}

interface PanelButtonProps
  extends PanelControlProps, Omit<ComponentProps<typeof Button>, "children"> {
  /** False for a glyph that already says what the button does. */
  tooltip?: boolean;
}

function PanelButton({ children, label, tooltip = true, ...props }: PanelButtonProps) {
  const button = (
    <Button
      aria-label={label}
      className="size-6"
      size="icon-sm"
      type="button"
      variant="ghost"
      {...props}
    >
      {children}
    </Button>
  );

  if (!tooltip) {
    return button;
  }

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

function PanelToggle({
  children,
  label,
  ...props
}: PanelControlProps & Omit<ComponentProps<typeof Toggle>, "children">) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Toggle
            aria-label={label}
            className="relative size-6.5 min-w-6.5 px-0 @min-[12rem]/search-field:size-7 @min-[12rem]/search-field:min-w-7"
            size="sm"
            {...props}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
