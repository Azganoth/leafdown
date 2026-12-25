import { PanelLeftOpenIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useLocalization } from "@/lib/i18n";

import { NoDocumentArt } from "./placeholder-art";
import { PlaceholderScreen } from "./placeholder-screen";

interface FolderOnlyScreenProps {
  onNewDocument: () => void;
  onShowSidebar: () => void;
  sidebarShown: boolean;
}

export function FolderOnlyScreen({
  onNewDocument,
  onShowSidebar,
  sidebarShown,
}: FolderOnlyScreenProps) {
  const { t } = useLocalization();

  return (
    <PlaceholderScreen
      art={<NoDocumentArt />}
      description={t(sidebarShown ? "folderOnly.description" : "folderOnly.hiddenSidebar")}
      title={t("folderOnly.title")}
      titleId="folder-only-title"
      onNewDocument={onNewDocument}
    >
      {!sidebarShown && (
        <Button variant="outline" onClick={onShowSidebar}>
          <PanelLeftOpenIcon />
          {t("shell.sidebar.show")}
        </Button>
      )}
    </PlaceholderScreen>
  );
}
