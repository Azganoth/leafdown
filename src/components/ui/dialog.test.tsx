// @vitest-environment happy-dom

import { describe, expect, it, vi } from "vitest";

import { renderWithUser, screen, waitFor } from "@/test/utils/react";
import { hoverAndQueryTooltip } from "@/test/utils/tooltip";

import { Dialog, DialogContent, DialogTitle } from "./dialog";

const renderOpenDialog = () => {
  const onOpenChange = vi.fn();

  return {
    ...renderWithUser(
      <>
        <button type="button">Outside</button>
        <header id="leafdown-titlebar" style={{ pointerEvents: "auto" }}>
          <div data-tauri-drag-region>Titlebar</div>
        </header>
        <button id="frame-tb-maximize" type="button">
          Maximize window
        </button>
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent>
            <DialogTitle>Preferences</DialogTitle>
          </DialogContent>
        </Dialog>
      </>,
    ),
    onOpenChange,
  };
};

describe("Dialog", () => {
  it("names its close button without a tooltip repeating the close mark", async () => {
    const { user } = renderOpenDialog();

    expect(
      await hoverAndQueryTooltip(user, screen.getByRole("button", { name: "Close" })),
    ).toBeNull();
  });

  it("keeps dialogs open and restores focus after clicking the titlebar drag region", async () => {
    const { onOpenChange, user } = renderOpenDialog();
    const dialog = screen.getByRole("dialog", { name: "Preferences" });
    const close = screen.getByRole("button", { name: "Close" });
    await waitFor(() => expect(close).toHaveFocus());
    dialog.focus();
    expect(dialog).toHaveFocus();

    await user.pointer([
      { keys: "[MouseLeft>]", target: screen.getByText("Titlebar") },
      { keys: "[/MouseLeft]", target: screen.getByText("Titlebar") },
    ]);

    expect(onOpenChange).not.toHaveBeenCalled();
    await waitFor(() => expect(dialog).toHaveFocus());
  });

  it("dismisses dialogs from normal outside pointer interactions", async () => {
    const { onOpenChange, user } = renderOpenDialog();
    const overlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]');

    if (!overlay) {
      throw new Error("Expected dialog overlay to render.");
    }

    await user.click(overlay);

    expect(onOpenChange).toHaveBeenCalledWith(
      false,
      expect.objectContaining({ reason: "outside-press" }),
    );
  });

  it("keeps the dialog open and returns focus after using a window control", async () => {
    const { onOpenChange, user } = renderOpenDialog();

    const maximize = document.querySelector<HTMLButtonElement>("#frame-tb-maximize");
    expect(maximize).not.toBeNull();
    await user.click(maximize!);

    expect(onOpenChange).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Preferences" })).toHaveFocus());
  });
});
