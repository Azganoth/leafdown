// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dispatchContextMenu } from "@/test/utils/events";

import { suppressBrowserMenu } from "./contextMenu";

describe("desktop browser menu", () => {
  beforeEach(() => document.addEventListener("contextmenu", suppressBrowserMenu));
  afterEach(() => {
    document.removeEventListener("contextmenu", suppressBrowserMenu);
    document.getSelection()?.removeAllRanges();
    document.body.replaceChildren();
  });

  it("suppresses unused chrome, frame buttons, decorations and toolbar labels", () => {
    document.body.innerHTML =
      '<header></header><div data-tauri-frame-tb><button><svg></svg></button></div><div role="toolbar"><p>Tools</p></div><img />';
    for (const element of document.body.querySelectorAll("*")) {
      expect(dispatchContextMenu(element).defaultPrevented).toBe(true);
    }
  });
  it.each(["checkbox", "radio", "range", "button", "file"])(
    "suppresses the menu on %s inputs",
    (type) => {
      const input = document.createElement("input");
      input.type = type;
      document.body.append(input);
      expect(dispatchContextMenu(input).defaultPrevented).toBe(true);
    },
  );

  it.each(["text", "search", "password", "url", "number", "tel", "email"])(
    "preserves native editing for %s inputs",
    (type) => {
      const input = document.createElement("input");
      input.type = type;
      document.body.append(input);
      expect(dispatchContextMenu(input).defaultPrevented).toBe(false);
    },
  );

  it("leaves editing, help, selectable information and existing handlers in control", () => {
    document.body.innerHTML =
      '<input/><textarea></textarea><div contenteditable="true"><span>Editor</span></div><div data-help-page-body><article><h2>Help</h2></article></div><p>Information</p><span class="select-all">URL</span><span class="select-text">Version</span>';
    for (const element of document.querySelectorAll("input,textarea,span,h2,p")) {
      expect(dispatchContextMenu(element).defaultPrevented).toBe(false);
    }
    const text = document.createElement("div");
    text.textContent = "Diagnostic";
    document.body.append(text);
    document.getSelection()?.selectAllChildren(text);
    expect(dispatchContextMenu(text).defaultPrevented).toBe(false);
    const button = document.createElement("button");
    document.body.append(button);
    button.addEventListener("contextmenu", (event) => {
      expect(event.defaultPrevented).toBe(false);
      event.preventDefault();
    });
    expect(dispatchContextMenu(button).defaultPrevented).toBe(true);
  });
});
