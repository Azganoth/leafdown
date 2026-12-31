import { sessionPlatform, type WindowCloseRequest } from "@/features/storage";
import { handleUnexpectedError } from "@/lib/errors";

import { useNamedFoldersStore } from "../stores/namedFolders";
import { useSessionStore } from "../stores/session";
import { keepWindowSession } from "./keptSession";
import { waitForDocumentTabHandoffs } from "./tabWindowTransfer";
import { confirmDiscardAllDocumentChanges } from "./unsavedChanges";

/**
 * Asks once about the window's unsaved documents before it closes, unless the window closes for
 * good and its unsaved documents are kept for the next launch. `Quit` closes the windows in turn,
 * so a window with something to ask comes forward first; the others close unseen.
 */
export const confirmWindowClose = async ({ keepsSession }: WindowCloseRequest) => {
  await waitForDocumentTabHandoffs();
  if (useNamedFoldersStore.getState().transitioning) {
    return false;
  }
  if (useNamedFoldersStore.getState().activeId) {
    return keepWindowSession();
  }
  if (keepsSession && (await keepWindowSession())) {
    return true;
  }

  if (useSessionStore.getState().tabs.some(({ document }) => document.isDirty)) {
    await bringWindowForward();
  }

  return confirmDiscardAllDocumentChanges();
};

const bringWindowForward = async () => {
  try {
    await sessionPlatform.bringWindowForward();
  } catch (error) {
    handleUnexpectedError(error, "bringWindowForward");
  }
};
