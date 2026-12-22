import {
  Excalidraw,
  CaptureUpdateAction,
  convertToExcalidrawElements,
  exportToSvg as upstreamExportToSvg,
  getCommonBounds,
} from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import type { Frame, Surface } from "./model.ts";

import "@excalidraw/excalidraw/index.css";
import {
  bytes,
  fixture,
  History,
  read,
  reference,
  references,
  removeReference,
  retainUnchangedElements,
  write,
} from "./model.ts";

import "./style.css";

const exportToSvg = upstreamExportToSvg as (options: {
  elements: readonly ExcalidrawElement[];
  files: Record<string, never>;
  appState: { exportBackground: boolean; exportEmbedScene: boolean; exportWithDarkMode: boolean };
  exportPadding: number;
}) => Promise<SVGSVGElement>;

const initialElements = convertToExcalidrawElements([
  {
    type: "rectangle",
    x: 240,
    y: 130,
    width: 120,
    height: 95,
    backgroundColor: "#a5d8ff",
    strokeColor: "#1971c2",
    roughness: 0,
  },
  {
    type: "ellipse",
    x: 50,
    y: 30,
    width: 120,
    height: 90,
    backgroundColor: "#b2f2bb",
    roughness: 0,
  },
]);
let history = new History(fixture(initialElements));
let current = read(history.text);
let api: ExcalidrawImperativeAPI | null = null;
let revision = 0;
let cached: {
  key: string;
  promise: Promise<{ svg: SVGSVGElement; bounds: readonly number[] }>;
} | null = null;
let pointerActive = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<(version: number) => void>();
const metrics = { exports: 0, mountedPreviews: 0, lastExportMs: 0 };
const notify = () => {
  revision++;
  for (const listener of listeners) listener(revision);
};
const outline = (id: string, frame: Frame) =>
  convertToExcalidrawElements(
    [
      {
        id: `outline-${id}`,
        type: "rectangle",
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
        strokeColor: "#e8590c",
        strokeStyle: "dashed",
        roughness: 0,
        customData: { leafdownFrame: id },
      },
    ],
    { regenerateIds: false },
  )[0];
const editorElements = (): ExcalidrawElement[] => [
  ...(current.surface.elements as ExcalidrawElement[]),
  ...Object.entries(current.surface.frames)
    .toSorted((a, b) => a[1].z - b[1].z)
    .map(([id, frame]) => outline(id, frame)),
];
const syncEditor = () =>
  api?.updateScene({ elements: editorElements(), captureUpdate: CaptureUpdateAction.NEVER });
const commit = () => {
  clearTimeout(timer);
  history.commit(current.text);
  notify();
};
const setText = (text: string, sync = true) => {
  current = read(text);
  history.commit(text);
  cached = null;
  if (sync) syncEditor();
  notify();
};
const setSurface = (surface: Surface, sync = true) => setText(write(current, surface), sync);
const undo = () => {
  commit();
  history.undo();
  current = read(history.text);
  cached = null;
  syncEditor();
  notify();
};
const redo = () => {
  history.redo();
  current = read(history.text);
  cached = null;
  syncEditor();
  notify();
};

async function sceneSvg() {
  const key = JSON.stringify(current.surface.elements);
  if (cached?.key === key) return cached.promise;
  const elements = current.surface.elements as ExcalidrawElement[];
  const promise = (async () => {
    const start = performance.now();
    const svg = await exportToSvg({
      elements,
      files: {},
      appState: { exportBackground: false, exportEmbedScene: false, exportWithDarkMode: false },
      exportPadding: 0,
    });
    metrics.lastExportMs = performance.now() - start;
    metrics.exports++;
    return { svg, bounds: elements.length ? getCommonBounds(elements) : [0, 0, 0, 0] };
  })();
  cached = { key, promise };
  return promise;
}

async function frameSvg(frame: Frame) {
  const { svg, bounds } = await sceneSvg();
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute(
    "viewBox",
    `${frame.x - bounds[0]} ${frame.y - bounds[1]} ${frame.width} ${frame.height}`,
  );
  copy.setAttribute("width", String(frame.width));
  copy.setAttribute("height", String(frame.height));
  return copy.outerHTML;
}

