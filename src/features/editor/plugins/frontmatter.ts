import { parserCtx, serializerCtx } from "@milkdown/kit/core";
import { closeHistory, redo, undo } from "@milkdown/kit/prose/history";
import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, Selection, TextSelection } from "@milkdown/kit/prose/state";
import {
  Decoration,
  DecorationSet,
  type EditorView,
  type NodeView,
} from "@milkdown/kit/prose/view";
import type { MarkdownNode, NodeSchema } from "@milkdown/kit/transformer";
import { $nodeSchema, $prose, $remark, $view } from "@milkdown/kit/utils";
import { createElement, type KeyboardEvent } from "react";
import { createRoot, type Root } from "react-dom/client";
import remarkFrontmatter from "remark-frontmatter";

import { localizer, t } from "@/lib/i18n";

import {
  FrontmatterProperties,
  type CommitFrontmatterProperty,
} from "../components/frontmatter-properties";
import {
  DEFAULT_TRAILING_BLANK_LINES,
  readParsedTrailingBlankLines,
  readTrailingBlankLines,
  TRAILING_BLANK_LINES_ATTRIBUTE_NAME,
} from "../utils/documentEndMarkdown";
import {
  applyFrontmatterEdits,
  type FrontmatterEdit,
  type FrontmatterFormat,
  readFrontmatterFields,
  validateFrontmatter,
} from "../utils/frontmatterFields";

export { type FrontmatterFormat, validateFrontmatter } from "../utils/frontmatterFields";

export const FRONTMATTER_NODE_NAME = "frontmatter";
const FIELD_EDIT_META = "leafdown.frontmatter.fieldEdit";
const propertiesCaretKey = new PluginKey<boolean>("leafdownFrontmatterPropertiesCaret");
let nextPropertiesId = 0;

const readPresentation = (node: ProseMirrorNode) => {
  const format = node.attrs.format as FrontmatterFormat;
  const body = node.textContent;
  const { error } = validateFrontmatter(format, body);
  return { error, fields: error ? null : readFrontmatterFields(format, body) };
};

const sourceIsSelected = (node: ProseMirrorNode, selection: Selection) =>
  selection instanceof TextSelection &&
  (selection.$anchor.parent === node || selection.$head.parent === node);

const selectionAfterFrontmatter = (doc: ProseMirrorNode, node: ProseMirrorNode) =>
  Selection.findFrom(doc.resolve(node.nodeSize), 1, true);

export const readInitialFrontmatterSelection = (doc: ProseMirrorNode | undefined) => {
  const first = doc?.firstChild;
  if (!doc || first?.type.name !== FRONTMATTER_NODE_NAME || !readPresentation(first).fields)
    return undefined;
  return selectionAfterFrontmatter(doc, first) ?? undefined;
};

const hasSourceSelection = (decorations: readonly Decoration[]) =>
  decorations.some(
    ({ spec }) => (spec as { frontmatterSourceSelection?: boolean }).frontmatterSourceSelection,
  );

// The blank lines a file ends with belong to no block, since none follows them to give them a
// separator, so the document carries their count itself.
export const leafdownDocumentSchema = $nodeSchema("doc", () => ({
  content: "block+ | frontmatter block*",
  attrs: {
    [TRAILING_BLANK_LINES_ATTRIBUTE_NAME]: {
      default: DEFAULT_TRAILING_BLANK_LINES,
      validate: "number",
    },
  },
  parseMarkdown: {
    match: (node) => node.type === "root",
    runner: (state, node, type) =>
      state.injectRoot(node, type, {
        [TRAILING_BLANK_LINES_ATTRIBUTE_NAME]: readParsedTrailingBlankLines(node),
      }),
  },
  toMarkdown: {
    match: (node) => node.type.name === "doc",
    runner: (state, node) => {
      state.openNode("root", undefined, {
        [TRAILING_BLANK_LINES_ATTRIBUTE_NAME]: readTrailingBlankLines(node.attrs),
      });
      state.next(node.content);
    },
  },
}));

const DELIMITERS: Record<FrontmatterFormat, string> = {
  yaml: "---",
  toml: "+++",
  json: ";;;",
};

