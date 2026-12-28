import type { remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import type { MarkdownNode, MarkSchema, NodeSchema } from "@milkdown/kit/transformer";
import { decodeNamedCharacterReference } from "decode-named-character-reference";
import { decodeNumericCharacterReference } from "micromark-util-decode-numeric-character-reference";

import {
  findTitleSource,
  TITLE_MARKER_ATTRIBUTE_NAME,
  TITLE_MARKER_PAIRS,
  readTitleMarker,
} from "./markdownTitle";

type RemarkStringifyHandlers = NonNullable<
  ReturnType<typeof remarkStringifyOptionsCtx._typeInfo>["handlers"]
>;

export const CHARACTER_REFERENCE_MARKDOWN_TYPE = "leafdownCharacterReference";
export const CHARACTER_REFERENCE_MARK_NAME = "leafdownCharacterReference";
// A link and an image both carry the destination the author wrote where it differs from the one
// the parser decoded, so the mark and the node name it the same way.
export const AUTHORED_URL_ATTRIBUTE_NAME = "authoredUrl";
export const AUTHORED_TITLE_ATTRIBUTE_NAME = "authoredTitle";
// An image description holds inline content, and the parser keeps only the text it spells, so the
// node carries the source the description was written with wherever that source says more.
export const AUTHORED_DESCRIPTION_ATTRIBUTE_NAME = "authoredDescription";
export const IMAGE_DESTINATION_MARKER_ATTRIBUTE_NAME = "imageDestinationMarker";

export const CHARACTER_REFERENCE_SOURCE_ATTRIBUTE_NAME = "source";
// Every reference closes on this character, named, decimal, and hexadecimal alike, so one
// character answers for all three forms.
export const CHARACTER_REFERENCE_TERMINATOR = ";";
const SOURCE_DOM_ATTRIBUTE_NAME = "data-character-reference";

// micromark bounds a reference at 31 alphanumeric characters, 7 decimal digits, or 6 hexadecimal
// digits, and asks the same table for a name, so these agree with the parser that reads the file
// back rather than with a second reading of the grammar.
const NAMED_REFERENCE_PATTERN = /^&([A-Za-z0-9]{1,31});/u;
const DECIMAL_REFERENCE_PATTERN = /^&#(\d{1,7});/u;
const HEXADECIMAL_REFERENCE_PATTERN = /^&#[Xx]([\dA-Fa-f]{1,6});/u;
// The longest reference is `&CounterClockwiseContourIntegral;`.
const REFERENCE_LENGTH_MAX = 33;
// A backslash escapes ASCII punctuation and nothing else, so a backslash before ordinary text is
// itself the character.
const ESCAPABLE_PATTERN = /[!-/:-@[-`{-~]/u;
// A text node spanning lines inside a quote, a list item, or a footnote definition is cut from a
// slice that still holds the markers and indentation each later line stands behind, which the
// value never holds. A parse strips a continuation line's leading whitespace and reads a `>` there
// as a quote, so neither can open the value's line and the whole run is skipped.
const CONTINUATION_PREFIX_PATTERN = /(?:[\t ]*>)*[\t ]*/uy;
// The same run ends its slice at the whitespace before a soft line break, which the parse drops
// from the value, so the value's line ending stands where the source still holds that whitespace.
const LINE_END_WHITESPACE_PATTERN = /[\t ]+(?=[\n\r])/uy;
// Marks serialize in `spec.priority` order, 50 unless declared and 100 for inline code, and the
// mark written last stands innermost. The runner below writes the text node itself, which stops
// every mark ordered after it from opening at all, so a reference is ordered past all of them
// rather than only past the ones it nests inside.
const CHARACTER_REFERENCE_MARK_PRIORITY = 125;

interface DecodedReference {
  decoded: string;
  source: string;
}

export const readCharacterReference = (source: string, index: number): DecodedReference | null => {
  const tail = source.slice(index, index + REFERENCE_LENGTH_MAX);
  const named = NAMED_REFERENCE_PATTERN.exec(tail);

  if (named) {
    const decoded = decodeNamedCharacterReference(named[1]);

    if (decoded !== false) {
      return { decoded, source: named[0] };
    }
  }

  const decimal = DECIMAL_REFERENCE_PATTERN.exec(tail);

  if (decimal) {
    return { decoded: decodeNumericCharacterReference(decimal[1], 10), source: decimal[0] };
  }

  const hexadecimal = HEXADECIMAL_REFERENCE_PATTERN.exec(tail);

  return hexadecimal
    ? { decoded: decodeNumericCharacterReference(hexadecimal[1], 16), source: hexadecimal[0] }
    : null;
};

// The text the whole string spells as one reference, or null where it spells anything else. A
// reference with a tail, a truncated one, and a name the table does not hold all read as null.
export const decodeWholeCharacterReference = (source: string) => {
  const reference = readCharacterReference(source, 0);

  return reference !== null && reference.source === source ? reference.decoded : null;
};

// The reference the text before a terminator completes, or null where those characters spell none.
// A reference body holds no ampersand, so the last one is the only opening the terminator can
// close, and nothing further back than the longest reference reaches it.
export const readCompletedCharacterReference = (textBefore: string) => {
  const reach = textBefore.slice(-(REFERENCE_LENGTH_MAX - CHARACTER_REFERENCE_TERMINATOR.length));
  const openingIndex = reach.lastIndexOf("&");

  if (openingIndex < 0) {
    return null;
  }

  const source = `${reach.slice(openingIndex)}${CHARACTER_REFERENCE_TERMINATOR}`;
  const decoded = decodeWholeCharacterReference(source);

  return decoded === null ? null : ({ decoded, source } satisfies DecodedReference);
};

// The mark carries one reference, and ProseMirror merges neighbouring text nodes carrying an equal
// mark set, so references the file writes back to back arrive as one node holding the character
// they name repeated. The stored source describes such a node exactly when its text is whole
// repetitions of what the source decodes to, and the node is written as that many copies of it.
// Only an equal mark merges, so a run reached this way is always the same reference throughout.
export const readCharacterReferenceRun = (source: string, text: string) => {
  const decoded = decodeWholeCharacterReference(source);

  if (decoded === null || decoded.length === 0 || text.length % decoded.length !== 0) {
    return null;
  }

  const count = text.length / decoded.length;

  return count > 0 && decoded.repeat(count) === text ? { count, decoded } : null;
};

// The source an inline node is written with, which is its stored source once per reference the
// node holds. An edit inside the marked range leaves that source describing text the node no
// longer holds, and the node is ordinary text from then on.
export const getPreservedCharacterReferenceSource = (node: ProseMirrorNode) => {
  const source = node.marks.find((mark) => mark.type.name === CHARACTER_REFERENCE_MARK_NAME)?.attrs[
    CHARACTER_REFERENCE_SOURCE_ATTRIBUTE_NAME
  ];

  if (typeof source !== "string") {
    return null;
  }

  const run = readCharacterReferenceRun(source, node.text ?? "");

  return run && source.repeat(run.count);
};

export const hasCharacterReferenceMark = (node: ProseMirrorNode) =>
  node.marks.some((mark) => mark.type.name === CHARACTER_REFERENCE_MARK_NAME);

export interface ReferenceSpan {
  end: number;
  source: string;
  sourceEnd: number;
  sourceStart: number;
  start: number;
}

interface SourceWalk {
  // Where in the source each value offset begins. An offset inside the text one reference names
  // has no source of its own and is absent.
  boundaries: Map<number, number>;
  spans: ReferenceSpan[];
}

// Walks the authored source against the value the parser produced from it. The two run together
// except where the source spends more characters than the value keeps, which is an escape, a
// character reference, or whitespace a line ending drops; anything else means the value was not built from this slice, and the caller
// falls back to holding no reference at all rather than to a guess.
const walkValueSource = (source: string, value: string): SourceWalk | null => {
  const boundaries = new Map<number, number>();
  const spans: ReferenceSpan[] = [];
  let sourceIndex = 0;
  let valueIndex = 0;

  while (sourceIndex < source.length || valueIndex < value.length) {
    const character = source[sourceIndex];

    boundaries.set(valueIndex, sourceIndex);

    if (character === "&") {
      const reference = readCharacterReference(source, sourceIndex);

      if (reference && value.startsWith(reference.decoded, valueIndex)) {
        spans.push({
          start: valueIndex,
          end: valueIndex + reference.decoded.length,
          source: reference.source,
          sourceStart: sourceIndex,
          sourceEnd: sourceIndex + reference.source.length,
        });
        sourceIndex += reference.source.length;
        valueIndex += reference.decoded.length;
        continue;
      }
    }

    if (character === "\\" && ESCAPABLE_PATTERN.test(source[sourceIndex + 1] ?? "")) {
      if (value[valueIndex] !== source[sourceIndex + 1]) {
        return null;
      }

      sourceIndex += 2;
      valueIndex += 1;
      continue;
    }

    if (character === " " || character === "\t") {
      LINE_END_WHITESPACE_PATTERN.lastIndex = sourceIndex;

      const lineEndWhitespace = LINE_END_WHITESPACE_PATTERN.exec(source)?.[0];

      if (
        lineEndWhitespace !== undefined &&
        value[valueIndex] === source[sourceIndex + lineEndWhitespace.length]
      ) {
        sourceIndex += lineEndWhitespace.length;
        continue;
      }
    }

    if (character === undefined || character !== value[valueIndex]) {
      return null;
    }

    sourceIndex += 1;
    valueIndex += 1;

    if (character === "\n" || (character === "\r" && source[sourceIndex] !== "\n")) {
      CONTINUATION_PREFIX_PATTERN.lastIndex = sourceIndex;
      sourceIndex += CONTINUATION_PREFIX_PATTERN.exec(source)?.[0].length ?? 0;
    }
  }

  boundaries.set(valueIndex, sourceIndex);

  return { boundaries, spans };
};

export const findCharacterReferences = (source: string, value: string): ReferenceSpan[] | null =>
  walkValueSource(source, value)?.spans ?? null;

const DESTINATION_WHITESPACE_PATTERN = /[\t\n\f\r ]/u;

// The label of a complete link or image is bracket-balanced, so its own brackets and a nested
// image cannot end it early. Only the tail that follows an inline `](` holds a destination; a
// reference form carries none and is left to the issue that owns it.
const findDestinationSource = (raw: string): string | null => {
  const open = raw.startsWith("!") ? 1 : 0;

  if (raw[open] !== "[") {
    return null;
  }

  let depth = 0;
  let index = open;

  for (; index < raw.length; index += 1) {
    const character = raw[index];

    if (character === "\\") {
      index += 1;
    } else if (character === "[") {
      depth += 1;
    } else if (character === "]") {
      depth -= 1;

      if (depth === 0) {
        break;
      }
    }
  }

  if (raw[index] !== "]" || raw[index + 1] !== "(") {
    return null;
  }

  let start = index + 2;

  while (start < raw.length && DESTINATION_WHITESPACE_PATTERN.test(raw[start] ?? "")) {
    start += 1;
  }

  if (raw[start] === "<") {
    const close = raw.indexOf(">", start + 1);

    return close < 0 ? null : raw.slice(start + 1, close);
  }

  let depthInDestination = 0;
  let end = start;

  while (end < raw.length) {
    const character = raw[end];

    if (character === "\\") {
      end += 1;
    } else if (character === "(") {
      depthInDestination += 1;
    } else if (character === ")") {
      if (depthInDestination === 0) {
        break;
      }

      depthInDestination -= 1;
    } else if (DESTINATION_WHITESPACE_PATTERN.test(character ?? "")) {
      break;
    }

    end += 1;
  }

  return raw.slice(start, end);
};

export const findImageDestinationMarker = (raw: string) => {
  const destination = findDescriptionSource(raw)?.tail.match(/^\(\s*(<)?/u);

  return destination?.[1] === "<" ? "<" : "";
};

export const removeImageDestinationTrailingSpace = (raw: string) => {
  const source = findDescriptionSource(raw);
  const destination = source?.tail.match(/^(\(\s*<[^>\r\n]*) >([\s\S]*)$/u);

  return source && destination
    ? `![${source.description}]${destination[1]}>${destination[2]}`
    : raw;
};

export const resolveMarkdownEscapes = (value: string) => {
  let resolved = "";

  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === "\\" && ESCAPABLE_PATTERN.test(value[index + 1] ?? "")) {
      index += 1;
    }

    resolved += value[index];
  }

  return resolved;
};

export const decodeCharacterReferences = (value: string) => {
  let decoded = "";

  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === "&") {
      const reference = readCharacterReference(value, index);

      if (reference) {
        decoded += reference.decoded;
        index += reference.source.length - 1;
        continue;
      }
    }

    decoded += value[index];
  }

  return decoded;
};

// The text a run spells once its escapes and its references are read in the one pass CommonMark
// reads them in, so an escaped ampersand opens no reference.
export const decodeMarkdownText = (value: string) => {
  let decoded = "";

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];

    if (character === "\\" && ESCAPABLE_PATTERN.test(value[index + 1] ?? "")) {
      index += 1;
      decoded += value[index];
      continue;
    }

    const reference = character === "&" ? readCharacterReference(value, index) : null;

    if (reference) {
      decoded += reference.decoded;
      index += reference.source.length - 1;
      continue;
    }

    decoded += character;
  }

  return decoded;
};

// The value with a backslash before every ampersand that would open a reference, which is what
// keeps text reading back as itself through `decodeMarkdownText`.
export const escapeCharacterReferences = (value: string) => {
  let escaped = "";

  for (let index = 0; index < value.length; index += 1) {
    escaped += value[index] === "&" && readCharacterReference(value, index) ? "\\&" : value[index];
  }

  return escaped;
};

// The distinct references the value spells out. An ampersand that names nothing, never closes, or
// overruns its digit budget starts none of them and is ordinary text wherever it sits.
export const findCharacterReferenceSources = (value: string) => {
  const sources = new Set<string>();

  for (let index = 0; index < value.length; index += 1) {
    if (value[index] !== "&") {
      continue;
    }

    const reference = readCharacterReference(value, index);

    if (reference) {
      sources.add(reference.source);
    }
  }

  return sources;
};

// The authored destination with its escapes resolved and its references left standing, or null
// where the two forms already agree. Resolving the escapes keeps destination escaping owned by the
// issues that settled it, so this carries the reference difference and nothing else.
export const findAuthoredDestination = (raw: string, url: string): string | null => {
  const destination = findDestinationSource(raw);

  if (destination === null) {
    return null;
  }

  const withoutEscapes = resolveMarkdownEscapes(destination);

  return withoutEscapes !== url && decodeCharacterReferences(withoutEscapes) === url
    ? withoutEscapes
    : null;
};

export const readAuthoredUrl = (node: object) => {
  const authored = (node as { authoredUrl?: unknown }).authoredUrl;

  return typeof authored === "string" ? authored : null;
};

// The authored title with its escapes resolved and its references left standing, or null where the
// two forms already agree. The markers it sits between and the escapes they take stay owned by the
// title form, so this carries the reference difference and nothing else.
export const findAuthoredTitle = (raw: string, title: string, trailing?: string): string | null => {
  const source = findTitleSource(raw, trailing);

  if (source === null) {
    return null;
  }

  const withoutEscapes = resolveMarkdownEscapes(source);

  return withoutEscapes !== title && decodeCharacterReferences(withoutEscapes) === title
    ? withoutEscapes
    : null;
};

export const readAuthoredTitle = (node: object) => {
  const authored = (node as { authoredTitle?: unknown }).authoredTitle;

  return typeof authored === "string" ? authored : null;
};

// The title a node is written with: the authored one where its references still decode to the title
// the document holds, and the title itself once an edit leaves the two disagreeing.
export const readWrittenTitle = (node: object, title: string) => {
  const authored = readAuthoredTitle(node);

  return authored !== null && decodeCharacterReferences(authored) === title
    ? { authored: true, title: authored }
    : { authored: false, title };
};

interface DescriptionSource {
  description: string;
  tail: string;
}

// The description of an image is the run its outer brackets hold, and it is bracket-balanced, so
// its own brackets and a nested image cannot end it early. A code span holding a bracket the
// grammar does not count can end it early here, which is what the tail is returned for.
const findDescriptionSource = (raw: string): DescriptionSource | null => {
  if (!raw.startsWith("![")) {
    return null;
  }

  let depth = 0;
  let index = 1;

  for (; index < raw.length; index += 1) {
    const character = raw[index];

    if (character === "\\") {
      index += 1;
    } else if (character === "[") {
      depth += 1;
    } else if (character === "]") {
      depth -= 1;

      if (depth === 0) {
        break;
      }
    }
  }

  return raw[index] === "]"
    ? { description: raw.slice(2, index), tail: raw.slice(index + 1) }
    : null;
};

// The label a reference tail names: the one it holds for a full reference, and the description
// itself for the collapsed and shortcut forms, which spell their label once.
const findReferenceLabelSource = ({ description, tail }: DescriptionSource) => {
  if (tail === "" || tail === "[]") {
    return description;
  }

  return tail.startsWith("[") && tail.endsWith("]") ? tail.slice(1, -1) : null;
};

// A description is worth carrying only where it says more than the text the parser kept from it:
// emphasis, inline code, a nested image, a character reference, or anything else the alt text
// decodes or drops. An escape is a difference the alt text does answer for, because the file
// escapes that text wherever it needs one, so a description spelling only escapes is left as it is.
const saysMoreThanAlt = (description: string, alt: string) =>
  resolveMarkdownEscapes(description) !== alt;

// The description an inline image was written with, or null where the slice does not spell the
// image the node was built from. The destination the slice names is what confirms the description
// ended where this reading has it end.
export const findAuthoredDescription = (raw: string, alt: string, url: string) => {
  const source = findDescriptionSource(raw);
  const destination = findDestinationSource(raw);

  if (
    source === null ||
    destination === null ||
    decodeCharacterReferences(resolveMarkdownEscapes(destination)) !== url
  ) {
    return null;
  }

  return saysMoreThanAlt(source.description, alt) ? source.description : null;
};

// The description a reference image was written with. A reference names no destination, so the
// label its tail spells confirms the reading instead.
export const findAuthoredReferenceDescription = (raw: string, alt: string, label: string) => {
  const source = findDescriptionSource(raw);

  if (source === null) {
    return null;
  }

  const reference = findReferenceLabelSource(source);

  if (
    reference === null ||
    decodeCharacterReferences(resolveMarkdownEscapes(reference)) !== label
  ) {
    return null;
  }

  return saysMoreThanAlt(source.description, alt) ? source.description : null;
};

export const readAuthoredDescription = (node: object) => {
  const authored = (node as { authoredDescription?: unknown }).authoredDescription;

  return typeof authored === "string" ? authored : null;
};

const omitAuthoredAttributes = (attributes: Record<string, unknown>) => {
  const rendered = { ...attributes };

  delete rendered[AUTHORED_URL_ATTRIBUTE_NAME];
  delete rendered[AUTHORED_TITLE_ATTRIBUTE_NAME];
  delete rendered[AUTHORED_DESCRIPTION_ATTRIBUTE_NAME];
  delete rendered[TITLE_MARKER_ATTRIBUTE_NAME];

  return rendered;
};

const IMAGE_NODE_ATTRS_ATTRIBUTE_NAME = "data-leafdown-image-attrs";
const IMAGE_REFERENCE_TYPES = new Set(["collapsed", "full", "shortcut"]);

export const writeImageNodeAttrsToDom = (element: HTMLElement, attrs: Record<string, unknown>) => {
  element.setAttribute(IMAGE_NODE_ATTRS_ATTRIBUTE_NAME, JSON.stringify(attrs));
};

const readImageNodeAttrsFromDom = (element: HTMLElement) => {
  const serialized = element.getAttribute(IMAGE_NODE_ATTRS_ATTRIBUTE_NAME);

  if (!serialized) {
    return null;
  }

  try {
    const attrs: unknown = JSON.parse(serialized);

    if (!attrs || typeof attrs !== "object" || Array.isArray(attrs)) {
      return null;
    }

    const candidate = attrs as Record<string, unknown>;
    const titleMarker = candidate[TITLE_MARKER_ATTRIBUTE_NAME];
    const destinationMarker = candidate[IMAGE_DESTINATION_MARKER_ATTRIBUTE_NAME];
    const referenceType = candidate.referenceType;
    const nullableStringKeys = [
      "title",
      AUTHORED_URL_ATTRIBUTE_NAME,
      AUTHORED_TITLE_ATTRIBUTE_NAME,
      AUTHORED_DESCRIPTION_ATTRIBUTE_NAME,
    ];

    if (
      typeof candidate.src !== "string" ||
      typeof candidate.alt !== "string" ||
      typeof candidate.referenceLabel !== "string" ||
      nullableStringKeys.some(
        (key) => candidate[key] !== null && typeof candidate[key] !== "string",
      ) ||
      (destinationMarker !== "" && destinationMarker !== "<") ||
      typeof titleMarker !== "string" ||
      !(titleMarker in TITLE_MARKER_PAIRS) ||
      (referenceType !== null && !IMAGE_REFERENCE_TYPES.has(referenceType as string))
    ) {
      return null;
    }

    return {
      alt: candidate.alt,
      src: candidate.src,
      title: candidate.title ?? "",
      [AUTHORED_URL_ATTRIBUTE_NAME]: candidate[AUTHORED_URL_ATTRIBUTE_NAME],
      [AUTHORED_TITLE_ATTRIBUTE_NAME]: candidate[AUTHORED_TITLE_ATTRIBUTE_NAME],
      [AUTHORED_DESCRIPTION_ATTRIBUTE_NAME]: candidate[AUTHORED_DESCRIPTION_ATTRIBUTE_NAME],
      [IMAGE_DESTINATION_MARKER_ATTRIBUTE_NAME]: destinationMarker,
      [TITLE_MARKER_ATTRIBUTE_NAME]: titleMarker,
      referenceLabel: candidate.referenceLabel,
      referenceType,
    };
  } catch {
    return null;
  }
};

// An image is a node rather than a mark, so the form it was authored in travels in node attributes.
// Schema DOM output keeps those attributes internal; the image node view adds a validated copy to
// its rendered `img` so a browser-driven move can reconstruct the authored form instead of reading
// the resolved asset URL back as the destination.
export const withAuthoredDestination = (schema: NodeSchema): NodeSchema => {
  const { toDOM } = schema;

  return {
    ...schema,
    attrs: {
      ...schema.attrs,
      [AUTHORED_URL_ATTRIBUTE_NAME]: { default: null, validate: "string|null" },
      [AUTHORED_TITLE_ATTRIBUTE_NAME]: { default: null, validate: "string|null" },
      [AUTHORED_DESCRIPTION_ATTRIBUTE_NAME]: { default: null, validate: "string|null" },
      [IMAGE_DESTINATION_MARKER_ATTRIBUTE_NAME]: { default: "", validate: "string" },
      [TITLE_MARKER_ATTRIBUTE_NAME]: { default: '"', validate: "string" },
    },
    parseDOM: schema.parseDOM?.map((rule) => ({
      ...rule,
      getAttrs: (dom) => {
        const originalAttrs = rule.getAttrs?.(dom);

        if (originalAttrs === false) {
          return false;
        }

        const authoredAttrs = dom instanceof HTMLElement ? readImageNodeAttrsFromDom(dom) : null;

        return authoredAttrs ? { ...originalAttrs, ...authoredAttrs } : (originalAttrs ?? null);
      },
    })),
    toDOM:
      toDOM &&
      ((node) => {
        const [tag, attributes, ...rest] = toDOM(node) as [
          string,
          Record<string, unknown>,
          ...unknown[],
        ];

        return [tag, omitAuthoredAttributes(attributes), ...rest];
      }),
    parseMarkdown: {
      ...schema.parseMarkdown,
      runner: (state, node, type) => {
        state.addNode(type, {
          src: node.url,
          alt: (node as { alt?: unknown }).alt ?? "",
          title: node.title ?? "",
          [AUTHORED_URL_ATTRIBUTE_NAME]: readAuthoredUrl(node),
          [AUTHORED_TITLE_ATTRIBUTE_NAME]: readAuthoredTitle(node),
          [AUTHORED_DESCRIPTION_ATTRIBUTE_NAME]: readAuthoredDescription(node),
          [IMAGE_DESTINATION_MARKER_ATTRIBUTE_NAME]:
            (node as Record<string, unknown>)[IMAGE_DESTINATION_MARKER_ATTRIBUTE_NAME] ?? "",
          [TITLE_MARKER_ATTRIBUTE_NAME]: readTitleMarker(node),
        });
      },
    },
    toMarkdown: {
      ...schema.toMarkdown,
      runner: (state, node) => {
        state.addNode("image", undefined, undefined, {
          title: node.attrs.title,
          url: node.attrs.src,
          alt: node.attrs.alt,
          [AUTHORED_URL_ATTRIBUTE_NAME]: node.attrs[AUTHORED_URL_ATTRIBUTE_NAME],
          [AUTHORED_TITLE_ATTRIBUTE_NAME]: node.attrs[AUTHORED_TITLE_ATTRIBUTE_NAME],
          [AUTHORED_DESCRIPTION_ATTRIBUTE_NAME]: node.attrs[AUTHORED_DESCRIPTION_ATTRIBUTE_NAME],
          [IMAGE_DESTINATION_MARKER_ATTRIBUTE_NAME]:
            node.attrs[IMAGE_DESTINATION_MARKER_ATTRIBUTE_NAME],
          [TITLE_MARKER_ATTRIBUTE_NAME]: node.attrs[TITLE_MARKER_ATTRIBUTE_NAME],
        });
      },
    },
  };
};

interface SourcePoint {
  column: number;
  line: number;
  offset: number;
}

const advanceSourcePoint = (
  point: SourcePoint,
  source: string,
  from: number,
  to: number,
): SourcePoint => {
  let { column, line } = point;

  for (let index = from; index < to; index += 1) {
    if (source[index] === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }

  return { column, line, offset: point.offset + to - from };
};

export interface SourcePosition {
  end: SourcePoint;
  start: SourcePoint;
}

// The positions of consecutive pieces of one value, cut from the source that value was built from.
// Returns null where the value was not built from this source, or where a piece ends inside the
// text one reference names, which no source position describes.
export const positionValuePieces = (
  pieces: readonly string[],
  source: string,
  start: SourcePoint,
): SourcePosition[] | null => {
  const walk = walkValueSource(source, pieces.join(""));

  if (!walk) {
    return null;
  }

  const positions: SourcePosition[] = [];
  let point = start;
  let sourceCursor = 0;
  let valueCursor = 0;

  for (const piece of pieces) {
    valueCursor += piece.length;

    const sourceEnd = walk.boundaries.get(valueCursor);

    if (sourceEnd === undefined) {
      return null;
    }

    const end = advanceSourcePoint(point, source, sourceCursor, sourceEnd);

    positions.push({ end, start: point });
    point = end;
    sourceCursor = sourceEnd;
  }

  return positions;
};

// Splits one text node into the runs a reference covers and the runs it does not, so the parser
// can hang a mark on the first kind. Returns null where nothing needs splitting. Each part carries
// the position of the source it was cut from, which every reader that locates a node in the file
// needs and the text node being replaced no longer answers for.
export const splitCharacterReferences = (
  value: string,
  source: string,
  start: SourcePoint,
): MarkdownNode[] | null => {
  const spans = findCharacterReferences(source, value);

  if (!spans || spans.length === 0) {
    return null;
  }

  const children: MarkdownNode[] = [];
  let cursor = 0;
  let sourceCursor = 0;
  let point = start;

  const push = (node: MarkdownNode, sourceEnd: number) => {
    const end = advanceSourcePoint(point, source, sourceCursor, sourceEnd);

    children.push({ ...node, position: { end, start: point } });
    point = end;
    sourceCursor = sourceEnd;
  };

  for (const span of spans) {
    if (span.start > cursor) {
      push({ type: "text", value: value.slice(cursor, span.start) }, span.sourceStart);
    }

    push(
      {
        type: CHARACTER_REFERENCE_MARKDOWN_TYPE,
        [CHARACTER_REFERENCE_SOURCE_ATTRIBUTE_NAME]: span.source,
        children: [{ type: "text", value: value.slice(span.start, span.end) }],
      },
      span.sourceEnd,
    );
    cursor = span.end;
  }

  if (cursor < value.length) {
    push({ type: "text", value: value.slice(cursor) }, source.length);
  }

  return children;
};

export const readCharacterReferenceText = (node: {
  children?: readonly { type: string; value?: unknown }[];
}) =>
  (node.children ?? [])
    .map((child) => (typeof child.value === "string" ? child.value : ""))
    .join("");

// The stored source is written only where it still spells the text it marks, once per reference
// the node ended up holding. An edit inside the range leaves the two disagreeing, and the run
// falls back to the characters the document holds.
export const serializeCharacterReference: NonNullable<RemarkStringifyHandlers["text"]> = (
  node: MarkdownNode,
  parent,
  state,
  info,
) => {
  const source = (node as { source?: unknown }).source;
  const text = readCharacterReferenceText(node);

  if (typeof source === "string") {
    const run = readCharacterReferenceRun(source, text);

    if (run) {
      return source.repeat(run.count);
    }
  }

  return state.containerPhrasing(node as Parameters<typeof state.containerPhrasing>[0], info);
};

export const characterReferenceMarkSchema: MarkSchema = {
  inclusive: false,
  priority: CHARACTER_REFERENCE_MARK_PRIORITY,
  attrs: { [CHARACTER_REFERENCE_SOURCE_ATTRIBUTE_NAME]: { default: "", validate: "string" } },
  parseDOM: [
    {
      tag: `span[${SOURCE_DOM_ATTRIBUTE_NAME}]`,
      getAttrs: (dom) => ({
        [CHARACTER_REFERENCE_SOURCE_ATTRIBUTE_NAME]:
          dom.getAttribute(SOURCE_DOM_ATTRIBUTE_NAME) ?? "",
      }),
    },
  ],
  toDOM: (mark) => [
    "span",
    {
      [SOURCE_DOM_ATTRIBUTE_NAME]: mark.attrs[CHARACTER_REFERENCE_SOURCE_ATTRIBUTE_NAME] as string,
    },
    0,
  ],
  parseMarkdown: {
    match: (node) => node.type === CHARACTER_REFERENCE_MARKDOWN_TYPE,
    runner: (state, node, markType) => {
      state.openMark(markType, {
        [CHARACTER_REFERENCE_SOURCE_ATTRIBUTE_NAME]: (node as { source?: unknown }).source ?? "",
      });
      state.next(node.children ?? []);
      state.closeMark(markType);
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === CHARACTER_REFERENCE_MARK_NAME,
    // The node a text node is written as is built here rather than through `withMark`, which lifts
    // an ASCII space off either end of the mark it closes into a plain sibling, leaving the
    // reference empty and the space to be written as itself. Returning `true` keeps the text node's
    // own runner from writing the character a second time. Any other inline node keeps the mark
    // around it, since only a text node writes the characters the reference stands for.
    runner: (state, mark, node) => {
      const source = mark.attrs[CHARACTER_REFERENCE_SOURCE_ATTRIBUTE_NAME] as string;

      if (!node.isText) {
        state.withMark(mark, CHARACTER_REFERENCE_MARKDOWN_TYPE, undefined, {
          [CHARACTER_REFERENCE_SOURCE_ATTRIBUTE_NAME]: source,
        });

        return;
      }

      state.addNode(
        CHARACTER_REFERENCE_MARKDOWN_TYPE,
        [{ type: "text", value: node.text ?? "" }],
        undefined,
        { [CHARACTER_REFERENCE_SOURCE_ATTRIBUTE_NAME]: source },
      );

      return true;
    },
  },
};
