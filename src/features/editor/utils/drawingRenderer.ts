import { getSolidStrokePoints } from "@blocksuite/affine/global/gfx";

import type {
  Bounds,
  DrawingFrame,
  DrawingObject,
  DrawingScene,
  Endpoint,
  Point,
} from "@/features/document";

import { brushPoints } from "./drawingGeometry";

const CACHE_LIMIT = 32 * 1024 * 1024;
const MAX_PIXELS = 4_000_000;
interface Preview {
  url: string;
  size: number;
  scene: WeakRef<DrawingScene>;
}
const previews = new WeakMap<HTMLElement, Map<string, Preview>>();
export const intersects = ([x, y, w, h]: Bounds, [a, b, c, d]: Bounds) =>
  x < a + c && a < x + w && y < b + d && b < y + h;
export const paintsFrame = (item: DrawingObject, crop: Bounds) => {
  if (item.kind === "connector") {
    const [[a, b], [c, d]] = item.points;
    const margin = 2 * Math.max(10, item.width * 3) + item.width;
    const [x, y, w, h] = item.bounds;
    return (
      intersects(
        [
          Math.min(a, c) - margin,
          Math.min(b, d) - margin,
          Math.abs(a - c) + 2 * margin,
          Math.abs(b - d) + 2 * margin,
        ],
        crop,
      ) ||
      (!!item.text && !!item.label?.bounds && intersects(item.label.bounds, crop)) ||
      (!!item.text &&
        intersects(
          [
            x + w / 2 - Math.max(60, w / 2),
            y + h / 2 - 32,
            Math.max(120, w),
            64 + 30 * item.text.split("\n").length,
          ],
          crop,
        ))
    );
  }
  const [x, y, w, h] = item.bounds;
  if (item.rotation) {
    const r = (item.rotation * Math.PI) / 180;
    const width = Math.abs(w * Math.cos(r)) + Math.abs(h * Math.sin(r)) + item.width;
    const height = Math.abs(w * Math.sin(r)) + Math.abs(h * Math.cos(r)) + item.width;
    return intersects([x + (w - width) / 2, y + (h - height) / 2, width, height], crop);
  }
  const pad = item.style === "none" || item.kind === "image" ? 0 : item.width / 2;
  return intersects([x - pad, y - pad, w + 2 * pad, h + 2 * pad], crop);
};

export const samePreview = (before: DrawingScene, after: DrawingScene, id: string) => {
  if (before.id !== after.id) return false;
  const frame = after.frames.find((f) => f.id === id);
  const prior = before.frames.find((f) => f.id === id);
  if (
    !frame ||
    !prior ||
    frame.background !== prior.background ||
    frame.bounds.some((v, i) => v !== prior.bounds[i])
  )
    return false;
  const visible = (o: DrawingObject) => paintsFrame(o, frame.bounds);
  const a = before.objects.filter(visible);
  const b = after.objects.filter(visible);
  return a.length === b.length && a.every((o, i) => o === b[i]);
};

const endpoint = (ctx: CanvasRenderingContext2D, kind: Endpoint, [x, y]: Point, angle: number) => {
  if (kind === "none") return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = ctx.strokeStyle;
  const n = Math.max(10, ctx.lineWidth * 3);
  ctx.beginPath();
  if (kind === "circle") ctx.arc(0, 0, n / 3, 0, Math.PI * 2);
  else {
    ctx.moveTo(-n, n / 2);
    ctx.lineTo(0, 0);
    ctx.lineTo(-n, -n / 2);
    if (kind === "diamond") ctx.lineTo(-2 * n, 0);
  }
  if (kind === "arrow") ctx.stroke();
  else ctx.fill();
  ctx.restore();
};
const ROMAN_NUMERALS = [
  [1000, "M"],
  [900, "CM"],
  [500, "D"],
  [400, "CD"],
  [100, "C"],
  [90, "XC"],
  [50, "L"],
  [40, "XL"],
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
] as const;

