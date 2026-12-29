import { XIcon } from "lucide-react";
import { useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";

import { Field, FieldLabel } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { cn } from "@/lib/utils";

interface FolderSearchFieldProps {
  label?: string;
  scopeMenu?: ReactNode;
  ariaLabel?: string;
  clearLabel: string;
  placeholder: string;
  value: string;
  onValueChange: (value: string) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
}

export function FolderSearchField({
  label,
  scopeMenu,
  ariaLabel,
  clearLabel,
  placeholder,
  value,
  onValueChange,
  onKeyDown,
  inputRef,
}: FolderSearchFieldProps) {
  const id = useId();
  const ownRef = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? ownRef;

  return (
    <Field className="@container/search-field min-w-0 gap-1">
      {label && (
        <div className="flex min-w-0 items-center justify-between gap-1">
          <FieldLabel className="min-w-0 text-[0.8125rem] wrap-break-word" htmlFor={id}>
            {label}
          </FieldLabel>
        </div>
      )}
      <InputGroup className="h-8 border-transparent bg-muted/50 shadow-none dark:bg-muted/50">
        {scopeMenu && (
          <InputGroupAddon align="inline-start" className="gap-0.5">
            {scopeMenu}
          </InputGroupAddon>
        )}
        <InputGroupInput
          aria-label={ariaLabel}
          autoComplete="off"
          className="h-8 text-[0.8125rem]/5 md:text-[0.8125rem]/5"
          id={id}
          onChange={(event) => onValueChange(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          ref={ref}
          spellCheck={false}
          type="text"
          value={value}
        />
        {value && (
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              aria-label={clearLabel}
              onClick={() => {
                ref.current?.focus();
                onValueChange("");
              }}
              size="icon-xs"
            >
              <XIcon />
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
    </Field>
  );
}

interface FolderSearchDisclosureProps {
  id: string;
  children: ReactNode;
  open: boolean;
}

export function FolderSearchDisclosure({ children, id, open }: FolderSearchDisclosureProps) {
  return (
    <div
      aria-hidden={!open || undefined}
      className={cn(
        "-mx-1 grid min-w-0 transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
        open ? "grid-rows-[1fr]" : "grid-rows-[0fr] opacity-0",
      )}
      id={id}
      inert={!open}
    >
      <div className="min-h-0 min-w-0 overflow-hidden">
        <div className="flex min-w-0 flex-col gap-2 px-1 pt-2 pb-1">{children}</div>
      </div>
    </div>
  );
}
