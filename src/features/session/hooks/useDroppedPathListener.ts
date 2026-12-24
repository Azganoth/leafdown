import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useEffectEvent, useState } from "react";

import { handleUnexpectedError, notifyOperationFailure } from "@/lib/errors";
import { localizer } from "@/lib/i18n";
import { DisposableStore } from "@/lib/lifecycle";
import { isSamePath } from "@/lib/path";
import { isWindowsPlatform } from "@/lib/platform";
import { notifyWarning } from "@/lib/toast";

import {
  handleDroppedPaths,
  prepareDroppedPaths,
  type DroppedPathPreparation,
  type OpenDropMode,
} from "../services/dropWorkflows";

export type DroppedPathIndicator =
  | DroppedPathPreparation
  | { status: "checking" }
  | { status: "inspectionFailed" }
  | { status: "import"; parent: string; count: number }
  | { status: "invalidImportTarget" }
  | null;

type DropTarget = OpenDropMode | "invalidImportTarget" | { parent: string };

const resolveDropTarget = ({ x, y }: { x: number; y: number }): DropTarget => {
  // Wry reports physical client pixels on Windows and logical client points on GTK and Cocoa.
  const scale = isWindowsPlatform() ? window.devicePixelRatio : 1;
  const hit = document.elementFromPoint(x / scale, y / scale);
  if (hit?.closest("[data-external-drop-navigator]")) {
    const root = hit.closest<HTMLElement>("[data-external-import-root]")?.dataset
      .externalImportRoot;
    if (!root) return "invalidImportTarget";
    const row = hit.closest<HTMLElement>('[role="treeitem"]');
    const parent = row ? row.dataset.externalImportDirectory : root;
    return parent ? { parent } : "invalidImportTarget";
  }
  if (hit?.closest("[data-external-drop-tabs]")) return "document";
  if (hit?.closest("[data-external-drop-welcome]")) return "open";
  return "preference";
};

export const useDroppedPathListener = (onImport: (paths: string[], parent: string) => boolean) => {
  const [indicator, setIndicator] = useState<DroppedPathIndicator>(null);
  const importPaths = useEffectEvent(onImport);

  useEffect(() => {
    const disposables = new DisposableStore();
    let dragSequence = 0;
    let paths: string[] = [];
    let previewTarget: DropTarget | null = null;
    const clear = () => {
      dragSequence += 1;
      paths = [];
      previewTarget = null;
      setIndicator(null);
    };

    void getCurrentWindow()
      .onDragDropEvent(({ payload }) => {
        if (payload.type === "enter" || payload.type === "over") {
          if (payload.type === "enter") {
            paths = payload.paths;
            previewTarget = null;
          }
          if (!paths.length) return;
          const target = resolveDropTarget(payload.position);
          if (
            target === previewTarget ||
            (typeof target === "object" &&
              previewTarget &&
              typeof previewTarget === "object" &&
              isSamePath(target.parent, previewTarget.parent))
          )
            return;
          previewTarget = target;
          const sequence = ++dragSequence;
          if (typeof target === "object") {
            setIndicator({ status: "import", parent: target.parent, count: paths.length });
            return;
          }
          if (target === "invalidImportTarget") {
            setIndicator({ status: target });
            return;
          }
          setIndicator({ status: "checking" });

          void prepareDroppedPaths(paths, target)
            .then((preparation) => {
              if (dragSequence === sequence) {
                setIndicator(preparation);
              }
            })
            .catch((error) => {
              if (dragSequence === sequence) {
                setIndicator({ status: "inspectionFailed" });
              }

              handleUnexpectedError(error, "prepareDroppedPaths");
            });
          return;
        }

        if (payload.type === "leave") {
          clear();
          return;
        }

        if (payload.type === "drop") {
          const target = resolveDropTarget(payload.position);
          clear();
          if (typeof target === "object" || target === "invalidImportTarget") {
            if (target === "invalidImportTarget" || !importPaths(payload.paths, target.parent)) {
              notifyWarning(localizer.current.t("articleNavigator.import.unavailable"));
            }
            return;
          }
          void handleDroppedPaths(payload.paths, target).catch((error) =>
            notifyOperationFailure(
              localizer.current.t("session.drop.handleFailed"),
              error,
              "handleDroppedPaths",
            ),
          );
        }
      })
      .then((unlisten) => {
        disposables.add(unlisten);
      })
      .catch((error) =>
        notifyOperationFailure(
          localizer.current.t("session.drop.listenFailed"),
          error,
          "onDragDropEvent",
        ),
      );

    return () => {
      dragSequence += 1;
      disposables.dispose();
    };
  }, []);

  return indicator;
};
