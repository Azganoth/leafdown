import { ArrowLeftIcon, CopyIcon, LeafIcon, PanelLeftIcon } from "lucide-react";

import { copyNavigatorText } from "@/commands/actions/copyNavigatorText";
import { ConfirmationDialog } from "@/components/layout/confirmation-dialog";
import { LicensesDialog } from "@/components/layout/licenses-dialog";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toast";
import { useBrowserDocuments, useBrowserLayout } from "@/features/browser";
import { MilkdownEditor, prepareMarkdownFileLink, formatWikiFileLinks } from "@/features/editor";
import { ArticleNavigator, type FolderContextState } from "@/features/folder-context";
import type { OpenMarkdownFileResult } from "@/features/storage";
import { useLocalization } from "@/lib/i18n";
import { getPathParts } from "@/lib/path";

export const COPY_ACTIONS = {
  copyText: (text: string) => void copyNavigatorText(text, "text"),
  prepareMarkdownLink: prepareMarkdownFileLink,
  formatWikiLinks: formatWikiFileLinks,
};

interface BrowserScreenProps {
  folder: FolderContextState;
  documents: OpenMarkdownFileResult[];
}

export function BrowserScreen({ folder, documents }: BrowserScreenProps) {
  const { t } = useLocalization();
  const { active, editor, open, read } = useBrowserDocuments(documents);
  const layout = useBrowserLayout(true);

  return (
    <div
      className="web-workspace flex h-dvh flex-col gap-2 bg-muted/40 p-2"
      data-browsing={layout.browsing}
    >
      <header className="flex items-center gap-3 px-2 py-1">
        <span className="flex items-center gap-1.5 font-semibold">
          <LeafIcon aria-hidden className="size-5 text-primary" />
          Leafdown
        </span>
        <p role="status" className="text-sm text-muted-foreground">
          {t("browser.temporary")}
        </p>
        <LicensesDialog compact />
      </header>
      <div className="web-panes flex min-h-0 flex-1 gap-2 max-sm:flex-col">
        <aside inert={layout.narrow && !layout.browsing} className="flex w-64 flex-col gap-2">
          {layout.narrow && (
            <Button variant="ghost" onClick={layout.edit}>
              <ArrowLeftIcon />
              {t("browser.back")}
            </Button>
          )}
          <ArticleNavigator
            touchControls={layout.touchControls}
            onReturnToArticle={layout.edit}
            activeArticlePath={active.path}
            actions={COPY_ACTIONS}
            folderContext={folder}
            onOpenArticle={(path) => {
              if (open(path)) layout.edit();
            }}
          />
        </aside>
        <main
          inert={layout.narrow && layout.browsing}
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card"
        >
          <div className="web-tools flex items-center justify-between gap-2 border-b px-4 py-2 text-sm">
            {layout.narrow && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("shell.articleNavigator")}
                onClick={layout.browse}
              >
                <PanelLeftIcon />
              </Button>
            )}
            <span className="mr-auto truncate font-medium">{getPathParts(active.path).name}</span>
            {typeof navigator.clipboard?.writeText === "function" && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  const text = editor.current?.getSettledMarkdown?.();
                  if (text != null) COPY_ACTIONS.copyText(text);
                }}
              >
                <CopyIcon />
                <span className="web-action-name">{t("browser.copyMarkdown")}</span>
              </Button>
            )}
          </div>
          <div key={active.path} className="web-page min-h-0 flex-1 overflow-auto">
            <MilkdownEditor
              ref={editor}
              initialMarkdown={active.content}
              documentPath={active.path}
              folderContextPath={folder.path}
              onOpenMarkdownPath={open}
              onReadMarkdownPath={async (path) => read(path) ?? ""}
              wikiCompletionPaths={documents.map(({ path }) => path)}
            />
          </div>
        </main>
      </div>
      <ConfirmationDialog />
      <Toaster />
    </div>
  );
}
