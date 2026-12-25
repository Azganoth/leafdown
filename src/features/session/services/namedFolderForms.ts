import { sessionPlatform, type Bookmark } from "@/features/storage";
import { isSamePath } from "@/lib/path";

import { useNamedFoldersStore } from "../stores/namedFolders";
import { createBookmark, refreshNamedFolders } from "./namedFolderWorkflows";

export const addNamedFolder = (name: string, path: string) => createBookmark(name, path);

export const updateNamedFolder = async (folder: Bookmark, name: string, path: string) => {
  const nextPath = path.trim();
  if (!name.trim() || !nextPath) return false;
  await sessionPlatform.editNamedFolder(folder.id, {
    name: name.trim(),
    ...(isSamePath(folder.path, nextPath) ? {} : { path: nextPath }),
    expectedRevision: useNamedFoldersStore.getState().revision,
  });
  await refreshNamedFolders();
  return true;
};
