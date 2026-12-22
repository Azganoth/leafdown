import { getBezierNearestPoint, Polyline, Vec } from "@blocksuite/global/utils";

import type { DrawingScene, Point } from "@/features/document";

import type { Item } from "./drawingGeometry";

export const hit = (scene: DrawingScene, p: Point, pad: number) => {
  const [a, b] = p;
  const inside = ({ bounds: [x, y, w, h] }: Item, margin: number) =>
    a >= x - margin && a <= x + w + margin && b >= y - margin && b <= y + h + margin;
  return (
    scene.objects.findLast((item) => {
      const margin = pad + item.width / 2;
      if (!inside(item, margin)) return false;
      const { points, kind, variant } = item;
      if (kind === "connector") {
        const [start, end] = points;
        const mid = (start[0] + end[0]) / 2;
        const route: [Point, Point, Point, Point] = [start, [mid, start[1]], [mid, end[1]], end];
        const nearest =
          variant === "curve"
            ? getBezierNearestPoint(route, p)
            : Polyline.nearestPoint(variant === "straight" ? points : route, p);
        return Vec.dist(nearest, p) <= margin;
      }
      if (kind === "pen" || kind === "highlighter")
        return (
          Vec.dist(points.length === 1 ? points[0] : Polyline.nearestPoint(points, p), p) <= margin
        );
      const [x, y, w, h] = item.bounds;
      const dx = Math.abs(a - x - w / 2) / (w / 2 + margin),
        dy = Math.abs(b - y - h / 2) / (h / 2 + margin);
      if (variant === "ellipse") return dx * dx + dy * dy <= 1;
      if (variant === "diamond") return dx + dy <= 1;
      if (variant === "triangle") return dx <= (b - y + margin) / (h + margin);
      return true;
    }) ?? scene.frames.findLast((f) => inside(f, pad))
  );
};
