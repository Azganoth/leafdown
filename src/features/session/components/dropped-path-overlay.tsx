import { CircleSlash2Icon, CopyIcon, LinkIcon, LoaderCircleIcon } from "lucide-react";
import type { ComponentProps, ComponentType } from "react";

import { FileEntryIcon, FolderEntryIcon } from "@/features/folder-context";
import { useLocalization, type Translate } from "@/lib/i18n";
import { getPathParts } from "@/lib/path";
import { cn } from "@/lib/utils";

import type { DroppedPathIndicator } from "../hooks/useDroppedPathListener";

interface DroppedPathOverlayProps {
  indicator: DroppedPathIndicator;
}

interface OverlayContent {
  description: string;
  Icon: ComponentType<ComponentProps<"svg">>;
  title: string;
  unavailable?: boolean;
}

export function DroppedPathOverlay({ indicator }: DroppedPathOverlayProps) {
  const { t } = useLocalization();

  if (!indicator) {
    return null;
  }

  if (indicator.status === "import" || indicator.status === "invalidImportTarget") {
    const importing = indicator.status === "import";
    const Icon = importing ? CopyIcon : CircleSlash2Icon;
    return (
      <div
        className="pointer-events-none fixed right-4 bottom-8 z-[100] flex max-w-sm items-center gap-2 rounded-lg border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-lg"
        role="status"
      >
        <Icon aria-hidden="true" className={cn("size-4 shrink-0", importing && "text-primary")} />
        <div className="min-w-0">
          <p className="font-medium">
            {importing
              ? t("articleNavigator.import.action", { count: indicator.count })
              : t("articleNavigator.import.unavailable")}
          </p>
          {importing && <p className="truncate text-muted-foreground">{indicator.parent}</p>}
        </div>
      </div>
    );
  }

  const { description, Icon, title, unavailable } = getOverlayContent(indicator, t);

  return (
    <div
      aria-live="polite"
      className={cn(
        "pointer-events-none fixed inset-2 z-[100] grid place-items-center rounded-xl border-2 border-dashed bg-background/70 backdrop-blur-[2px]",
        unavailable ? "border-muted-foreground/50" : "border-primary/70",
      )}
      role="status"
    >
      <div className="flex max-w-sm items-center gap-3 rounded-lg border bg-popover/95 px-5 py-4 text-popover-foreground shadow-lg">
        <Icon
          aria-hidden="true"
          className={cn(
            "size-6 shrink-0",
            unavailable ? "text-muted-foreground" : "text-primary",
            indicator.status === "checking" && "animate-spin motion-reduce:animate-none",
          )}
        />
        <div className="min-w-0">
          <p className="font-medium">{title}</p>
          <p className="truncate text-sm text-muted-foreground">{description}</p>
        </div>
      </div>
    </div>
  );
}

const getOverlayContent = (
  indicator: Exclude<DroppedPathIndicator, null | { status: "import" | "invalidImportTarget" }>,
  t: Translate,
): OverlayContent => {
  if (indicator.status === "checking") {
    return {
      description: t("session.dropOverlay.checking.description"),
      Icon: LoaderCircleIcon,
      title: t("session.dropOverlay.checking.title"),
    };
  }

  if (indicator.status === "inspectionFailed") {
    return {
      description: t("session.dropOverlay.inspectionFailed.description"),
      Icon: CircleSlash2Icon,
      title: t("session.dropOverlay.inspectionFailed.title"),
      unavailable: true,
    };
  }

  if (indicator.status === "rejected") {
    switch (indicator.reason) {
      case "missingDocument":
        return {
          description: getPathParts(indicator.droppedPath.path).name,
          Icon: CircleSlash2Icon,
          title: t("session.dropOverlay.missingDocument"),
          unavailable: true,
        };
      case "multipleItems":
        return {
          description: t("session.dropOverlay.multipleItems.description", {
            count: indicator.count,
          }),
          Icon: CircleSlash2Icon,
          title: t("session.dropOverlay.multipleItems.title"),
          unavailable: true,
        };
      case "unsupported":
      case "documentOnly":
        return {
          description: getPathParts(indicator.path).name,
          Icon: CircleSlash2Icon,
          title: t(
            indicator.reason === "documentOnly"
              ? "session.drop.documentOnly"
              : "session.dropOverlay.unsupported",
          ),
          unavailable: true,
        };
    }
  }

  const isFolder = indicator.droppedPath.kind === "folder";
  const insertsLink =
    indicator.action === "insertFolderLink" || indicator.action === "insertMarkdownFileLink";

  return {
    description: getPathParts(indicator.droppedPath.path).name,
    Icon: insertsLink ? LinkIcon : isFolder ? DroppedFolderIcon : DroppedMarkdownFileIcon,
    title: t(
      insertsLink
        ? isFolder
          ? "session.dropOverlay.insertFolderLink"
          : "session.dropOverlay.insertFileLink"
        : isFolder
          ? "session.dropOverlay.openFolder"
          : "session.dropOverlay.openMarkdownFile",
    ),
  };
};

function DroppedFolderIcon(props: ComponentProps<"svg">) {
  return <FolderEntryIcon open {...props} />;
}

function DroppedMarkdownFileIcon(props: ComponentProps<"svg">) {
  return <FileEntryIcon kind="article" {...props} />;
}
