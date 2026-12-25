import { useEffect } from "react";

import { sessionPlatform } from "@/features/storage";
import { handleUnexpectedError } from "@/lib/errors";
import { usePlatformEvent } from "@/lib/usePlatformEvent";

import { refreshNamedFolders } from "../services/namedFolderWorkflows";
import { useNamedFoldersStore } from "../stores/namedFolders";

export const useNamedFolders = () => {
  useEffect(() => {
    void refreshNamedFolders().catch((error) => handleUnexpectedError(error, "listNamedFolders"));
  }, []);
  usePlatformEvent(
    sessionPlatform.onNamedFoldersChanged,
    (payload) => {
      useNamedFoldersStore.getState().applySnapshot(payload);
    },
    "namedFoldersChanged",
  );
};
