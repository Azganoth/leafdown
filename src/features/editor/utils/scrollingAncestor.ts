const SCROLLING_OVERFLOW_PATTERN = /auto|scroll|overlay/u;

export const findScrollingAncestor = (element: Element) => {
  for (let current = element.parentElement; current; current = current.parentElement) {
    if (SCROLLING_OVERFLOW_PATTERN.test(getComputedStyle(current).overflowY)) {
      return current;
    }
  }

  return null;
};

// Portalled controls are outside the editor's native scroll chain.
export const bindOverlayScroll = (overlay: HTMLElement, anchor: Element) => {
  const onWheel = (event: WheelEvent) => {
    if (
      event.defaultPrevented ||
      !event.cancelable ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !event.deltaY ||
      Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
      (overlay.scrollHeight > overlay.clientHeight &&
        SCROLLING_OVERFLOW_PATTERN.test(getComputedStyle(overlay).overflowY))
    ) {
      return;
    }

    const editor = anchor.closest(".ProseMirror") ?? anchor;
    const pane = findScrollingAncestor(editor);
    if (!pane || pane.scrollHeight <= pane.clientHeight) return;

    let distance = event.deltaY;
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
      const style = getComputedStyle(editor);
      distance *= parseFloat(style.lineHeight) || parseFloat(style.fontSize);
    } else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
      distance *= pane.clientHeight;
    }
    event.preventDefault();
    pane.scrollTop += distance;
  };

  overlay.addEventListener("wheel", onWheel, { passive: false });
  return () => overlay.removeEventListener("wheel", onWheel);
};