const numberedMarker = (order: number, depth: number) => {
  if (depth % 3 === 0) return String(order);
  let marker = "";
  if (depth % 3 === 1) {
    while (order > 0) {
      order--;
      marker = String.fromCharCode(97 + (order % 26)) + marker;
      order = Math.floor(order / 26);
    }
    return marker;
  }
  for (const [value, numeral] of ROMAN_NUMERALS) {
    marker += numeral.repeat(Math.floor(order / value));
    order %= value;
  }
  return marker;
};

export const drawObject = (
  ctx: CanvasRenderingContext2D,
  o: DrawingObject,
  asset?: CanvasImageSource,
) => {
  const [x, y, w, h] = o.bounds;
  ctx.save();
  if (o.rotation) {
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate((o.rotation * Math.PI) / 180);
    ctx.translate(-x - w / 2, -y - h / 2);
  }
  ctx.lineWidth = o.width;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = o.color;
  ctx.fillStyle = o.fill;
  ctx.beginPath();
  if (o.style === "dashed") ctx.setLineDash([o.width * 3, o.width * 2]);
  if (o.kind === "note" && o.note) {
    const { style, radius, border, scale } = o.note;
    ctx.roundRect(x, y, w, h, radius * scale);
    ctx.fill();
    if (style !== "none" && border) {
      ctx.strokeStyle = "rgba(128,128,128,0.3)";
      ctx.lineWidth = border * scale;
      if (style === "dashed") ctx.setLineDash([border * scale * 3, border * scale * 2]);
      ctx.stroke();
    }
  } else if (o.kind === "image") {
    if (asset) ctx.drawImage(asset, x, y, w, h);
  } else if (o.kind === "pen" || o.kind === "highlighter") {
    if (o.kind === "highlighter") ctx.globalAlpha = 0.35;
    const outline = getSolidStrokePoints(brushPoints(o), o.width);
    ctx.fillStyle = o.color;
    if (outline.length) {
      ctx.moveTo(...outline[0]);
      for (let i = 1; i < outline.length - 1; i++) {
        const [cx, cy] = outline[i];
        const [nx, ny] = outline[i + 1];
        ctx.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
      }
      ctx.closePath();
      ctx.fill();
    }
  } else if (o.kind === "connector") {
    const [[a, b], [c, d]] = o.points;
    ctx.moveTo(a, b);
    const mid = (a + c) / 2;
    if (o.variant === "curve") ctx.bezierCurveTo(mid, b, mid, d, c, d);
    else if (o.variant === "elbow") {
      ctx.lineTo(mid, b);
      ctx.lineTo(mid, d);
      ctx.lineTo(c, d);
    } else ctx.lineTo(c, d);
    if (o.style !== "none") ctx.stroke();
    ctx.setLineDash([]);
    const angle = Math.atan2(o.variant === "straight" || a === c ? d - b : 0, c - a);
    endpoint(ctx, o.start, [a, b], angle + Math.PI);
    endpoint(ctx, o.end, [c, d], angle);
  } else {
    if (o.variant === "ellipse") ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    else if (o.variant === "diamond") {
      ctx.moveTo(x + w / 2, y);
      ctx.lineTo(x + w, y + h / 2);
      ctx.lineTo(x + w / 2, y + h);
      ctx.lineTo(x, y + h / 2);
      ctx.closePath();
    } else if (o.variant === "triangle") {
      ctx.moveTo(x + w / 2, y);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
    } else ctx.roundRect(x, y, w, h, o.variant === "rectangle" ? 0 : 10);
    ctx.fill();
    if (o.style !== "none") ctx.stroke();
  }
  if (o.text) {
    const note = o.kind === "note";
    const dark =
      o.fill.startsWith("#") &&
      [0.299, 0.587, 0.114].reduce(
        (n, weight, i) => n + weight * parseInt(o.fill.slice(i * 2 + 1, i * 2 + 3), 16),
        0,
      ) < 128;
    ctx.fillStyle =
      o.kind === "connector" || o.fill === "transparent" ? o.color : dark ? "#eee" : "#202329";
    if (o.label) ctx.fillStyle = o.label.color;
    ctx.textAlign = note ? "left" : (o.label?.align ?? "center");
    ctx.textBaseline = "middle";
    if (o.kind !== "connector") {
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
    }
    const box = o.label?.bounds ?? o.bounds;
    const [left, upper, width, height] = box;
    const size = o.label?.size ?? 16;
    let top = note
      ? y + 20
      : o.label?.vertical === "top" && o.kind === "shape"
        ? y + size
        : o.label?.vertical === "bottom" && o.kind === "shape"
          ? y + h - size
          : upper + height / 2;
    if (note && o.blocks?.length) {
      let collapsedDepth = Infinity;
      const orders: number[] = [];
      const listDepths = [0];
      for (const block of o.blocks) {
        if (block.depth > collapsedDepth) continue;
        collapsedDepth = block.collapsed ? block.depth : Infinity;
        const { depth, kind } = block;
        orders.length = depth + 1;
        orders[depth] = kind === "numbered" ? (orders[depth] ?? 0) + 1 : 0;
        const listDepth = listDepths[depth];
        listDepths[depth + 1] = ["numbered", "bulleted", "todo", "toggle"].includes(kind)
          ? listDepth + 1
          : 0;
        const heading = block.kind.startsWith("h");
        const fontSize = (heading ? 26 - Number(block.kind[1]) * 2 : 16) * (o.note?.scale ?? 1);
        let indent = x + (12 + depth * 18) * (o.note?.scale ?? 1);
        let pos = indent;
        const prefix =
          block.kind === "todo"
            ? block.checked
              ? "☑ "
              : "☐ "
            : block.kind === "quote"
              ? "│ "
              : block.kind === "numbered"
                ? `${numberedMarker(orders[depth], listDepth)}. `
                : block.kind === "bulleted"
                  ? "– "
                  : "";
        if (prefix) {
          ctx.font = fontSize + "px sans-serif";
          ctx.fillText(prefix.trimEnd(), pos, top);
          indent += ctx.measureText(prefix).width;
          pos = indent;
        }
        for (const run of block.runs) {
          ctx.font =
            (run.italic ? "italic " : "") +
            (heading || run.bold ? "bold " : "") +
            fontSize +
            "px " +
            (block.kind === "code" || run.code ? "monospace" : "sans-serif");
          for (const part of run.text.split(/(\n|[ \t]+)/u)) {
            if (!part) continue;
            const length = ctx.measureText(part).width;
            if (part === "\n" || (pos > indent && pos + length > x + w - 8)) {
              pos = indent;
              top += fontSize + 6;
            }
            if (part === "\n" || top > y + h) continue;
            ctx.fillText(part, pos, top);
            if (run.underline) ctx.fillRect(pos, top + fontSize / 2, length, 1);
            if (run.strike) ctx.fillRect(pos, top, length, 1);
            pos += length;
          }
        }
        top += fontSize + 6;
        if (top > y + h) break;
      }
      ctx.restore();
      return;
    }
    for (const line of o.text.split("\n")) {
      if (note && top > y + h) break;
      const heading = /^(#{1,6}) /u.exec(line);
      ctx.font = o.label
        ? (o.label.italic ? "italic " : "") +
          o.label.weight +
          " " +
          size +
          'px "blocksuite:surface:' +
          o.label.family +
          '", sans-serif'
        : heading
          ? "bold " + (26 - heading[1].length * 2) + "px sans-serif"
          : line.startsWith("`")
            ? "15px monospace"
            : "16px sans-serif";
      const label = note
        ? line
            .replace(/^#{1,6} /u, "")
            .replace(/^- \[ \] /u, "☐ ")
            .replace(/^- \[x\] /u, "☑ ")
            .replace(/^> /u, "│ ")
            .replace(/^`(.*)`$/u, "$1")
        : line;
      ctx.fillText(
        label,
        note
          ? x + 12
          : ctx.textAlign === "left"
            ? left + 8
            : ctx.textAlign === "right"
              ? left + width - 8
              : left + width / 2,
        top,
        o.kind === "connector" ? Math.max(120, w) : Math.max(1, w - 20),
      );
      top += heading ? 30 : 22;
    }
  }
  ctx.restore();
};

const imageUrl = (data: string, type: string) =>
  URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type }));