interface FrontmatterMarkdownNode extends MarkdownNode {
  type: FrontmatterFormat;
  value: string;
  source?: string;
  body?: string;
}

const readBody = (source: string, delimiter: string) => {
  const openingEnd = source.indexOf("\n");
  const closingStart = source.lastIndexOf("\n");
  if (openingEnd < 0 || closingStart < openingEnd) return null;
  if (
    source.slice(0, openingEnd).trimEnd() !== delimiter ||
    source.slice(closingStart + 1).trimEnd() !== delimiter
  )
    return null;
  return source.slice(openingEnd + 1, closingStart - Number(source[closingStart - 1] === "\r"));
};

export const createLeafdownFrontmatterRemarkPlugin = () =>
  $remark(
    "leafdownFrontmatter",
    () =>
      function () {
        remarkFrontmatter.call(this, [
          { type: "yaml", marker: "-" },
          { type: "toml", marker: "+" },
          { type: "json", marker: ";" },
        ]);
        // Source-backed serialization writes the whole block; the package's stringifier extension
        // would also escape ordinary non-leading delimiter-like text.
        this.data().toMarkdownExtensions?.pop();

        return (tree, file) => {
          const root = tree as MarkdownNode;
          const first = root.children?.[0] as FrontmatterMarkdownNode | undefined;
          if (!first || !Object.hasOwn(DELIMITERS, first.type)) return;
          const from = first.position?.start.offset;
          const to = first.position?.end.offset;
          if (from !== 0 || to === undefined) return;

          const source = String(file).slice(from, to);
          const body = readBody(source, DELIMITERS[first.type]);
          if (body === null) return;
          first.source = source;
          first.body = body;
          first.value = body;
        };
      },
  );

export const leafdownFrontmatterSchema = $nodeSchema(
  FRONTMATTER_NODE_NAME,
  () =>
    ({
      group: "frontmatter",
      content: "text*",
      marks: "",
      code: true,
      defining: true,
      attrs: {
        format: { default: "yaml", validate: "string" },
        source: { default: "", validate: "string" },
        body: { default: "", validate: "string" },
      },
      parseDOM: [
        {
          tag: "section[data-leafdown-frontmatter]",
          getAttrs: (element) => ({
            format: element.getAttribute("data-format") ?? "yaml",
            source: element.getAttribute("data-source") ?? "",
            body: element.getAttribute("data-body") ?? "",
          }),
        },
      ],
      toDOM: (node) => [
        "section",
        {
          "data-leafdown-frontmatter": "",
          "data-format": node.attrs.format,
          "data-source": node.attrs.source,
          "data-body": node.attrs.body,
        },
        ["pre", ["code", 0]],
      ],
      parseMarkdown: {
        match: (node) => Object.hasOwn(DELIMITERS, node.type),
        runner: (state, node, type) => {
          const frontmatter = node as FrontmatterMarkdownNode;
          if (!frontmatter.source) return;
          state.openNode(type, {
            format: frontmatter.type,
            source: frontmatter.source,
            body: frontmatter.body,
          });
          if (frontmatter.body) state.addText(frontmatter.body);
          state.closeNode();
        },
      },
      toMarkdown: {
        match: (node) => node.type.name === FRONTMATTER_NODE_NAME,
        runner: (state, node) => {
          const format = node.attrs.format as FrontmatterFormat;
          state.addNode("leafdownFrontmatter", undefined, node.textContent, {
            format,
            source: node.attrs.source,
            body: node.attrs.body,
          });
        },
      },
    }) satisfies NodeSchema,
);

export const serializeFrontmatter = (node: {
  value?: string;
  format?: FrontmatterFormat;
  source?: string;
  body?: string;
}) => {
  if (node.source && node.value === node.body) return node.source;
  if (node.source) {
    const openingEnd = node.source.indexOf("\n");
    const closingStart = node.source.lastIndexOf("\n");
    if (openingEnd >= 0 && closingStart > openingEnd) {
      const separatorStart = closingStart - Number(node.source[closingStart - 1] === "\r");
      return node.value
        ? `${node.source.slice(0, openingEnd + 1)}${node.value}${node.source.slice(separatorStart)}`
        : `${node.source.slice(0, openingEnd + 1)}${node.source.slice(closingStart + 1)}`;
    }
  }
  const delimiter = DELIMITERS[node.format ?? "yaml"];
  return node.value ? `${delimiter}\n${node.value}\n${delimiter}` : `${delimiter}\n${delimiter}`;
};

