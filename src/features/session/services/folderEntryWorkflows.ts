import { getSaveMarkdownFileErrorMessage, MARKDOWN_FILE_EXTENSIONS } from "@/features/document";
import {
  createFolderContextFile,
  createFolderDirectory,
  type DuplicateControl,
  type CopyDestination,
  type CopyResolution,
  type CopyChoice,
  getScanFolderContextErrorMessage,
  getTrashKind,
  isFolderEntryError,
  type NavigatorEntry,
  renameFolderContextEntry,
  trashFolderContextEntry,
  useArticleNavigatorStore,
} from "@/features/folder-context";
import { useRecentItemsStore, useSettingsStore } from "@/features/preferences";
import {
  sessionPlatform,
  documentProvider,
  filePlatform,
  type InspectDroppedPathError,
} from "@/features/storage";
import { requestConfirmation, requestDecision } from "@/lib/confirmation";
import { handleUnexpectedError } from "@/lib/errors";
import { t } from "@/lib/i18n";
import {
  getPathParts,
  getRelativePath,
  isSamePath,
  isSameOrParentPath,
  isSameNullablePath,
  PathSet,
  rebasePath,
} from "@/lib/path";
import { isWindowsPlatform } from "@/lib/platform";
import { notifyError } from "@/lib/toast";

import { findTab, useSessionStore, type DocumentTab } from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import { runAfterPendingSaves, saveDocumentTab } from "./documentWorkflows";
import { checkDocumentFile } from "./externalChanges";
import { refreshFolderContext } from "./folderContextWorkflows";
import { prepareLinkUpdates } from "./linkUpdateWorkflows";
import type { EntryMove } from "./movedLinks";
import { activateNamedFolder } from "./namedFolderWorkflows";
import { notifyOpenMarkdownFileError, openMarkdownFileAtPath } from "./openSession";
import { confirmDiscardTabChanges } from "./unsavedChanges";

interface EntryFailure {
  entry: NavigatorEntry;
  error: unknown;
}

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

const isArticle = (path: string) =>
  MARKDOWN_FILE_EXTENSIONS.includes(extensionOf(getPathParts(path).name));

export const createFileInFolder = async (parentPath: string, name: string) => {
  const folderPath = getFolderContextPath();

  if (!folderPath) {
    return null;
  }

  const path = await createFolderContextFile({
    defaultExtension: useSettingsStore.getState().defaultNewDocumentExtension,
    showAllFiles: useSettingsStore.getState().showAllFiles,
    folderPath,
    name,
    parentPath,
  });

  await refreshAfterFolderEntryChange();

  if (!isArticle(path)) return path;

  try {
    await openMarkdownFileAtPath(path);
  } catch (error) {
    notifyOpenMarkdownFileError(error);
  }

  return path;
};

export const createDirectoryInFolder = async (parentPath: string, name: string) => {
  const folderPath = getFolderContextPath();

  if (!folderPath) {
    return null;
  }

  const path = await createFolderDirectory({ folderPath, name, parentPath });

  await refreshAfterFolderEntryChange();

  return path;
};

const applyMove = async (path: string, nextPath: string, drawingVersions?: [string, string]) => {
  moveOpenDocuments(path, nextPath, drawingVersions);
  useRecentItemsStore.getState().moveRecentPaths(path, nextPath);
  useArticleNavigatorStore
    .getState()
    .moveDirectoryPaths(path, nextPath, getFolderContextPath() ?? undefined);
  await sessionPlatform
    .notifyDocumentsMoved(path, nextPath, drawingVersions)
    .catch((error) => handleUnexpectedError(error, "notifyDocumentsMoved"));
};

