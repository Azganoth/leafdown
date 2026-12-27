import { PluginKey, type EditorState } from "@milkdown/kit/prose/state";

import type { BlockSelection } from "./blockSelection";

export type BlockMarqueeState = { selection: BlockSelection | null } | "released" | null;

export const leafdownBlockSelectionPluginKey = new PluginKey<BlockMarqueeState>(
  "leafdownBlockSelection",
);

export const getBlockMarqueePreview = (state: EditorState) => {
  const value = leafdownBlockSelectionPluginKey.getState(state);
  return typeof value === "object" ? value : null;
};
