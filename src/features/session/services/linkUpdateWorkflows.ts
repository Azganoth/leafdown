import { isSameEncoding } from "@/features/document";
import { getArticlePaths } from "@/features/folder-context";
import { type FolderSearchFileOutcome } from "@/features/folder-search";
import { useSettingsStore } from "@/features/preferences";
import { sessionPlatform, documentProvider } from "@/features/storage";
import { requestConfirmation, requestDecision } from "@/lib/confirmation";
import { t } from "@/lib/i18n";
import { isSameOrParentPath, isSamePath, PathSet } from "@/lib/path";

import { useOtherWindowDocumentsStore } from "../stores/otherWindowDocuments";
import { findTabByPath, useSessionStore } from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import {
  validatedEdits,
  collectDocumentLinks,
  movedPath,
  planLinkEdits,
  resolveDestination,
  type EntryMove,
  type LinkEdit,
  type ResolvedLink,
} from "./movedLinks";

type Source = Extract<FolderSearchFileOutcome, { kind: "read" }>;
interface Candidate {
  path: string;
  fingerprint: string;
  links: ResolvedLink[];
  edits: LinkEdit[];
}

interface Warning {
  path: string;
  reason: string;
}

const getDrafts = async () =>
  new PathSet((await sessionPlatform.listOtherDrafts()).map(({ path }) => path));
const getTab = (path: string) => findTabByPath(useSessionStore.getState(), path);
const unsafe = (path: string, file: Source, drafts: PathSet | null) => {
  const doc = getTab(path)?.document;
  return (
    !drafts ||
    drafts.has(path) ||
    useOtherWindowDocumentsStore.getState().openPaths.has(path) ||
    (doc &&
      (doc.status !== "saved" ||
        doc.externalChange ||
        doc.isDirty ||
        doc.fingerprint !== file.fingerprint ||
        !isSameEncoding(doc.fileEncoding, file.encoding) ||
        !isSameEncoding(doc.encoding, file.encoding)))
  );
};

const readSources = (folderPath: string, paths: string[]) =>
  documentProvider.readFolderSearchFiles({
    folderPath,
    files: paths.map((path) => ({ path, knownMetadata: null })),
  });

const readSource = async (folder: string, path: string) => {
  const [file] = await readSources(folder, [path]);
  return file?.kind === "read" ? file : null;
};

const writeEdits = async (
  folderPath: string,
  path: string,
  candidate: Candidate,
  edits: LinkEdit[],
  warnings: Warning[],
) => {
  const file = await readSource(folderPath, path);
  if (!file || file.fingerprint !== candidate.fingerprint) return t("session.links.unsafe");
  const available: LinkEdit[] = [];
  for (const edit of edits) {
    const resolved = await resolveDestination(folderPath, path, {
      ...edit.link,
      target: edit.target,
    });
    if (
      (resolved.kind !== "localMarkdown" && resolved.kind !== "localFile") ||
      !isSamePath(resolved.path, edit.path)
    )
      warnings.push({
        path: candidate.path,
        reason: t("session.links.target") + " — " + edit.target,
      });
    else available.push(edit);
  }
  const { content, valid } = validatedEdits(file.content, available);
  if (valid.length !== available.length)
    warnings.push({ path: candidate.path, reason: t("session.links.target") });
  if (!valid.length) return null;
  const drafts = await getDrafts();
  if (unsafe(path, file, drafts) || unsafe(candidate.path, file, drafts))
    return t("session.links.unsafe");
  const tab = getTab(path);
  const [outcome] = await documentProvider.writeFolderReplacementFiles({
    folderPath,
    files: [
      {
        path,
        content,
        encoding: file.encoding,
        expectedFingerprint: file.fingerprint,
        expectedMetadata: file.metadata,
      },
    ],
  });
  if (outcome?.kind !== "written")
    return t(outcome?.kind === "stale" ? "session.links.unsafe" : "session.links.failed");
  if (tab?.document.status === "saved") {
    const written = await readSource(folderPath, path);
    if (written?.content !== content || getTab(path)?.document !== tab.document)
      return t("session.links.unsafe");
    useSessionStore.getState().replaceTabDocument(
      tab.id,
      {
        ...tab.document,
        content,
        metadata: written.metadata,
        fingerprint: written.fingerprint,
      },
      { reload: true, viewState: documentEditorBridge.getViewState(path) },
    );
  }
  return null;
};

const noUpdates = async () => {};
const READ_BATCH_SIZE = 32;

