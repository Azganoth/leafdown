import { getVersion } from "@tauri-apps/api/app";
import { ExternalLinkIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { filePlatform } from "@/features/storage";
import { notifyOperationFailure } from "@/lib/errors";
import { localizer, useLocalization } from "@/lib/i18n";

import { LicensesDialog } from "./licenses-dialog";

const REPOSITORY_URL = "https://github.com/Azganoth/leafdown";
const LICENSE_URL = "https://www.gnu.org/licenses/gpl-3.0.html";

interface AboutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const openExternal = async (url: string) => {
  try {
    await filePlatform.openUrl(url);
  } catch (error) {
    notifyOperationFailure(localizer.current.t("about.openLinkFailed"), error, "about.openUrl");
  }
};

export function AboutDialog({ open, onOpenChange }: AboutDialogProps) {
  const { t } = useLocalization();
  const version = useAppVersion(open);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 sm:max-w-sm">
        <DialogHeader className="items-center gap-3 text-center">
          <img src="/app-icon.svg" alt="" className="size-14" />
          <DialogTitle className="text-2xl">Leafdown</DialogTitle>
          {version ? (
            <Badge variant="secondary" className="font-mono">
              {version}
            </Badge>
          ) : (
            <Skeleton className="h-5 w-24 rounded-md" />
          )}
          <DialogDescription className="text-balance">{t("about.description")}</DialogDescription>
        </DialogHeader>

        <Button
          type="button"
          variant="link"
          size="xs"
          className="justify-self-center text-xs text-muted-foreground"
          onClick={() => openExternal(LICENSE_URL)}
        >
          GPL-3.0-or-later
          <ExternalLinkIcon data-icon="inline-end" />
        </Button>

        <DialogFooter className="flex-row flex-wrap justify-center sm:justify-center">
          <LicensesDialog desktop />
          <Button type="button" variant="outline" onClick={() => openExternal(REPOSITORY_URL)}>
            <ExternalLinkIcon data-icon="inline-start" />
            {t("about.repository")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function useAppVersion(open: boolean) {
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    if (!open || version) {
      return undefined;
    }

    let cancelled = false;

    const loadVersion = async () => {
      try {
        const nextVersion = await getVersion();

        if (!cancelled) {
          setVersion(nextVersion);
        }
      } catch (error) {
        notifyOperationFailure(
          localizer.current.t("about.readVersionFailed"),
          error,
          "about.getVersion",
        );
      }
    };

    void loadVersion();

    return () => {
      cancelled = true;
    };
  }, [open, version]);

  return version;
}
