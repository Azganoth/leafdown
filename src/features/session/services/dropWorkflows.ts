import { getActiveDocumentKey } from "@/features/document";
import type { NavigatorEntry } from "@/features/folder-context";
import { useSettingsStore } from "@/features/preferences";
import { t } from "@/lib/i18n";
import { getMarkdownLinkTarget, getPathParts } from "@/lib/path";
import { notifyWarning } from "@/lib/toast";

import { getActiveTab, getTabDocumentKey, useSessionStore } from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import { inspectDroppedPath, type DroppedPath } from "./dropApi";
import { openFolderContextAtPath, openMarkdownFileAtPath } from "./openSession";

type SupportedDroppedPath = Exclude<DroppedPath, { kind: "unsupported" }>;

export type DroppedPathAction =
  | "insertFolderLink"
  | "insertMarkdownFileLink"
  | "openFolder"
  | "openMarkdownFile";

export type DroppedPathPreparation =
  | {
      action: DroppedPathAction;
      droppedPath: SupportedDroppedPath;
      status: "ready";
    }
  | {
      count: number;
      reason: "multipleItems";
      status: "rejected";
    }
  | {
      path: string;
      reason: "unsupported" | "documentOnly";
      status: "rejected";
    }
  | {
      droppedPath: SupportedDroppedPath;
      reason: "missingDocument";
      status: "rejected";
    };

export type OpenDropMode = "preference" | "open" | "document";

export const prepareDroppedPaths = async (
  paths: string[],
  mode: OpenDropMode = "preference",
): Promise<DroppedPathPreparation> => {
  if (paths.length !== 1) {
    return { count: paths.length, reason: "multipleItems", status: "rejected" };
  }

  const droppedPath = await inspectDroppedPath({ path: paths[0] });

  if (mode === "document" && droppedPath.kind !== "markdownFile") {
    return { path: droppedPath.path, reason: "documentOnly", status: "rejected" };
  }
  if (droppedPath.kind === "unsupported") {
    return { path: droppedPath.path, reason: "unsupported", status: "rejected" };
  }

  const setting =
    mode === "preference"
      ? droppedPath.kind === "folder"
        ? useSettingsStore.getState().whenDroppingFolder
        : useSettingsStore.getState().whenDroppingMarkdownFile
      : "open";

  if (setting === "insertLink" && !useSessionStore.getState().activeDocument) {
    return { droppedPath, reason: "missingDocument", status: "rejected" };
  }

  const action =
    setting === "open"
      ? droppedPath.kind === "folder"
        ? "openFolder"
        : "openMarkdownFile"
      : droppedPath.kind === "folder"
        ? "insertFolderLink"
        : "insertMarkdownFileLink";

  return { action, droppedPath, status: "ready" };
};

export const handleDroppedPaths = async (paths: string[], mode?: OpenDropMode) => {
  const preparation = await prepareDroppedPaths(paths, mode);

  if (preparation.status === "rejected") {
    notifyRejectedDrop(preparation);
    return false;
  }

  return preparation.action === "openFolder" || preparation.action === "openMarkdownFile"
    ? openDroppedPath(preparation.droppedPath)
    : insertDroppedPathLink(preparation.droppedPath);
};

const notifyRejectedDrop = (
  preparation: Extract<DroppedPathPreparation, { status: "rejected" }>,
) => {
  switch (preparation.reason) {
    case "missingDocument":
      notifyWarning(t("session.drop.missingDocument"));
      break;
    case "multipleItems":
      notifyWarning(t("session.drop.multipleItems"));
      break;
    case "unsupported":
    case "documentOnly":
      notifyWarning(t(`session.drop.${preparation.reason}`), preparation.path);
      break;
  }
};

const openDroppedPath = (droppedPath: SupportedDroppedPath) =>
  droppedPath.kind === "folder"
    ? openFolderContextAtPath(droppedPath.path)
    : openMarkdownFileAtPath(droppedPath.path);

const INSPECTION_BATCH_SIZE = 16;

const checkLinkTargets = async (entries: NavigatorEntry[]) => {
  for (let start = 0; start < entries.length; start += INSPECTION_BATCH_SIZE) {
    const batch = entries.slice(start, start + INSPECTION_BATCH_SIZE);
    const available = await Promise.all(
      batch.map(async ({ path, kind }) => {
        const result = await inspectDroppedPath({ path });
        return (result.kind === "folder") === (kind === "directory");
      }),
    );
    if (!available.every(Boolean)) return false;
  }
  return true;
};

export const prepareNavigatorLinkDrop = (left: number, top: number) => {
  const tab = getActiveTab(useSessionStore.getState());
  if (!tab) return null;
  const drop = documentEditorBridge.prepareLinkDrop(getTabDocumentKey(tab), left, top);
  if (!drop) return null;
  const documentPath = tab.document.status === "saved" ? tab.document.path : null;

  return {
    caret: drop.caret,
    commit: async (entries: NavigatorEntry[]) => {
      if (!(await checkLinkTargets(entries).catch(() => false))) {
        notifyWarning(t("session.drop.targetUnavailable"));
        return;
      }
      const active = getActiveTab(useSessionStore.getState());
      if (active?.id !== tab.id || active.generation !== tab.generation) return;
      drop.insert(
        entries.map(({ path }) => ({
          label: path.startsWith("/")
            ? path.slice(path.lastIndexOf("/") + 1)
            : getPathParts(path).name,
          target: getMarkdownLinkTarget(documentPath, path),
        })),
      );
    },
  };
};

const insertDroppedPathLink = (droppedPath: SupportedDroppedPath) => {
  const activeDocument = useSessionStore.getState().activeDocument;

  if (!activeDocument) {
    notifyWarning(t("session.drop.missingDocument"));
    return false;
  }

  const documentKey = getActiveDocumentKey(activeDocument);
  const label = getPathParts(droppedPath.path).name;
  const target = getMarkdownLinkTarget(
    activeDocument.status === "saved" ? activeDocument.path : null,
    droppedPath.path,
  );

  if (!documentEditorBridge.insertLink(documentKey, label, target)) {
    notifyWarning(t("session.drop.missingCaret"));
    return false;
  }

  return true;
};
