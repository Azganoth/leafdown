import type {
  Bounds,
  DrawingFrame,
  DrawingObject,
  DrawingScene,
  Endpoint,
  Point,
} from "@/features/document";

const CACHE_LIMIT = 32 * 1024 * 1024;
const MAX_PIXELS = 4_000_000;
const previews = new WeakMap<DrawingScene, Map<string, { url: string; size: number }>>();
export const intersects = ([x, y, w, h]: Bounds, [a, b, c, d]: Bounds) =>
  x < a + c && a < x + w && y < b + d && b < y + h;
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
export const drawObject = (
  ctx: CanvasRenderingContext2D,
  o: DrawingObject,
  asset?: CanvasImageSource,
) => {
  const [x, y, w, h] = o.bounds;
  ctx.save();
  ctx.lineWidth = o.width;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = o.color;
  ctx.fillStyle = o.fill;
  ctx.beginPath();
  if (o.style === "dashed") ctx.setLineDash([o.width * 3, o.width * 2]);
  if (o.kind === "image") {
    if (asset) ctx.drawImage(asset, x, y, w, h);
  } else if (o.kind === "pen" || o.kind === "highlighter") {
    if (o.kind === "highlighter") ctx.globalAlpha = 0.35;
    ctx.moveTo(...o.points[0]);
    if (o.points.length === 1) ctx.lineTo(o.points[0][0] + 0.01, o.points[0][1]);
    for (const point of o.points) ctx.lineTo(...point);
    ctx.stroke();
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
    ctx.fillStyle = o.kind === "connector" || o.fill === "transparent" ? o.color : "#202329";
    ctx.textAlign = note ? "left" : "center";
    ctx.textBaseline = "middle";
    if (o.kind !== "connector") {
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
    }
    let top = note ? y + 20 : y + h / 2;
    for (const line of o.text.split("\n")) {
      if (note && top > y + h) break;
      const heading = /^(#{1,6}) /u.exec(line);
      ctx.font = heading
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
        note ? x + 12 : x + w / 2,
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
  for (const item of scene.objects) {
    signal?.throwIfAborted();
    if (
      !intersects(item.bounds, frame.bounds) &&
      item.kind !== "connector" &&
      item.kind !== "pen" &&
      item.kind !== "highlighter"
    )
      continue;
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

export const releasePreviews = (scene: DrawingScene) => previews.delete(scene);

export const paintPreview = (
  image: HTMLImageElement,
  scene: DrawingScene,
  frame: DrawingFrame,
  onError: () => void,
) => {
  const controller = new AbortController();
  const { signal } = controller;
  const cache = previews.get(scene) ?? new Map<string, { url: string; size: number }>();
  previews.set(scene, cache);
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
      const entry = cache.get(key) ?? (await renderFrame(scene, frame, width, signal));
      if (signal.aborted || !visible) return;
      cache.delete(key);
      cache.set(key, entry);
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
