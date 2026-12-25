import { parseTree, type Node as JsonNode } from "jsonc-parser";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { parseTOML, type AST } from "toml-eslint-parser";
import {
  isMap,
  isScalar,
  isSeq,
  parseDocument,
  visit,
  type CST,
  type Node as YamlNode,
} from "yaml";

export type FrontmatterFormat = "yaml" | "toml" | "json";

type Span = readonly [from: number, to: number];
type ScalarKind =
  | "text"
  | "number"
  | "boolean"
  | "local-date"
  | "local-time"
  | "local-date-time"
  | "offset-date-time";

export interface FrontmatterEdit {
  span: Span;
  text: string;
}

export interface FrontmatterScalar {
  kind: ScalarKind;
  value: string | boolean;
  write: (value: string | boolean) => FrontmatterEdit[] | null;
}

interface FrontmatterList {
  kind: "list";
  entries: FrontmatterScalar[];
  insertionIndex: number;
  add: () => FrontmatterEdit[];
  remove: (index: number) => FrontmatterEdit[];
}

interface ReadonlyValue {
  kind: "source";
  source: string;
}

type FieldValue = FrontmatterScalar | FrontmatterList | ReadonlyValue;

export interface FrontmatterField {
  key: string;
  value: FieldValue;
  remove: () => FrontmatterEdit[];
}

interface Fields {
  fields: FrontmatterField[];
  add: (key: string, value: string) => FrontmatterEdit[] | null;
}

interface Collection {
  add: (item: string) => FrontmatterEdit[];
  remove: (index: number) => FrontmatterEdit[];
}

const edit = (from: number, to: number, text = ""): FrontmatterEdit => ({ span: [from, to], text });
const read = (body: string, span: Span) => body.slice(...span);
const sourceValue = (source: string): ReadonlyValue => ({ kind: "source", source });
const eol = (body: string) => body.match(/\r?\n/u)?.[0] ?? "\n";

const readYaml = (body: string, fields = false) => {
  const document = parseDocument(body, { keepSourceTokens: fields, intAsBigInt: fields });
  if (document.errors.length) throw document.errors[0];
  return document;
};

export const validateFrontmatter = (format: FrontmatterFormat, body: string) => {
  if (!body.trim()) return { value: null, error: null };
  try {
    if (format === "yaml") return { value: readYaml(body).toJS(), error: null };
    const value =
      format === "toml" ? parseToml(body, { integersAsBigInt: "asNeeded" }) : JSON.parse(body);
    return { value, error: null };
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : String(error) };
  }
};

const flowCollection = (spans: Span[], commas: number[], end: number): Collection => ({
  add: (item) => {
    const last = spans.at(-1);
    if (!last) return [edit(end, end, item)];
    const trailing = commas.at(-1);
    if (trailing !== undefined && trailing >= last[1]) {
      return [edit(trailing + 1, trailing + 1, ` ${item},`)];
    }
    return [edit(last[1], last[1], `, ${item}`)];
  },
  remove: (index) => {
    const [from, to] = spans[index];
    const comma = commas.find((offset) => offset >= to) ?? commas.at(index - 1);
    const removal = edit(from, to);
    return comma === undefined ? [removal] : [removal, edit(comma, comma + 1)];
  },
});

const blockCollection = (
  body: string,
  spans: Span[],
  indent: number,
  empty: string,
): Collection => ({
  add: (item) => {
    const from = spans[0][0];
    return [edit(from, from, `${item}${eol(body)}${" ".repeat(indent)}`)];
  },
  remove: (index) => {
    const [from, to] = spans[index];
    const newline = body[to - 1] === "\n" ? eol(body) : "";
    return [edit(from, to, spans.length === 1 ? empty + newline : newline)];
  },
});

const buildFields = (
  entries: Omit<FrontmatterField, "remove">[],
  collection: Collection,
  serialize: (key: string, value: string) => string,
): Fields => ({
  fields: entries.map((entry, index) => ({ ...entry, remove: () => collection.remove(index) })),
  add: (key, value) =>
    entries.some((entry) => entry.key === key) ? null : collection.add(serialize(key, value)),
});

