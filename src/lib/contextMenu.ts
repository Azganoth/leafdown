const KEYBOARD_MENU_OFFSET_X = 16;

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