export const renameFolderEntry = async (
  path: string,
  name: string,
  kind: NavigatorEntry["kind"] = "file",
) => {
  const previous = getPathParts(path).name;
  if (kind === "file" && !isArticle(path) && extensionOf(previous) !== extensionOf(name)) {
    const confirmed = await requestConfirmation({
      title: t("session.renameAsset.title"),
      message: t("session.renameAsset.message", { previous, name }),
      detail: t("session.renameAsset.detail"),
      confirmLabel: t("articleNavigator.menu.rename"),
      cancelLabel: t("session.deleteEntry.cancel"),
    });
    if (!confirmed) return null;
  }
  return runAfterPendingSaves(async () => {
    const folderPath = getFolderContextPath();

    if (!folderPath) {
      return null;
    }

    const stopped = () => !isSameNullablePath(folderPath, getFolderContextPath());
    const filename =
      kind === "file" && isArticle(path) && !extensionOf(name)
        ? name + previous.slice(previous.lastIndexOf("."))
        : name;
    const target = childPath(getPathParts(path).parent, filename);
    const update = await prepareLinkUpdates(
      folderPath,
      previous === filename ? [] : [{ from: path, to: target }],
      true,
      stopped,
    );
    if (!update || stopped()) return null;
    const { path: nextPath, drawingVersions } = await renameFolderContextEntry({
      directory: kind === "directory",
      folderPath,
      name,
      path,
    });

    if (nextPath !== path) {
      await applyMove(path, nextPath, drawingVersions);
      await update([{ from: path, to: nextPath }]);
      await refreshAfterFolderEntryChange();
    }

    return nextPath;
  });
};

const childPath = (parent: string, name: string) =>
  parent.replace(/[\\/]$/u, "") + (parent.includes("\\") ? "\\" : "/") + name;

// The Rust scanner folds only ASCII case on Windows.
const foldAscii = (name: string) => name.replace(/[A-Z]/gu, (letter) => letter.toLowerCase());
const sameDirectoryName = (a: string, b: string) =>
  isWindowsPlatform() ? foldAscii(a) === foldAscii(b) : a === b;

const otherDrafts = async (affected: (path: string) => boolean) => {
  const paths: string[] = [];
  const parked = new Map<string, string>();
  for (const { path, contextId } of await sessionPlatform.listOtherDrafts()) {
    if (!affected(path)) continue;
    paths.push(path);
    if (contextId) parked.set(contextId, path);
  }
  return { paths, parked };
};

const confirmCopyContents = async (affected: (path: string) => boolean) => {
  const dirty = useSessionStore
    .getState()
    .tabs.filter(
      ({ document }) => document.status === "saved" && document.isDirty && affected(document.path),
    );
  const elsewhere = await otherDrafts(affected);
  if (!dirty.length && !elsewhere.paths.length) return true;
  const decision = await requestDecision({
    title: t("session.duplicate.dirtyTitle"),
    message: t(
      elsewhere.paths.length ? "session.duplicate.otherMessage" : "session.duplicate.dirtyMessage",
    ),
    detail: [
      ...dirty.flatMap(({ document }) => (document.status === "saved" ? [document.path] : [])),
      ...elsewhere.paths,
    ].join("\n"),
    confirmLabel: t("session.duplicate.save"),
    alternateLabel: t("session.duplicate.saved"),
    cancelLabel: t("session.deleteEntry.cancel"),
  });
  if (decision !== "confirm") return decision === "alternate";
  if (elsewhere.paths.length) {
    for (const [id, path] of elsewhere.parked) {
      if (!(await activateNamedFolder(id, true, path))) return false;
    }
    if (
      !(await requestConfirmation({
        title: t("session.duplicate.otherTitle"),
        message: t("session.duplicate.otherSave"),
        detail: elsewhere.paths.join("\n"),
        confirmLabel: t("session.duplicate.continue"),
        cancelLabel: t("session.deleteEntry.cancel"),
      }))
    )
      return false;
    const pending = (await otherDrafts(affected)).paths;
    if (pending.length) {
      notifyError({ title: t("session.duplicate.otherDirty"), description: pending.join("\n") });
      return false;
    }
  }
  for (const { id, document } of dirty) {
    if (
      document.status !== "saved" ||
      findTab(useSessionStore.getState(), id)?.document !== document
    )
      return false;
    try {
      if (!(await saveDocumentTab(id))) return false;
    } catch (error) {
      notifyError(getSaveMarkdownFileErrorMessage(error));
      return false;
    }
    const saved = findTab(useSessionStore.getState(), id)?.document;
    if (saved?.status !== "saved" || saved.isDirty || !isSamePath(saved.path, document.path))
      return false;
  }
  return true;
};

