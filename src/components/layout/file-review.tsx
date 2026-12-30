import { Popover as Primitive } from "@base-ui/react/popover";
import {
  CheckIcon,
  ChevronUpIcon,
  FileClockIcon,
  FileQuestionMarkIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { getDocumentNotice, useSessionStore, type DocumentTab } from "@/features/session";
import { useLocalization } from "@/lib/i18n";
import { listenForCopy, holdExportFeedback } from "@/lib/toast";

const COPY_DURATION_MS = 3000;

export function CopyStatus() {
  const [message, setMessage] = useState("");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const dispose = listenForCopy((title) => {
      clearTimeout(timer);
      setMessage(title);
      timer = setTimeout(() => setMessage(""), COPY_DURATION_MS);
    });
    return () => {
      dispose();
      clearTimeout(timer);
    };
  }, []);
  return (
    <span role="status" className="peer flex min-w-0 items-center gap-1 empty:hidden">
      {message && (
        <>
          <CheckIcon className="size-4 shrink-0 text-primary" />
          <span className="truncate">{message}</span>
        </>
      )}
    </span>
  );
}

function ReviewTitle() {
  const { t } = useLocalization();
  useEffect(holdExportFeedback, []);
  return <PopoverTitle>{t("session.notices.actions")}</PopoverTitle>;
}
interface FileReviewTarget {
  tab: DocumentTab;
  anchor: HTMLElement;
  onClose: () => void;
}

export function FileReview({ target }: { target?: FileReviewTarget }) {
  const { t } = useLocalization();
  const tabs = useSessionStore((state) => state.tabs);
  const notices = (target ? [target.tab] : tabs)
    .map(getDocumentNotice)
    .filter((item) => item !== null);
  const first = notices[0];
  if (!first) return null;
  const label =
    notices.length > 1
      ? t("session.notices.multiple", { count: notices.length })
      : t(first.missing ? "session.notices.missing" : "session.notices.modified");
  return (
    <Popover
      open={target ? true : undefined}
      onOpenChange={(open) => {
        if (!open) target?.onClose();
      }}
    >
      {!target && (
        <PopoverTrigger
          data-file-review="status"
          aria-label={label}
          className="flex h-[1.375rem] min-w-10 items-center gap-1 rounded-md border border-amber-600/25 bg-amber-500/10 px-1.5 text-xs font-medium text-amber-800 hover:bg-amber-500/20 dark:text-amber-300"
        >
          <TriangleAlertIcon className="size-3.5 shrink-0" />
          <span className="truncate">{label}</span>
          <ChevronUpIcon className="size-3 shrink-0" />
        </PopoverTrigger>
      )}
      <PopoverContent
        anchor={target?.anchor}
        data-file-panel=""
        finalFocus={target ? () => target.anchor.isConnected && target.anchor : undefined}
        side={target ? "bottom" : "top"}
        align="start"
        className="max-h-(--available-height) w-96 max-w-(--available-width) gap-0 overflow-y-auto rounded-xl px-4 py-2 shadow-lg"
      >
        <div className="flex items-center justify-between pb-2">
          <ReviewTitle />
          <Primitive.Close
            aria-label={t("ui.toast.close")}
            render={<Button size="icon-xs" variant="ghost" />}
          >
            <XIcon />
          </Primitive.Close>
        </div>
        {notices.map((item) => (
          <div key={item.id} className="border-t py-3">
            <div className="flex items-center gap-2 font-medium wrap-anywhere">
              {item.missing ? (
                <FileQuestionMarkIcon className="size-4 shrink-0" />
              ) : (
                <FileClockIcon className="size-4 shrink-0" />
              )}
              {notices.some((other) => other.id !== item.id && other.name === item.name)
                ? item.path
                : item.name}
            </div>
            <p className="mt-1 ml-6 text-xs text-muted-foreground">
              {t(item.missing ? "session.notices.missing" : "session.notices.modified")}{" "}
              {item.dirty && t("session.notices.unsaved")}
            </p>
            <div className="mt-2 ml-6 flex flex-wrap gap-1">
              {item.items.map((action, index) => (
                <Primitive.Close
                  key={action.label}
                  aria-label={action.label}
                  render={<Button variant={index === 0 ? "ghost" : "outline"} size="sm" />}
                  onClick={action.run}
                >
                  {action.caption}
                </Primitive.Close>
              ))}
            </div>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
