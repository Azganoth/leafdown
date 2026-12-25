import type { ReactNode } from "react";
import { useId, useState } from "react";

import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export interface PreferenceSwitchProps {
  checked: boolean;
  description?: ReactNode;
  label: string;
  onCheckedChange: (checked: boolean) => void;
}

export interface ChoiceOption<Value extends string> {
  label: string;
  value: Value;
}

export interface PreferenceChoiceProps<Value extends string> {
  description?: ReactNode;
  label: string;
  onValueChange: (value: Value) => void;
  options: ChoiceOption<Value>[];
  value: Value;
}

export interface ListPreferenceFieldProps {
  description?: ReactNode;
  items: string[];
  label: string;
  onItemsChange: (items: string[]) => void;
}

const formatListValue = (items: string[]) => items.join("\n");

const parseListValue = (value: string) =>
  value
    .split(/[\n,]/u)
    .map((item) => item.trim())
    .filter(Boolean);

export function PreferenceSwitch({
  checked,
  description,
  label,
  onCheckedChange,
}: PreferenceSwitchProps) {
  const id = useId();
  const descriptionId = description ? `${id}-description` : undefined;

  return (
    <Field orientation="horizontal" className="has-[>[data-slot=field-content]]:items-center">
      <FieldContent>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {description && <FieldDescription id={descriptionId}>{description}</FieldDescription>}
      </FieldContent>
      <Switch
        id={id}
        aria-describedby={descriptionId}
        size="lg"
        checked={checked}
        onCheckedChange={onCheckedChange}
      />
    </Field>
  );
}

export function PreferenceChoice<Value extends string>({
  description,
  label,
  onValueChange,
  options,
  value,
}: PreferenceChoiceProps<Value>) {
  const labelId = useId();
  const descriptionId = description ? `${labelId}-description` : undefined;

  return (
    <Field
      orientation="responsive"
      className="gap-2 @md/field-group:has-[>[data-slot=field-content]]:items-center"
    >
      <FieldContent>
        <FieldTitle id={labelId}>{label}</FieldTitle>
        {description && <FieldDescription id={descriptionId}>{description}</FieldDescription>}
      </FieldContent>
      <ToggleGroup
        aria-labelledby={labelId}
        aria-describedby={descriptionId}
        value={[value]}
        /* A setting always holds one option, so pressing the pressed one keeps it. */
        onValueChange={(nextValue) => {
          const [selected] = nextValue as Value[];

          if (selected) {
            onValueChange(selected);
          }
        }}
        spacing={0}
        variant="outline"
        size="sm"
        className="max-w-full shrink-0 items-stretch @md/field-group:basis-60"
      >
        {options.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            className="h-auto min-h-8 min-w-0 flex-auto py-1 leading-snug wrap-anywhere whitespace-normal"
          >
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Field>
  );
}

export function ListPreferenceField({
  description,
  items,
  label,
  onItemsChange,
}: ListPreferenceFieldProps) {
  const id = useId();
  const descriptionId = description ? `${id}-description` : undefined;
  const [prevItems, setPrevItems] = useState(items);
  const [draftValue, setDraftValue] = useState(() => formatListValue(items));

  if (items !== prevItems) {
    setPrevItems(items);
    setDraftValue(formatListValue(items));
  }

  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {description && <FieldDescription id={descriptionId}>{description}</FieldDescription>}
      <Textarea
        id={id}
        aria-describedby={descriptionId}
        spellCheck={false}
        value={draftValue}
        onChange={(event) => setDraftValue(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.currentTarget.blur();
          }
        }}
        onBlur={() => onItemsChange(parseListValue(draftValue))}
        className="min-h-20 resize-y font-mono text-sm"
      />
    </Field>
  );
}