export const confirmClipboardCopy = (entries: NavigatorEntry[]) =>
  confirmCopyContents((documentPath) =>
    entries.some(({ path }) => isSameOrParentPath(path, documentPath)),
  );

export const duplicateFolderEntries = (entries: NavigatorEntry[], control: DuplicateControl) =>
  copyFolderEntries(entries, control);

export const copyFolderEntries = async (
  selection: NavigatorEntry[] | { droppedPaths: string[] },
  control: DuplicateControl,
  destination?: CopyDestination,
) => {
  const folderPath = getFolderContextPath();
  const copied: string[] = [];
  const skipped: string[] = [];
  const failures: EntryFailure[] = [];
  const moving = destination?.move;
  const clipboardSequence = destination?.clipboardSequence;
  const completed = new PathSet();
  const moves: EntryMove[] = [];
  const warnings: string[] = [];
  const unprocessed: string[] = [];
  const result = (cancelled: boolean) => ({
    copied,
    failures,
    skipped: [...skipped, ...unprocessed],
    cancelled,
    hasResults: copied.length > 0 || failures.length > 0 || skipped.length > 0,
    moves,
    warnings,
  });
  const importing = "droppedPaths" in selection;
  const sources = importing ? selection.droppedPaths : selection.map(({ path }) => path);
  const stopBeforeTransfer = (paths: string[]) => {
    const failed = new PathSet(failures.map(({ entry }) => entry.path));
    for (const path of new PathSet(paths)) {
      if (!failed.has(path)) unprocessed.push(path);
    }
    return result(true);
  };
  if (!folderPath) return stopBeforeTransfer(sources);
  const { ignoredDirectories } = useSettingsStore.getState();
  const stopped = () =>
    control.signal.aborted || !isSameNullablePath(folderPath, getFolderContextPath());
  const candidates: (NavigatorEntry & { drawingOwner?: string })[] = [];
  if (importing) {
    if (!destination) return stopBeforeTransfer(sources);
    for (const path of new PathSet(sources)) {
      if (stopped()) return stopBeforeTransfer(sources);
      try {
        const item = await filePlatform.inspectDroppedPath({ path });
        candidates.push({
          kind: item.kind === "folder" ? "directory" : "file",
          path: item.path,
          ...(item.kind === "unsupported" &&
            item.drawingOwner && { drawingOwner: item.drawingOwner }),
        });
      } catch (error) {
        const issue = error as InspectDroppedPathError | null;
        failures.push({
          entry: { kind: "file", path },
          error:
            issue?.kind === "missingPath"
              ? { kind: "missingEntry", path }
              : issue?.kind === "metadataFailed"
                ? { ...issue, kind: "operationFailed" }
                : error,
        });
      }
    }
  }
  const droppedPathSet = new PathSet(candidates.map(({ path }) => path));
  const entries = importing
    ? candidates.filter(
        (entry) =>
          !(entry.drawingOwner && droppedPathSet.has(entry.drawingOwner)) &&
          !candidates.some(
            (other) =>
              other !== entry &&
              other.kind === "directory" &&
              isSameOrParentPath(other.path, entry.path),
          ),
      )
    : selection;
  if (!entries.length) return result(stopped());
  const selectedDirectories = entries
    .filter((entry) => entry.kind === "directory")
    .map((entry) => entry.path);
  const selectedPaths = (importing ? candidates : entries).map((entry) => entry.path);
  const cancel = () => stopBeforeTransfer(entries.map(({ path }) => path));
  const run = (
    entry: NavigatorEntry,
    index: number,
    mode: "move" | "include" | "exclude" | "inspect",
    parent?: string,
    resolution?: CopyResolution,
  ) =>
    documentProvider.transferEntry(
      {
        folderPath,
        path: entry.path,
        directory: entry.kind === "directory",
        ignoredDirectories,
        mode,
        ...(importing && { externalSource: true }),
        ...(clipboardSequence !== undefined && { clipboardSequence }),
        ...(parent && {
          destination: {
            parent,
            resolution,
            protectedPaths: (importing ||
            resolution?.kind === "replace" ||
            resolution?.kind === "merge" ||
            resolution?.kind === "finishMerge"
              ? selectedPaths
              : selectedDirectories
            ).filter((path) => !completed.has(path)),
          },
        }),
      },
      control,
      index + 1,
      entries.length,
    );

  const failedInspection = new PathSet();
  let include = false;
  if (!moving) {
    try {
      for (const [index, entry] of entries.entries()) {
        if (stopped()) return cancel();
        if (entry.kind !== "directory" || !ignoredDirectories.length) continue;
        const outcome = await run(entry, index, "inspect").catch((error: unknown) => {
          failures.push({ entry, error });
          return null;
        });
        if (!outcome) {
          if (!importing) return cancel();
          failedInspection.add(entry.path);
          continue;
        }
        if (stopped() || outcome.kind === "cancelled") return cancel();
        if (outcome.kind === "ignored") {
          control.onProgress(null);
          const decision = await requestDecision({
            title: t("session.duplicate.ignoredTitle"),
            message: t("session.duplicate.ignoredMessage"),
            detail: outcome.path,
            confirmLabel: t("session.duplicate.exclude"),
            alternateLabel: t("session.duplicate.include"),
            cancelLabel: t("session.deleteEntry.cancel"),
          });
          if (decision === "cancel") return cancel();
          include = decision === "alternate";
          break;
        }
      }
    } finally {
      control.onProgress(null);
    }
  }
  const affected = (documentPath: string) =>
    entries.some(({ path }) => {
      if (!isSameOrParentPath(path, documentPath)) return false;
      if (include) return true;
      const parts = getRelativePath(path, documentPath)?.split("/").slice(0, -1) ?? [];
      return !parts.some((part) =>
        ignoredDirectories.some((name) => sameDirectoryName(name, part)),
      );
    });
  if (
    stopped() ||
    (!moving &&
      (!importing || clipboardSequence !== undefined) &&
      !(await confirmCopyContents(affected)))
  )
    return cancel();

  const decisions = new Map<string, CopyChoice>();
  const mode = moving ? "move" : include ? "include" : "exclude";
  const copy = async (entry: NavigatorEntry, index: number, parent?: string): Promise<boolean> => {
    const stop = () => {
      unprocessed.push(entry.path);
      return false;
    };
    if (stopped()) return stop();
    try {
      let outcome = await run(entry, index, mode, parent);
      if (outcome.kind === "conflict" && destination) {
        if (stopped()) return stop();
        const target = outcome.path;
        const protectedSource =
          entries.some(({ path }) => isSameOrParentPath(path, target)) ||
          (moving && copied.some((path) => isSameOrParentPath(path, target)));
        const conflict = protectedSource
          ? { ...outcome, merge: false, fingerprint: null }
          : outcome;
        const group = conflict.merge ? "folders" : conflict.fingerprint ? "files" : "protected";
        let choice = decisions.get(group);
        if (!choice) {
          control.onProgress(null);
          const decision = await destination.resolve(entry.path, conflict);
          choice = decision.choice;
          if (decision.applyAll) decisions.set(group, choice);
        }
        if (stopped() || choice === "cancel") return stop();
        if (choice === "skip") {
          skipped.push(entry.path);
          return true;
        }
        if (choice === "replace" && conflict.fingerprint) {
          outcome = await run(entry, index, mode, parent, {
            kind: choice,
            fingerprint: conflict.fingerprint,
            path: target,
          });
        } else if (choice === "keepBoth" || (choice === "merge" && conflict.merge)) {
          outcome = await run(entry, index, mode, parent, { kind: choice });
        }
      }
      if (outcome.kind === "merge") {
        const before = skipped.length + failures.length;
        for (const [position, child] of outcome.children.entries()) {
          if (!(await copy(child, index, outcome.path))) {
            for (const sibling of outcome.children.slice(position + 1))
              unprocessed.push(sibling.path);
            return false;
          }
        }
        if (moving && before === skipped.length + failures.length) {
          if (stopped()) return stop();
          outcome = await run(entry, index, mode, parent, { kind: "finishMerge" });
        } else if (!outcome.children.length) skipped.push(entry.path);
      }
      if (outcome.kind === "cancelled") return stop();
      if (outcome.kind === "skipped") skipped.push(entry.path);
      if (outcome.kind === "copied") copied.push(outcome.path);
      if (outcome.kind === "unchanged") {
        skipped.push(entry.path);
        if (clipboardSequence !== undefined) completed.add(entry.path);
      }
      if (outcome.kind === "moved") {
        moves.push({ from: entry.path, to: outcome.path });
        completed.add(entry.path);
        copied.push(outcome.path);
        await applyMove(entry.path, outcome.path, outcome.drawingVersions ?? undefined);
        if (outcome.remainingPath)
          warnings.push(
            t("commands.navigator.moveRemaining", {
              path: outcome.path,
              remaining: outcome.remainingPath,
            }),
          );
        if (!outcome.sessionSaved)
          warnings.push(t("commands.navigator.moveSession", { path: outcome.path }));
      }
      if (outcome.kind === "conflict") {
        failures.push({ entry, error: { kind: "alreadyExists", path: outcome.path } });
      }
      return true;
    } catch (error) {
      if (isFolderEntryError(error) && error.kind === "partialCopy" && error.completed)
        copied.push(error.path);
      failures.push({ entry, error });
      return true;
    }
  };

  return runAfterPendingSaves(async () => {
    const planned =
      moving && destination
        ? entries
            .filter(({ path }) => !isSamePath(getPathParts(path).parent, destination.parent))
            .map(({ path }) => ({
              from: path,
              to: childPath(destination.parent, getPathParts(path).name),
            }))
        : [];
    const update = await prepareLinkUpdates(folderPath, planned, false, stopped);
    if (!update || stopped()) return cancel();
    let cancelled = false;
    try {
      for (const [index, entry] of entries.entries()) {
        if (failedInspection.has(entry.path)) continue;
        if (!(await copy(entry, index, destination?.parent))) {
          cancelled = true;
          for (const remaining of entries.slice(index + 1)) {
            if (!failedInspection.has(remaining.path)) unprocessed.push(remaining.path);
          }
          break;
        }
      }
    } finally {
      control.onProgress(null);
      if (moving && clipboardSequence !== undefined && completed.size) {
        await filePlatform
          .folderClipboard({
            kind: "finish",
            sequence: clipboardSequence,
            completed: [...completed],
          })
          .catch(() => notifyError({ title: t("articleNavigator.clipboard.updateFailed") }));
      }
    }
    await update(moves);
    if (copied.length || (destination && failures.length)) await refreshAfterFolderEntryChange();
    return result(cancelled);
  });
};

