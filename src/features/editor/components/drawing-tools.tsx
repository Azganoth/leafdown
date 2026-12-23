import { FileTextIcon, FolderOpenIcon } from "lucide-react";
import { useRef, useState } from "react";
import { HexColorPicker } from "react-colorful";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandItem,
  CommandGroup,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTitle } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectTrigger,
  SelectValue,
  SelectItem,
  SelectGroup,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { ShortcutKeys } from "@/components/ui/shortcut-keys";
import { Textarea } from "@/components/ui/textarea";
import { type Bounds, selectMarkdownFilePath } from "@/features/document";
import { useLocalization } from "@/lib/i18n";
import { getPathIdentityKey, getPathParts, getRelativePath, isSamePath } from "@/lib/path";

import { withBounds, type Item } from "../utils/drawingGeometry";
import type { Tool } from "../utils/drawingTools";

export function DrawingSelect({
  label,
  options,
  value,
  onChange,
  name,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange?: (value: string) => void;
  name?: string;
}) {
  return (
    <Select
      items={options}
      name={name}
      value={onChange ? value : undefined}
      defaultValue={onChange ? undefined : value}
      onValueChange={(next) => {
        if (next !== null) onChange?.(next);
      }}
    >
      <SelectTrigger className="w-full min-w-0" aria-label={label}>
        <SelectValue className="truncate" />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        <SelectGroup>
          {options.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              <span className="truncate">{item.label}</span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

export interface ColorRequest {
  anchor: HTMLElement;
  rect: DOMRect;
  color: string;
  select: (value: string) => void;
}

export function DrawingColor({ request, close }: { request: ColorRequest; close: () => void }) {
  const { t } = useLocalization();
  const [value, setValue] = useState(request.color);
  const valid = /^#[0-9a-f]{6}$/iu.test(value);
  const preview = valid ? value : request.color;
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <PopoverContent
        anchor={{
          getBoundingClientRect: () =>
            request.anchor.getClientRects().length
              ? request.anchor.getBoundingClientRect()
              : request.rect,
        }}
        side="top"
        sideOffset={10}
        className="drawing-color w-72 max-w-[calc(100vw-2rem)]"
        finalFocus={() => (request.anchor.isConnected ? request.anchor : false)}
      >
        <PopoverTitle>{t("drawing.color")}</PopoverTitle>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid) return;
            request.select(value);
            close();
          }}
        >
          <HexColorPicker color={preview} onChange={setValue} />
          <Field orientation="horizontal">
            <FieldLabel htmlFor="drawing-hex">{t("drawing.hex")}</FieldLabel>
            <span
              className="size-6 shrink-0 rounded-md border"
              style={{ backgroundColor: preview }}
            />
            <Input
              className="min-w-0 flex-1 px-2 font-mono"
              id="drawing-hex"
              aria-invalid={!valid}
              value={value}
              spellCheck={false}
              onChange={(event) => {
                const next = event.target.value.trim();
                setValue(/^[0-9a-f]{6}$/iu.test(next) ? "#" + next : next);
              }}
            />
          </Field>
          {!valid && <p className="text-sm text-destructive">{t("drawing.invalidColor")}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close}>
              {t("drawing.cancel")}
            </Button>
            <Button type="submit" disabled={!valid}>
              {t("drawing.accept")}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

export function DrawingLinks({
  paths,
  documentPath,
  link,
  close,
}: {
  paths: string[];
  documentPath: string | null;
  link: (path: string) => void;
  close: () => void;
}) {
  const { t } = useLocalization();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const filter = query.trim().toLowerCase();
  const directory = documentPath && getPathParts(documentPath).parent;
  const matches =
    documentPath && directory !== null
      ? paths.filter(
          (path) =>
            !isSamePath(documentPath, path) &&
            path.toLowerCase().includes(filter) &&
            getRelativePath(directory, path) !== null,
        )
      : [];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="gap-0 overflow-hidden p-0"
        initialFocus={input}
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{t("drawing.card")}</DialogTitle>
        <Command loop label={t("drawing.search")} shouldFilter={false} className="h-auto">
          <CommandInput
            ref={input}
            aria-label={t("drawing.search")}
            placeholder={t("drawing.search")}
            value={query}
            onValueChange={setQuery}
          />
          <Separator />
          <CommandList className="p-2">
            <CommandEmpty>{t(documentPath ? "drawing.empty" : "drawing.openPath")}</CommandEmpty>
            <CommandGroup>
              {matches.map((path) => {
                const parts = getPathParts(path);
                const key = getPathIdentityKey(path);
                return (
                  <CommandItem key={key} value={key} onSelect={() => link(path)}>
                    <FileTextIcon />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{parts.name}</span>
                      <span className="truncate text-xs text-muted-foreground">{parts.parent}</span>
                    </div>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
          <Separator />
          <div className="flex flex-wrap items-center justify-between gap-2 p-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={!documentPath}
              onClick={() =>
                void selectMarkdownFilePath().then((path) => {
                  if (path && input.current) link(path);
                })
              }
            >
              <FolderOpenIcon data-icon="inline-start" />
              {t("drawing.browse")}
            </Button>
            <Button variant="ghost" size="sm" onClick={close}>
              {t("drawing.cancel")}
              <ShortcutKeys keys={["Escape"]} size="sm" />
            </Button>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

const COLORS = [
  ["red", "#ff6f82"],
  ["orange", "#ff943e"],
  ["yellow", "#ffd652"],
  ["green", "#4ac14f"],
  ["blue", "#80d3ff"],
  ["violet", "#9259f9"],
  ["pink", "#e970b2"],
  ["grey", "#999999"],
  ["white", "#f4f4f5"],
  ["black", "#111111"],
  ["none", "transparent"],
] as const;

const choices = [
  "select",
  "hand",
  "frame",
  "connector",
  "card",
  "note",
  "pen",
  "highlighter",
  "eraser",
  "shape",
  "image",
] as const;

interface DrawingControlsProps {
  item?: Item;
  apply: (item: Item) => void;
  choose: (tool: Tool) => void;
}

export function DrawingControls({ item, apply, choose }: DrawingControlsProps) {
  const { t } = useLocalization();
  const [choice, setChoice] = useState<Tool>("frame");
  const frame = item && "title" in item;
  const obj = item && "kind" in item ? item : undefined;
  const label = frame
    ? item.title
    : obj &&
        (["connector", "shape"].includes(obj.kind) ||
          (obj.kind === "note" &&
            (!obj.blocks ||
              obj.blocks.every(
                (b) =>
                  b.depth === 0 &&
                  b.kind === "text" &&
                  b.runs.every((run) => Object.keys(run).length === 1),
              ))))
      ? obj.text
      : undefined;
  const fields = (["color", "fill"] as const).filter(
    (k) =>
      obj &&
      (k === "color" ? ["shape", "connector", "pen", "highlighter"] : ["shape", "note"]).includes(
        obj.kind,
      ),
  );
  return (
    <>
      <form
        className="flex gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          choose(choice);
        }}
      >
        <DrawingSelect
          label={t("drawing.tools")}
          value={choice}
          onChange={(value) => setChoice(value as Tool)}
          options={choices.map((k) => ({ value: k, label: t(`drawing.${k}`) }))}
        />
        <Button type="submit">{t("drawing.accept")}</Button>
      </form>
      {item && !item.locked && (
        <form
          key={JSON.stringify([item.id, item.bounds, label, obj?.color, obj?.fill])}
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const field = (key: string, fallback = "") => {
              const value = data.get(key);
              return typeof value === "string" ? value : fallback;
            };
            const bounds: Bounds = [
              Number(data.get("0")),
              Number(data.get("1")),
              Number(data.get("2")),
              Number(data.get("3")),
            ];
            const text = field("label");
            if ("title" in item) apply({ ...item, title: text, bounds });
            else {
              apply({
                ...withBounds(item, bounds),
                text: label === undefined ? item.text : text,
                ...(label !== undefined && text !== item.text && { blocks: undefined }),
                color: field("color", item.color),
                fill: field("fill", item.fill),
              });
            }
          }}
        >
          {label !== undefined && (
            <Label className="grid gap-1">
              {t(frame ? "drawing.title" : "drawing.text")}
              <Textarea
                className="min-h-9"
                name="label"
                rows={obj?.kind === "note" ? 5 : 1}
                defaultValue={label}
                maxLength={frame ? 256 : 16000}
              />
            </Label>
          )}
          {item.bounds.map((value, index) => (
            <Label className="grid grid-cols-2 items-center" key={index}>
              {t((["drawing.x", "drawing.y", "drawing.width", "drawing.height"] as const)[index])}
              <Input
                readOnly={!!(obj?.from || obj?.to)}
                name={String(index)}
                type="number"
                required
                step="any"
                min={index > 1 ? 0.001 : -1000000}
                max="1000000"
                defaultValue={value}
              />
            </Label>
          ))}
          {obj &&
            fields.map((k) => (
              <Label className="grid grid-cols-2 items-center" key={k}>
                {t(k === "color" ? "drawing.border" : "drawing.fill")}
                <DrawingSelect
                  label={t(k === "color" ? "drawing.border" : "drawing.fill")}
                  name={k}
                  value={obj[k]}
                  options={[
                    ...(!COLORS.some(([, hex]) => hex === obj[k])
                      ? [{ value: obj[k], label: obj[k] }]
                      : []),
                    ...COLORS.filter(
                      ([name]) => k === "fill" || obj.kind === "shape" || name !== "none",
                    ).map(([name, hex]) => ({ value: hex, label: t(`drawing.${name}`) })),
                  ]}
                />
              </Label>
            ))}
          <Button type="submit">{t("drawing.accept")}</Button>
        </form>
      )}
    </>
  );
}
