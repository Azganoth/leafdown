import { FilePlusIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useLocalization } from "@/lib/i18n";

interface PlaceholderScreenProps {
  children?: ReactNode;
  onNewDocument: () => void;
  art: ReactNode;
  description: string;
  title: string;
  titleId: string;
}

export function PlaceholderScreen({
  art,
  children,
  description,
  onNewDocument,
  title,
  titleId,
}: PlaceholderScreenProps) {
  const { t } = useLocalization();
  return (
    <section
      aria-labelledby={titleId}
      className="document-placeholder flex min-h-full surface-enter items-center justify-center px-3 py-5 sm:px-6"
    >
      <div className="max-w-md min-w-0 text-center text-balance [&>svg]:max-w-full">
        {art}
        <h2 id={titleId} className="mt-4 text-xl font-semibold">
          {title}
        </h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{description}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button onClick={onNewDocument}>
            <FilePlusIcon />
            {t("welcome.newDocument")}
          </Button>
          {children}
        </div>
      </div>
    </section>
  );
}
