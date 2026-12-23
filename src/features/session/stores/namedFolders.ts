import { create } from "zustand";

import type { Bookmark, NamedFolder, NamedFoldersSnapshot } from "../services/namedFoldersApi";

interface NamedFoldersState {
  folders: Bookmark[];
  sessions: NamedFolder[];
  revision: number;
  activeId: string | null;
  transitioning: boolean;
  dialogOpen: boolean;
  applySnapshot: (snapshot: NamedFoldersSnapshot) => void;
}

export const useNamedFoldersStore = create<NamedFoldersState>((set) => ({
  folders: [],
  sessions: [],
  revision: -1,
  activeId: null,
  transitioning: false,
  dialogOpen: false,
  applySnapshot: (snapshot) =>
    set((state) =>
      snapshot.revision < state.revision
        ? state
        : {
            folders: snapshot.folders,
            sessions: snapshot.sessions,
            revision: snapshot.revision,
          },
    ),
}));
