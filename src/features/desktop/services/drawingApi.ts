import { invoke } from "@tauri-apps/api/core";

import type { DrawingScene, DrawingAsset } from "@/features/document";

export const validateDrawingScene = (scene: DrawingScene) =>
  invoke<void>("validate_drawing_scene", { scene });
export const validateDrawingImage = (data: string) =>
  invoke<DrawingAsset>("validate_drawing_image", { data });
