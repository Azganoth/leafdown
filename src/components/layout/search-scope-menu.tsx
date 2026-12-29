import { ChevronDownIcon } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroupButton } from "@/components/ui/input-group";
import { useLocalization } from "@/lib/i18n";

interface SearchScopeMenuProps {
  text: boolean;
  onSwitch: () => void;
}

export function SearchScopeMenu({ text, onSwitch }: SearchScopeMenuProps) {
  const { t } = useLocalization();
  const current = text ? "text" : "name";
  const scope = t(text ? "shell.scope.text" : "shell.scope.name");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("shell.scope.change", { scope })}
        render={
          <InputGroupButton className="h-6 gap-1 text-xs text-muted-foreground after:ml-1 after:h-3.5 after:w-px after:bg-border" />
        }
      >
        {scope}
        <ChevronDownIcon className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-max min-w-40">
        <DropdownMenuRadioGroup
          value={current}
          onValueChange={(next) => {
            if (next !== current) onSwitch();
          }}
        >
          <DropdownMenuRadioItem value="name" closeOnClick>
            {t("shell.scope.fileName")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="text" closeOnClick>
            {t("shell.scope.documentText")}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
