import type { KeyboardEvent } from "react";

const KEYBOARD_MENU_OFFSET_X = 16;
const TEXT_INPUT_TYPES = new Set(["text", "search", "password", "url", "number", "tel", "email"]);

export const isContextMenuKey = (event: { key: string; shiftKey: boolean }) =>
  event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);

export const openContextMenuAtElement = (element: HTMLElement) => {
  const { bottom, left } = element.getBoundingClientRect();

  element.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      button: 2,
      cancelable: true,
      clientX: left + KEYBOARD_MENU_OFFSET_X,
      clientY: bottom,
    }),
  );
};

export const handleRowContextMenuKey = (event: KeyboardEvent<HTMLElement>) => {
  if (!isContextMenuKey(event) || !(event.target instanceof HTMLElement)) return;
  event.preventDefault();
  event.stopPropagation();
  openContextMenuAtElement(event.target);
};

export const suppressBrowserMenu = (event: MouseEvent) => {
  const target = event.target;
  if (event.defaultPrevented || !(target instanceof Element)) return;
  if (target instanceof HTMLInputElement) {
    if (!TEXT_INPUT_TYPES.has(target.type)) event.preventDefault();
    return;
  }
  if (target.closest('textarea, [contenteditable="true"], [contenteditable="plaintext-only"]')) {
    return;
  }

  const control = target.closest(
    'button, [role="button"], [role="toolbar"], [role="menuitem"], [role="tab"], [role="treeitem"], [role="option"]',
  );
  if (!control && !target.closest("img, svg")) {
    const selection = document.getSelection();
    if (
      selection?.rangeCount &&
      !selection.isCollapsed &&
      selection.getRangeAt(0).intersectsNode(target)
    )
      return;
    if (target.closest("p, pre, code, .select-text, .select-all, [data-help-page-body] article"))
      return;
  }
  event.preventDefault();
};