const confirmDelete = (entries: NavigatorEntry[]) => {
  const trash = getTrashKind();
  const { kind, path } = entries[0];
  const { name } = getPathParts(path);
  const multiple = entries.length > 1;
  return requestConfirmation({
    title: multiple
      ? t("session.deleteEntry.batchTitle")
      : t("session.deleteEntry.title", { kind }),
    message: multiple
      ? t("session.deleteEntry.batchMessage", { count: entries.length, trash })
      : t(
          kind === "directory"
            ? "session.deleteEntry.folderMessage"
            : "session.deleteEntry.fileMessage",
          { name, trash },
        ),
    detail: multiple
      ? entries.map((entry) => entry.path).join("\n")
      : kind === "file" && isArticle(path)
        ? t("drawing.trash", { path })
        : path,
    confirmLabel: t("session.deleteEntry.confirm", { trash }),
    cancelLabel: t("session.deleteEntry.cancel"),
  });
};

export const deleteFolderEntries = async (entries: NavigatorEntry[]) => {
  const folderPath = getFolderContextPath();
  const removed: string[] = [];
  const failures: EntryFailure[] = [];
  const skipped = entries.map(({ path }) => path);
  const result = { removed, failures, skipped, cancelled: true };
  if (
    !documentProvider.capabilities.recoverableRemoval ||
    !folderPath ||
    !entries.length ||
    !(await confirmDelete(entries))
  )
    return result;

  const affected = entries.flatMap(({ path }) => getTabsInside(path));
  const approved = new Map(affected.map((tab) => [tab.id, tab.document]));
  const edited = new PathSet();
  const subscription = documentEditorBridge.onDidChangeContent((path) => edited.add(path));
  try {
    if (!(await confirmDiscardTabChanges(affected.map((tab) => tab.id)))) return result;

    result.cancelled = false;
    skipped.length = 0;
    const retained: string[] = [];
    const canClose = ({ document, id }: DocumentTab) =>
      document.status === "saved" &&
      !edited.has(document.path) &&
      (!document.isDirty || approved.get(id) === document);
    await runAfterPendingSaves(async () => {
      for (const entry of entries) {
        const { path } = entry;
        if (
          !isSameNullablePath(folderPath, getFolderContextPath()) ||
          !getTabsInside(path).every(canClose)
        ) {
          skipped.push(path);
          continue;
        }
        try {
          await trashFolderContextEntry({
            directory: entry.kind === "directory",
            folderPath,
            path,
          });
        } catch (error) {
          failures.push({ entry, error });
          if (!isFolderEntryError(error) || error.kind !== "partialTrash") continue;
        }
        removed.push(path);
        const closing: string[] = [];
        for (const tab of getTabsInside(path)) {
          if (canClose(tab)) closing.push(tab.id);
          else if (tab.document.status === "saved") retained.push(tab.document.path);
        }
        useSessionStore.getState().closeTabs(closing);
        await sessionPlatform
          .notifyDocumentsRemoved(path)
          .catch((error) => handleUnexpectedError(error, "notifyDocumentsRemoved"));
      }

      if (removed.length) await refreshAfterFolderEntryChange();
    });
    await Promise.all(
      retained.map((path) =>
        checkDocumentFile(path).catch((error) =>
          handleUnexpectedError(error, "checkTrashedDocument"),
        ),
      ),
    );
    return result;
  } finally {
    subscription.dispose();
  }
};

