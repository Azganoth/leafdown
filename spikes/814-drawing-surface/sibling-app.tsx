import {
  Excalidraw,
  CaptureUpdateAction,
  convertToExcalidrawElements,
  exportToSvg as upstreamExportToSvg,
  getCommonBounds,
} from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI, AppState } from "@excalidraw/excalidraw/types";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import {
  fixture,
  read,
  references,
  reference,
  retainUnchangedElements,
  validate as validateScene,
  type Frame,
} from "./model.ts";
import { PairHistory, encodePair, decodePair, type DrawingPair } from "./siblingModel.ts";

import "@excalidraw/excalidraw/index.css";
import "./sibling.css";

const validate = (value: unknown) => validateScene(value, true);
const surfaceApi = () => editors.get("surface");
const seed = read(
  fixture(
    convertToExcalidrawElements([
      {
        type: "rectangle",
        x: 80,
        y: 70,
        width: 180,
        height: 95,
        strokeColor: "#4c6e58",
        backgroundColor: "#d8ebdf",
        roughness: 0,
        roundness: { type: 3 },
        label: { text: "An idea", fontSize: 22, fontFamily: 2 },
      },
      {
        type: "rectangle",
        x: 380,
        y: 150,
        width: 180,
        height: 95,
        strokeColor: "#49679a",
        backgroundColor: "#dce8fb",
        roughness: 0,
        roundness: { type: 3 },
        label: { text: "A connection", fontSize: 22, fontFamily: 2 },
      },
      {
        type: "arrow",
        x: 265,
        y: 120,
        width: 105,
        height: 60,
        points: [
          [0, 0],
          [105, 60],
        ],
        strokeColor: "#697a88",
        roughness: 0,
      },
    ]),
  ),
);
seed.surface.frames = {
  overview: { x: 0, y: 0, width: 680, height: 330, zoom: 1, z: 0 },
  detail: { x: 260, y: 80, width: 360, height: 220, zoom: 1, z: 1 },
};
let pair: DrawingPair = {
  markdown:
    "# Thinking in connections\n\nSketch an idea beside the words that explain it. Every frame below looks into the same drawing.\n\n" +
    reference("overview", "The whole idea") +
    "\n\nLook closer at the connection. Draw here and it appears in the overview too.\n\n" +
    reference("detail", "A closer look") +
    "\n",
  drawing: seed.surface,
};
let history = new PairHistory(pair);
let revision = 0;
let tool:
  | "selection"
  | "hand"
  | "freedraw"
  | "rectangle"
  | "diamond"
  | "ellipse"
  | "arrow"
  | "text"
  | "eraser"
  | "image" = "selection";
let active = "overview";
let gesture = false;
let pending: ReturnType<typeof setTimeout> | undefined;
const callbacks = new Set<(value: number) => void>();
const editors = new Map<string, ExcalidrawImperativeAPI>();
const notify = () => {
  revision++;
  for (const callback of callbacks) callback(revision);
};
const outline = (id: string, frame: Frame) =>
  convertToExcalidrawElements(
    [
      {
        type: "rectangle",
        id: `crop-${id}`,
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
        strokeColor: "#8896b8",
        strokeStyle: "dashed",
        roughness: 0,
        customData: { crop: id },
      },
    ],
    { regenerateIds: false },
  )[0];
const elementsFor = (id: string): ExcalidrawElement[] =>
  structuredClone([
    ...(pair.drawing.elements as ExcalidrawElement[]),
    ...(id === "surface"
      ? Object.entries(pair.drawing.frames).map(([key, frame]) => outline(key, frame))
      : []),
  ]);