const scalar = (
  kind: ScalarKind,
  span: Span,
  value: string | boolean,
  encode: (next: string | boolean) => string | null,
): FrontmatterScalar => ({
  kind,
  value,
  write: (next) => {
    if (next === value) return [];
    const text = encode(next);
    return text === null ? null : [{ span, text }];
  },
});

const listValue = (
  entries: FieldValue[],
  collection: Collection,
  prefix = "",
): FrontmatterList | null => {
  if (entries.some((entry) => entry.kind === "source" || entry.kind === "list")) return null;
  return {
    kind: "list",
    entries: entries as FrontmatterScalar[],
    insertionIndex: prefix ? 0 : entries.length,
    add: () => collection.add(`${prefix}""`),
    remove: collection.remove,
  };
};

const DECIMAL = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/iu;

const encodeNumber = (format: FrontmatterFormat, original: string, input: string) => {
  const next = input.trim();
  if (!DECIMAL.test(next)) {
    if (format === "toml" && /^[+-]?(?:inf|nan)$/u.test(next)) return next;
    if (format === "yaml" && /^[+-]?\.(?:inf|nan)$/iu.test(next)) return next;
    return null;
  }
  const radix = /^([+-]?0)([xob])([\da-f_]+)$/iu.exec(original);
  if (radix && /^\d+$/u.test(next)) {
    const base = { x: 16, o: 8, b: 2 }[radix[2].toLowerCase()];
    const digits = BigInt(next).toString(base);
    return radix[1] + radix[2] + (/[A-F]/u.test(radix[3]) ? digits.toUpperCase() : digits);
  }
  const sign = next.startsWith("-") ? "-" : "";
  const unsigned = next
    .replace(/^[+-]/u, "")
    .replace(/^0+(?=\d)/u, "")
    .replace(/^\./u, "0.");
  const positive = format !== "json" && original.startsWith("+") ? "+" : "";
  const suffix =
    format === "toml" && /[.e]/iu.test(original) && !/[.e]/iu.test(unsigned) ? ".0" : "";
  return (sign || positive) + unsigned + suffix;
};

const jsonSpan = (node: JsonNode): Span => [node.offset, node.offset + node.length];

const jsonCollection = (body: string, nodes: JsonNode[], end: number) => {
  const spans = nodes.map(jsonSpan);
  const commas = spans.slice(0, -1).map(([, to]) => body.indexOf(",", to));
  return flowCollection(spans, commas, end);
};

const readJsonValue = (body: string, node: JsonNode): FieldValue => {
  const span = jsonSpan(node);
  const authored = read(body, span);
  if (node.type === "string") return scalar("text", span, String(node.value), JSON.stringify);
  if (node.type === "boolean") return scalar("boolean", span, node.value === true, String);
  if (node.type === "number")
    return scalar("number", span, authored, (next) => encodeNumber("json", authored, String(next)));
  if (node.type === "array") {
    const items = node.children ?? [];
    if (items.some(({ type }) => type === "array" || type === "object"))
      return sourceValue(authored);
    return (
      listValue(
        items.map((item) => readJsonValue(body, item)),
        jsonCollection(body, items, span[1] - 1),
      ) ?? sourceValue(authored)
    );
  }
  return sourceValue(authored);
};

