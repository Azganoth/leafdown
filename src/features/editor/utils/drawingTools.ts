import { invoke } from "@tauri-apps/api/core";

import {
  drawingId,
  type DrawingScene,
  type DrawingAsset,
  type DrawingObject,
  type Point,
  type DrawingKind,
} from "@/features/document";
import { encodeBase64 } from "@/lib/base64";

export type Tool = DrawingKind | "hand" | "select" | "frame" | "eraser";
export const newObject = (kind: DrawingKind, p: Point, scene: DrawingScene): DrawingObject => ({
  id: drawingId(scene),
  kind,
  bounds: [...p, kind === "note" ? 300 : 180, kind === "note" ? 200 : 100],
  color: "#f4f4f5",
  fill: kind === "note" ? "#ffe69c" : kind === "card" ? "#c4e7ff" : "#ffd652",
  width: kind === "highlighter" ? 18 : 3,
  style: "solid",
  text: "",
  variant: kind === "connector" ? "curve" : kind === "shape" ? "rectangle" : "",
  points:
    kind === "connector"
      ? [p, [p[0] + 180, p[1] + 100]]
      : kind === "pen" || kind === "highlighter"
        ? [p]
        : [],
  start: "none",
  end: kind === "connector" ? "arrow" : "none",
  target: "",
});
export const validateMediaScene = async (scene: DrawingScene) =>
  invoke<void>("validate_drawing_scene", { scene });
export const importRaster = async (file: Blob) => {
  if (file.size > 2 * 1024 * 1024) throw new Error("Image size");
  const data = encodeBase64(await file.arrayBuffer());
  return invoke<DrawingAsset>("validate_drawing_image", { data });
};