export const createLeafdownFrontmatterViewPlugin = () =>
  $view(
    leafdownFrontmatterSchema.node,
    () => (node, view, getPos, decorations) =>
      new FrontmatterNodeView(node, view, getPos, decorations),
  );

export const createLeafdownFrontmatterInputPlugin = () =>
  $prose(
    (ctx) =>
      new Plugin({
        key: propertiesCaretKey,
        state: {
          // A document without a following text block keeps its source caret until the editor takes focus.
          init: (_, state) => {
            const first = state.doc.firstChild;
            return (
              first?.type.name === FRONTMATTER_NODE_NAME && sourceIsSelected(first, state.selection)
            );
          },
          apply: (transaction, held) => {
            const next: unknown = transaction.getMeta(propertiesCaretKey);
            if (typeof next === "boolean") return next;
            return (
              held &&
              !transaction.selectionSet &&
              (!transaction.docChanged || transaction.getMeta(FIELD_EDIT_META) === true)
            );
          },
        },
        props: {
          handleDOMEvents: {
            focus: (view, event) => {
              if (event.target === view.dom && propertiesCaretKey.getState(view.state)) {
                view.dispatch(view.state.tr.setMeta(propertiesCaretKey, false));
              }
              return false;
            },
          },
          decorations: (state) => {
            const first = state.doc.firstChild;
            const { selection } = state;
            if (
              first?.type.name !== FRONTMATTER_NODE_NAME ||
              propertiesCaretKey.getState(state) ||
              !sourceIsSelected(first, selection)
            )
              return null;
            return DecorationSet.create(state.doc, [
              Decoration.node(0, first.nodeSize, {}, { frontmatterSourceSelection: true }),
            ]);
          },
        },
        appendTransaction: (transactions, _oldState, state) => {
          if (transactions.some((transaction) => transaction.getMeta(FIELD_EDIT_META))) {
            return closeHistory(state.tr);
          }
          if (!transactions.some((transaction) => transaction.docChanged)) return null;
          const first = state.doc.firstChild;
          if (!first || first.type.name === FRONTMATTER_NODE_NAME) return null;

          const format: FrontmatterFormat | null =
            (first.type.name === "hr" && first.attrs.marker === "---") ||
            (first.type.name === "paragraph" && first.textContent === "---")
              ? "yaml"
              : first.type.name === "paragraph" && first.textContent === "+++"
                ? "toml"
                : first.type.name === "paragraph" && first.textContent === ";;;"
                  ? "json"
                  : null;
          if (!format) return null;

          const delimiter = DELIMITERS[format];
          let closingStart = -1;
          let closingEnd = -1;
          state.doc.forEach((node, offset, index) => {
            if (
              index > 0 &&
              closingEnd < 0 &&
              ((format === "yaml" && node.type.name === "hr" && node.attrs.marker === "---") ||
                (node.type.name === "paragraph" && node.textContent === delimiter))
            ) {
              closingStart = offset;
              closingEnd = offset + node.nodeSize;
            }
          });
          if (closingEnd < 0) return null;

          const bodyContent = state.doc.content.cut(first.nodeSize, closingStart);
          const body = bodyContent.size
            ? ctx
                .get(serializerCtx)(state.schema.topNodeType.create(null, bodyContent))
                .replace(/\n$/u, "")
            : "";
          const parsed = ctx.get(parserCtx)(
            body ? `${delimiter}\n${body}\n${delimiter}` : `${delimiter}\n${delimiter}`,
          );
          if (
            !parsed ||
            typeof parsed === "string" ||
            parsed.firstChild?.type.name !== FRONTMATTER_NODE_NAME
          ) {
            return null;
          }
          return state.tr.replaceWith(0, closingEnd, parsed.firstChild);
        },
      }),
  );

