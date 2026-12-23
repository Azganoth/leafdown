import { useState } from "react";

import { type Bounds, selectMarkdownFilePath } from "@/features/document";
import { useLocalization } from "@/lib/i18n";
import { getPathIdentityKey, getPathParts } from "@/lib/path";

import { withBounds, type Item } from "../utils/drawingGeometry";
import type { Tool } from "../utils/drawingTools";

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
      <input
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
            <button key={getPathIdentityKey(path)} title={path} onClick={() => link(path)}>
              {getPathParts(path).name}
            </button>
          ))}
      </div>
      <button
        onClick={() =>
          void selectMarkdownFilePath().then((path) => {
            if (path) link(path);
          })
        }
      >
        {t("drawing.browse")}
      </button>
      <button onClick={close}>{t("drawing.cancel")}</button>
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
        <select
          className="flex-1"
          aria-label={t("drawing.tools")}
          value={choice}
          onChange={(e) => setChoice(e.target.value as Tool)}
        >
          {choices.map((k) => (
            <option value={k} key={k}>
              {t(`drawing.${k}`)}
            </option>
          ))}
        </select>
        <button type="submit">{t("drawing.accept")}</button>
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
            <label className="grid gap-1">
              {t(frame ? "drawing.title" : "drawing.text")}
              <textarea
                className="rounded bg-neutral-900 px-2 py-1"
                name="label"
                rows={obj?.kind === "note" ? 5 : 1}
                defaultValue={label}
                maxLength={frame ? 256 : 16000}
              />
            </label>
          )}
          {item.bounds.map((value, index) => (
            <label className="grid grid-cols-2 items-center" key={index}>
              {t((["drawing.x", "drawing.y", "drawing.width", "drawing.height"] as const)[index])}
              <input
                name={String(index)}
                type="number"
                required
                step="any"
                min={index > 1 ? 0.001 : -1000000}
                max="1000000"
                defaultValue={value}
              />
            </label>
          ))}
          {obj &&
            fields.map((k) => (
              <label className="grid grid-cols-2 items-center" key={k}>
                {t(k === "color" ? "drawing.border" : "drawing.fill")}
                <select name={k} defaultValue={obj[k]}>
                  {!COLORS.some(([, hex]) => hex === obj[k]) && (
                    <option value={obj[k]}>{obj[k]}</option>
                  )}
                  {COLORS.map(([name, hex]) =>
                    k === "fill" || name !== "none" ? (
                      <option key={hex} value={hex}>
                        {t(`drawing.${name}`)}
                      </option>
                    ) : null,
                  )}
                </select>
              </label>
            ))}
          <button type="submit">{t("drawing.accept")}</button>
        </form>
      )}
    </>
  );
}
