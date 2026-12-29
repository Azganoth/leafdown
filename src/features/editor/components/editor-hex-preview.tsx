import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { useCopyText } from "@/lib/copyText";
import { useLocalization } from "@/lib/i18n";

import type { HexPreviewRequest } from "../plugins/hexColorPreview";
import { describeHexColor } from "../utils/hexColor";
import { bindOverlayScroll } from "../utils/scrollingAncestor";

interface EditorHexPreviewProps {
  request: HexPreviewRequest;
  onClose: () => void;
}

export function EditorHexPreview({ request, onClose }: EditorHexPreviewProps) {
  const { t } = useLocalization();
  const { anchor, hex, keyboard } = request;
  const { opacity, rgb, hsl } = describeHexColor(hex);
  const { copied, copy } = useCopyText();
  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
      anchor.closest<HTMLElement>(".ProseMirror")?.focus({ preventScroll: true });
    };
    const doc = anchor.ownerDocument;
    doc.addEventListener("keydown", dismiss, true);
    return () => doc.removeEventListener("keydown", dismiss, true);
  }, [anchor, onClose]);
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <PopoverContent
        aria-label={t("editor.hex.preview")}
        data-leafdown-editor-overlay=""
        anchor={anchor}
        ref={(popup) => (popup ? bindOverlayScroll(popup, anchor) : undefined)}
        side="top"
        initialFocus={keyboard}
        finalFocus={false}
        className="w-72 max-w-[90vw] gap-2 p-3"
      >
        <div className="leafdown-hex-sample h-16 overflow-hidden rounded-md ring-1 ring-foreground/10">
          <div className="size-full" style={{ backgroundColor: hex }} />
        </div>
        <div className="flex items-center justify-between gap-2">
          <code className="font-mono font-medium">{hex}</code>
          <span className="text-xs text-muted-foreground">{opacity}%</span>
        </div>
        <div className="flex flex-col gap-1 font-mono text-xs text-muted-foreground">
          <code>{rgb}</code>
          <code>{hsl}</code>
        </div>
        <div className="flex gap-2">
          {[
            [hex, t("editor.hex.hex")],
            [rgb, t("editor.hex.rgb")],
            [hsl, t("editor.hex.hsl")],
          ].map(([value, label]) => (
            <Button
              key={value}
              aria-label={t("editor.hex.copyFormat", { format: label })}
              className="flex-1"
              variant="outline"
              size="xs"
              onClick={() => void copy(value)}
            >
              {copied === value ? <CheckIcon /> : <CopyIcon />}
              {label}
            </Button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
