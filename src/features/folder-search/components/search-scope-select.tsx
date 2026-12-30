import { SearchIcon } from "lucide-react";
import { useRef, type RefObject } from "react";

import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { useLocalization } from "@/lib/i18n";

import type { SearchScope } from "../stores/folderSearch";

interface SearchScopeSelectProps {
  scope: SearchScope;
  onChange: (scope: SearchScope) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}

export function SearchScopeSelect({ scope, onChange, inputRef }: SearchScopeSelectProps) {
  const { t } = useLocalization();
  const changed = useRef(false);
  const items = {
    both: t("shell.scope.both"),
    name: t("shell.scope.name"),
    text: t("shell.scope.text"),
  };
  return (
    <Select<SearchScope>
      items={items}
      value={scope}
      onOpenChange={(open) => {
        if (open) changed.current = false;
      }}
      onValueChange={(value) => {
        if (value && value !== scope) {
          changed.current = true;
          onChange(value);
        }
      }}
    >
      <SelectTrigger
        size="sm"
        data-scope={scope}
        aria-label={t("shell.scope.change", { scope: items[scope] })}
        className="w-[3.75rem] shrink-0 gap-1 border-transparent px-1 text-xs font-medium shadow-none hover:bg-muted data-[scope=both]:justify-center dark:bg-transparent dark:hover:bg-muted [&_svg]:size-3.5"
      >
        {scope === "both" ? <SearchIcon aria-hidden="true" className="size-4" /> : <SelectValue />}
      </SelectTrigger>
      <span aria-hidden="true" className="h-3.5 w-px bg-border" />
      <SelectContent
        align="start"
        alignItemWithTrigger={false}
        className="min-w-24"
        finalFocus={() => (changed.current ? inputRef.current : true)}
      >
        {Object.entries(items).map(([value, label]) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
