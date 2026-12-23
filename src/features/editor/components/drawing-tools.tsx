import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectTrigger,
  SelectValue,
  SelectItem,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type Bounds, selectMarkdownFilePath } from "@/features/document";
import { useLocalization } from "@/lib/i18n";
import { getPathIdentityKey, getPathParts } from "@/lib/path";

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
        {options.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            <span className="truncate">{item.label}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export interface ColorRequest {
  color: string;
  select: (value: string) => void;
}

export function DrawingColor({ request, close }: { request: ColorRequest; close: () => void }) {
  const { t } = useLocalization();
  const [value, setValue] = useState(request.color);
  return (
    <form
      className="drawing-panel"
      aria-label={t("drawing.color")}
      onSubmit={(event) => {
        event.preventDefault();
        request.select(value);
        close();
      }}
    >
      <Label>
        {t("drawing.color")}
        <Input
          type="color"
          className="h-12 flex-1 cursor-pointer p-1"
          value={/^#[0-9a-f]{6}$/iu.test(value) ? value : "#ffffff"}
          onChange={(e) => setValue(e.target.value)}
        />
      </Label>
      <Label>
        {t("drawing.hex")}
        <Input
          className="flex-1"
          value={value}
          required
          pattern="#[0-9a-fA-F]{6}"
          onChange={(e) => setValue(e.target.value)}
        />
      </Label>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={close}>
          {t("drawing.cancel")}
        </Button>
        <Button type="submit">{t("drawing.accept")}</Button>
      </div>
    </form>
  );
}

export function DrawingLinks({
  paths,
  link,
  close,
}: {
  paths: string[];
  link: (path: string) => void;
  close: () => void;
}) {
  const [query, setQuery] = useState("");
  const { t } = useLocalization();
  return (
    <div role="dialog" className="drawing-panel" aria-label={t("drawing.card")}>
      <Input
        ref={(node) => {
          node?.focus();
        }}
        placeholder={t("drawing.search")}
        aria-label={t("drawing.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="flex max-h-56 flex-col overflow-auto">
        {paths
          .filter((p) => p.toLowerCase().includes(query.toLowerCase()))
          .map((path) => (
            <Tooltip key={getPathIdentityKey(path)}>
              <TooltipTrigger
                render={
                  <Button variant="ghost" className="justify-start" onClick={() => link(path)}>
                    <span className="truncate">{getPathParts(path).name}</span>
                  </Button>
                }
              />
              <TooltipContent side="left">{path}</TooltipContent>
            </Tooltip>
          ))}
      </div>
      <Button
        variant="outline"
        onClick={() =>
          void selectMarkdownFilePath().then((path) => {
            if (path) link(path);
          })
        }
      >
        {t("drawing.browse")}
      </Button>
      <Button variant="ghost" onClick={close}>
        {t("drawing.cancel")}
      </Button>
    </div>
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
      {item && (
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
