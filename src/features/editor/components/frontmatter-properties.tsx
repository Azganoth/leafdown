import { Trash2Icon, EllipsisIcon, PlusIcon, XIcon } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useLocalization } from "@/lib/i18n";

import type {
  FrontmatterEdit,
  FrontmatterField,
  FrontmatterScalar,
  readFrontmatterFields,
} from "../utils/frontmatterFields";

type PropertiesModel = NonNullable<ReturnType<typeof readFrontmatterFields>>;
export type CommitFrontmatterProperty = (
  edit: (model: PropertiesModel) => FrontmatterEdit[] | null,
) => boolean;

interface FrontmatterPropertiesProps {
  fields: FrontmatterField[];
  commit: CommitFrontmatterProperty;
  onHistory: (event: KeyboardEvent) => void;
}

type PropertyValue = FrontmatterField["value"];
type ChangeProperty = (change: (current: PropertyValue) => FrontmatterEdit[] | null) => boolean;

const TYPE_MARKERS = {
  text: ["Aa", "editor.frontmatter.typeText"],
  number: ["#", "editor.frontmatter.typeNumber"],
  boolean: ["✓", "editor.frontmatter.typeBoolean"],
  "local-date": ["", "editor.frontmatter.typeDate"],
  "local-time": ["", "editor.frontmatter.typeTime"],
  "local-date-time": ["", "editor.frontmatter.typeDateTime"],
  "offset-date-time": ["", "editor.frontmatter.typeDateTime"],
  list: ["≡", "editor.frontmatter.typeList"],
  source: ["{}", "editor.frontmatter.typeSource"],
} as const satisfies Record<PropertyValue["kind"], readonly [string, string]>;

const keepInputHistory = (event: KeyboardEvent) => {
  if ((event.ctrlKey || event.metaKey) && /^[zy]$/iu.test(event.key)) event.stopPropagation();
};

const isScalar = (value: PropertyValue): value is FrontmatterScalar =>
  value.kind !== "source" && value.kind !== "list";

const writeScalar = (
  current: FrontmatterScalar | undefined,
  previous: FrontmatterScalar,
  next: string | boolean,
) =>
  current?.kind === previous.kind && current.value === previous.value ? current.write(next) : null;

const scalarEditor = (input: FrontmatterScalar) => {
  const source = String(input.value);
  const dateTime = /^(\d{4}-\d\d-\d\d)[Tt ](.+)$/u.exec(source);
  const numeric = Number(source);
  const nativeNumber =
    /^-?(?:\d+(?:\.\d+)?)(?:e[+-]?\d+)?$/iu.test(source) &&
    Number.isFinite(numeric) &&
    (!Number.isInteger(numeric) || Number.isSafeInteger(numeric));
  // HTML's time controls cannot represent offsets or fractional seconds beyond milliseconds.
  const nativeTime = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?$/u;
  if (input.kind === "local-date" && !source.startsWith("0000-"))
    return { type: "date", initial: source };
  if (input.kind === "local-time" && nativeTime.test(source))
    return { type: "time", initial: source, step: "0.001" };
  if (
    input.kind === "local-date-time" &&
    dateTime &&
    !dateTime[1].startsWith("0000-") &&
    nativeTime.test(dateTime[2])
  ) {
    return { type: "datetime-local", initial: `${dateTime[1]}T${dateTime[2]}`, step: "0.001" };
  }
  if (input.kind === "number" && nativeNumber)
    return { type: "number", initial: source, step: "any" };
  return { type: "text", initial: source };
};

interface ScalarPropertyProps {
  input: FrontmatterScalar;
  label: string;
  change: (next: string | boolean) => boolean;
}