class FrontmatterNodeView implements NodeView {
  readonly dom = document.createElement("section");
  readonly contentDOM = document.createElement("code");
  private readonly opening = document.createElement("div");
  private readonly closing = document.createElement("div");
  private readonly body = document.createElement("pre");
  private readonly status = document.createElement("div");
  private readonly toolbar = document.createElement("div");
  private readonly formatLabel = document.createElement("span");
  private readonly disclosure = document.createElement("button");
  private readonly disclosureMarker = document.createElement("span");
  private readonly disclosureLabel = document.createElement("span");
  private readonly toggle = document.createElement("button");
  private readonly panel = document.createElement("div");
  private readonly localeChange = localizer.onDidChange(() => this.renderPresentation());
  private root: Root | null = null;
  private showingProperties: boolean;
  private expanded = true;
  private fields: ReturnType<typeof readFrontmatterFields> = null;

  constructor(
    private node: ProseMirrorNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    decorations: readonly Decoration[],
  ) {
    this.showingProperties = !hasSourceSelection(decorations);
    this.dom.className = "leafdown-frontmatter";
    this.dom.dataset.leafdownFrontmatter = "";
    this.opening.className = "leafdown-frontmatter-delimiter";
    this.closing.className = "leafdown-frontmatter-delimiter";
    this.opening.contentEditable = "false";
    this.closing.contentEditable = "false";
    this.status.className = "leafdown-frontmatter-status";
    this.status.contentEditable = "false";
    this.toolbar.className = "leafdown-frontmatter-toolbar";
    this.toolbar.contentEditable = "false";
    this.panel.id = `leafdown-properties-${++nextPropertiesId}`;
    this.disclosure.type = "button";
    this.disclosure.className = "leafdown-frontmatter-disclosure";
    this.disclosureMarker.className = "leafdown-frontmatter-chevron";
    this.disclosureMarker.setAttribute("aria-hidden", "true");
    this.disclosure.append(this.disclosureMarker, this.disclosureLabel);
    this.disclosure.setAttribute("aria-controls", this.panel.id);
    this.disclosure.addEventListener("click", this.toggleExpanded);
    this.toggle.type = "button";
    this.toggle.className = "leafdown-frontmatter-subtle";
    this.toggle.addEventListener("click", this.togglePresentation);
    this.toolbar.append(this.disclosure, this.formatLabel, this.toggle);
    this.panel.contentEditable = "false";
    this.body.append(this.contentDOM);
    this.dom.append(this.toolbar, this.opening, this.body, this.closing, this.status, this.panel);
    this.render();
  }

  update(node: ProseMirrorNode, decorations: readonly Decoration[]) {
    if (node.type !== this.node.type) return false;
    const changed = node !== this.node;
    this.node = node;
    const enteredSource = this.showingProperties && hasSourceSelection(decorations);
    if (enteredSource) this.showingProperties = false;
    if (changed) this.render();
    else if (enteredSource) this.renderPresentation();
    return true;
  }

  stopEvent(event: Event) {
    return (
      event.target instanceof Node &&
      (this.toolbar.contains(event.target) || this.panel.contains(event.target))
    );
  }

  ignoreMutation(mutation: MutationRecord | { target: Node; type: "selection" }) {
    return !this.contentDOM.contains(mutation.target);
  }

  destroy() {
    this.localeChange.dispose();
    this.disclosure.removeEventListener("click", this.toggleExpanded);
    this.toggle.removeEventListener("click", this.togglePresentation);
    const root = this.root;
    if (root) queueMicrotask(() => root.unmount());
  }

  private toggleExpanded = () => {
    this.expanded = !this.expanded;
    this.renderDisclosure();
  };

  private renderDisclosure() {
    this.disclosure.setAttribute("aria-expanded", String(this.expanded));
    this.panel.hidden = !this.showingProperties || !this.fields || !this.expanded;
  }

