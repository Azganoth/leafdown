import { describe, expect, it } from "vitest";

import {
  applyFrontmatterEdits,
  readFrontmatterFields,
  validateFrontmatter,
  type FrontmatterFormat,
  type FrontmatterScalar,
} from "./frontmatterFields";

const read = (format: FrontmatterFormat, body: string) => {
  expect(validateFrontmatter(format, body).error).toBeNull();
  const fields = readFrontmatterFields(format, body);
  expect(fields).not.toBeNull();
  return fields!;
};

const write = (format: FrontmatterFormat, body: string, key: string, next: string | boolean) => {
  const field = read(format, body).fields.find((entry) => entry.key === key)!;
  const changes = (field.value as FrontmatterScalar).write(next);
  expect(changes).not.toBeNull();
  const result = applyFrontmatterEdits(body, changes!);
  read(format, result);
  return result;
};

describe("frontmatter field source edits", () => {
  it.each([
    [
      "yaml",
      "{ leave: [one,  'two'], # retained\n take: { a: b }, }",
      "{ leave: [one,  'two'], # retained\n  }",
    ],
    [
      "toml",
      "# before\nleave = ['one',  \"two\"]\ntake = { a = 'b' }  # retained",
      "# before\nleave = ['one',  \"two\"]\n  # retained",
    ],
    ["json", '{ "leave": ["one",  "two"], "take": { "a": "b" } }', '{ "leave": ["one",  "two"]  }'],
  ] as const)("adds and removes fields without reformatting %s", (format, body, removed) => {
    const original = read(format, body);
    const expanded = applyFrontmatterEdits(body, original.add("new key", "true")!);
    expect(
      read(format, expanded).fields.find((field) => field.key === "new key")?.value,
    ).toMatchObject({ kind: "text", value: "true" });
    expect(original.add("leave", "duplicate")).toBeNull();
    expect(applyFrontmatterEdits(body, original.fields[1].remove())).toBe(removed);
  });

  it("retains YAML explicit keys, aliases, tags, nulls, and nested arrays as authored", () => {
    const body =
      "base: &base 0x10\nref: *base\ntag: !!str yes\nnothing:\nnull-value: ~\narray: [1, {x: 2}]\n? [one, two]\n: complex";
    const fields = read("yaml", body).fields;
    expect(fields.map((field) => field.key)).toEqual([
      "base",
      "ref",
      "tag",
      "nothing",
      "null-value",
      "array",
      "[one, two]",
    ]);
    expect(fields.slice(1, 6).map(({ value }) => value)).toEqual([
      { kind: "source", source: "*base" },
      { kind: "source", source: "!!str yes" },
      { kind: "source", source: "" },
      { kind: "source", source: "~" },
      { kind: "source", source: "[1, {x: 2}]" },
    ]);
    expect(write("yaml", body, "base", "32")).toBe(body.replace("0x10", "0x20"));
    expect(applyFrontmatterEdits(body, fields[6].remove())).toBe(
      body.replace("? [one, two]\n: complex", ""),
    );
  });

  it.each(["&a !!str carry", "!!str &a carry"])(
    "keeps tagged scalars and arrays read-only for %s",
    (source) => {
      expect(read("yaml", `value: ${source}`).fields[0].value).toEqual({ kind: "source", source });
      expect(read("yaml", `list: [${source}, bye]`).fields[0].value).toEqual({
        kind: "source",
        source: `[${source}, bye]`,
      });
    },
  );

  it("keeps YAML block scalar style, header comments, and following fields", () => {
    const body = "name: |+ # header\n  first\n\nnext: [a,   b]";
    const edited = write("yaml", body, "name", "second\n\n");
    expect(edited).toBe("name: |+ # header\n  second\n\nnext: [a,   b]");
    expect(read("yaml", edited).fields[0].value).toMatchObject({ value: "second\n\n" });
    const folded = write("yaml", "name: >- # header\n  first\nnext: yes", "name", "two\nlines");
    expect(folded).toBe("name: >- # header\n  two\n\n  lines\nnext: yes");
    expect(read("yaml", folded).fields[0].value).toMatchObject({ value: "two\nlines" });
  });

  it("keeps block and flow list siblings and their comments", () => {
    const yaml = "items:\n  - a # first\n  - 'b' # second\nlast: yes";
    const list = read("yaml", yaml).fields[0].value;
    expect(list.kind).toBe("list");
    if (list.kind !== "list") throw new Error("Expected a list");
    expect(applyFrontmatterEdits(yaml, list.remove(0))).toBe(
      "items:\n   # first\n  - 'b' # second\nlast: yes",
    );
    const expanded = applyFrontmatterEdits(yaml, list.add());
    expect(read("yaml", expanded).fields[0].value).toMatchObject({
      kind: "list",
      entries: [{ value: "" }, { value: "a" }, { value: "b" }],
    });

    const toml = "items = [1, # comma, in comment\n   2, 3, ]";
    const flow = read("toml", toml).fields[0].value;
    if (flow.kind !== "list") throw new Error("Expected a list");
    expect(applyFrontmatterEdits(toml, flow.remove(1))).toBe(
      "items = [1, # comma, in comment\n    3, ]",
    );
    expect(read("toml", applyFrontmatterEdits(toml, flow.add())).fields[0].value).toMatchObject({
      kind: "list",
      entries: [{ value: "1" }, { value: "2" }, { value: "3" }, { value: "" }],
    });
  });

  it("edits all TOML date and time types and preserves exact offset, precision, and separator", () => {
    const body = [
      "date = 2026-10-03",
      "time = 10:00:00.123456",
      "local = 2026-10-03 10:00:00",
      "offset = 2026-10-03t10:00:00.123456+08:00",
    ].join("\n");
    expect(read("toml", body).fields.map(({ value }) => value.kind)).toEqual([
      "local-date",
      "local-time",
      "local-date-time",
      "offset-date-time",
    ]);
    expect(write("toml", body, "date", "2026-10-04")).toBe(
      body.replace("date = 2026-10-03", "date = 2026-10-04"),
    );
    expect(write("toml", body, "time", "11:00:00.123456")).toBe(
      body.replace("time = 10", "time = 11"),
    );
    expect(write("toml", body, "local", "2026-10-04T10:00:00")).toBe(
      body.replace("local = 2026-10-03", "local = 2026-10-04"),
    );
    expect(write("toml", body, "offset", "2026-10-04T10:00:00.123456+08:00")).toBe(
      body.replace("offset = 2026-10-03", "offset = 2026-10-04"),
    );
    const date = read("toml", body).fields[0].value as FrontmatterScalar;
    expect(date.write("2026-10-03T10:00:00")).toBeNull();
  });

  it("keeps TOML floats and big integers typed and escapes delimiter lines in multiline strings", () => {
    const body = "int = 9223372036854775806\nfloat = inf\ntext = '''original'''";
    expect(write("toml", body, "int", "9223372036854775807")).toBe(
      body.replace("9223372036854775806", "9223372036854775807"),
    );
    expect(write("toml", body, "float", "10")).toBe(body.replace("float = inf", "float = 10.0"));
    const int = read("toml", body).fields[0].value as FrontmatterScalar;
    expect(int.write("1.5")).toBeNull();
    const escaped = write("toml", body, "text", "new\n+++\nbody");
    expect(escaped).not.toMatch(/^\+\+\+$/mu);
    expect(read("toml", escaped).fields[2].value).toMatchObject({ value: "new\n+++\nbody" });
  });

  it("groups dotted keys and tables in TOML source order and only removes their statements", () => {
    const body =
      "z = 'one'\na.b = true\n[ fruits.apple ] # keep\ncolor = 'red' # keep too\n[vegetables]\ncolor = 'green'\n[[fruits.pears]]\nripe = true";
    const fields = read("toml", body);
    expect(fields.fields.map(({ key }) => key)).toEqual(["z", "a", "fruits", "vegetables"]);
    expect(fields.fields[2].value).toMatchObject({
      kind: "source",
      source: expect.stringContaining("[[fruits.pears]]"),
    });
    expect(applyFrontmatterEdits(body, fields.fields[2].remove())).toBe(
      "z = 'one'\na.b = true\n # keep\n # keep too\n[vegetables]\ncolor = 'green'\n\n",
    );
    const added = applyFrontmatterEdits(body, fields.add("new", "value")!);
    expect(read("toml", added).fields.map(({ key }) => key)).toEqual([
      "z",
      "a",
      "new",
      "fruits",
      "vegetables",
    ]);
  });

  it("keeps duplicate and numeric-looking JSON keys in authored order", () => {
    const body = '{"10": null, "2": false, "2": true, "nested": [1, {"two": 2}]}';
    const { fields } = read("json", body);
    expect(fields.map(({ key }) => key)).toEqual(["10", "2", "2", "nested"]);
    expect(fields[0].value).toEqual({ kind: "source", source: "null" });
    expect(fields[3].value).toEqual({ kind: "source", source: '[1, {"two": 2}]' });
    const edited = applyFrontmatterEdits(body, (fields[1].value as FrontmatterScalar).write(true)!);
    expect(edited).toBe(body.replace("false", "true"));
  });
});