interface PreviewProps {
  id: string;
  label: string;
  index: number;
  version: number;
  onEdit: (id: string) => void;
}
function Preview({ id, label, index, version, onEdit }: PreviewProps) {
  const holder = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  const [preview, setPreview] = useState<{ url: string; version: number } | null>(null);
  const frame = current.surface.frames[id];
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    if (holder.current) observer.observe(holder.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let disposed = false;
    let blob: string | undefined;
    if (visible && frame) {
      metrics.mountedPreviews++;
      void frameSvg(frame).then((svg) => {
        if (disposed) return;
        blob = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        setPreview({ url: blob, version });
      });
    }
    return () => {
      disposed = true;
      if (visible && frame) metrics.mountedPreviews--;
      if (blob) URL.revokeObjectURL(blob);
    };
  }, [visible, version, frame]);
  return (
    <figure ref={holder} data-frame={id}>
      <div
        className="preview"
        style={{ aspectRatio: frame ? `${frame.width}/${frame.height}` : "2/1" }}
      >
        {visible && frame && preview ? (
          <img src={preview.url} data-version={preview.version} alt={label} />
        ) : (
          <span>{frame ? label : "Missing drawing frame"}</span>
        )}
      </div>
      <figcaption>
        {label} <button onClick={() => onEdit(id)}>Edit shared drawing</button>{" "}
        <button onClick={() => setText(removeReference(current.text, index))}>
          Remove reference
        </button>
      </figcaption>
    </figure>
  );
}

const download = (name: string, text: string, type: string) => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

