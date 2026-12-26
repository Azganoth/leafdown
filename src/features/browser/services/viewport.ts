const CARET_MARGIN = 12;

const caretBounds = (range: Range) => {
  const bounds = range.getBoundingClientRect();
  if (bounds.height) return bounds;

  // WebKit can return no rect for a collapsed range between child nodes.
  const adjacent = range.cloneRange();
  const { startContainer: node, startOffset: offset } = range;
  if (offset) adjacent.setStart(node, offset - 1);
  else if (node.hasChildNodes() || node.nodeValue?.length) adjacent.setEnd(node, 1);
  const lines = adjacent.getClientRects();
  return lines.item(offset ? lines.length - 1 : 0);
};

const revealCaret = () => {
  const focus = document.activeElement;
  const page = focus?.closest(".web-page");
  if (!page || !(focus instanceof HTMLElement) || !focus.isContentEditable) return;
  const selection = document.getSelection();
  if (!selection?.isCollapsed || !selection.rangeCount || !focus.contains(selection.anchorNode))
    return;
  const caret = caretBounds(selection.getRangeAt(0));
  if (!caret?.height) return;
  const bounds = page.getBoundingClientRect();
  if (caret.bottom > bounds.bottom - CARET_MARGIN)
    page.scrollTop += caret.bottom - bounds.bottom + CARET_MARGIN;
  else if (caret.top < bounds.top + CARET_MARGIN)
    page.scrollTop -= bounds.top - caret.top + CARET_MARGIN;
};

export const trackBrowserViewport = () => {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  const position = () => {
    if (viewport.scale !== 1) return;
    root.style.setProperty("--visible-top", viewport.offsetTop + "px");
  };
  const resize = () => {
    if (viewport.scale !== 1) return;
    position();
    root.style.setProperty("--visible-height", viewport.height + "px");
    requestAnimationFrame(revealCaret);
  };
  resize();
  viewport.addEventListener("resize", resize);
  viewport.addEventListener("scroll", position);
  return () => {
    viewport.removeEventListener("resize", resize);
    viewport.removeEventListener("scroll", position);
  };
};