// The change already happened, so a failed rescan is reported without undoing it; the folder
// watcher converges on the same tree once its next scan succeeds.
const refreshAfterFolderEntryChange = async () => {
  try {
    await refreshFolderContext();
  } catch (error) {
    notifyError(getScanFolderContextErrorMessage(error));
  }
};

const getFolderContextPath = () => useSessionStore.getState().folderContext?.path ?? null;

const getTabsInside = (path: string) =>
  useSessionStore
    .getState()
    .tabs.filter(
      ({ document }) => document.status === "saved" && isSameOrParentPath(path, document.path),
    );

// The editor is keyed by the document path, so a moved document remounts from the Markdown its
// editor holds now rather than from content that may predate the latest edit.
export const moveOpenDocuments = (
  fromPath: string,
  toPath: string,
  drawingVersions?: [string, string],
) => {
  const session = useSessionStore.getState();

  for (const { document, id } of session.tabs) {
    if (document.status !== "saved") {
      continue;
    }

    const nextPath = rebasePath(document.path, fromPath, toPath);

    if (nextPath !== null) {
      const current = document.drawing;
      session.replaceTabDocument(id, {
        ...document,
        ...(drawingVersions &&
          current?.fingerprint === drawingVersions[0] && {
            drawing: { ...current, fingerprint: drawingVersions[1] },
          }),
        externalChange:
          document.externalChange?.kind === "missing" ? null : document.externalChange,
        content: documentEditorBridge.getMarkdown(document.path) ?? document.content,
        path: nextPath,
      });
    }
  }
};
