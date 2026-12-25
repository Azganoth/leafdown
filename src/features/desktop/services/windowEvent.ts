import { getCurrentWindow } from "@tauri-apps/api/window";

export const onWindowEvent =
  <T>(name: string) =>
  (listener: (payload: T) => void) =>
    getCurrentWindow().listen<T>(name, ({ payload }) => listener(payload));