async function exportFrames() {
  const refs = references(current.text);
  const page = document.implementation.createHTMLDocument("Drawing export");
  for (const ref of refs) {
    const p = page.createElement("p");
    p.textContent = ref.label;
    page.body.append(p);
    const region = current.surface.frames[ref.id];
    if (!region) {
      p.textContent += " — missing drawing";
      continue;
    }
    const img = page.createElement("img");
    img.alt = ref.label;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(await frameSvg(region))}`;
    page.body.append(img);
  }
  download("drawing-frames.html", "<!doctype html>" + page.documentElement.outerHTML, "text/html");
}

function App() {
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const returnFocus = useRef<HTMLElement | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    listeners.add(setVersion);
    return () => {
      listeners.delete(setVersion);
    };
  }, []);
  useEffect(() => {
    if (editing) {
      dialog.current?.showModal();
      dialog.current?.querySelector("button")?.focus();
    } else {
      dialog.current?.close();
      returnFocus.current?.focus();
    }
  }, [editing]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.shiftKey || event.key.toLowerCase() === "y") redo();
        else undo();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  const close = () => {
    commit();
    api = null;
    setEditing(null);
  };
  const enter = (id: string) => {
    returnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditing(id);
  };
  const refs = references(current.text);
  const frame = editing ? current.surface.frames[editing] : undefined;
  return (
    <>
      <header>
        <strong>Shared drawing · #814 disposable prototype</strong>
        <span>
          {current.text !== history.saved ? "Unsaved" : "Saved"} ·{" "}
          {(bytes(current.text) / 1024).toFixed(1)} KiB
        </span>
      </header>
      <nav aria-label="Document actions">
        <button onClick={undo}>Undo</button>
        <button onClick={redo}>Redo</button>
        <button
          onClick={() => {
            commit();
            download("shared-drawing.md", current.text, "text/markdown");
            history.saved = current.text;
            notify();
          }}
        >
          Save Markdown
        </button>
        <label className="file">
          Reopen Markdown
          <input
            type="file"
            accept=".md"
            onChange={async (event) => {
              try {
                const file = event.target.files?.[0];
                if (!file) return;
                const text = await file.text();
                read(text);
                history = new History(text);
                current = read(text);
                cached = null;
                notify();
                setError("");
              } catch (failure) {
                setError(failure instanceof Error ? failure.message : String(failure));
              }
            }}
          />
        </label>
        <button onClick={exportFrames}>Export frame images</button>
        <button
          onClick={() => {
            const id = crypto.randomUUID();
            const surface = structuredClone(current.surface);
            surface.frames[id] = {
              x: 100,
              y: 80,
              width: 300,
              height: 200,
              zoom: 1,
              z: Object.keys(surface.frames).length,
            };
            setText(reference(id, "New frame") + "\n\n" + write(current, surface));
          }}
        >
          Insert frame
        </button>
      </nav>
      {error && <p role="alert">{error}</p>}
      <main>
        <h1>One surface, two views</h1>
        <p>The blue shape crosses the overlap. Both views show the same object.</p>
        {refs.map((ref, index) => (
          <React.Fragment key={`${index}-${ref.id}`}>
            <Preview {...ref} index={index} version={version} onEdit={enter} />
            <p>
              {index === 0
                ? "Move the detail outline without moving the drawing."
                : "Unrelated prose keeps its exact spelling in the Markdown file."}
            </p>
          </React.Fragment>
        ))}
        <details>
          <summary>Inspect exact Markdown</summary>
          <pre>{current.text}</pre>
        </details>
      </main>
      <dialog
        ref={dialog}
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
      >
        {editing && (
          <>
            <div className="drawing-toolbar">
              <button onClick={close}>Return to prose</button>
              <strong>One shared surface</strong>
              <label>
                Frame
                <select
                  aria-label="Frame"
                  value={editing}
                  onChange={(event) => setEditing(event.target.value)}
                >
                  {Object.keys(current.surface.frames).map((id) => (
                    <option key={id}>{id}</option>
                  ))}
                </select>
              </label>
              {frame &&
                (["x", "y", "width", "height"] as const).map((key) => (
                  <label key={key}>
                    {key}
                    <input
                      aria-label={`Frame ${key}`}
                      type="number"
                      value={frame[key]}
                      onChange={(event) => {
                        const value = Number(event.target.value);
                        if (
                          !Number.isFinite(value) ||
                          ((key === "width" || key === "height") && value <= 0)
                        )
                          return;
                        const surface = structuredClone(current.surface);
                        surface.frames[editing][key] = value;
                        setSurface(surface);
                      }}
                    />
                  </label>
                ))}
            </div>
            <p className="hint">
              Orange dashed rectangles are independent crop outlines. Move or resize them, or use
              the numeric controls. Escape returns to prose. Undo spans drawing and frame changes.
            </p>
            <div
              className="canvas"
              onPointerDownCapture={() => {
                pointerActive = true;
              }}
              onPointerUpCapture={() => {
                pointerActive = false;
                setTimeout(commit, 0);
              }}
              onPointerCancelCapture={() => {
                pointerActive = false;
                commit();
              }}
            >
              <Excalidraw
                excalidrawAPI={(value) => {
                  api = value;
                }}
                initialData={{
                  elements: editorElements(),
                  appState: {
                    viewBackgroundColor: "#ffffff",
                    scrollX: 180,
                    scrollY: 120,
                  },
                }}
                UIOptions={{
                  canvasActions: {
                    loadScene: false,
                    saveToActiveFile: false,
                    export: false,
                    saveAsImage: false,
                  },
                }}
                onChange={(elements) => {
                  const surface = structuredClone(current.surface);
                  surface.elements = retainUnchangedElements(
                    elements.filter(
                      (element) => !element.customData?.leafdownFrame && !element.isDeleted,
                    ),
                    current.surface.elements,
                  );
                  for (const element of elements) {
                    const candidate: unknown = element.customData?.leafdownFrame;
                    const id = typeof candidate === "string" ? candidate : null;
                    if (id && surface.frames[id] && !element.isDeleted)
                      surface.frames[id] = {
                        ...surface.frames[id],
                        x: element.x,
                        y: element.y,
                        width: Math.max(1, element.width),
                        height: Math.max(1, element.height),
                      };
                  }
                  try {
                    const text = write(current, surface);
                    if (text === current.text) return;
                    current = read(text);
                    cached = null;
                    notify();
                    clearTimeout(timer);
                    if (!pointerActive) timer = setTimeout(commit, 200);
                  } catch (failure) {
                    setError(failure instanceof Error ? failure.message : String(failure));
                    syncEditor();
                  }
                }}
              />
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

const spike = {
  get text() {
    return current.text;
  },
  get surface() {
    return current.surface;
  },
  get metrics() {
    return { ...metrics };
  },
  get revision() {
    return revision;
  },
  setText,
  setSurface,
  undo,
  redo,
  frameSvg,
  async benchmark(count: number, frameCount: number, kind = "shapes") {
    const elements = convertToExcalidrawElements(
      Array.from({ length: count }, (_, index) => {
        const base = {
          x: (index % 40) * 35,
          y: Math.floor(index / 40) * 35,
          width: 24,
          height: 24,
          roughness: 1,
          backgroundColor: "#a5d8ff",
        };
        if (kind === "mixed" && index % 5 === 0)
          return { ...base, type: "text", text: "Note", fontSize: 12, fontFamily: 1 };
        if (kind === "mixed" && index % 5 === 1)
          return {
            ...base,
            type: "line",
            points: Array.from({ length: 50 }, (_unused, point) => [
              point / 2,
              Math.sin(point) * 10,
            ]),
            backgroundColor: "transparent",
          };
        return { ...base, type: index % 2 ? "ellipse" : "rectangle" };
      }),
    );
    const text =
      Array.from(
        { length: frameCount - 2 },
        (_, index) => reference("overview", `Extra view ${index + 1}`) + "\n\n",
      ).join("") + fixture(elements);
    const start = performance.now();
    history = new History(text);
    setText(text);
    const parseWriteMs = performance.now() - start;
    const exportStart = performance.now();
    await Promise.all(
      Array.from({ length: frameCount }, () => frameSvg(current.surface.frames.overview)),
    );
    return {
      count,
      frameCount,
      kind,
      bytes: bytes(text),
      parseWriteMs,
      previewMs: performance.now() - exportStart,
      exportMs: metrics.lastExportMs,
    };
  },
};
declare global {
  interface Window {
    spike: typeof spike;
  }
}
window.spike = spike;
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
