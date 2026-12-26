import { invoke } from "@tauri-apps/api/core";

import type { SessionPlatform } from "@/features/storage";

export const prepareLocalAssistant: NonNullable<SessionPlatform["localAssistantSetup"]> = (
  folder,
) => invoke("local_assistant_setup", { folder });
