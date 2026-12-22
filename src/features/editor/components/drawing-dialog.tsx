import { lazy, Suspense, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogTitle, DialogContent } from "@/components/ui/dialog";
import {
  emptyDrawing,
  drawingId,
  fitsDrawing,
  type DrawingScene,
  type DrawingState,
  type DrawingFrame,
} from "@/features/document";
import { useLocalization } from "@/lib/i18n";

import type { DrawingRequest } from "../plugins/drawing";
import { DrawingHistory } from "../utils/drawingGeometry";

const DrawingSurface = lazy(() => import("./drawing-surface"));
export interface DrawingDialogProps {
  paths: string[];
  documentPath: string | null;
  openCard: (target: string) => void;
  history: DrawingHistory;
  request: DrawingRequest;
  drawing?: DrawingState;
  change: (scene: DrawingScene) => void;
  close: () => void;
}

export function DrawingDialog({
  paths,
  documentPath,
  openCard,
  history,
  request,
  drawing,
  change,
  close,
}: DrawingDialogProps) {
  const { t } = useLocalization();
  const [initial] = useState(emptyDrawing);
  const scene = drawing?.scene ?? initial;
  const [error, setError] = useState("");
  const [description, setDescription] = useState(request.reference?.description ?? "");
  const choose = (frame: DrawingFrame) => {
    if (request.mode === "relink") request.update(frame.id, description);
    else if (!request.insert(frame)) {
      setError(t("drawing.location"));
      return;
    }
    close();
  };
  const create = () => {
    const frame: DrawingFrame = {
      id: drawingId(scene),
      title: t("drawing.name", { number: scene.frames.length + 1 }),
      bounds: [scene.frames.length * 840, 0, 800, 400],
      scale: 1,
      order: scene.frames.length,
    };
    const next = { ...scene, frames: [...scene.frames, frame] };
    if (!fitsDrawing(next)) {
      setError(t("drawing.limit"));
      return;
    }
    change(next);
    choose(frame);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {request.mode === "surface" &&
      !drawing?.unavailable &&
      (drawing?.scene || !request.linked().size) ? (
        <Suspense
          fallback={
            <DialogContent>
              <DialogTitle>{t("drawing.loading")}</DialogTitle>
            </DialogContent>
          }
        >
          <DrawingSurface
            paths={paths}
            documentPath={documentPath}
            openCard={openCard}
            scene={scene}
            history={history}
            change={change}
            close={close}
            request={request}
          />
        </Suspense>
      ) : (
        <DialogContent>
          <DialogTitle>
            {t(
              request.mode === "description"
                ? "drawing.describe"
                : request.mode === "relink"
                  ? "drawing.relink"
                  : request.mode === "surface"
                    ? "command.view.drawing"
                    : "command.insert.drawing",
            )}
          </DialogTitle>
          {request.mode === "description" && request.reference ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                request.update(request.reference!.id, description);
                close();
              }}
            >
              <input
                className="w-full rounded border border-input p-2"
                aria-label={t("drawing.describe")}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
              <Button type="submit">{t("drawing.accept")}</Button>
            </form>
          ) : drawing?.unavailable || (!drawing?.scene && request.linked().size > 0) ? (
            <p>{t("drawing.unavailable")}</p>
          ) : (
            <>
              {request.mode !== "relink" && <Button onClick={create}>{t("drawing.new")}</Button>}
              <div className="flex max-h-72 flex-col gap-1 overflow-auto">
                {scene.frames.map((frame) => (
                  <Button key={frame.id} variant="outline" onClick={() => choose(frame)}>
                    {frame.title}
                  </Button>
                ))}
              </div>
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </DialogContent>
      )}
    </Dialog>
  );
}