function ScalarProperty({ input, label, change }: ScalarPropertyProps) {
  const { t } = useLocalization();
  const [draft, setDraft] = useState<{ original: string | boolean; text: string } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const cell = useRef<HTMLDivElement>(null);
  const unlock = useRef<(() => void) | null>(null);
  const restoreFocus = useRef(false);
  const errorId = useId();
  const { type, initial, step } = scalarEditor(input);
  if (draft && draft.original !== input.value) {
    setDraft(null);
    setInvalid(false);
  }
  const editing = draft !== null && draft.original === input.value;

  useLayoutEffect(() => () => unlock.current?.(), []);
  useLayoutEffect(() => {
    if (editing) {
      const field = editor.current;
      const container = cell.current;
      if (!field || !container) return;
      field.focus();
      if (field instanceof HTMLTextAreaElement) field.select();
      const doc = field.ownerDocument;
      const preserveClickTarget = (event: PointerEvent) => {
        if (
          event.button !== 0 ||
          !(event.target instanceof Node) ||
          container.contains(event.target)
        )
          return;
        unlock.current?.();
        // Committing on blur can move the element the pointer is pressing before its click fires.
        container.style.blockSize = `${container.getBoundingClientRect().height}px`;
        container.style.overflow = "clip";
        const listeners = new AbortController();
        const window = doc.defaultView;
        let frame: number | undefined;
        const release = () => {
          listeners.abort();
          if (frame !== undefined) window?.cancelAnimationFrame(frame);
          container.style.removeProperty("block-size");
          container.style.removeProperty("overflow");
          unlock.current = null;
        };
        const afterPress = () => {
          listeners.abort();
          frame = window?.requestAnimationFrame(release);
          if (frame === undefined) release();
        };
        unlock.current = release;
        const options = { capture: true, signal: listeners.signal };
        doc.addEventListener("pointerup", afterPress, options);
        doc.addEventListener("pointercancel", release, options);
        window?.addEventListener("blur", release, { signal: listeners.signal });
      };
      doc.addEventListener("pointerdown", preserveClickTarget, true);
      return () => doc.removeEventListener("pointerdown", preserveClickTarget, true);
    } else if (restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus();
    }
  }, [editing]);

  if (input.kind === "boolean") {
    return (
      <div>
        <Checkbox
          className="leafdown-frontmatter-checkbox"
          aria-label={label}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          checked={input.value === true}
          onCheckedChange={(checked) => setInvalid(!change(checked))}
        />
        {invalid && (
          <span id={errorId} role="alert">
            {t("editor.frontmatter.invalidValue")}
          </span>
        )}
      </div>
    );
  }

  const finish = (save: boolean, keyboard: boolean) => {
    const changed = draft !== null && draft.text !== initial;
    const accepted = !save || !changed || change(draft.text);
    setInvalid(!accepted);
    if (!accepted && keyboard) return;
    restoreFocus.current = keyboard;
    setDraft(null);
  };
  const controlProps = {
    className: "leafdown-frontmatter-scalar-edit",
    "aria-label": label,
    "aria-invalid": invalid || undefined,
    "aria-describedby": invalid ? errorId : undefined,
    value: draft?.text ?? initial,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setDraft({ original: input.value, text: event.currentTarget.value });
      setInvalid(false);
    },
    onBlur: () => finish(true, false),
    onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing) return;
      if (draft?.text !== initial) keepInputHistory(event);
      if (
        event.key !== "Escape" &&
        (event.key !== "Enter" || (input.kind === "text" && event.shiftKey))
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === "Enter", true);
    },
  };
  const display = String(input.value) || t("editor.frontmatter.emptyValue");
  const measuringText = editing ? draft.text : display;
  return (
    <div ref={cell} className="leafdown-frontmatter-control">
      <div className="leafdown-frontmatter-scalar">
        <span className="leafdown-frontmatter-scalar-measure" aria-hidden="true">
          {measuringText}
          {(!measuringText || measuringText.endsWith("\n")) && "\u200b"}
        </span>
        {editing ? (
          input.kind === "text" ? (
            <Textarea
              {...controlProps}
              ref={(element) => {
                editor.current = element;
              }}
              rows={1}
            />
          ) : (
            <Input
              {...controlProps}
              ref={(element) => {
                editor.current = element;
              }}
              type={type}
              step={step}
              inputMode={input.kind === "number" && type === "text" ? "decimal" : undefined}
            />
          )
        ) : (
          <Button
            type="button"
            variant="ghost"
            size={null}
            ref={trigger}
            className="leafdown-frontmatter-value leafdown-frontmatter-scalar-read"
            aria-label={t("editor.frontmatter.editValue", { key: label, value: display })}
            onClick={() => {
              setInvalid(false);
              setDraft({ original: input.value, text: initial });
            }}
          >
            <span className={input.value === "" ? "text-muted-foreground" : undefined}>
              {display}
            </span>
          </Button>
        )}
      </div>
      {invalid && (
        <span id={errorId} role="alert">
          {t("editor.frontmatter.invalidValue")}
        </span>
      )}
    </div>
  );
}

