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
interface Recovery {
  path: string;
  owner: string;
  previousOwner: string;
  fingerprint: string;
  drawing: DrawingState | null;
}
export interface DrawingDialogProps {
  retry?: (ids: string[], confirmed?: string) => Promise<Recovery>;
  save?: (as: boolean) => void;
  removeDrawing?: () => void;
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
  retry,
  save,
  removeDrawing,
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
  const [candidate, setCandidate] = useState<Recovery>();
  const [pending, setPending] = useState(false);
  const recover = async () => {
    if (!retry || pending) return;
    setPending(true);
    try {
      const result = await retry([...request.linked()], candidate?.fingerprint);
      if (result.drawing?.scene) {
        close();
        return;
      }
      setCandidate(result);
      setError("");
    } catch {
      setCandidate(undefined);
      setError(t("drawing.retryFailed"));
    } finally {
      setPending(false);
    }
  };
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
    if (!request.insert(frame)) {
      setError(t("drawing.location"));
      return;
    }
    history.addFromProse(scene, next);
    change(next);
    close();
  };
  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (
          !open &&
          details.reason === "escape-key" &&
          request.mode === "surface" &&
          !drawing?.unavailable &&
          (drawing?.scene || !request.linked().size)
        ) {
          details.cancel();
          return;
        }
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
            save={save}
            removeDrawing={removeDrawing}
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
            <>
              <p>
                {candidate
                  ? t("drawing.changeOwner", { from: candidate.previousOwner, to: candidate.owner })
                  : t("drawing.unavailable")}
              </p>
              {candidate && (
                <p className="text-sm break-all text-muted-foreground">{candidate.path}</p>
              )}
              {documentPath && retry && (
                <Button disabled={pending} onClick={() => void recover()}>
                  {t(candidate ? "drawing.confirmOwner" : "drawing.retry")}
                </Button>
              )}
              {save && (
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    close();
                    save(true);
                  }}
                >
                  {t("drawing.copyProse")}
                </Button>
              )}
            </>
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
