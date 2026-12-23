// @vitest-environment happy-dom

import { expect, it, vi } from "vitest";

import { act, renderWithUser, screen } from "@/test/utils/react";
import { hoverTooltip, queryTooltip } from "@/test/utils/tooltip";

import { DrawingControls, DrawingColor, DrawingLinks } from "./drawing-tools";
import { DrawingTooltips } from "./drawing-tooltips";

it("keeps locked frame properties out of the edit form", () => {
  renderWithUser(
    <DrawingControls
      item={{
        id: "f",
        title: "Protected",
        locked: true,
        bounds: [0, 0, 300, 100],
        scale: 1,
        order: 0,
      }}
      apply={vi.fn()}
      choose={vi.fn()}
    />,
  );
  expect(screen.queryByDisplayValue("Protected")).toBeNull();
  expect(screen.queryByRole("spinbutton")).toBeNull();
});

it("renders the shared shortcut keycap for a native tooltip and dismisses it on disconnect", async () => {
  const host = document.createElement("div");
  const anchor = document.createElement("button");
  const tip = document.createElement("affine-tooltip");
  const label = document.createElement("span");
  label.className = "tooltip__label";
  label.textContent = "Pen";
  const shortcut = document.createElement("span");
  shortcut.className = "tooltip__shortcut";
  shortcut.textContent = "P";
  tip.append(label, shortcut);
  anchor.append(tip);
  host.append(anchor);
  document.body.append(host);
  const controller = new AbortController();
  try {
    const { user } = renderWithUser(<DrawingTooltips host={host} />);
    const event = new CustomEvent("leafdown-tooltip", {
      cancelable: true,
      bubbles: true,
      detail: { tip, signal: controller.signal },
    });
    expect(tip.dispatchEvent(event)).toBe(false);
    const tooltip = await hoverTooltip(user, anchor);
    expect(tooltip).toHaveTextContent("Pen");
    expect(tooltip.querySelector('[data-slot="keycap"]')).toHaveTextContent("P");
    act(() => controller.abort());
    expect(queryTooltip()).toBeNull();
  } finally {
    host.remove();
  }
});

it("searches document paths, excludes the current document and links the keyboard selection", async () => {
  const link = vi.fn();
  const { user } = renderWithUser(
    <DrawingLinks
      documentPath="C:/Notes/Current.md"
      paths={["C:/Notes/Current.md", "C:/Books/Index.md", "D:/Notes/Index.md", "C:/Notes/Index.md"]}
      link={link}
      close={vi.fn()}
    />,
  );
  expect(screen.getAllByRole("option")).toHaveLength(2);
  await user.type(screen.getByRole("combobox"), "notes");
  expect(screen.getAllByRole("option")).toHaveLength(1);
  await user.keyboard("{Enter}");
  expect(link).toHaveBeenCalledWith("C:/Notes/Index.md");
});

it("explains why an unsaved document cannot link a relative file", () => {
  renderWithUser(
    <DrawingLinks
      documentPath={null}
      paths={["C:/Notes/Index.md"]}
      link={vi.fn()}
      close={vi.fn()}
    />,
  );
  expect(screen.queryByRole("option")).toBeNull();
  expect(screen.getByText("Save the document before linking a file.")).toBeVisible();
  expect(screen.getByRole("button", { name: /Choose a Markdown file/u })).toBeDisabled();
});

it("validates and applies a custom color after the native swatch is dismissed", async () => {
  const anchor = document.createElement("button");
  const select = vi.fn();
  const close = vi.fn();
  const { user } = renderWithUser(
    <DrawingColor
      request={{ anchor, rect: new DOMRect(300, 400, 20, 20), color: "#ffffff", select }}
      close={close}
    />,
  );
  const input = screen.getByLabelText("Hex color");
  await user.clear(input);
  await user.type(input, "f8");
  const apply = screen.getByRole("button", { name: "Apply" });
  expect(apply).toBeDisabled();
  expect(select).not.toHaveBeenCalled();
  await user.type(input, "3380");
  await user.click(apply);
  expect(select).toHaveBeenCalledWith("#f83380");
  expect(close).toHaveBeenCalledOnce();
});
