import { isSamePath } from "@/lib/path";

import { toggleFileBookmark } from "../services/namedFolderWorkflows";
import { useNamedFoldersStore } from "../stores/namedFolders";

export const useFileBookmark = (path: string) => {
  const bookmark = useNamedFoldersStore((state) =>
    state.folders.find((entry) => entry.isFile && isSamePath(entry.path, path)),
  );
  const busy = useNamedFoldersStore((state) => state.transitioning);
  return {
    label: bookmark
      ? ("session.bookmarks.remove" as const)
      : ("session.bookmarks.keepFile" as const),
    busy,
    toggle: () => void toggleFileBookmark(path, bookmark),
  };
};
