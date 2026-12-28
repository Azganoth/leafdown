import { CopyIcon, ScaleIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { copyNavigatorText } from "@/commands/actions/copyNavigatorText";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocalization } from "@/lib/i18n";

const NOTICES = [
  { name: "Leafdown", file: "leafdown-license.txt" },
  { name: "npm", file: "npm-notices.txt" },
  { name: "BlockSuite", file: "blocksuite-notices.txt" },
];
const DESKTOP_NOTICES = [...NOTICES, { name: "Cargo", file: "cargo-notices.txt" }];

interface LicensesDialogProps {
  desktop?: boolean;
  compact?: boolean;
}

export function LicensesDialog({ desktop, compact }: LicensesDialogProps) {
  const { t } = useLocalization();
  const notices = desktop ? DESKTOP_NOTICES : NOTICES;
  const version = import.meta.env.VITE_LEAFDOWN_VERSION;
  const release = `https://github.com/Azganoth/leafdown/releases/tag/v${version}`;

  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button
            type="button"
            variant={compact ? "ghost" : "outline"}
            size={compact ? "sm" : "default"}
            className={compact ? "ml-auto max-sm:size-11 max-sm:p-0" : undefined}
          />
        }
      >
        <ScaleIcon aria-hidden />
        <span className={compact ? "max-sm:sr-only" : undefined}>{t("licenses.open")}</span>
      </DialogTrigger>
      <DialogContent className="h-[min(42rem,85dvh)] grid-rows-[auto_minmax(10rem,1fr)_auto] gap-4 sm:max-w-2xl">
        <DialogTitle className="pr-10">{t("licenses.title")}</DialogTitle>
        <Tabs defaultValue="Leafdown" className="min-h-0">
          <TabsList
            aria-label={t("licenses.notices")}
            className="max-w-full flex-wrap group-data-horizontal/tabs:h-auto"
          >
            {notices.map(({ name }) => (
              <TabsTrigger key={name} value={name} className="min-h-8 max-sm:min-h-11">
                {name}
              </TabsTrigger>
            ))}
          </TabsList>
          {notices.map(({ name, file }) => (
            <TabsContent
              key={name}
              value={name}
              className="overflow-auto rounded-md border bg-muted/30 p-3 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <NoticeText file={file} />
            </TabsContent>
          ))}
        </Tabs>
        {version ? (
          <div className="grid gap-1">
            <DialogDescription>
              {t("licenses.source", { archive: `Leafdown-${version}-source.tar.gz` })}
            </DialogDescription>
            <div className="flex items-center gap-2">
              <code className="text-xs wrap-anywhere select-all">{release}</code>
              {typeof navigator.clipboard?.writeText === "function" && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("licenses.copy")}
                  onClick={() => void copyNavigatorText(release, "text")}
                >
                  <CopyIcon />
                </Button>
              )}
            </div>
          </div>
        ) : (
          <DialogDescription>{t("licenses.unreleased")}</DialogDescription>
        )}
      </DialogContent>
    </Dialog>
  );
}

function NoticeText({ file }: { file: string }) {
  const { t } = useLocalization();
  const [text, setText] = useState<string | null>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      try {
        const response = await fetch(`/assets/${file}`, {
          credentials: "omit",
          redirect: "error",
          signal,
        });
        const content = response.ok ? await response.text() : null;
        if (!signal.aborted) setText(content || null);
      } catch {
        if (!signal.aborted) setText(null);
      }
    };
    void load();
    return () => controller.abort();
  }, [file]);

  if (text === undefined) return <p role="status">{t("licenses.loading")}</p>;
  if (text === null) return <p role="alert">{t("licenses.unavailable")}</p>;
  return (
    <pre className="text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap select-text">
      {text}
    </pre>
  );
}
