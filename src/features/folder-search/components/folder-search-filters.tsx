import { ListFilterIcon, XIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { useLocalization } from "@/lib/i18n";

import { useFolderSearchStore } from "../stores/folderSearch";

export function FolderSearchFilters() {
  const { t } = useLocalization();
  const { include, exclude } = useFolderSearchStore((state) => state.globs);
  const setGlob = useFolderSearchStore((state) => state.setGlob);
  const [open, setOpen] = useState(false);
  const includeRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const count = Number(include.trim() !== "") + Number(exclude.trim() !== "");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            aria-label={t("folderSearch.filters.trigger", { count })}
            className="h-6 gap-1 px-1.5"
            size="xs"
            type="button"
            variant={count > 0 ? "secondary" : "ghost"}
          />
        }
      >
        <ListFilterIcon data-icon="inline-start" />
        {count > 0 && (
          <Badge aria-hidden="true" variant="secondary">
            {count}
          </Badge>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-64 max-w-[calc(100vw-1.5rem)] gap-2 p-2.5"
        initialFocus={includeRef}
      >
        <div className="flex items-center justify-between gap-2">
          <PopoverTitle>{t("folderSearch.filters.title")}</PopoverTitle>
          <Button
            aria-label={t("folderSearch.filters.close")}
            onClick={() => setOpen(false)}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            <XIcon data-icon="inline-end" />
          </Button>
        </div>
        <FieldGroup className="gap-1.5">
          <Field
            className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-2"
            orientation="horizontal"
          >
            <FieldLabel className="min-w-0 wrap-break-word" htmlFor={`${id}-include`}>
              {t("folderSearch.filters.include")}
            </FieldLabel>
            <Input
              autoComplete="off"
              className="h-7"
              id={`${id}-include`}
              onChange={(event) => setGlob("include", event.target.value)}
              placeholder="docs/**/*.md"
              ref={includeRef}
              spellCheck={false}
              value={include}
            />
          </Field>
          <Field
            className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-2"
            orientation="horizontal"
          >
            <FieldLabel className="min-w-0 wrap-break-word" htmlFor={`${id}-exclude`}>
              {t("folderSearch.filters.exclude")}
            </FieldLabel>
            <Input
              autoComplete="off"
              className="h-7"
              id={`${id}-exclude`}
              onChange={(event) => setGlob("exclude", event.target.value)}
              placeholder="**/archive/**"
              spellCheck={false}
              value={exclude}
            />
          </Field>
        </FieldGroup>
        <p className="text-xs text-muted-foreground">{t("folderSearch.filters.hint")}</p>
      </PopoverContent>
    </Popover>
  );
}
