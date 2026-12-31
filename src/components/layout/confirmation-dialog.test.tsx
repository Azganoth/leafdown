// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cancelPendingConfirmations,
  requestConfirmation,
  requestDecision,
  useConfirmationStore,
} from "@/lib/confirmation";
import { renderWithUser, screen, waitFor, within } from "@/test/utils/react";

import { ConfirmationDialog } from "./confirmation-dialog";

const OPTIONS = {
  title: "Open local file?",
  message: "Open this local file with the system default app?",
  detail: "C:/Notes/manual.pdf",
  confirmLabel: "Open file",
  cancelLabel: "Cancel",
};

afterEach(cancelPendingConfirmations);

describe("ConfirmationDialog", () => {
  it("expands a review without committing and cancels with Escape", async () => {
    const { user } = renderWithUser(<ConfirmationDialog />);
    const decision = requestDecision({
      ...OPTIONS,
      alternateLabel: "Skip",
      review: { label: "Review changes…", text: "a.md → b.md" },
    });
    const review = await screen.findByRole("button", { name: "Review changes…" });
    expect(review).toHaveAttribute("aria-expanded", "false");
    const preview = screen.getByText("a.md → b.md");
    expect(preview.closest("[hidden]")).toHaveAttribute("hidden", "until-found");

    await waitFor(() => expect(review).toHaveFocus());
    await user.keyboard("{Enter}");
    expect(review).toHaveAttribute("aria-expanded", "true");
    expect(preview).toBeVisible();

    await user.keyboard(" ");
    await waitFor(() => expect(review).toHaveAttribute("aria-expanded", "false"));
    const hiddenPanel = preview.closest("[hidden]");
    expect(hiddenPanel).toHaveAttribute("hidden", "until-found");
    hiddenPanel?.dispatchEvent(new Event("beforematch", { bubbles: true }));
    await waitFor(() => expect(review).toHaveAttribute("aria-expanded", "true"));
    expect(preview).toBeVisible();
    await user.keyboard("{Escape}");
    await expect(decision).resolves.toBe("cancel");
  });

  it("names the target, traps focus, and restores the initiating control after Escape", async () => {
    const decision = vi.fn();
    const { user } = renderWithUser(
      <>
        <button type="button" onClick={() => void requestConfirmation(OPTIONS).then(decision)}>
          Activate link
        </button>
        <ConfirmationDialog />
      </>,
    );

    const initiator = screen.getByRole("button", { name: "Activate link" });
    await user.click(initiator);

    const prompt = await screen.findByRole("dialog", { name: OPTIONS.title });
    expect(prompt).toHaveTextContent(OPTIONS.message);
    expect(prompt).toHaveTextContent(OPTIONS.detail);
    expect(within(prompt).getByRole("button", { name: "Cancel" })).toHaveFocus();

    await user.tab();
    expect(prompt.contains(document.activeElement)).toBe(true);
    await user.keyboard("{Escape}");

    await waitFor(() => expect(decision).toHaveBeenCalledWith(false));
    await waitFor(() => expect(initiator).toHaveFocus());

    await user.click(initiator);
    const secondPrompt = await screen.findByRole("dialog", { name: OPTIONS.title });
    await user.click(within(secondPrompt).getByRole("button", { name: "Open file" }));

    await waitFor(() => expect(decision).toHaveBeenLastCalledWith(true));
    await waitFor(() => expect(initiator).toHaveFocus());
  });

  it("offers a second way to go ahead between cancelling and confirming", async () => {
    const { user } = renderWithUser(<ConfirmationDialog />);
    const decision = requestDecision({ ...OPTIONS, alternateLabel: "Open folder" });
    const prompt = await screen.findByRole("dialog", { name: OPTIONS.title });

    expect(
      within(prompt)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Cancel", "Open folder", "Open file"]);

    await user.click(within(prompt).getByRole("button", { name: "Open folder" }));

    await expect(decision).resolves.toBe("alternate");

    const dismissed = requestDecision({ ...OPTIONS, alternateLabel: "Open folder" });

    await screen.findByRole("dialog", { name: OPTIONS.title });
    await user.keyboard("{Escape}");

    await expect(dismissed).resolves.toBe("cancel");
  });

  it("cancels on outside press and does not dismiss from the titlebar", async () => {
    const { user } = renderWithUser(
      <>
        <header id="leafdown-titlebar">
          <div data-tauri-drag-region>Titlebar</div>
        </header>
        <ConfirmationDialog />
      </>,
    );

    const decision = requestConfirmation(OPTIONS);
    const prompt = await screen.findByRole("dialog", { name: OPTIONS.title });
    await user.pointer([
      { keys: "[MouseLeft>]", target: screen.getByText("Titlebar") },
      { keys: "[/MouseLeft]", target: screen.getByText("Titlebar") },
    ]);
    expect(prompt).toBeInTheDocument();

    const overlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]');
    expect(overlay).not.toBeNull();
    await user.click(overlay!);

    await expect(decision).resolves.toBe(false);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: OPTIONS.title })).toBeNull());
  });

  it("shows one queued decision at a time and accepts only the active prompt", async () => {
    const { user } = renderWithUser(<ConfirmationDialog />);
    const first = requestConfirmation(OPTIONS);
    const second = requestConfirmation({
      ...OPTIONS,
      title: "Open outside folder?",
      detail: "C:/Other/target.md",
    });

    const firstPrompt = await screen.findByRole("dialog", { name: OPTIONS.title });
    expect(screen.queryByRole("dialog", { name: "Open outside folder?" })).toBeNull();
    const firstId = useConfirmationStore.getState().current!.id;
    await user.click(within(firstPrompt).getByRole("button", { name: "Cancel" }));
    await expect(first).resolves.toBe(false);

    const secondPrompt = await screen.findByRole("dialog", { name: "Open outside folder?" });
    expect(useConfirmationStore.getState().current!.id).not.toBe(firstId);
    await user.click(within(secondPrompt).getByRole("button", { name: "Open file" }));
    await expect(second).resolves.toBe(true);
  });
});