interface ListPropertyProps {
  input: Extract<PropertyValue, { kind: "list" }>;
  label: string;
  change: ChangeProperty;
  onRemove: (accepted: boolean) => void;
}

function ListProperty({ input, label, change, onRemove }: ListPropertyProps) {
  const { t } = useLocalization();
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const entries = useRef<HTMLDivElement>(null);
  const addedEntry = useRef<number | null>(null);
  const listId = useId();
  useLayoutEffect(() => {
    const index = addedEntry.current;
    if (index === null) return;
    addedEntry.current = null;
    entries.current?.children[index]
      ?.querySelector<HTMLButtonElement>(".leafdown-frontmatter-value")
      ?.click();
  }, [input.entries.length]);
  return (
    <Collapsible className="leafdown-frontmatter-list" open={expanded} onOpenChange={setExpanded}>
      <CollapsibleTrigger
        render={<Button variant="ghost" size={null} />}
        ref={toggle}
        className="leafdown-frontmatter-value"
        aria-label={t("editor.frontmatter.editList", { key: label })}
        aria-controls={listId}
      >
        {input.entries.length ? (
          input.entries.map((entry, index) => (
            <span key={index} className="leafdown-frontmatter-chip">
              {entry.kind === "boolean"
                ? t(entry.value ? "editor.frontmatter.yes" : "editor.frontmatter.no")
                : entry.value || t("editor.frontmatter.emptyValue")}
            </span>
          ))
        ) : (
          <span className="text-muted-foreground">{t("editor.frontmatter.emptyList")}</span>
        )}
      </CollapsibleTrigger>
      <CollapsibleContent
        id={listId}
        keepMounted
        ref={entries}
        className="leafdown-frontmatter-entries"
        role="group"
        aria-label={label}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          setExpanded(false);
          toggle.current?.focus();
        }}
      >
        {expanded &&
          input.entries.map((entry, index) => (
            <div className="leafdown-frontmatter-entry" key={index}>
              <ScalarProperty
                input={entry}
                label={t("editor.frontmatter.entry", { key: label, index: index + 1 })}
                change={(next) =>
                  change((current) =>
                    current.kind === "list"
                      ? writeScalar(current.entries[index], entry, next)
                      : null,
                  )
                }
              />
              <Button
                variant="ghost"
                size="xs"
                type="button"
                className="leafdown-frontmatter-subtle"
                aria-label={t("editor.frontmatter.removeEntry", { key: label, index: index + 1 })}
                onClick={() => {
                  const accepted = change((current) =>
                    current.kind === "list" && current.entries[index]
                      ? current.remove(index)
                      : null,
                  );
                  onRemove(accepted);
                  if (accepted) toggle.current?.focus();
                }}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </div>
          ))}
        <Button
          variant="ghost"
          size="xs"
          type="button"
          className="leafdown-frontmatter-subtle"
          aria-label={t("editor.frontmatter.addEntryFor", { key: label })}
          onClick={() => {
            const accepted = change((current) => {
              if (current.kind !== "list") return null;
              addedEntry.current = current.insertionIndex;
              return current.add();
            });
            if (!accepted) addedEntry.current = null;
          }}
        >
          <PlusIcon aria-hidden="true" /> {t("editor.frontmatter.addEntry")}
        </Button>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function FrontmatterProperties({ fields, commit, onHistory }: FrontmatterPropertiesProps) {
  const { t } = useLocalization();
  const [adding, setAdding] = useState(false);
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [invalidKey, setInvalidKey] = useState(false);
  const [invalidRemoval, setInvalidRemoval] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const restoreAddFocus = useRef(false);
  const names = new Map<string, number>();

  useLayoutEffect(() => {
    if (adding) nameInput.current?.focus();
    else if (restoreAddFocus.current) {
      restoreAddFocus.current = false;
      addButton.current?.focus();
    }
  }, [adding]);

  const closeAdd = () => {
    restoreAddFocus.current = true;
    setAdding(false);
    setKey("");
    setValue("");
    setInvalidKey(false);
  };

  return (
    <div className="leafdown-frontmatter-properties" onKeyDown={onHistory}>
      {fields.map((field, index) => {
        const occurrence = names.get(field.key) ?? 0;
        names.set(field.key, occurrence + 1);
        const label = field.key || t("editor.frontmatter.emptyKey");
        const input = field.value;
        const [marker, type] = TYPE_MARKERS[input.kind];
        const currentField = (model: PropertiesModel) => {
          const current = model.fields[index];
          return current?.key === field.key ? current : undefined;
        };
        const change: ChangeProperty = (update) =>
          commit((model) => {
            const current = currentField(model);
            return current ? update(current.value) : null;
          });
        return (
          <div className="leafdown-frontmatter-row" key={JSON.stringify([field.key, occurrence])}>
            <span className="leafdown-frontmatter-key">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <abbr className="leafdown-frontmatter-type" aria-label={t(type)}>
                      {marker || (
                        <span aria-hidden="true" className="leafdown-frontmatter-calendar" />
                      )}
                    </abbr>
                  }
                />
                <TooltipContent>{t(type)}</TooltipContent>
              </Tooltip>
              <span>{label}</span>
            </span>
            {input.kind === "source" ? (
              <pre
                className="leafdown-frontmatter-readonly"
                aria-label={t("editor.frontmatter.readonly", { key: label })}
              >
                {input.source || t("editor.frontmatter.noValue")}
              </pre>
            ) : input.kind === "list" ? (
              <ListProperty
                input={input}
                label={label}
                change={change}
                onRemove={(accepted) => setInvalidRemoval(!accepted)}
              />
            ) : (
              <ScalarProperty
                key={input.kind}
                input={input}
                label={label}
                change={(next) =>
                  change((current) =>
                    writeScalar(isScalar(current) ? current : undefined, input, next),
                  )
                }
              />
            )}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger
                className="leafdown-frontmatter-subtle leafdown-frontmatter-actions"
                aria-label={t("editor.frontmatter.actions", { key: label })}
              >
                <EllipsisIcon aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => {
                    const accepted = commit((model) => currentField(model)?.remove() ?? null);
                    setInvalidRemoval(!accepted);
                    if (accepted) (addButton.current ?? nameInput.current)?.focus();
                  }}
                >
                  <Trash2Icon />
                  {t("editor.frontmatter.removeProperty")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      })}
      {adding ? (
        <form
          className="leafdown-frontmatter-add"
          onSubmit={(event) => {
            event.preventDefault();
            if (key.trim() && commit((model) => model.add(key, value))) closeAdd();
            else {
              setInvalidKey(true);
              nameInput.current?.focus();
            }
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              closeAdd();
            }
          }}
        >
          <Label>
            {t("editor.frontmatter.newKey")}
            <Input
              ref={nameInput}
              value={key}
              aria-invalid={invalidKey || undefined}
              onChange={(event) => {
                setKey(event.currentTarget.value);
                setInvalidKey(false);
              }}
              onKeyDown={keepInputHistory}
            />
          </Label>
          <Label>
            {t("editor.frontmatter.newValue")}
            <Input
              value={value}
              onChange={(event) => setValue(event.currentTarget.value)}
              onKeyDown={keepInputHistory}
            />
          </Label>
          <Button type="submit" variant="ghost" size="xs" className="leafdown-frontmatter-subtle">
            {t("editor.frontmatter.add")}
          </Button>
          {invalidKey && <span role="alert">{t("editor.frontmatter.invalidKey")}</span>}
        </form>
      ) : (
        <Button
          variant="ghost"
          size="xs"
          type="button"
          ref={addButton}
          className="leafdown-frontmatter-subtle"
          onClick={() => setAdding(true)}
        >
          <PlusIcon aria-hidden="true" /> {t("editor.frontmatter.addProperty")}
        </Button>
      )}
      {invalidRemoval && <span role="alert">{t("editor.frontmatter.cannotRemove")}</span>}
    </div>
  );
}