export const prepareLinkUpdates = async (
  folder: string,
  planned: EntryMove[],
  rename: boolean,
  stopped: () => boolean,
) => {
  const policy = useSettingsStore.getState().updateLinksOnMove;
  const context = useSessionStore.getState().folderContext;
  if (
    !documentProvider.capabilities.linkUpdates ||
    !context ||
    policy === "never" ||
    planned.length === 0
  )
    return noUpdates;
  const paths = getArticlePaths(context.tree);
  const articles = new PathSet(paths);
  const projected = new PathSet(paths.map((path) => movedPath(path, planned)));
  const candidates: Candidate[] = [];
  const warnings: Warning[] = [];
  const drafts = await getDrafts().catch(() => null);
  const inspect = async (file: Source) => {
    const { path, content, fingerprint } = file;
    const doc = getTab(path)?.document;
    const current = doc?.isDirty
      ? (documentEditorBridge.getMarkdown(path) ?? doc.content)
      : content;
    const { links, skipped } = await collectDocumentLinks(folder, path, current, articles, planned);
    if (skipped.length)
      warnings.push({ path, reason: t("session.links.target") + " — " + skipped.join(", ") });
    if (!links.length) return;
    const edits = planLinkEdits(path, links, planned, projected);
    if (unsafe(path, file, drafts)) {
      if (edits.length) warnings.push({ path, reason: t("session.links.unsafe") });
      return;
    }
    const withinFolder = isSameOrParentPath(folder, movedPath(path, planned));
    const { valid } = validatedEdits(
      content,
      edits.filter((edit) => withinFolder && isSameOrParentPath(folder, edit.path)),
    );
    const accepted = new Set(valid);
    const rejected = new Set(edits.filter((edit) => !accepted.has(edit)).map((edit) => edit.link));
    for (const link of rejected)
      warnings.push({ path, reason: t("session.links.target") + " — " + link.raw });
    candidates.push({
      path,
      fingerprint,
      links: links.filter((link) => !rejected.has(link)),
      edits: valid,
    });
  };
  for (let index = 0; index < paths.length;) {
    if (stopped()) return null;
    const batch = paths.slice(index, index + READ_BATCH_SIZE);
    const files = await readSources(folder, batch).catch(() => []);
    if (!files.length) {
      warnings.push(...batch.map((path) => ({ path, reason: t("session.links.unavailable") })));
      index += batch.length;
      continue;
    }
    for (const file of files) {
      if (stopped()) return null;
      try {
        if (file.kind === "read") await inspect(file);
        else warnings.push({ path: file.path, reason: t("session.links.unavailable") });
      } catch {
        warnings.push({ path: file.path, reason: t("session.links.unavailable") });
      }
    }
    index += files.length;
  }
  const preview = candidates.filter(({ edits }) => edits.length);
  const review = preview.map(({ path, edits }) =>
    [path, ...edits.map(({ link, replacement }) => link.raw + " → " + replacement)].join("\n"),
  );
  if (stopped()) return null;
  if (policy === "ask" && preview.length) {
    const decision = await requestDecision({
      title: t(rename ? "session.links.rename" : "session.links.move"),
      message: t("session.links.count", {
        links: preview.reduce((n, file) => n + file.edits.length, 0),
        documents: preview.length,
      }),
      review: {
        label: t("session.links.review"),
        text: [...review, ...warnings.map(({ path, reason }) => path + "\n" + reason)].join("\n\n"),
      },
      confirmLabel: t("session.links.update"),
      alternateLabel: t(rename ? "session.links.skipRename" : "session.links.skipMove"),
      cancelLabel: t("session.deleteEntry.cancel"),
    });
    if (decision === "cancel") return null;
    if (decision === "alternate") return noUpdates;
  }
  return async (moves: EntryMove[]) => {
    if (!moves.length) return;
    const actual = new PathSet(paths.map((path) => movedPath(path, moves)));
    const destinations = new PathSet(moves.map(({ to }) => to));
    for (const candidate of candidates) {
      const path = movedPath(candidate.path, moves);
      // A replaced file can have the same fingerprint as the incoming article.
      if (
        destinations.has(candidate.path) &&
        !moves.some((move) => isSamePath(move.from, candidate.path))
      )
        continue;
      const edits = planLinkEdits(candidate.path, candidate.links, moves, actual);
      if (!edits.length) continue;
      const approved = new Map(candidate.edits.map((edit) => [edit.link, edit.target]));
      const safe = edits.filter(
        (edit) => policy === "always" || approved.get(edit.link) === edit.target,
      );
      if (safe.length !== edits.length) {
        warnings.push({ path: candidate.path, reason: t("session.links.partial") });
      }
      if (!safe.length) continue;
      try {
        const reason = await writeEdits(folder, path, candidate, safe, warnings);
        if (reason) warnings.push({ path: candidate.path, reason });
      } catch {
        warnings.push({ path: candidate.path, reason: t("session.links.failed") });
      }
    }
    if (warnings.length)
      await requestConfirmation({
        title: t("session.links.skipped"),
        message: t("session.links.summary"),
        detail: [
          ...moves.map(({ from, to }) => from + " → " + to),
          ...warnings.map(({ path, reason }) => movedPath(path, moves) + "\n" + reason),
        ].join("\n\n"),
        confirmLabel: t("session.links.done"),
      });
  };
};
