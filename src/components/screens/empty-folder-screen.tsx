import { FolderOpenIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useLocalization } from "@/lib/i18n";

import { EmptyFolderArt } from "./placeholder-art";
import { PlaceholderScreen } from "./placeholder-screen";

interface EmptyFolderScreenProps {
  onNewDocument: () => void;
  onOpenFolder: () => void;
}

export function EmptyFolderScreen({ onNewDocument, onOpenFolder }: EmptyFolderScreenProps) {
  const { t } = useLocalization();

  return (
    <PlaceholderScreen
      art={<EmptyFolderArt />}
      description={t("emptyFolder.description")}
      title={t("emptyFolder.title")}
      titleId="empty-folder-title"
      onNewDocument={onNewDocument}
    >
      <Button variant="outline" onClick={onOpenFolder}>
        <FolderOpenIcon />
        {t("welcome.openFolder")}
      </Button>
    </PlaceholderScreen>
  );
}