const readJsonFields = (body: string): Fields | null => {
  if (body.trimStart()[0] !== "{") return null;
  const root = parseTree(body);
  if (root?.type !== "object") return null;
  const properties = root.children ?? [];
  return buildFields(
    properties.map((property) => {
      const [key, value] = property.children!;
      return { key: String(key.value), value: readJsonValue(body, value) };
    }),
    jsonCollection(body, properties, jsonSpan(root)[1] - 1),
    (key, value) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`,
  );
};

const yamlSpan = (node: YamlNode | null): Span => {
  const [from, to] = node?.range ?? [0, 0];
  return [from, to];
};

const yamlCollection = (
  body: string,
  token: CST.BlockMap | CST.BlockSequence | CST.FlowCollection,
  spans: Span[],
  end: number,
  empty: string,
) =>
  token.type === "flow-collection"
    ? flowCollection(
        spans,
        token.items.flatMap(({ start }) =>
          start.filter(({ type }) => type === "comma").map(({ offset }) => offset),
        ),
        end - 1,
      )
    : blockCollection(body, spans, token.indent, empty);

const yamlString = (value: string, original: string, flow: boolean) => {
  if (/[\p{Cc}\u2028\u2029]/u.test(value)) return JSON.stringify(value);
  if (original.startsWith("'")) return `'${value.replaceAll("'", "''")}'`;
  if (
    !original.startsWith('"') &&
    value &&
    value.trim() === value &&
    !/^[-?:,[\]{}#&*!|>'"%@`]/u.test(value) &&
    !/:(?:\s|$)|\s#/u.test(value) &&
    (!flow || !/[[\]{},:]/u.test(value))
  ) {
    const plain = parseDocument(value);
    if (!plain.errors.length && isScalar(plain.contents) && plain.contents.value === value)
      return value;
  }
  return JSON.stringify(value);
};

const readYamlValue = (
  body: string,
  node: YamlNode | null,
  properties: CST.SourceToken[] | undefined,
  flow: boolean,
  parentIndent = 0,
): FieldValue => {
  const span = yamlSpan(node);
  const authored = read(body, span);
  const property = properties?.find(({ type }) => type === "anchor" || type === "tag");
  const unsupported = () => sourceValue(body.slice(property?.offset ?? span[0], span[1]));
  if (properties?.some(({ type }) => type === "tag")) return unsupported();
  if (isScalar(node)) {
    if (typeof node.value === "string") {
      if (node.srcToken?.type === "block-scalar") {
        return yamlBlockString(body, span, node.value, node.srcToken);
      }
      return scalar("text", span, node.value, (next) => yamlString(String(next), authored, flow));
    }
    if (typeof node.value === "boolean")
      return scalar("boolean", span, node.value, (next) => {
        const text = String(next);
        if (authored === authored.toUpperCase()) return text.toUpperCase();
        return /^[A-Z]/u.test(authored) ? text[0].toUpperCase() + text.slice(1) : text;
      });
    if (typeof node.value === "number" || typeof node.value === "bigint") {
      const value = Number.isNaN(node.value)
        ? ".nan"
        : node.value === Infinity
          ? ".inf"
          : node.value === -Infinity
            ? "-.inf"
            : String(node.value);
      return scalar("number", span, value, (next) => encodeNumber("yaml", authored, String(next)));
    }
  }
  const token = node?.srcToken;
  if (isSeq<YamlNode>(node) && (token?.type === "flow-collection" || token?.type === "block-seq")) {
    if (node.items.some((item) => !isScalar(item))) return unsupported();
    const spans = node.items.map((item, index): Span => {
      const [from, to] = yamlSpan(item);
      const start = token.items[index].start.find(
        ({ type }) => type === "seq-item-ind" || type === "tag" || type === "anchor",
      );
      return [start?.offset ?? from, to];
    });
    return (
      listValue(
        node.items.map((item, index) =>
          readYamlValue(body, item, token.items[index].start, !!node.flow),
        ),
        yamlCollection(body, token, spans, span[1], token.indent <= parentIndent ? "  []" : "[]"),
        node.flow ? "" : "- ",
      ) ?? unsupported()
    );
  }
  return unsupported();
};

const yamlBlockString = (
  body: string,
  span: Span,
  value: string,
  token: CST.BlockScalar,
): FrontmatterScalar => ({
  kind: "text",
  value,
  write: (next) => {
    if (next === value) return [];
    if (typeof next !== "string") return null;
    const header = token.props.find(
      (part): part is CST.SourceToken => part.type === "block-scalar-header",
    );
    const lineBreak = token.props.find((part): part is CST.SourceToken => part.type === "newline");
    if (!header) return null;
    if (!lineBreak) return [{ span, text: JSON.stringify(next) }];
    const contentFrom = lineBreak.offset + lineBreak.source.length;
    const quoted = [
      edit(span[0], header.offset + header.source.length, JSON.stringify(next)),
      edit(contentFrom, span[1]),
    ];
    const ending = next.match(/\n*$/u)?.[0].length ?? 0;
    const explicit = /[1-9]/u.exec(header.source)?.[0];
    const spaces = explicit
      ? token.indent + Number(explicit)
      : token.source.match(/^ *(?=\S)/mu)?.[0].length || token.indent + 2;
    const indent = " ".repeat(spaces);
    const folded = header.source.startsWith(">");
    const content = next.slice(0, next.length - ending);
    // An inferred indent would consume authored text indentation on the first nonblank line.
    const indicator = explicit ?? (/^\n* /u.test(content) ? String(spaces - token.indent) : "");
    if (/[\p{Cc}\u2028\u2029]/u.test(next.replace(/[\n\t]/gu, "")) || indicator.length > 1) {
      return quoted;
    }
    const chomp = ending === 0 ? "-" : ending > 1 || !content ? "+" : "";
    const originalChomp = /[+-]/u.exec(header.source)?.[0] ?? "";
    const spelling = originalChomp === "+" && chomp === "" ? "+" : chomp;
    const nextHeader =
      (folded ? ">" : "|") +
      (header.source[1] === originalChomp ? spelling + indicator : indicator + spelling);
    const newline = lineBreak.source;
    const lines = content.split("\n");
    let previous = "";
    const source = lines
      .map((line) => {
        if (!line) return "";
        const extra =
          folded && previous && !previous.startsWith(" ") && !line.startsWith(" ") ? newline : "";
        previous = line;
        return extra + indent + line;
      })
      .join(newline);
    const following = span[1] < body.length || body[span[1] - 1] === "\n";
    const text = source + newline.repeat(Math.max(ending, Number(following && !!content)));
    const styled = [
      edit(header.offset, header.offset + header.source.length, nextHeader),
      edit(contentFrom, span[1], text),
    ];
    const document = parseDocument(applyFrontmatterEdits(body, styled));
    let matches = false;
    visit(document, {
      Scalar: (_, parsed) => {
        if (parsed.range?.[0] !== span[0]) return;
        matches = parsed.value === next;
        return visit.BREAK;
      },
    });
    return !document.errors.length && matches ? styled : quoted;
  },
});

const readYamlFields = (body: string): Fields | null => {
  const root = readYaml(body, true).contents;
  if (!isMap<YamlNode, YamlNode>(root) || root.tag === "tag:yaml.org,2002:set") return null;
  const token = root.srcToken;
  if (token?.type !== "flow-collection" && token?.type !== "block-map") return null;
  const spans: Span[] = [];
  const entries = root.items.map(({ key, value, srcToken }) => {
    const keySpan = yamlSpan(key);
    const start = srcToken?.start.find(
      ({ type }) => type === "explicit-key-ind" || type === "tag" || type === "anchor",
    );
    const end = srcToken?.sep?.find(({ type }) => type === "map-value-ind");
    spans.push([
      start?.offset ?? keySpan[0],
      Math.max(keySpan[1], yamlSpan(value)[1], end ? end.offset + 1 : 0),
    ]);
    const scalarKey = isScalar(key) ? key.value : undefined;
    const label =
      typeof scalarKey === "string" ||
      typeof scalarKey === "boolean" ||
      typeof scalarKey === "number" ||
      typeof scalarKey === "bigint"
        ? String(scalarKey)
        : read(body, keySpan);
    return {
      key: label,
      value: readYamlValue(body, value, srcToken?.sep, !!root.flow, token.indent),
    };
  });
  return buildFields(
    entries,
    yamlCollection(body, token, spans, yamlSpan(root)[1], "{}"),
    (key, value) => `${yamlString(key, "", !!root.flow)}: ${yamlString(value, "", !!root.flow)}`,
  );
};

const tomlString = (value: string) => stringifyToml({ value }).slice("value = ".length).trimEnd();

const encodeTomlString = (value: string, original: AST.TOMLStringValue) => {
  if (original.style === "literal" && !/[\p{Cc}&&\p{ASCII}]/v.test(value.replace(/[\n\t]/gu, ""))) {
    if (original.multiline && !value.includes("'''") && !/^\+\+\+[ \t]*$/mu.test(value)) {
      return `'''\n${value}'''`;
    }
    if (!value.includes("'") && !value.includes("\n")) return `'${value}'`;
  }
  const quoted = tomlString(value);
  if (!original.multiline || original.style !== "basic") return quoted;
  return `"""${quoted.slice(1, -1)}"""`;
};

const readTomlValue = (body: string, node: AST.TOMLContentNode, commas: number[]): FieldValue => {
  const authored = read(body, node.range);
  if (node.type === "TOMLArray") {
    if (node.elements.some((item) => item.type !== "TOMLValue")) return sourceValue(authored);
    const spans = node.elements.map(({ range }) => range);
    const own = commas.filter(
      (comma) =>
        comma > node.range[0] &&
        comma < node.range[1] &&
        !spans.some(([from, to]) => comma >= from && comma < to),
    );
    return (
      listValue(
        node.elements.map((item) => readTomlValue(body, item, commas)),
        flowCollection(spans, own, node.range[1] - 1),
      ) ?? sourceValue(authored)
    );
  }
  if (node.type !== "TOMLValue") return sourceValue(authored);
  if (node.kind === "string")
    return scalar("text", node.range, node.value, (next) => encodeTomlString(String(next), node));
  if (node.kind === "boolean") return scalar("boolean", node.range, node.value, String);
  if (node.kind === "integer" || node.kind === "float") {
    const value = node.kind === "integer" ? String(node.bigint) : authored.replaceAll("_", "");
    return scalar("number", node.range, value, (next) => {
      const number = String(next).trim();
      if (node.kind === "integer" && !/^[+-]?\d+$/u.test(number)) return null;
      const spelling = encodeNumber("toml", authored, number);
      if (node.kind !== "float" || !spelling || !/^[+-]?\d+$/u.test(spelling)) return spelling;
      return `${spelling}.0`;
    });
  }
  return scalar(node.kind, node.range, authored, (next) => {
    const text = String(next).replace(
      /^(\d{4}-\d\d-\d\d)[Tt ]/u,
      (_, date: string) => date + authored[10],
    );
    try {
      const [parsed] = parseTOML(`value = ${text}`).body[0].body;
      if (
        parsed?.type === "TOMLKeyValue" &&
        parsed.value.type === "TOMLValue" &&
        parsed.value.kind === node.kind &&
        parsed.range[1] === text.length + "value = ".length
      )
        return text;
    } catch {
      return null;
    }
    return null;
  });
};

const readTomlFields = (body: string): Fields => {
  const ast = parseTOML(body);
  const statements = ast.body[0].body;
  const groups = new Map<string, typeof statements>();
  const commas = ast.tokens
    .filter(({ type, value }) => type === "Punctuator" && value === ",")
    .map(({ range }) => range[0]);
  for (const statement of statements) {
    const first = statement.key.keys[0];
    const key = first.type === "TOMLBare" ? first.name : first.value;
    const group = groups.get(key);
    if (group) group.push(statement);
    else groups.set(key, [statement]);
  }
  const fields = Array.from(groups, ([key, group]): FrontmatterField => {
    const [first] = group;
    return {
      key,
      value:
        first.type === "TOMLKeyValue" && first.key.keys.length === 1
          ? readTomlValue(body, first.value, commas)
          : sourceValue(group.map(({ range }) => read(body, range)).join(eol(body))),
      remove: () =>
        group.flatMap((statement) =>
          statement.type === "TOMLTable"
            ? [
                edit(
                  statement.range[0],
                  body.indexOf("]", statement.key.range[1]) + (statement.kind === "array" ? 2 : 1),
                ),
                ...statement.body.map(({ range }) => edit(...range)),
              ]
            : [edit(...statement.range)],
        ),
    };
  });
  return {
    fields,
    add: (key, value) => {
      if (groups.has(key)) return null;
      const firstTable = statements.find(({ type }) => type === "TOMLTable");
      const from = firstTable ? body.lastIndexOf("\n", firstTable.range[0] - 1) + 1 : body.length;
      const newline = eol(body);
      const prefix = from && body[from - 1] !== "\n" ? newline : "";
      return [
        edit(
          from,
          from,
          `${prefix}${tomlString(key)} = ${tomlString(value)}${firstTable ? newline : ""}`,
        ),
      ];
    },
  };
};

export const readFrontmatterFields = (format: FrontmatterFormat, body: string): Fields | null => {
  if (!body.trim()) return null;
  try {
    if (format === "yaml") return readYamlFields(body);
    if (format === "json") return readJsonFields(body);
    return readTomlFields(body);
  } catch {
    return null;
  }
};

export const applyFrontmatterEdits = (body: string, edits: readonly FrontmatterEdit[]) =>
  edits
    .toSorted((a, b) => b.span[0] - a.span[0])
    .reduce(
      (text, { span: [from, to], text: replacement }) =>
        text.slice(0, from) + replacement + text.slice(to),
      body,
    );
