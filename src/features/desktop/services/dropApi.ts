import { invoke } from "@tauri-apps/api/core";

import type { InspectDroppedPathArgs, DroppedPath } from "@/features/storage";

export const INSPECT_DROPPED_PATH_COMMAND = "inspect_dropped_path";

export const inspectDroppedPath = ({ path }: InspectDroppedPathArgs) =>
  invoke<DroppedPath>(INSPECT_DROPPED_PATH_COMMAND, { path });