export const loadAsset = async (assets: DrawingScene["assets"], digest: string) => {
  const asset = assets.find((a) => a.digest === digest);
  if (!asset || !/^image\/(?:png|jpeg|webp)$/u.test(asset.mime)) throw new Error("Missing image");
  const image = new Image();
  image.src = imageUrl(asset.data, asset.mime);
  try {
    await image.decode();
  } finally {
    URL.revokeObjectURL(image.src);
  }
  return image;
};

export const renderFrame = async (
  scene: DrawingScene,
  frame: DrawingFrame,
  width = 1600,
  signal?: AbortSignal,
) => {
  const [x, y, w, h] = frame.bounds;
  if (![x, y, w, h, width].every(Number.isFinite) || Math.min(w, h, width) <= 0)
    throw new Error("Invalid crop");
  const ratio = Math.min(Math.min(width, 8192) / w, Math.sqrt(MAX_PIXELS / (w * h)), 8192 / h);
  if (!Number.isFinite(ratio) || !Number.isFinite(w * ratio) || !Number.isFinite(h * ratio))
    throw new Error("Invalid scale");
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(w * ratio));
  canvas.height = Math.max(1, Math.floor(h * ratio));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.scale(canvas.width / w, canvas.height / h);
  ctx.translate(-x, -y);
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  if (frame.background) {
    ctx.fillStyle = frame.background;
    ctx.fillRect(x, y, w, h);
  }
  for (const item of scene.objects) {
    signal?.throwIfAborted();
    if (!paintsFrame(item, frame.bounds)) continue;
    drawObject(
      ctx,
      item,
      item.kind === "image" ? await loadAsset(scene.assets, item.target) : undefined,
    );
  }
  const url = canvas.toDataURL("image/png");
  if (!url.startsWith("data:image/png;")) throw new Error("Invalid crop");
  return { url, size: canvas.width * canvas.height * 4 };
};