  private togglePresentation = () => {
    const pos = this.getPos();
    if (pos === undefined || !this.fields) return;
    const { state } = this.view;
    if (this.showingProperties) {
      this.showingProperties = false;
      this.renderPresentation();
      this.view.dispatch(
        state.tr
          .setSelection(TextSelection.create(state.doc, pos + 1))
          .setMeta(propertiesCaretKey, false),
      );
      this.view.focus();
    } else {
      if (sourceIsSelected(this.node, state.selection)) {
        const next = selectionAfterFrontmatter(state.doc, this.node);
        this.view.dispatch(
          next ? state.tr.setSelection(next) : state.tr.setMeta(propertiesCaretKey, true),
        );
      }
      this.showingProperties = true;
      this.expanded = true;
      this.renderPresentation();
      this.disclosure.focus();
    }
  };

  private renderPresentation() {
    const fields = this.fields;
    this.toolbar.hidden = !fields;
    const properties = this.showingProperties && !!fields;
    this.disclosure.hidden = !properties;
    this.disclosureLabel.textContent = t("editor.frontmatter.properties");
    this.formatLabel.hidden = properties;
    this.formatLabel.textContent = String(this.node.attrs.format).toUpperCase();
    this.toggle.textContent = t(
      properties ? "editor.frontmatter.editSource" : "editor.frontmatter.showProperties",
    );
    this.renderDisclosure();
    this.opening.hidden = properties;
    this.body.hidden = properties;
    this.closing.hidden = properties;
    this.dom.dataset.presentation = properties ? "properties" : "source";
    if (!properties || !fields) {
      this.root?.render(null);
      return;
    }
    this.root ??= createRoot(this.panel);
    this.root.render(
      createElement(FrontmatterProperties, {
        fields: fields.fields,
        commit: this.commit,
        onHistory: this.forwardHistory,
      }),
    );
  }

  private forwardHistory = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      !(event.ctrlKey || event.metaKey) ||
      event.altKey ||
      !/^[zy]$/iu.test(event.key)
    )
      return;
    const action = event.key.toLowerCase() === "z" && !event.shiftKey ? undo : redo;
    const holdCaret = propertiesCaretKey.getState(this.view.state);
    action(
      this.view.state,
      (transaction) => {
        this.view.dispatch(holdCaret ? transaction.setMeta(propertiesCaretKey, true) : transaction);
      },
      this.view,
    );
    event.preventDefault();
  };

  private commit: CommitFrontmatterProperty = (edit) => {
    const pos = this.getPos();
    const format = this.node.attrs.format as FrontmatterFormat;
    if (
      !this.fields ||
      !this.showingProperties ||
      pos === undefined ||
      !this.view.editable ||
      this.view.state.doc.nodeAt(pos) !== this.node
    )
      return false;
    const edits: FrontmatterEdit[] | null = edit(this.fields);
    if (!edits) return false;
    if (!edits.length) return true;
    const body = this.node.textContent;
    const next = applyFrontmatterEdits(body, edits);
    if (next === body) return true;
    if (validateFrontmatter(format, next).error) return false;
    const transaction = closeHistory(this.view.state.tr).setMeta(FIELD_EDIT_META, true);
    for (const {
      span: [from, to],
      text,
    } of edits.toSorted((a, b) => b.span[0] - a.span[0])) {
      transaction.replaceWith(
        pos + 1 + from,
        pos + 1 + to,
        text ? this.view.state.schema.text(text) : [],
      );
    }
    this.view.dispatch(transaction);
    return true;
  };

  private render() {
    const format = this.node.attrs.format as FrontmatterFormat;
    const delimiter = DELIMITERS[format];
    const { error, fields } = readPresentation(this.node);
    this.fields = this.view.editable ? fields : null;
    this.dom.dataset.format = format;
    this.dom.dataset.validation = error ? "invalid" : "valid";
    this.opening.textContent = delimiter;
    this.closing.textContent = delimiter;
    this.status.textContent = error ?? "";
    this.status.hidden = !error;
    if (error) this.dom.setAttribute("aria-description", error);
    else this.dom.removeAttribute("aria-description");
    this.renderPresentation();
  }
}
