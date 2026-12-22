import {
  ArrowLeftRightIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  DiamondIcon,
  EraserIcon,
  FrameIcon,
  HandIcon,
  HighlighterIcon,
  ImageIcon,
  LinkIcon,
  MousePointer2Icon,
  PencilIcon,
  ShapesIcon,
  StickyNoteIcon,
} from "lucide-react";
import { useState } from "react";

import { selectMarkdownFilePath, type DrawingObject } from "@/features/document";
import { useLocalization } from "@/lib/i18n";
import { getPathIdentityKey, getPathParts } from "@/lib/path";

import type { Tool } from "../utils/drawingTools";

const TOOLS = [
  ["select", MousePointer2Icon],
  ["frame", FrameIcon],
  ["connector", ArrowUpRightIcon],
  ["card", LinkIcon],
  ["note", StickyNoteIcon],
  ["pen", PencilIcon],
  ["eraser", EraserIcon],
  ["shape", ShapesIcon],
  ["image", ImageIcon],
] as const;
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
const ENDPOINTS = ["none", "arrow", "triangle", "circle", "diamond"] as const;
const SHAPES = ["rectangle", "ellipse", "diamond", "triangle", "rounded"] as const;
const ROUTES = ["curve", "elbow", "straight"] as const;
const WIDTHS = [1, 2, 3, 5, 9, 18] as const;
interface Props {
  tool: Tool;
  choose: (tool: Tool) => void;
  style: DrawingObject;
  update: (value: DrawingObject) => void;
  active?: DrawingObject;
  ratio: number;
  setRatio: (n: number) => void;
  paths: string[];
  link: (path: string) => void;
  open: () => void;
  image: (file: File) => void;
}
export function DrawingTools({
  tool,
  choose,
  style,
  update,
  active,
  ratio,
  setRatio,
  paths,
  link,
  open,
  image,
}: Props) {
  const { t } = useLocalization();
  const [query, setQuery] = useState("");
  const [fill, setFill] = useState(false);
  const object = active ?? style;
  const kind = active?.kind ?? tool;
  const patch = (fields: Partial<DrawingObject>) => update({ ...object, ...fields });
  const ink = kind === "pen" || kind === "highlighter";
  const shape = kind === "shape";
  const connector = kind === "connector";
  const palette = ink || shape || connector || kind === "note";
  const colorKey = fill && (shape || kind === "note") ? "fill" : "color";
  const search = tool === "card" && !active;
  const variant = shape ? SHAPES : ROUTES;
  return (
    <>
      {search && (
        <div
          role="dialog"
          aria-label={t("drawing.card")}
          className="drawing-bar absolute bottom-24 left-1/2 w-96 -translate-x-1/2 flex-col items-stretch! p-3!"
        >
          <input
            className="max-w-none!"
            placeholder={t("drawing.search")}
            aria-label={t("drawing.search")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="max-h-56 overflow-auto">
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
        </div>
      )}
      {(palette || tool === "frame" || active?.kind === "card") && (
        <div className="drawing-bar drawing-options absolute bottom-[4.8rem] left-1/2 -translate-x-1/2">
          {tool === "frame" &&
            !active &&
            (
              [
                ["custom", 0],
                ["1:1", 1],
                ["4:3", 4 / 3],
                ["16:9", 16 / 9],
                ["2:1", 2],
              ] as const
            ).map(([label, value]) => (
              <button key={label} aria-pressed={value === ratio} onClick={() => setRatio(value)}>
                {label === "custom" ? t("drawing.custom") : label}
              </button>
            ))}
          {active?.kind === "card" && <button onClick={open}>{t("drawing.openCard")}</button>}
          {ink && !active && (
            <>
              <button
                title={t("drawing.pen")}
                aria-pressed={kind === "pen"}
                onClick={() => choose("pen")}
              >
                <PencilIcon />
              </button>
              <button
                title={t("drawing.highlighter")}
                aria-pressed={kind === "highlighter"}
                onClick={() => choose("highlighter")}
              >
                <HighlighterIcon />
              </button>
            </>
          )}
          {(shape || connector) && (
            <select
              aria-label={t("drawing.variant")}
              value={object.variant}
              onChange={(e) => patch({ variant: e.target.value })}
            >
              {variant.map((v) => (
                <option key={v} value={v}>
                  {t(`drawing.${v}`)}
                </option>
              ))}
            </select>
          )}
          {connector && (
            <>
              {(["start", "end"] as const).map((key) => (
                <select
                  key={key}
                  value={object[key]}
                  aria-label={t(`drawing.${key}`)}
                  onChange={(e) => patch({ [key]: e.target.value })}
                >
                  {ENDPOINTS.map((v) => (
                    <option key={v} value={v}>
                      {t(`drawing.${v}`)}
                    </option>
                  ))}
                </select>
              ))}
              <button
                title={t("drawing.flip")}
                onClick={() => patch({ start: object.end, end: object.start })}
              >
                <ArrowLeftRightIcon />
              </button>
            </>
          )}
          {palette && (
            <>
              {(shape || kind === "note") && (
                <button aria-pressed={fill} onClick={() => setFill(!fill)}>
                  <DiamondIcon />
                  {t(fill ? "drawing.fill" : "drawing.border")}
                </button>
              )}
              {colorKey === "color" && (
                <>
                  <select
                    aria-label={t("drawing.stroke")}
                    value={object.width}
                    onChange={(e) => patch({ width: Number(e.target.value) })}
                  >
                    {WIDTHS.map((w) => (
                      <option key={w} value={w}>
                        {w} px
                      </option>
                    ))}
                  </select>
                  {!ink && (
                    <select
                      aria-label={t("drawing.style")}
                      value={object.style}
                      onChange={(e) => patch({ style: e.target.value as DrawingObject["style"] })}
                    >
                      {(["solid", "dashed", "none"] as const).map((s) => (
                        <option key={s} value={s}>
                          {t(`drawing.${s}`)}
                        </option>
                      ))}
                    </select>
                  )}
                </>
              )}
              {COLORS.map(([name, color]) => (
                <button
                  key={name}
                  title={t(`drawing.${name}`)}
                  aria-pressed={color === object[colorKey]}
                  className="size-6! rounded-full! border border-white/20 p-0! aria-pressed:ring-2 aria-pressed:ring-sky-400"
                  style={{ backgroundColor: color }}
                  onClick={() => patch({ [colorKey]: color })}
                >
                  {name === "none" ? "∅" : null}
                </button>
              ))}
            </>
          )}
        </div>
      )}
      <div
        className="drawing-bar drawing-tools absolute bottom-3 left-1/2 -translate-x-1/2"
        role="group"
        aria-label={t("drawing.tools")}
      >
        {TOOLS.map(([mode, Icon]) => {
          const selected =
            mode === tool ||
            (mode === "select" && tool === "hand") ||
            (mode === "pen" && tool === "highlighter");
          const Glyph =
            mode === "select" && tool === "hand"
              ? HandIcon
              : mode === "pen" && tool === "highlighter"
                ? HighlighterIcon
                : Icon;
          if (mode === "image")
            return (
              <label
                key={mode}
                className="relative grid size-11 shrink-0 place-items-center rounded-lg focus-within:ring hover:bg-white/10"
                title={t("drawing.image")}
              >
                <Glyph />
                <input
                  className="absolute inset-0 size-full! cursor-pointer opacity-0"
                  aria-label={t("drawing.image")}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) image(file);
                  }}
                />
              </label>
            );
          return (
            <button
              key={mode}
              title={mode === "select" ? t("drawing.navigation") : t(`drawing.${mode}`)}
              aria-pressed={selected}
              onClick={(event) => {
                choose(mode === "select" && tool === "select" ? "hand" : mode);
                if (event.detail === 0 && mode !== "card")
                  event.currentTarget.closest('[role="dialog"]')?.querySelector("canvas")?.focus();
              }}
            >
              <Glyph />
              {mode === "select" && <ChevronDownIcon className="size-3!" />}
            </button>
          );
        })}
      </div>
    </>
  );
}