export const paintPreview = (
  image: HTMLImageElement,
  scene: DrawingScene,
  frame: DrawingFrame,
  onError: () => void,
) => {
  const controller = new AbortController();
  const { signal } = controller;
  const root = image.closest<HTMLElement>("[data-drawing-host]") ?? image;
  const cache = previews.get(root) ?? new Map<string, Preview>();
  previews.set(root, cache);
  let url: string | undefined;
  const clear = () => {
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    image.removeAttribute("src");
  };
  let job = 0;
  let visible = false;
  const paint = async () => {
    try {
      const width = Math.min(2048, Math.ceil((image.clientWidth || 800) * devicePixelRatio));
      const key = frame.id + "/" + width;
      const cached = cache.get(key);
      const previous = cached?.scene.deref();
      const entry =
        cached && previous && (previous === scene || samePreview(previous, scene, frame.id))
          ? cached
          : await renderFrame(scene, frame, width, signal);
      if (signal.aborted || !visible) return;
      cache.delete(key);
      cache.set(key, { ...entry, scene: new WeakRef(scene) });
      let size = 0;
      for (const [id, item] of Array.from(cache).toReversed()) {
        size += item.size;
        if (size > CACHE_LIMIT) cache.delete(id);
      }
      clear();
      url = imageUrl(entry.url.split(",")[1], "image/png");
      image.src = url;
    } catch {
      if (!signal.aborted) onError();
    }
  };
  const observer = new IntersectionObserver(
    ([entry]) => {
      cancelAnimationFrame(job);
      visible = entry.isIntersecting;
      if (visible) job = requestAnimationFrame(() => void paint());
      else clear();
    },
    { rootMargin: "300px" },
  );
  observer.observe(image);
  return () => {
    observer.disconnect();
    clear();
    controller.abort();
    cancelAnimationFrame(job);
  };
};
