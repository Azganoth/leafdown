import { filePlatform } from "@/features/storage";
import { t } from "@/lib/i18n";
import { getPathParts } from "@/lib/path";

/** Asks for any one local file, starting in the document's folder when it has one. */
export const selectLinkFilePath = (documentPath: string | null) =>
  filePlatform.pickPath({
    defaultPath: documentPath === null ? undefined : getPathParts(documentPath).parent,
    directory: false,
    title: t("editor.chooseLinkFile.pickerTitle"),
  });