const sync = (origin?: string) => {
  for (const [id, api] of editors)
    if (id !== origin)
      api.updateScene({ elements: elementsFor(id), captureUpdate: CaptureUpdateAction.NEVER });
};
const settle = () => {
  clearTimeout(pending);
  history.commit(pair);
  notify();
};
const replace = (next: DrawingPair) => {
  validate(next.drawing);
  pair = next;
  history.commit(pair);
  sync();
  notify();
};
const undo = () => {
  settle();
  history.undo();
  pair = history.pair;
  sync();
  notify();
};
const redo = () => {
  history.redo();
  pair = history.pair;
  sync();
  notify();
};
const changeTool = (next: typeof tool) => {
  tool = next;
  for (const api of editors.values()) api.setActiveTool({ type: tool });
  notify();
};
const download = (name: string, contents: string) => {
  const url = URL.createObjectURL(new Blob([contents], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
};

function DrawingViewport({ id, frame, version }: { id: string; frame: Frame; version: number }) {
  const host = useRef<HTMLDivElement>(null);
  const localApi = useRef<ExcalidrawImperativeAPI | null>(null);
  const [mounted, setMounted] = useState(id === "surface");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!host.current) return;
    const observer = new IntersectionObserver(([entry]) => setMounted(entry.isIntersecting), {
      rootMargin: "120px",
    });
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      editors.delete(id);
    };
  }, [id]);
  useEffect(() => {
    if (!mounted) {
      editors.delete(id);
      localApi.current = null;
    }
  }, [mounted, id]);
  useEffect(() => {
    if (!host.current) return;
    const fit = () => {
      const width = host.current?.clientWidth ?? frame.width;
      localApi.current?.updateScene({
        appState: {
          scrollX: -frame.x,
          scrollY: -frame.y,
          zoom: { value: width / frame.width } as AppState["zoom"],
        },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    };
    const observer = new ResizeObserver(fit);
    observer.observe(host.current);
    fit();
    return () => observer.disconnect();
  }, [frame.x, frame.y, frame.width, mounted]);
  const activate = () => {
    active = id;
    localApi.current?.setActiveTool({ type: tool });
  };
  return (
    <div
      className={`drawing-viewport ${id === "surface" ? "whole-surface" : ""}`}
      data-viewport={id}
      data-revision={version}
      ref={host}
      style={{ aspectRatio: `${frame.width}/${frame.height}` }}
      tabIndex={0}
      role="group"
      aria-label={`Editable drawing ${id}`}
      onFocus={activate}
      onPointerDownCapture={() => {
        activate();
        gesture = true;
      }}
      onPointerUpCapture={() => {
        gesture = false;
        setTimeout(settle, 0);
      }}
      onPointerCancelCapture={() => {
        gesture = false;
        settle();
      }}
      onWheelCapture={(event) => {
        if (id !== "surface") event.stopPropagation();
      }}
    >
      {mounted && (
        <Excalidraw
          excalidrawAPI={(api) => {
            localApi.current = api;
            editors.set(id, api);
            queueMicrotask(() => {
              if (editors.get(id) === api) {
                api.setActiveTool({ type: tool });
                api.updateScene({
                  appState: {
                    scrollX: -frame.x,
                    scrollY: -frame.y,
                    zoom: {
                      value: (host.current?.clientWidth ?? frame.width) / frame.width,
                    } as AppState["zoom"],
                  },
                  captureUpdate: CaptureUpdateAction.NEVER,
                });
              }
            });
          }}
          initialData={{
            elements: elementsFor(id),
            files: pair.drawing.files as import("@excalidraw/excalidraw/types").BinaryFiles,
            appState: {
              scrollX: -frame.x,
              scrollY: -frame.y,
              zoom: {
                value: 1,
              } as AppState["zoom"],
              viewBackgroundColor: "#ffffff",
              currentItemRoughness: 0,
              currentItemStrokeColor: "#405571",
              currentItemFontFamily: 2,
            },
          }}
          UIOptions={{
            canvasActions: {
              loadScene: false,
              saveToActiveFile: false,
              export: false,
              saveAsImage: false,
              clearCanvas: false,
            },
          }}
          onChange={(elements, state, files) => {
            if (id !== "surface") {
              const zoom = (host.current?.clientWidth ?? frame.width) / frame.width;
              if (
                Math.abs(state.zoom.value - zoom) > 0.001 ||
                state.scrollX !== -frame.x ||
                state.scrollY !== -frame.y
              )
                queueMicrotask(() =>
                  localApi.current?.updateScene({
                    appState: {
                      scrollX: -frame.x,
                      scrollY: -frame.y,
                      zoom: { value: zoom } as AppState["zoom"],
                    },
                    captureUpdate: CaptureUpdateAction.NEVER,
                  }),
                );
            }
            if (id !== active) return;
            const surface = structuredClone(pair.drawing);
            surface.files = structuredClone(files);
            surface.elements = structuredClone(
              retainUnchangedElements(
                elements.filter((element) => !element.customData?.crop && !element.isDeleted),
                pair.drawing.elements,
              ),
            );
            if (id === "surface")
              for (const element of elements) {
                const crop: unknown = element.customData?.crop;
                if (typeof crop === "string" && surface.frames[crop] && !element.isDeleted)
                  surface.frames[crop] = {
                    ...surface.frames[crop],
                    x: element.x,
                    y: element.y,
                    width: Math.max(1, element.width),
                    height: Math.max(1, element.height),
                  };
              }
            if (JSON.stringify(surface) === JSON.stringify(pair.drawing)) return;
            try {
              validate(surface);
              pair = { ...pair, drawing: surface };
              sync(id);
              notify();
              clearTimeout(pending);
              if (!gesture) pending = setTimeout(settle, 250);
            } catch (failure) {
              setError(String(failure));
              sync();
            }
          }}
        />
      )}
      {error && <span role="alert">{error}</span>}
      {!mounted && <span className="offscreen-label">Drawing mounts as it enters view</span>}
    </div>
  );
}

const palette = [
  "#ef647c",
  "#ff9234",
  "#ffda54",
  "#42b83b",
  "#7dd4f7",
  "#7455dc",
  "#e66ab5",
  "#929292",
  "#ffffff",
  "#202020",
];
const style = (changes: Record<string, unknown>) => {
  const editor = surfaceApi();
  if (!editor) return;
  const selected = editor.getAppState().selectedElementIds;
  const mapping: Record<string, string> = {
    strokeColor: "currentItemStrokeColor",
    backgroundColor: "currentItemBackgroundColor",
    strokeWidth: "currentItemStrokeWidth",
    strokeStyle: "currentItemStrokeStyle",
    opacity: "currentItemOpacity",
    roundness: "currentItemRoundness",
    startArrowhead: "currentItemStartArrowhead",
    endArrowhead: "currentItemEndArrowhead",
  };
  editor.updateScene({
    appState: {
      ...editor.getAppState(),
      ...Object.fromEntries(
        Object.entries(changes)
          .filter(([key]) => mapping[key])
          .map(([key, value]) => [mapping[key], value]),
      ),
    },
    elements: editor.getSceneElements().map((element) =>
      selected[element.id]
        ? {
            ...element,
            ...changes,
            version: element.version + 1,
            versionNonce: Math.floor(Math.random() * 1e9),
          }
        : element,
    ),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
};
const insertCard = (text: string, kind: string) => {
  const editor = surfaceApi();
  if (!editor) return;
  const state = editor.getAppState();
  const elements = convertToExcalidrawElements([
    {
      type: "rectangle",
      x: -state.scrollX + 100,
      y: -state.scrollY + 100,
      width: 260,
      height: 180,
      backgroundColor: kind === "note" ? "#fff3bf" : "#dbe4ff",
      roughness: 0,
      label: { text, fontSize: 18 },
      customData: { kind, markdown: text },
    },
  ]);
  editor.updateScene({
    elements: [...editor.getSceneElements(), ...elements],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
};
function ToolShelf() {
  const [group, setGroup] = useState("Select");
  const [search, setSearch] = useState("");
  const [card, setCard] = useState("");
  return (
    <div className="surface-tools">
      <div className="tool-options" role="group" aria-label={`${group} options`}>
        {group === "Select" && (
          <>
            <button onClick={() => changeTool("selection")}>Select</button>
            <button onClick={() => changeTool("hand")}>Hand</button>
          </>
        )}
        {group === "Frame" && (
          <span>
            Create and link frames using the frame panel. Presets: custom, 1:1, 4:3, 16:9, 2:1.
          </span>
        )}
        {group === "Connector" && (
          <>
            {["Curve", "Elbow", "Straight"].map((shape) => (
              <button
                key={shape}
                onClick={() => {
                  changeTool("arrow");
                  style({
                    elbowed: shape === "Elbow",
                    roundness: shape === "Curve" ? { type: 2 } : null,
                  });
                }}
              >
                {shape}
              </button>
            ))}
          </>
        )}
        {group === "Pen" && (
          <>
            <button
              onClick={() => {
                changeTool("freedraw");
                style({ opacity: 100 });
              }}
            >
              Pen
            </button>
            <button
              onClick={() => {
                changeTool("freedraw");
                style({ opacity: 35, strokeWidth: 8 });
              }}
            >
              Highlighter
            </button>
          </>
        )}
        {group === "Shape" &&
          ["rectangle", "ellipse", "diamond"].map((shape) => (
            <button
              key={shape}
              onClick={() => {
                changeTool(shape as typeof tool);
                style({ type: shape });
              }}
            >
              {shape}
            </button>
          ))}
        {["Connector", "Pen", "Shape"].includes(group) && (
          <>
            <label>
              Width
              <input
                aria-label="Stroke width"
                type="range"
                min="1"
                max="12"
                defaultValue="2"
                onChange={(event) => style({ strokeWidth: Number(event.target.value) })}
              />
            </label>
            {palette.map((color) => (
              <button
                key={color}
                aria-label={`Color ${color}`}
                style={{ background: color, width: 22, height: 22, borderRadius: "50%" }}
                onClick={() => style({ strokeColor: color })}
              />
            ))}
          </>
        )}
        {group === "Link" && (
          <>
            <label>
              Search documents
              <input value={search} onChange={(event) => setSearch(event.target.value)} />
            </label>
            {["Number systems.md", "Operations.md", "Study notes.md"]
              .filter((name) => name.toLowerCase().includes(search.toLowerCase()))
              .map((name) => (
                <button key={name} onClick={() => insertCard(name, "document-link")}>
                  {name}
                </button>
              ))}
            <small>Local fixture catalog</small>
          </>
        )}
        {group === "Note" && (
          <>
            <textarea
              aria-label="Note Markdown"
              value={card}
              onChange={(event) => setCard(event.target.value)}
              placeholder="# Heading, **bold**, lists, quotes"
            />
            <button onClick={() => insertCard(card, "note")}>Insert note</button>
            <small>
              Markdown retained as card metadata; rich editing pending library selection.
            </small>
          </>
        )}
        {group === "Media" && (
          <button onClick={() => changeTool("image")}>Choose image on surface</button>
        )}
      </div>
      <div className="object-options" aria-label="Object formatting">
        <label>
          Fill
          <input
            type="color"
            aria-label="Fill color"
            onChange={(event) => style({ backgroundColor: event.target.value })}
          />
        </label>
        <label>
          Stroke
          <select
            aria-label="Stroke style"
            onChange={(event) => style({ strokeStyle: event.target.value })}
          >
            <option>solid</option>
            <option>dashed</option>
            <option>dotted</option>
          </select>
        </label>
        {["startArrowhead", "endArrowhead"].map((key) => (
          <label key={key}>
            {key === "startArrowhead" ? "Start" : "End"}
            <select
              aria-label={key}
              onChange={(event) => style({ [key]: event.target.value || null })}
            >
              {["", "arrow", "triangle", "dot", "diamond", "bar"].map((value) => (
                <option key={value} value={value}>
                  {value || "None"}
                </option>
              ))}
            </select>
          </label>
        ))}
        <button
          onClick={() => {
            const editor = surfaceApi();
            if (!editor) return;
            editor.updateScene({
              elements: editor.getSceneElements().map((element) => {
                if (
                  !editor.getAppState().selectedElementIds[element.id] ||
                  element.type !== "arrow"
                )
                  return element;
                return {
                  ...element,
                  startArrowhead: element.endArrowhead,
                  endArrowhead: element.startArrowhead,
                  version: element.version + 1,
                };
              }),
              captureUpdate: CaptureUpdateAction.IMMEDIATELY,
            });
          }}
        >
          Flip ends
        </button>
        <button onClick={() => changeTool("text")}>Add text</button>
      </div>
      <div className="tool-shelf" role="toolbar" aria-label="Drawing tools">
        {["Select", "Frame", "Connector", "Link", "Note", "Pen", "Eraser", "Shape", "Media"].map(
          (name) => (
            <button
              key={name}
              aria-pressed={group === name}
              onClick={() => {
                setGroup(name);
                if (name === "Eraser") changeTool("eraser");
                if (name === "Pen") changeTool("freedraw");
                if (name === "Shape") changeTool("rectangle");
                if (name === "Connector") changeTool("arrow");
                if (name === "Select") changeTool("selection");
              }}
            >
              {name}
            </button>
          ),
        )}
        <button onClick={undo}>Undo</button>
        <button onClick={redo}>Redo</button>
      </div>
    </div>
  );
}

function Preview({ id, version }: { id: string; version: number }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    const frame = pair.drawing.frames[id];
    const exportSvg = upstreamExportToSvg as (
      options: Record<string, unknown>,
    ) => Promise<SVGSVGElement>;
    void exportSvg({
      elements: structuredClone(pair.drawing.elements),
      files: pair.drawing.files,
      appState: { exportBackground: false },
      exportPadding: 0,
    }).then((svg) => {
      if (cancelled || !host.current) return;
      const elements = pair.drawing.elements;
      const [left, top] = getCommonBounds(elements as ExcalidrawElement[]);

      svg.setAttribute(
        "viewBox",
        `${frame.x - left} ${frame.y - top} ${frame.width} ${frame.height}`,
      );
      svg.setAttribute("width", "100%");
      svg.setAttribute("height", "100%");
      host.current.replaceChildren(svg);
    });
    return () => {
      cancelled = true;
    };
  }, [id, version]);
  const frame = pair.drawing.frames[id];
  return (
    <div
      ref={host}
      className="frame-preview"
      style={{ aspectRatio: `${frame.width}/${frame.height}` }}
    />
  );
}

function SiblingApp() {
  const [version, setVersion] = useState(0);
  const [view, setView] = useState<"page" | "surface">("page");
  const [chosen, setChosen] = useState("overview");
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (view === "surface") {
      active = "surface";
      modal.current?.showModal();
    } else modal.current?.close();
  }, [view]);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    callbacks.add(setVersion);
    return () => {
      callbacks.delete(setVersion);
    };
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) &&
        event.key !== "Escape"
      )
        return;
      if ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.shiftKey || event.key.toLowerCase() === "y") redo();
        else undo();
      }
      if (event.key === "Escape" && view === "surface") {
        settle();
        setView("page");
        requestAnimationFrame(() =>
          document.querySelector<HTMLElement>(`[data-frame="${chosen}"]`)?.focus(),
        );
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [view, chosen]);
  const refs = references(pair.markdown);
  const parts: { text: string; ref?: (typeof refs)[number] }[] = [];
  let end = 0;
  for (const ref of refs) {
    parts.push({ text: pair.markdown.slice(end, ref.start), ref });
    end = ref.end;
  }
  parts.push({ text: pair.markdown.slice(end) });
  const selected = pair.drawing.frames[chosen];
  return (
    <div className="sibling-app">
      <header className="workspace-header">
        <a href="/">
          Leafdown <span>drawing study / 02</span>
        </a>
        <div className="view-switch" role="group" aria-label="Document view">
          <button
            aria-pressed={view === "page"}
            onClick={() => {
              settle();
              setView("page");
            }}
          >
            ▤ Page
          </button>
          <button
            aria-pressed={view === "surface"}
            onClick={() => {
              settle();
              setView("surface");
            }}
          >
            ▦ Surface
          </button>
        </div>
        <span className="save-state">{history.dirty ? "Unsaved changes" : "Saved pair"}</span>
      </header>
      <div className="file-bar">
        <span>
          <strong>article.md</strong>
          <span className="pair-badge">+ article.drawing.json</span>
        </span>
        <div>
          <button
            onClick={() => {
              settle();
              const files = encodePair(pair);
              download("article.md", files.markdown);
              download("article.drawing.json", files.drawing);
              history.saved();
              notify();
              setNotice(
                "Downloaded both members. Native interrupted-save recovery is exercised by the Rust probe.",
              );
            }}
          >
            Save pair
          </button>
          <label className="open-pair">
            Open pair
            <input
              aria-label="Open Markdown and drawing pair"
              type="file"
              multiple
              accept=".md,.json"
              onChange={async (event) => {
                try {
                  const files = [...(event.target.files ?? [])];
                  const markdown = files.find((file) => file.name === "article.md");
                  const drawing = files.find((file) => file.name === "article.drawing.json");
                  if (!markdown || !drawing)
                    throw new Error("Choose article.md and article.drawing.json together.");
                  const next = decodePair(await markdown.text(), await drawing.text());
                  history = new PairHistory(next);
                  pair = next;
                  sync();
                  notify();
                  setNotice("Reopened both files.");
                } catch (error) {
                  setNotice(String(error));
                }
              }}
            />
          </label>
        </div>
      </div>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {
        <main className="prose-page">
          <div className="eyebrow">A DOCUMENT WITH ROOM TO THINK</div>
          {parts.map((part, index) => (
            <section key={index}>
              <div className="prose-copy">
                {part.text
                  .trim()
                  .split("\n\n")
                  .map((paragraph, number) =>
                    paragraph.startsWith("# ") ? (
                      <h1 key={number}>{paragraph.slice(2)}</h1>
                    ) : (
                      <p key={number}>{paragraph}</p>
                    ),
                  )}
              </div>
              {part.ref && (
                <figure>
                  <figcaption>
                    <span>{part.ref.label}</span>
                    <button
                      onClick={() => {
                        setChosen(part.ref!.id);
                        settle();
                        setView("surface");
                      }}
                    >
                      Locate on surface ↗
                    </button>
                  </figcaption>
                  {pair.drawing.frames[part.ref.id] ? (
                    <div
                      tabIndex={0}
                      role="button"
                      aria-label={`Open frame ${part.ref.id}`}
                      data-frame={part.ref.id}
                      onClick={() => setChosen(part.ref!.id)}
                      onDoubleClick={() => {
                        setChosen(part.ref!.id);
                        setView("surface");
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          setChosen(part.ref!.id);
                          setView("surface");
                        }
                      }}
                    >
                      <Preview id={part.ref.id} version={version} />
                    </div>
                  ) : (
                    <p role="alert">Missing frame — source retained</p>
                  )}
                  <div className="frame-footer">
                    Draw here · edits appear in every overlapping frame
                  </div>
                </figure>
              )}
            </section>
          ))}
          <details>
            <summary>Inspect clean Markdown</summary>
            <textarea
              aria-label="Markdown source"
              value={pair.markdown}
              onChange={(event) => replace({ ...pair, markdown: event.target.value })}
            />
          </details>
        </main>
      }
      <dialog
        ref={modal}
        className="surface-modal"
        onCancel={() => {
          settle();
          setView("page");
        }}
        aria-label="Drawing surface"
      >
        <button
          className="close-surface"
          onClick={() => {
            settle();
            setView("page");
          }}
        >
          Close surface
        </button>
        {view === "surface" && (
          <main className="surface-layout">
            <aside>
              <div className="eyebrow">FRAMES</div>
              <h2>One shared drawing</h2>
              <p>Frames are windows into this surface. They never own the strokes.</p>
              {Object.keys(pair.drawing.frames).map((id, index) => (
                <button
                  className="frame-row"
                  aria-pressed={chosen === id}
                  key={id}
                  onClick={() => setChosen(id)}
                >
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  {id}
                </button>
              ))}
              {selected && (
                <fieldset>
                  <legend>Frame geometry</legend>
                  {(["x", "y", "width", "height"] as const).map((key) => (
                    <label key={key}>
                      {key}
                      <input
                        type="number"
                        aria-label={`Frame ${key}`}
                        value={selected[key]}
                        onChange={(event) => {
                          const value = Number(event.target.value);
                          if (
                            !Number.isFinite(value) ||
                            (["width", "height"].includes(key) && value <= 0)
                          )
                            return;
                          const drawing = structuredClone(pair.drawing);
                          drawing.frames[chosen][key] = value;
                          replace({ ...pair, drawing });
                        }}
                      />
                    </label>
                  ))}
                </fieldset>
              )}
              <button
                onClick={() => {
                  const id = crypto.randomUUID();
                  const drawing = structuredClone(pair.drawing);
                  drawing.frames[id] = {
                    x: 160,
                    y: 100,
                    width: 360,
                    height: 220,
                    zoom: 1,
                    z: Object.keys(drawing.frames).length,
                  };
                  replace({
                    markdown: pair.markdown,
                    drawing,
                  });
                  setChosen(id);
                }}
              >
                + Create surface frame
              </button>
              <button
                onClick={() => {
                  if (!refs.some((ref) => ref.id === chosen))
                    replace({
                      ...pair,
                      markdown: pair.markdown + "\n" + reference(chosen, chosen) + "\n",
                    });
                }}
              >
                Insert into document
              </button>
              <label>
                Frame preset
                <select
                  aria-label="Frame preset"
                  onChange={(event) => {
                    const ratio = Number(event.target.value);
                    const drawing = structuredClone(pair.drawing);
                    drawing.frames[chosen].height = drawing.frames[chosen].width / ratio;
                    replace({ ...pair, drawing });
                  }}
                >
                  <option value="1">1:1</option>
                  <option value="1.333333">4:3</option>
                  <option value="1.777778">16:9</option>
                  <option value="2">2:1</option>
                </select>
              </label>
            </aside>
            <div className="surface-stage">
              <div className="surface-heading">
                <span>Draw freely. Frame a thought.</span>
                <small>Scroll to pan · Escape returns to the page</small>
              </div>
              <DrawingViewport
                id="surface"
                frame={
                  selected
                    ? {
                        ...selected,
                        x: selected.x - 80,
                        y: selected.y - 80,
                        width: selected.width + 160,
                        height: selected.height + 160,
                      }
                    : { x: -150, y: -100, width: 1100, height: 680, zoom: 1, z: 0 }
                }
                version={0}
              />
            </div>
          </main>
        )}
        {view === "surface" && <ToolShelf />}
      </dialog>
      <div className="prototype-note">
        Sibling storage prototype · Excalidraw candidate · AFFiNE-inspired interaction study
      </div>
    </div>
  );
}

const siblingProbe = {
  get pair() {
    return pair;
  },
  get revision() {
    return revision;
  },
  get active() {
    return active;
  },
  get editorCount() {
    return editors.size;
  },
  get viewports() {
    return Object.fromEntries(
      [...editors].map(([id, api]) => [
        id,
        {
          zoom: api.getAppState().zoom.value,
          x: api.getAppState().scrollX,
          y: api.getAppState().scrollY,
          ids: api.getSceneElements().map((element) => element.id),
        },
      ]),
    );
  },
  replace,
  undo,
  redo,
  changeTool,
  encode: () => encodePair(pair),
};
declare global {
  interface Window {
    siblingProbe: typeof siblingProbe;
  }
}
window.siblingProbe = siblingProbe;
const root = document.getElementById("root");
if (root) createRoot(root).render(<SiblingApp />);
