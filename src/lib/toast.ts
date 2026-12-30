import { Toast } from "@base-ui/react/toast";

import type { MessageData } from "./messages";

export interface ToastActionMenuItem {
  label: string;
  checked?: boolean;
  run: () => void;
}

export interface ToastActionMenu {
  label: string;
  items: readonly ToastActionMenuItem[];
  kind?: "actions";
}

export interface ToastData {
  exportResult?: boolean;
  actionMenu?: ToastActionMenu;
}

export const toastManager = Toast.createToastManager<ToastData>();

export const notifyPersistentError = (message: MessageData) =>
  toastManager.add({ ...message, type: "error", timeout: 0 });

export const notifyPersistentWarning = (message: MessageData) =>
  toastManager.add({ ...message, type: "warning", timeout: 0 });

export function notifyError(message: MessageData): void;
export function notifyError(title: string, description?: string): void;
export function notifyError(messageOrTitle: MessageData | string, description?: string) {
  showToast("error", messageOrTitle, description);
}

/** The toast stays until dismissed or used, so it cannot time out from under its open menu. */
export const notifyErrorWithActionMenu = (message: MessageData, actionMenu: ToastActionMenu) => {
  const toastId = toastManager.add({
    data: {
      actionMenu: {
        label: actionMenu.label,
        items: actionMenu.items.map((item) => ({
          ...item,
          run: () => {
            toastManager.close(toastId);
            item.run();
          },
        })),
      },
    },
    description: message.description,
    timeout: 0,
    title: message.title,
    type: "error",
  });
};

export interface ToastActionButton {
  label: string;
  run: () => void;
}

type PendingToastOutcome = "error" | "info" | "success";

/**
 * Shows a loading toast and returns a function that turns it into its outcome in place. An outcome
 * that offers an action stays until dismissed or used.
 */
export const notifyPending = (title: string) => {
  const toastId = toastManager.add({ title, type: "loading" });

  return (type: PendingToastOutcome, message: MessageData, action?: ToastActionButton) => {
    toastManager.update(toastId, {
      description: message.description,
      title: message.title,
      type,
      ...(action && {
        actionProps: {
          children: action.label,
          onClick: () => {
            toastManager.close(toastId);
            action.run();
          },
        },
        timeout: 0,
      }),
    });
  };
};

export function notifySuccess(message: MessageData): void;
export function notifySuccess(title: string, description?: string): void;
export function notifySuccess(messageOrTitle: MessageData | string, description?: string) {
  showToast("success", messageOrTitle, description);
}

export function notifyWarning(message: MessageData): void;
export function notifyWarning(title: string, description?: string): void;
export function notifyWarning(messageOrTitle: MessageData | string, description?: string) {
  showToast("warning", messageOrTitle, description);
}

const showToast = (
  type: "error" | "success" | "warning",
  messageOrTitle: MessageData | string,
  description: string | undefined,
) => {
  const message: MessageData =
    typeof messageOrTitle === "string" ? { title: messageOrTitle, description } : messageOrTitle;

  // A per-toast timeout would override the provider default that holds toasts open in the E2E build.
  toastManager.add({
    description: message.description,
    title: message.title,
    type,
  });
};

const copyListeners = new Set<(title: string) => void>();
export const notifyCopy = (title: string) => {
  if (!copyListeners.size) notifySuccess(title);
  else for (const listener of copyListeners) listener(title);
};
export const listenForCopy = (listener: (title: string) => void) => {
  copyListeners.add(listener);
  return () => {
    copyListeners.delete(listener);
  };
};

const activeExports = new Set<string>();
let reviews = 0;
export const holdExportFeedback = () => {
  if (++reviews === 1) for (const id of activeExports) toastManager.update(id, { timeout: 0 });
  return () => {
    if (--reviews === 0)
      for (const id of activeExports) toastManager.update(id, { timeout: undefined });
  };
};

export const notifyExport = (
  type: "success" | "error" | "warning",
  message: MessageData,
  action: ToastActionButton,
) => {
  const id = toastManager.add({
    ...message,
    type,
    data: { exportResult: true },
    onClose: () => {
      activeExports.delete(id);
    },
    ...((type !== "success" || reviews > 0) && { timeout: 0 }),
    actionProps: {
      children: action.label,
      onClick: () => {
        toastManager.close(id);
        action.run();
      },
    },
  });
  if (type === "success") activeExports.add(id);
};
