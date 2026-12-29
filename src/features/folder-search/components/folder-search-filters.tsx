import type { KeyboardEvent, RefObject } from "react";

import { Separator } from "@/components/ui/separator";
import { useLocalization } from "@/lib/i18n";

import { useFolderSearchStore } from "../stores/folderSearch";
import { FolderSearchDisclosure, FolderSearchField } from "./folder-search-controls";

interface FolderSearchFiltersProps {
  id: string;
  inputRef: RefObject<HTMLInputElement | null>;
  open: boolean;
  showDivider: boolean;
  onClose: () => void;
}

export function FolderSearchFilters({
  id,
  inputRef,
  open,
  showDivider,
  onClose,
}: FolderSearchFiltersProps) {
  const { t } = useLocalization();
  const include = useFolderSearchStore((state) => state.globs.include);
  const exclude = useFolderSearchStore((state) => state.globs.exclude);
  const setGlob = useFolderSearchStore((state) => state.setGlob);
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      open &&
      event.key === "Escape" &&
      !event.nativeEvent.isComposing &&
      !event.defaultPrevented
    ) {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div className="min-w-0" data-testid="folder-search-filters" onKeyDown={handleKeyDown}>
      {showDivider && <Separator aria-hidden="true" className="mt-2" />}
      <FolderSearchDisclosure id={id} open={open}>
        <FolderSearchField
          clearLabel={t("folderSearch.filters.clearInclude")}
          inputRef={inputRef}
          label={t("folderSearch.filters.include")}
          onValueChange={(value) => setGlob("include", value)}
          placeholder="docs/**/*.md"
          value={include}
        />
        <FolderSearchField
          clearLabel={t("folderSearch.filters.clearExclude")}
          label={t("folderSearch.filters.exclude")}
          onValueChange={(value) => setGlob("exclude", value)}
          placeholder="**/archive/**"
          value={exclude}
        />
        <p className="text-xs text-muted-foreground">{t("folderSearch.filters.hint")}</p>
        <Separator aria-hidden="true" />
      </FolderSearchDisclosure>
    </div>
  );
}
