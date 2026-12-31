import { FolderOpenIcon } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { selectMarkdownFilePath } from "@/features/document";
import { selectFolderContextPath } from "@/features/folder-context";
import type { Bookmark } from "@/features/storage";
import { useLocalization } from "@/lib/i18n";
import { getPathParts } from "@/lib/path";

import { getBookmarkError, type BookmarkFormError } from "../services/bookmarkErrors";
import { addNamedFolder, updateNamedFolder } from "../services/namedFolderForms";
import { createFileBookmark } from "../services/namedFolderWorkflows";

interface NamedFolderDialogProps {
  folder: Bookmark | null;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
  onSaved?: (id: string) => void;
}

export function NamedFolderDialog({
  folder,
  onClose,
  returnFocus,
  onSaved,
}: NamedFolderDialogProps) {
  const { t } = useLocalization();
  const [isFile, setIsFile] = useState(folder?.isFile ?? false);
  const [customName, setName] = useState(folder?.name);
  const pickerLabel = t(isFile ? "session.bookmarks.selectFile" : "session.bookmarks.selectFolder");
  const [path, setPath] = useState(folder?.path ?? "");
  const name = customName ?? (path ? getPathParts(path.trim()).name : "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<BookmarkFormError | null>(null);
  const nameId = useId();
  const pathId = useId();
  const descriptionId = useId();

  const chooseDestination = async () => {
    setPending(true);
    setError(null);
    try {
      const selected = await (isFile ? selectMarkdownFilePath() : selectFolderContextPath());
      if (!selected) return;
      setPath(selected);
      if (!name.trim()) setName(undefined);
    } catch (failure) {
      setError(getBookmarkError(failure));
    } finally {
      setPending(false);
    }
  };
  const submit = async () => {
    setPending(true);
    setError(null);
    try {
      const saved = folder
        ? await updateNamedFolder(folder, name, path)
        : isFile
          ? await createFileBookmark(name, path)
          : await addNamedFolder(name, path);
      if (!saved) {
        setError({ message: t("session.bookmarks.failed") });
        return;
      }
      onSaved?.(saved);
      onClose();
    } catch (failure) {
      setError(getBookmarkError(failure));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        showCloseButton={!pending}
        finalFocus={returnFocus}
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>
            {t(folder ? "session.bookmarks.editTitle" : "session.bookmarks.addTitle")}
          </DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-6"
          aria-busy={pending}
          onSubmit={(event) => {
            event.preventDefault();
            if (pending) return;
            void submit();
          }}
        >
          <FieldGroup>
            {!folder && (
              <RadioGroup
                aria-label={t("session.bookmarks.type")}
                className="flex gap-6"
                disabled={pending}
                value={isFile ? "file" : "folder"}
                onValueChange={(type) => {
                  setIsFile(type === "file");
                  setPath("");
                  setError(null);
                }}
              >
                <Label className="leading-normal font-normal">
                  <RadioGroupItem value="folder" />
                  {t("session.bookmarks.folder")}
                </Label>
                <Label className="leading-normal font-normal">
                  <RadioGroupItem value="file" />
                  {t("session.bookmarks.file")}
                </Label>
              </RadioGroup>
            )}
            <Field data-disabled={pending} data-invalid={error?.field === "folder"}>
              <FieldLabel htmlFor={pathId}>
                {t(isFile ? "session.bookmarks.file" : "session.bookmarks.folder")}
              </FieldLabel>
              <div className="flex items-center gap-2">
                <Input
                  id={pathId}
                  value={path}
                  disabled={pending}
                  aria-invalid={error?.field === "folder"}
                  aria-describedby={error?.field === "folder" ? descriptionId : undefined}
                  onChange={(event) => {
                    setPath(event.target.value);
                    setError(null);
                  }}
                />
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        disabled={pending}
                        onClick={() => void chooseDestination()}
                        aria-label={pickerLabel}
                      />
                    }
                  >
                    <FolderOpenIcon />
                  </TooltipTrigger>
                  <TooltipContent>{pickerLabel}</TooltipContent>
                </Tooltip>
              </div>
              {error?.field === "folder" && (
                <FieldError id={descriptionId}>{error.message}</FieldError>
              )}
            </Field>
            <Field data-disabled={pending}>
              <FieldLabel htmlFor={nameId}>{t("session.bookmarks.name")}</FieldLabel>
              <Input
                id={nameId}
                value={name}
                maxLength={200}
                disabled={pending}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
          </FieldGroup>
          {error && !error.field && <FieldError>{error.message}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              {t("session.bookmarks.cancel")}
            </Button>
            <Button type="submit" disabled={pending || !name.trim() || !path.trim()}>
              {t(folder ? "session.bookmarks.save" : "session.bookmarks.addTitle")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
