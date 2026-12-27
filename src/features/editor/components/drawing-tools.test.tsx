// @vitest-environment happy-dom

import { expect, it, vi } from "vitest";

import { localizer, PSEUDO_LOCALE } from "@/lib/i18n";
import { act, renderWithUser, screen, waitFor } from "@/test/utils/react";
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
  const content = document.createElement("affine-tooltip-content-with-shortcut");
  content.dataset.tip = "Pen";
  content.dataset.shortcut = "P";
  tip.append(content);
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
    act(() => localizer.setLanguage(PSEUDO_LOCALE, []));
    content.dataset.tip = "Highlighter";
    content.dataset.shortcut = "⇧ P";
    const translated = localizer.current.t("drawing.highlighter");
    await waitFor(() => expect(anchor).toHaveAccessibleName(translated));
    expect(queryTooltip()).toHaveTextContent(translated);
    expect(queryTooltip()?.querySelectorAll('[data-slot="keycap"]')).toHaveLength(2);
    expect(content.dataset.tip).toBe("Highlighter");
    act(() => controller.abort());
    expect(queryTooltip()).toBeNull();
  } finally {
    act(() => localizer.setLanguage("en", []));
    host.remove();
  }
});

it("translates native zoom controls but keeps linked document titles literal", () => {
  const host = document.createElement("div");
  const controller = new AbortController();
  document.body.append(host);
  try {
    renderWithUser(<DrawingTooltips host={host} />);
    act(() => localizer.setLanguage(PSEUDO_LOCALE, []));
    for (const title of [false, true]) {
      const anchor = document.createElement("editor-icon-button");
      anchor.tabIndex = 0;
      anchor.setAttribute("role", "button");
      if (title) {
        anchor.dataset.leafdownTitle = "";
        anchor.setAttribute("aria-label", localizer.current.t("drawing.control.docTitle"));
      }
      const tip = document.createElement("affine-tooltip");
      tip.textContent = "Zoom in";
      const wrapper = document.createElement("div");
      wrapper.append(tip);
      anchor.attachShadow({ mode: "open" }).append(wrapper);
      host.append(anchor);
      tip.dispatchEvent(
        new CustomEvent("leafdown-tooltip", {
          bubbles: true,
          composed: true,
          cancelable: true,
          detail: { tip, signal: controller.signal },
        }),
      );
      const translated = localizer.current.t("drawing.in");
      expect(anchor).toHaveAccessibleName(
        title ? localizer.current.t("drawing.control.docTitle") : translated,
      );
      act(() => anchor.focus());
      expect(queryTooltip()).toHaveTextContent(title ? "Zoom in" : translated);
    }
  } finally {
    act(() => controller.abort());
    act(() => localizer.setLanguage("en", []));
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

it.each(["image", "more", "card", "pen", "highlighter", "color", "thickness"] as const)(
  "localizes the native %s name and focus tooltip together",
  async (key) => {
    const host = document.createElement("div");
    const control = document.createElement(key === "thickness" ? "div" : "button");
    if (key === "thickness") {
      control.setAttribute("role", "slider");
      control.tabIndex = 0;
    }
    control.dataset.leafdownLabel = key;
    const tip = document.createElement("affine-tooltip");
    control.append(tip);
    host.append(control);
    document.body.append(host);
    const controller = new AbortController();
    try {
      renderWithUser(<DrawingTooltips host={host} />);
      tip.dispatchEvent(
        new CustomEvent("leafdown-tooltip", {
          bubbles: true,
          cancelable: true,
          detail: { tip, signal: controller.signal },
        }),
      );
      const message = key === "more" ? "drawing.moreTools" : (`drawing.${key}` as const);
      const english = localizer.current.t(message);
      expect(control).toHaveAccessibleName(english);
      act(() => control.focus());
      expect(queryTooltip()).toHaveTextContent(english);
      act(() => localizer.setLanguage(PSEUDO_LOCALE, []));
      const translated = localizer.current.t(message);
      expect(translated).not.toBe(english);
      expect(control).toHaveAccessibleName(translated);
      expect(queryTooltip()).toHaveTextContent(translated);
    } finally {
      act(() => controller.abort());
      act(() => localizer.setLanguage("en", []));
      host.remove();
    }
  },
);

it("activates a focused dock tool through its shadow tooltip without reading its translated name", async () => {
  const host = document.createElement("div");
  const tool = document.createElement("edgeless-toolbar-button");
  tool.tabIndex = 0;
  tool.setAttribute("data-leafdown-tool", "");
  const click = vi.fn();
  tool.addEventListener("click", click);
  const tip = document.createElement("affine-tooltip");
  tip.textContent = "⟦Þéñ··⟧";
  tool.attachShadow({ mode: "open" }).append(tip);
  host.append(tool);
  document.body.append(host);
  const controller = new AbortController();
  try {
    const { user } = renderWithUser(<DrawingTooltips host={host} />);
    tip.dispatchEvent(
      new CustomEvent("leafdown-tooltip", {
        bubbles: true,
        composed: true,
        cancelable: true,
        detail: { tip, signal: controller.signal },
      }),
    );
    act(() => tool.focus());
    expect(queryTooltip()).toHaveTextContent("⟦Þéñ··⟧");
    await user.keyboard("{Enter}");
    expect(click).toHaveBeenCalledTimes(1);
    await user.keyboard(" ");
    expect(click).toHaveBeenCalledTimes(2);
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(click).toHaveBeenCalledTimes(2);
    Reflect.set(tool, "disabled", true);
    await user.keyboard("{Enter}");
    expect(click).toHaveBeenCalledTimes(2);
  } finally {
    act(() => controller.abort());
    host.remove();
  }
});

it("translates inspector choices across shadow roots without changing command values", () => {
  const host = document.createElement("div");
  const button = document.createElement("button");
  host.attachShadow({ mode: "open" }).append(button);
  document.body.append(host);
  try {
    renderWithUser(<DrawingTooltips host={host} />);
    act(() => localizer.setLanguage(PSEUDO_LOCALE, []));
    for (const [key, id] of [
      ["Insert into Page", "drawing.control.insertIntoPage"],
      ["Numbered List", "drawing.control.numberedList"],
      ["Elbowed", "drawing.elbow"],
      ["Bring to Front", "drawing.control.bringToFront"],
      ["Rounded rectangle", "drawing.rounded"],
    ] as const) {
      const detail = { key, label: key };
      button.dispatchEvent(
        new CustomEvent("leafdown-label", { bubbles: true, composed: true, detail }),
      );
      expect(detail.key).toBe(key);
      expect(detail.label).toBe(localizer.current.t(id));
      expect(detail.label).not.toBe(key);
    }
  } finally {
    act(() => localizer.setLanguage("en", []));
    host.remove();
  }
});
