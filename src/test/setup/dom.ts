import "@testing-library/jest-dom/vitest";

// Browsers queue one selectionchange task per document. Happy DOM dispatches synchronously,
// so ProseMirror can read a half-written selection while syncing a transaction to the DOM.
if (typeof document !== "undefined") {
  // A fake timer discarded between tests must not leave the document permanently scheduled.
  const schedule = window.setTimeout.bind(window);
  let scheduled = false;
  let deferred: Event | undefined;
  document.addEventListener(
    "selectionchange",
    (event) => {
      if (event.target !== document || event === deferred) return;
      event.stopImmediatePropagation();
      if (scheduled) return;
      scheduled = true;
      schedule(() => {
        scheduled = false;
        deferred = new Event("selectionchange");
        document.dispatchEvent(deferred);
        deferred = undefined;
      });
    },
    true,
  );
}

// Happy DOM has no visual line boundaries. Leaving the selection in place makes ProseMirror
// fall back to the document position when probing which side of a line wrap was clicked.
if (typeof Selection !== "undefined") {
  Selection.prototype.modify ??= () => undefined;
}

const createTestDomRect = (): DOMRect => ({
  bottom: 0,
  height: 0,
  left: 0,
  right: 0,
  top: 0,
  width: 0,
  x: 0,
  y: 0,
  toJSON: () => ({}),
});

const createTestDomRectList = (): DOMRectList => {
  const rect = createTestDomRect();

  return {
    0: rect,
    length: 1,
    item: (index: number) => (index === 0 ? rect : null),
    [Symbol.iterator]: function* iterateTestDomRects() {
      yield rect;
    },
  } as DOMRectList;
};

if (typeof Text !== "undefined") {
  const textPrototype = Text.prototype as Text & {
    getClientRects?: () => DOMRectList;
  };

  textPrototype.getClientRects ??= createTestDomRectList;
}

// happy-dom implements no Web Animations API. Base UI reads `getAnimations()` to wait out
// transitions before it settles a popup or scroll area, and treats an empty list as "settled".
if (typeof Element !== "undefined") {
  const elementPrototype = Element.prototype as Element & {
    getAnimations?: () => Animation[];
  };

  elementPrototype.getAnimations ??= () => [];
}

// happy-dom leaves `compatMode` undefined, which KaTeX reads as quirks mode when it loads and then
// refuses to render. The app's document declares a doctype, so it renders in standards mode.
if (typeof document !== "undefined" && document.compatMode === undefined) {
  Object.defineProperty(document, "compatMode", { configurable: true, value: "CSS1Compat" });
}

// happy-dom performs no layout, so the document element measures 0x0 and anything clipping
// against the viewport reads every element as fully off screen. A browser reports the layout
// viewport here.
if (typeof document !== "undefined") {
  Object.defineProperty(document.documentElement, "clientWidth", {
    configurable: true,
    get: () => window.innerWidth,
  });
  Object.defineProperty(document.documentElement, "clientHeight", {
    configurable: true,
    get: () => window.innerHeight,
  });
}
