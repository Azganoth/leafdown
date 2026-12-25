import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  answerConfirmation,
  cancelPendingConfirmations,
  useConfirmationStore,
} from "@/lib/confirmation";

export function ConfirmationDialog() {
  const request = useConfirmationStore((state) => state.current);

  useEffect(() => cancelPendingConfirmations, []);

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open && request) {
          answerConfirmation(request.id, false);
        }
      }}
    >
      {request && (
        <DialogContent className="gap-5" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{request.title}</DialogTitle>
            <DialogDescription>{request.message}</DialogDescription>
          </DialogHeader>
          {request.detail && (
            <p className="max-h-[40dvh] overflow-y-auto rounded-md bg-muted px-3 py-2 font-mono text-xs break-all whitespace-pre-line">
              {request.detail}
            </p>
          )}
          {request.review && (
            <details key={request.id} className="text-sm">
              <summary className="cursor-pointer text-primary">{request.review.label}</summary>
              <pre className="mt-2 max-h-[40dvh] overflow-auto rounded-md bg-muted p-3 text-xs break-all whitespace-pre-wrap">
                {request.review.text}
              </pre>
            </details>
          )}
          <DialogFooter className="flex-wrap [&>button]:h-auto [&>button]:min-h-9 [&>button]:max-w-full [&>button]:whitespace-normal">
            {request.cancelLabel && (
              <Button variant="outline" onClick={() => answerConfirmation(request.id, false)}>
                {request.cancelLabel}
              </Button>
            )}
            {request.alternateLabel && (
              <Button variant="outline" onClick={() => answerConfirmation(request.id, "alternate")}>
                {request.alternateLabel}
              </Button>
            )}
            <Button onClick={() => answerConfirmation(request.id, true)}>
              {request.confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
