import { FolderIcon, FolderPlusIcon, FolderOpenIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  createTooltipHandle,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { documentProvider, type CopyChoice, type CopyConflict } from "@/features/storage";
import { notifyOperationFailure } from "@/lib/errors";
import { useLocalization } from "@/lib/i18n";
import { getPathParts, getRelativePath, isSameOrParentPath, isSamePath, PathSet } from "@/lib/path";
import { cn } from "@/lib/utils";

import { selectFolderContextPath, type FolderContextState } from "../services/folderContext";
import { getArticleDirectoryPaths } from "../utils/articleNavigatorRows";
import { containsDestination, type NavigatorEntry } from "../utils/articleNavigatorSelection";
import { getFolderEntryErrorMessage } from "../utils/folderContextErrors";

interface DestinationProps {
  move: boolean;
  folder: FolderContextState;
  entries: NavigatorEntry[];
  finish: (path: string | null) => void;
}

export function CopyDestinationDialog({ move, folder, entries, finish }: DestinationProps) {
  const { t } = useLocalization();
  const [parent, setParent] = useState(folder.path);
  const [extra, setExtra] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const selectedInput = useRef<HTMLSpanElement>(null);
  const [folderTooltip] = useState(() => createTooltipHandle<string>());
  useEffect(() => {
    if (extra.length) {
      const input = selectedInput.current;
      if (input && input.getAttribute("aria-disabled") !== "true") input.focus();
      else searchInput.current?.focus();
    }
  }, [extra]);
  const destinations = new PathSet([
    folder.path,
    ...getArticleDirectoryPaths(folder.tree),
    ...extra,
  ]);
  const invalid = (path: string) => containsDestination(entries, path);
  const label = (path: string) =>
    isSamePath(folder.path, path)
      ? getPathParts(path).name
      : isSameOrParentPath(folder.path, path)
        ? (getRelativePath(folder.path, path) ?? path)
        : path;
  const options = [...destinations].filter((path) =>
    label(path).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  const destinationHidden = !options.some((path) => isSamePath(path, parent));
  const destinationUnavailable = busy || invalid(parent) || destinationHidden;
  const select = (path: string) => {
    setParent(path);
    setError("");
    setName(null);
  };
  const add = (path: string) => {
    setExtra((previous) => [...previous, path]);
    setSearch("");
    select(path);
  };
  const directory = (parentPath: string, newName?: string) =>
    documentProvider.copyDestinationDirectory({
      folderPath: folder.path,
      parentPath,
      name: newName,
      protectedPaths: entries
        .filter((entry) => entry.kind === "directory")
        .map((entry) => entry.path),
    });
  const browse = async () => {
    setBusy(true);
    try {
      const path = await selectFolderContextPath();
      if (path) add(invalid(path) ? path : await directory(path));
    } catch (cause) {
      notifyOperationFailure(
        t("articleNavigator.copyTo.browseFailed"),
        cause,
        "browseCopyDestination",
      );
    } finally {
      setBusy(false);
    }
  };
  const create = async () => {
    if (!name?.trim() || destinationUnavailable) return;
    setBusy(true);
    try {
      add(await directory(parent, name));
    } catch (cause) {
      const message = getFolderEntryErrorMessage(cause, {
        title: t("commands.navigator.createEntryFailed", { entryKind: "directory" }),
      });
      setError([message.title, message.description].filter(Boolean).join(" "));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) finish(null);
      }}
    >
      <DialogContent
        initialFocus={searchInput}
        finalFocus={false}
        className="gap-4 overflow-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>
            {t(move ? "articleNavigator.moveTo.title" : "articleNavigator.copyTo.title", {
              count: entries.length,
            })}
          </DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {destinationHidden
              ? t("articleNavigator.copyTo.choose")
              : t("articleNavigator.copyTo.destination", { path: parent })}
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-2">
          <Input
            ref={searchInput}
            type="search"
            value={search}
            placeholder={t("articleNavigator.copyTo.search")}
            aria-label={t("articleNavigator.copyTo.search")}
            disabled={busy}
            spellCheck={false}
            onChange={(event) => setSearch(event.target.value)}
          />
          <RadioGroup
            className="block h-48 overflow-auto rounded-md border p-1"
            aria-label={t("articleNavigator.copyTo.folders")}
            value={parent}
            onValueChange={select}
          >
            {options.map((path) => {
              const selected = isSamePath(path, parent);
              const disabled = invalid(path);
              return (
                <TooltipTrigger
                  key={path}
                  handle={folderTooltip}
                  payload={disabled ? t("articleNavigator.copyTo.invalid") : path}
                  whenCutShort={!disabled}
                  render={<Label className="leading-normal font-normal select-auto" />}
                  className={cn(
                    "flex items-center gap-2 rounded-sm px-2 py-1.5 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-inset",
                    selected ? "bg-accent text-accent-foreground" : "hover:bg-muted",
                    disabled && "opacity-50",
                  )}
                >
                  <RadioGroupItem
                    ref={selected ? selectedInput : undefined}
                    value={path}
                    disabled={busy || disabled}
                    aria-description={disabled ? t("articleNavigator.copyTo.invalid") : undefined}
                  />
                  <FolderIcon className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 truncate" dir="rtl">
                    <bdi>{label(path)}</bdi>
                  </span>
                </TooltipTrigger>
              );
            })}
            {!options.length && (
              <p role="status" className="p-2 text-muted-foreground">
                {t("articleNavigator.copyTo.empty")}
              </p>
            )}
          </RadioGroup>
          <Tooltip handle={folderTooltip}>
            {({ payload }) => (
              <TooltipContent className="wrap-anywhere" side="right">
                {payload}
              </TooltipContent>
            )}
          </Tooltip>
          {invalid(parent) && <p role="alert">{t("articleNavigator.copyTo.invalid")}</p>}
        </div>
        {name === null ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={destinationUnavailable} onClick={() => setName("")}>
              <FolderPlusIcon />
              {t("articleNavigator.menu.newFolder")}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void browse()}>
              <FolderOpenIcon />
              {t("articleNavigator.copyTo.browse")}
            </Button>
          </div>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
          >
            <Input
              autoFocus
              aria-label={t("articleNavigator.copyTo.name")}
              aria-invalid={!!error}
              placeholder={t("articleNavigator.copyTo.name")}
              spellCheck={false}
              value={name}
              onChange={(event) => {
                setError("");
                setName(event.target.value);
              }}
              disabled={busy}
            />
            <Button
              type="submit"
              variant="outline"
              disabled={destinationUnavailable || !name.trim()}
            >
              {t("articleNavigator.copyTo.create")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("articleNavigator.copyTo.cancelCreate")}
              disabled={busy}
              onClick={() => {
                select(parent);
                searchInput.current?.focus();
              }}
            >
              <XIcon />
            </Button>
          </form>
        )}
        {error && (
          <p role="alert" className="break-all text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => finish(null)}>
            {t("articleNavigator.duplicate.cancel")}
          </Button>
          <Button disabled={destinationUnavailable || name !== null} onClick={() => finish(parent)}>
            {t(move ? "articleNavigator.moveTo.move" : "articleNavigator.copyTo.copy")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface ConflictPrompt {
  source: string;
  conflict: CopyConflict;
  finish: (choice: CopyChoice, applyAll: boolean) => void;
}

export function CopyConflictDialog({ source, conflict, finish }: ConflictPrompt) {
  const { t } = useLocalization();
  const [applyAll, setApplyAll] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) finish("cancel", false);
      }}
    >
      <DialogContent className="overflow-auto sm:max-w-lg" finalFocus={false}>
        <DialogHeader>
          <DialogTitle>{t("articleNavigator.copyTo.conflict")}</DialogTitle>
          <DialogDescription>
            {t(
              conflict.merge
                ? "articleNavigator.copyTo.mergeDescription"
                : conflict.fingerprint
                  ? "articleNavigator.copyTo.replaceDescription"
                  : "articleNavigator.copyTo.protected",
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2 break-all">
          <p>{t("articleNavigator.copyTo.source", { path: source })}</p>
          <p>{t("articleNavigator.copyTo.destination", { path: conflict.path })}</p>
        </div>
        <Label className="leading-normal font-normal">
          <Checkbox checked={applyAll} onCheckedChange={setApplyAll} />
          {t("articleNavigator.copyTo.applyAll")}
        </Label>
        <DialogFooter className="flex-wrap">
          <Button variant="outline" onClick={() => finish("cancel", false)}>
            {t("articleNavigator.duplicate.cancel")}
          </Button>
          <Button variant="outline" onClick={() => finish("skip", applyAll)}>
            {t("articleNavigator.copyTo.skip")}
          </Button>
          {conflict.fingerprint && (
            <Button variant="destructive" onClick={() => finish("replace", applyAll)}>
              {t("articleNavigator.copyTo.replace")}
            </Button>
          )}
          {conflict.merge && (
            <Button variant="outline" onClick={() => finish("merge", applyAll)}>
              {t("articleNavigator.copyTo.merge")}
            </Button>
          )}
          <Button onClick={() => finish("keepBoth", applyAll)}>
            {t("articleNavigator.copyTo.keepBoth")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
