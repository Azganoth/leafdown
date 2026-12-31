import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { documentDir, extname, join } from "@tauri-apps/api/path";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow, type DragDropEvent, type Theme } from "@tauri-apps/api/window";
import { confirm, open, save } from "@tauri-apps/plugin-dialog";
import { debug, error, info, trace, warn } from "@tauri-apps/plugin-log";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { expect, vi } from "vitest";

import {
  CLEAR_KEPT_SESSION_COMMAND,
  REPORT_WINDOW_SESSION_COMMAND,
  RESTORE_WINDOW_SESSION_COMMAND,
} from "@/features/desktop/services/keptSessionApi";
import {
  CLAIM_WINDOW_DOCUMENT_COMMAND,
  LIST_OTHER_DRAFTS_COMMAND,
  NOTIFY_DOCUMENTS_MOVED_COMMAND,
  NOTIFY_DOCUMENTS_REMOVED_COMMAND,
  SET_WINDOW_DOCUMENTS_COMMAND,
} from "@/features/desktop/services/windowDocumentsApi";

import { getMockPathExtension, joinMockPathSegments } from "./path";

export type InvokeCommandHandler = (args: unknown) => unknown;

export const countInvokeCalls = (commandName: string) =>
  vi.mocked(invoke).mock.calls.filter(([calledCommandName]) => calledCommandName === commandName)
    .length;

export const getLastInvokeArgs = <TArgs = unknown>(commandName: string): TArgs => {
  const invokeCall = vi
    .mocked(invoke)
    .mock.calls.findLast(([calledCommandName]) => calledCommandName === commandName);

  expect(invokeCall).toBeDefined();

  return invokeCall?.[1] as TArgs;
};

// Tauri types listeners as void-returning, but a handler may still be async. Tests that
// need to await its settled effect name the return type; the rest stay void.
type WindowListenHandler<TPayload, TReturn> = (event: { payload: TPayload }) => TReturn;

export const getWindowListenHandler = <TPayload, TReturn = void>(
  eventName: string,
): WindowListenHandler<TPayload, TReturn> => {
  const listenCall = vi
    .mocked(getCurrentWindow().listen)
    .mock.calls.find(([calledEventName]) => calledEventName === eventName);

  expect(listenCall).toBeDefined();

  return listenCall?.[1] as WindowListenHandler<TPayload, TReturn>;
};

export const getWindowThemeChangedHandler = (): ((event: { payload: Theme }) => void) => {
  const themeChangedCall = vi.mocked(getCurrentWindow().onThemeChanged).mock.calls.at(-1);

  expect(themeChangedCall).toBeDefined();

  return themeChangedCall?.[0] as (event: { payload: Theme }) => void;
};

export const getWindowDragDropHandler = () => {
  const dragDropCall = vi.mocked(getCurrentWindow().onDragDropEvent).mock.calls.at(-1);

  expect(dragDropCall).toBeDefined();

  return dragDropCall?.[0] as (event: { payload: DragDropEvent }) => void;
};

// Every window takes part in the record of which window holds which document, and in the session
// kept for the next launch, so a test of one window finds it the only window, with no session kept
// before it, unless it replaces these.
const ONLY_WINDOW_HANDLERS: Record<string, InvokeCommandHandler> = {
  receive_document_tab_window: () => ({ kind: "none" }),
  list_named_folders: () => ({ revision: 0, folders: [], sessions: [] }),
  focus_folder_session: () => false,
  enable_kept_session: () => undefined,
  [SET_WINDOW_DOCUMENTS_COMMAND]: () => undefined,
  [LIST_OTHER_DRAFTS_COMMAND]: () => [],
  [CLAIM_WINDOW_DOCUMENT_COMMAND]: () => ({ kind: "claimed" }),
  [NOTIFY_DOCUMENTS_MOVED_COMMAND]: () => undefined,
  [NOTIFY_DOCUMENTS_REMOVED_COMMAND]: () => undefined,
  [RESTORE_WINDOW_SESSION_COMMAND]: () => null,
  [REPORT_WINDOW_SESSION_COMMAND]: () => undefined,
  [CLEAR_KEPT_SESSION_COMMAND]: () => undefined,
};

export const mockInvokeCommands = (handlers: Record<string, InvokeCommandHandler>) => {
  vi.mocked(invoke).mockImplementation(async (commandName, args) => {
    const handler = handlers[commandName] ?? ONLY_WINDOW_HANDLERS[commandName];

    if (!handler) {
      throw new Error(`Unexpected Tauri invoke command: ${commandName}`);
    }

    return handler(args);
  });
};

export const resetTauriMocks = () => {
  vi.mocked(invoke).mockReset();
  mockInvokeCommands({});

  vi.mocked(convertFileSrc)
    .mockReset()
    .mockImplementation((filePath: string) => `asset://localhost/${encodeURIComponent(filePath)}`);

  vi.mocked(documentDir).mockReset().mockResolvedValue("C:/Users/Test/Documents");
  vi.mocked(extname)
    .mockReset()
    .mockImplementation(async (path: string) => getMockPathExtension(path));
  vi.mocked(join)
    .mockReset()
    .mockImplementation(async (...segments: string[]) => joinMockPathSegments(...segments));

  const appWindow = getCurrentWindow();
  vi.mocked(appWindow.close).mockReset().mockResolvedValue(undefined);
  vi.mocked(appWindow.destroy).mockReset().mockResolvedValue(undefined);
  vi.mocked(appWindow.emit).mockReset().mockResolvedValue(undefined);
  vi.mocked(appWindow.isFullscreen).mockReset().mockResolvedValue(false);
  vi.mocked(appWindow.isFocused).mockReset().mockResolvedValue(true);
  vi.mocked(appWindow.listen).mockReset().mockResolvedValue(vi.fn());
  vi.mocked(appWindow.onDragDropEvent).mockReset().mockResolvedValue(vi.fn());
  vi.mocked(appWindow.onFocusChanged).mockReset().mockResolvedValue(vi.fn());
  vi.mocked(appWindow.onThemeChanged).mockReset().mockResolvedValue(vi.fn());
  vi.mocked(appWindow.setAlwaysOnTop).mockReset().mockResolvedValue(undefined);
  vi.mocked(appWindow.setFocus).mockReset().mockResolvedValue(undefined);
  vi.mocked(appWindow.setFullscreen).mockReset().mockResolvedValue(undefined);
  vi.mocked(appWindow.show).mockReset().mockResolvedValue(undefined);
  vi.mocked(appWindow.theme).mockReset().mockResolvedValue("light");
  vi.mocked(appWindow.unminimize).mockReset().mockResolvedValue(undefined);

  const webview = getCurrentWebview();
  vi.mocked(webview.setZoom).mockReset().mockResolvedValue(undefined);

  vi.mocked(confirm).mockReset().mockResolvedValue(false);
  vi.mocked(open).mockReset().mockResolvedValue(null);
  vi.mocked(save).mockReset().mockResolvedValue(null);

  vi.mocked(debug).mockReset().mockResolvedValue(undefined);
  vi.mocked(error).mockReset().mockResolvedValue(undefined);
  vi.mocked(info).mockReset().mockResolvedValue(undefined);
  vi.mocked(trace).mockReset().mockResolvedValue(undefined);
  vi.mocked(warn).mockReset().mockResolvedValue(undefined);

  vi.mocked(openPath).mockReset().mockResolvedValue(undefined);
  vi.mocked(openUrl).mockReset().mockResolvedValue(undefined);
  vi.mocked(revealItemInDir).mockReset().mockResolvedValue(undefined);
};
