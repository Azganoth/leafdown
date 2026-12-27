// @vitest-environment happy-dom

import { NodeSelection } from "@milkdown/kit/prose/state";
import { beforeEach, describe, expect, it } from "vitest";

import { createMarkdownReferenceContext } from "@/test/factories/editor";
import { BASIC_TABLE_MARKDOWN } from "@/test/fixtures/editorMarkdown";
import { type MountedMilkdownEditor, setupMilkdownEditorMount } from "@/test/utils/milkdown";
import {
  findEditorTextNode,
  getEditorNodePosition,
  getEditorTextPosition,
  getMarkNames,
  getTableCellTexts,
  runKeyDownHandlers,
  setSelectionAtDocumentEnd,
  setTextSelection,
  typeText,
} from "@/test/utils/prosemirror";
import { waitFor } from "@/test/utils/react";
import { mockTauriApiCommand } from "@/test/utils/tauriApi";

import { type EditorCommandId, runEditorCommand } from "../commands";
import {
  findFootnoteDefinitionByLabel,
  getFootnoteDefinitionPreviewText,
} from "../utils/footnoteDefinitions";
import { DEFINITION_NODE_NAME, getDefinitionFieldNodes } from "../utils/referenceLinkMarkdown";
import { toggleTaskCheckedAt } from "../utils/taskLists";

const mountEditor = setupMilkdownEditorMount();

const outlineBlocks = (mounted: MountedMilkdownEditor) => {
  const blocks: string[] = [];

  mounted.view.state.doc.descendants((node, position) => {
    const depth = mounted.view.state.doc.resolve(position).depth;

    blocks.push(`${"  ".repeat(depth)}${node.type.name} ${node.textContent}`);

    return !node.isTextblock;
  });

  return blocks;
};

const saveAndReopen = async (source: string) => {
  const mounted = await mountEditor(source);
  const saved = mounted.getMarkdown();
  const reopened = await mountEditor(saved);

  return { mounted, reopened, saved };
};

const supportedMarkdown = `# Heading

Paragraph with *emphasis*, **strong**, \`code\`, ~~strike~~, https://example.com, and [link](docs/readme.md).

> Quote

1. One
2. Two

- A
- B

\`\`\`ts
const value = 1;
\`\`\`

---

![Alt](image.png)

${BASIC_TABLE_MARKDOWN}

- [ ] todo
- [x] done

Footnote[^1]

[^1]: Footnote text`;

// The save writes the fixture back as it was authored, apart from the final newline.
const supportedMarkdownExpected = `${supportedMarkdown}
`;

const unusualMarkdownFixtures = [
  {
    name: "directive-like text",
    source: '::note{title="Unsupported"}',
    expected: '::note{title="Unsupported"}\n',
  },
  {
    name: "malformed HTML-like text",
    source: "<custom broken",
    expected: "<custom broken\n",
  },
];

const getEditorLinkHref = (mounted: MountedMilkdownEditor, text: string) => {
  const href = findEditorTextNode(mounted, text)?.marks.find((mark) => mark.type.name === "link")
    ?.attrs.href;

  return typeof href === "string" ? href : null;
};

describe("Markdown compatibility", () => {
  it("parses and serializes the documented CommonMark and GFM fixture", async () => {
    mockTauriApiCommand("resolveMarkdownImageTarget", () => ({
      kind: "renderable",
      path: "C:/Notes/image.png",
    }));

    const mounted = await mountEditor(supportedMarkdown, createMarkdownReferenceContext());

    expect(mounted.getMarkdown()).toBe(supportedMarkdownExpected);

    const { dom } = mounted.view;

    expect(dom.querySelector("h1")).toHaveTextContent("Heading");
    expect(dom.querySelector("p")).toHaveTextContent("Paragraph");
    expect(dom.querySelector("em")).toHaveTextContent("emphasis");
    expect(dom.querySelector("strong")).toHaveTextContent("strong");
    expect(dom.querySelector("code")).toHaveTextContent("code");
    expect(dom.querySelector("pre code")).toHaveTextContent("const value = 1;");
    expect(dom.querySelector("blockquote")).toHaveTextContent("Quote");
    expect(dom.querySelector("ol")).toHaveTextContent("One");
    expect(dom.querySelector("ul")).toHaveTextContent("A");
    expect(dom.querySelector("a[href='docs/readme.md']")).toHaveTextContent("link");
    expect(dom.querySelector("a[href='https://example.com']")).toHaveTextContent(
      "https://example.com",
    );
    expect(dom.querySelector("hr")).toBeInTheDocument();
    await waitFor(() => {
      expect(dom.querySelector("img[alt='Alt']")).toBeInTheDocument();
    });
    expect(dom.querySelector("table")).toHaveTextContent("C");
    expect(dom.querySelector("li[data-checked='false']")).toHaveTextContent("todo");
    expect(dom.querySelector("li[data-checked='true']")).toHaveTextContent("done");
    expect(dom.querySelector("del")).toHaveTextContent("strike");
    expect(dom).toHaveTextContent("Footnote");
  });

  it.each(unusualMarkdownFixtures)(
    "preserves unsupported or unusual Markdown as text: $name",
    async ({ source, expected }) => {
      const mounted = await mountEditor(source);

      expect(mounted.getMarkdown()).toBe(expected);
      expect(mounted.view.dom).toHaveTextContent(source.replace("\\", ""));
    },
  );

  it("mounts invalid or unusual Markdown input without crashing", async () => {
    const mounted = await mountEditor(`# Edge Input

[unterminated link](

![unterminated image](

| A | B
| --- |
| one

<custom broken

::note{title="Unsupported"}

[^missing`);

    expect(mounted.view.dom).toHaveClass("ProseMirror");
    expect(mounted.view.dom).toHaveTextContent("Edge Input");
    expect(() => mounted.getMarkdown()).not.toThrow();
  });

  it.each([
    "[plain **bold**](https://example.com)",
    "[**bold** plain](https://example.com)",
    "[plain *soft* and ~~strike~~](https://example.com)",
    "[plain `code` and **bold**](https://example.com)",
    "[plain \\*literal\\* and **bold**](https://example.com)",
    '**[plain *soft*](https://example.com "Title")**',
    "[plain **bold**]()",
    "[a](https://example.com) [b](https://example.com)",
    "[one **bold**](first) and [two *soft*](second)",
    "<https://example.com>",
  ])("preserves logical link wrappers in %s", async (source) => {
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it.each([
    "https://example.com",
    "<https://example.com>",
    "<a@b.com>",
    "www.example.com/path",
    "testing@example.com and first.last+tag@example.co.uk",
    "Mixed https://example.com and <https://leafdown.dev>",
    "Parenthesis before the link: (www.example.com)",
    "Visit https://example.com/one, https://example.com/two. and (https://example.com/three).",
    "Balanced path: https://example.com/a(b)c and unmatched path: https://example.com/a(b)).",
    "**https://example.com**",
    "[https://example.com](https://leafdown.dev)",
    "\\<test@example.com>",
    "&lt;https://example.com&gt;",
    "&lt;https://example.com&gt; tail",
    "https://example.com&gt;",
    "test@example.com&gt;",
    "https://example.com&notarealentity;",
    "test@example.com&notarealentity;",
    "&lt;https://example.com&notarealentity;",
    "https://example.com&notarealentity; tail",
    "https://example.com&gt;&notarealentity;",
    "https://example.com&notarealentity;&gt;",
    "https://example.com&copy",
    "https://example.com&#62;",
  ])("keeps the authored autolink form in %s", async (source) => {
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it("writes a bare autolink as a full link once its text stops spelling its target", async () => {
    const mounted = await mountEditor("https://example.com");
    const textPosition = getEditorTextPosition(mounted, "example.com");

    mounted.view.dispatch(mounted.view.state.tr.insertText(" ", textPosition));

    expect(mounted.getMarkdown()).toBe("[https:// example.com](https://example.com)\n");
  });

  it("writes a bare autolink with angle brackets once an edit closes text in on it", async () => {
    const mounted = await mountEditor("tail https://example.com");
    const spacePosition = getEditorTextPosition(mounted, " https://example.com");

    mounted.view.dispatch(mounted.view.state.tr.delete(spacePosition, spacePosition + 1));

    expect(mounted.getMarkdown()).toBe("tail<https://example.com>\n");
  });

  // The angle-bracket fallback writes the very brackets these documents already hold, so the bytes
  // it produces converge while the document has moved to the other autolink form.
  it.each([
    "\\<test@example.com>",
    "&lt;https://example.com&gt;",
    "https://example.com&notarealentity;",
    "https://example.com&gt;&notarealentity;",
  ])("keeps a bare autolink beside a trimmed neighbour across a save in %j", async (source) => {
    const before = await mountEditor(source);
    const after = await mountEditor(before.getMarkdown());

    expect(after.view.state.doc.toJSON()).toEqual(before.view.state.doc.toJSON());
  });

  // A marker beside a literal is one the file may escape, and a literal's target takes a backslash
  // in rather than leaving it out, so an untouched document grew one backslash per save while every
  // save still converged on its own output.
  it.each([
    {
      expected: "<https://example.com>*\n",
      href: "https://example.com",
      source: "https://example.com*",
      text: "https://example.com",
    },
    {
      expected: "<https://example.com>_\n",
      href: "https://example.com",
      source: "https://example.com_",
      text: "https://example.com",
    },
    {
      expected: "<https://example.com>~\n",
      href: "https://example.com",
      source: "https://example.com~",
      text: "https://example.com",
    },
    {
      expected: "<test@example.com>*\n",
      href: "mailto:test@example.com",
      source: "test@example.com*",
      text: "test@example.com",
    },
  ])(
    "keeps the target of a bare autolink an escaped marker follows in $source",
    async ({ expected, href, source, text }) => {
      const first = await mountEditor(source);
      const saved = first.getMarkdown();

      expect(saved).toBe(expected);

      const second = await mountEditor(saved);
      const third = await mountEditor(second.getMarkdown());

      expect(second.getMarkdown()).toBe(saved);
      expect(third.view.state.doc.toJSON()).toEqual(second.view.state.doc.toJSON());
      expect(getEditorLinkHref(third, text)).toBe(href);
    },
  );

  // The cell handler names the pipe beyond a cell's padding as what follows its content.
  it.each([
    {
      name: "a www literal",
      source: "| a                 | b |\n| ----------------- | - |\n| x www.example.com | d |",
    },
    {
      name: "a literal filling its cell",
      source: "| a               | b |\n| --------------- | - |\n| www.example.com | d |",
    },
    {
      name: "a literal ending the row's last cell",
      source: "| a | b                 |\n| - | ----------------- |\n| d | x www.example.com |",
    },
    {
      name: "an https literal",
      source:
        "| a                     | b |\n| --------------------- | - |\n| x https://example.com | d |",
    },
    {
      name: "an email literal",
      source: "| a               | b |\n| --------------- | - |\n| x a@example.com | d |",
    },
    {
      name: "a literal in a header cell",
      source: "| www.example.com | b |\n| --------------- | - |\n| c               | d |",
    },
    {
      name: "a literal ending a row without outer pipes",
      source: "ab | b\n-- | ---------------\ncd | www.example.com",
    },
    {
      name: "a literal set off by a character reference",
      source:
        "| a                     | b |\n| --------------------- | - |\n| &#x20;www.example.com | d |",
    },
    {
      name: "a literal followed by more text",
      source:
        "| a                   | b |\n| ------------------- | - |\n| x www.example.com b | d |",
    },
  ])("writes $name in a table cell as it was authored", async ({ source }) => {
    const { mounted, reopened, saved } = await saveAndReopen(source);

    expect(saved).toBe(`${source}\n`);
    expect(reopened.view.state.doc.toJSON()).toEqual(mounted.view.state.doc.toJSON());
  });

  // A trailing reference is trimmed off an autolink literal on the way back in, so a reference
  // typed after one costs the link neither its bare form nor an escape.
  it("keeps a bare autolink bare once a typed character reference converts after it", async () => {
    const mounted = await mountEditor("https://example.com");

    setSelectionAtDocumentEnd(mounted.view);
    typeText(mounted.view, "&copy;");

    const saved = mounted.getMarkdown();

    expect(saved).toBe("https://example.com&copy;\n");
    expect((await mountEditor(saved)).view.state.doc.toJSON()).toEqual(
      mounted.view.state.doc.toJSON(),
    );
  });

  // Only an alphanumeric name is trimmed, so a converted numeric reference still has to be bounded
  // by angle brackets or the link's target takes it in.
  it.each(["&#169;", "&#xA9;"])(
    "writes a bare autolink with angle brackets once a typed %s converts after it",
    async (typed) => {
      const mounted = await mountEditor("https://example.com");

      setSelectionAtDocumentEnd(mounted.view);
      typeText(mounted.view, typed);

      const saved = mounted.getMarkdown();

      expect(saved).toBe(`<https://example.com>${typed}\n`);

      const reopened = await mountEditor(saved);

      expect(getEditorLinkHref(reopened, "https://example.com")).toBe("https://example.com");
      expect(reopened.getMarkdown()).toBe(saved);
    },
  );

  it("writes a bare autolink with angle brackets once typed reference source stays literal after it", async () => {
    const mounted = await mountEditor("https://example.com");

    setSelectionAtDocumentEnd(mounted.view);
    typeText(mounted.view, "&copy");

    expect(mounted.getMarkdown()).toBe("<https://example.com>&copy\n");
  });

  it("writes a bare autolink with angle brackets once an edit puts text the target takes in after a trimmed run", async () => {
    const mounted = await mountEditor("https://example.com&notarealentity; tail");
    const spacePosition = getEditorTextPosition(mounted, " tail");

    mounted.view.dispatch(mounted.view.state.tr.delete(spacePosition, spacePosition + 1));

    expect(mounted.getMarkdown()).toBe("<https://example.com>&notarealentity;tail\n");
  });

  it("writes a bare autolink with angle brackets once an edit puts a bracket its target takes in after it", async () => {
    const mounted = await mountEditor("https://example.com >tail");
    const spacePosition = getEditorTextPosition(mounted, " >tail");

    mounted.view.dispatch(mounted.view.state.tr.delete(spacePosition, spacePosition + 1));

    expect(mounted.getMarkdown()).toBe("<https://example.com>>tail\n");
  });

  it("writes a bare autolink with angle brackets once an edit stops a following reference from being trimmed", async () => {
    const mounted = await mountEditor("&lt;https://example.com&gt; tail");
    const spacePosition = getEditorTextPosition(mounted, " tail");

    mounted.view.dispatch(mounted.view.state.tr.delete(spacePosition, spacePosition + 1));

    expect(mounted.getMarkdown()).toBe("&lt;<https://example.com>&gt;tail\n");
  });

  it.each([
    "* ```\n  code\n  ```",
    "1. ```\n   code\n   ```",
    // Padding wide enough to hold four spaces past the marker's own one opens indented code, so
    // the item's content boundary and the block's indentation are read off the same run.
    "*     code",
    "1.     code",
    "* | A | B |\n  | - | - |\n  | 1 | 2 |",
    "1. | A | B |\n   | - | - |\n   | 1 | 2 |",
    "* > quoted",
    "1. > quoted",
    "* * child",
    "1. * child",
    "* ## Title",
    "1. ## Title",
    "- ***",
    "1. ***",
  ])("keeps a non-paragraph first child inside its list item in %s", async (source) => {
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it.each([
    "* A\n* B",
    "* A\n\n* B",
    "1. A\n2. B",
    "1. A\n\n2. B",
    "* A\n  ```\n  code\n  ```\n* B",
    "* A\n\n  ```\n  code\n  ```\n\n* B",
    "* [ ] todo\n* [x] done",
    "* [ ] todo\n\n* [x] done",
    "* A\n  * B\n  * C\n* D",
  ])("keeps the authored list tightness in %j", async (source) => {
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it("keeps an empty list item empty", async () => {
    const mounted = await mountEditor("* first\n*\n* third");

    expect(mounted.getMarkdown()).toBe("* first\n*\n* third\n");
  });

  it.each([
    "[plain\nlabel](docs/readme.md)",
    '[**bold** and\n*soft*](docs/readme.md "Title")',
    "**[plain *soft*\nlabel](docs/readme.md)**",
  ])("preserves multiline logical link wrappers in %s", async (source) => {
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it.each([
    "**[a b](./doc.md)**",
    "*[a b](./doc.md)*",
    "~~[a b](./doc.md)~~",
    "~~[`a b`](./doc.md)~~",
  ])("keeps a mark wrapping a whole link outside the link in %s", async (source) => {
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it.each([
    { expected: "**[a b](./doc.md)**", source: "**[**a** b](./doc.md)**" },
    { expected: "**[a b c](./doc.md)**", source: "**[a **b** c](./doc.md)**" },
    { expected: "**bold [a b](./doc.md) tail**", source: "**bold [**a** b](./doc.md) tail**" },
    { expected: "*[a b](./doc.md)*", source: "*[*a* b](./doc.md)*" },
    { expected: "~~[a b](./doc.md)~~", source: "~~[~~a~~ b](./doc.md)~~" },
    { expected: "**[a b](./doc.md)**", source: "**[a **b**](./doc.md)**" },
    { expected: "**[*a* b](./doc.md)**", source: "**[*a* b](./doc.md)**" },
    { expected: "**~~a b~~**", source: "~~**a b**~~" },
  ])("keeps the wrapping mark of $source", async ({ expected, source }) => {
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(`${expected}\n`);
  });

  it.each([
    "[**bold** ![alt](./pic.png)](./doc.md)",
    "[![alt](./pic.png) **bold**](./doc.md)",
    "[*soft* ![a](./a.png) `code`](./doc.md)",
    "[**bold**\n![alt](./pic.png)](./doc.md)",
  ])("preserves logical link wrappers around images in %s", async (source) => {
    mockTauriApiCommand("resolveMarkdownImageTarget", () => ({
      kind: "renderable",
      path: "C:/Notes/pic.png",
    }));

    const mounted = await mountEditor(source, createMarkdownReferenceContext());

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it.each([
    "[label[^note]](./doc.md)",
    "[**bold** label[^note]](./doc.md)",
    "[**bold**[^note]](./doc.md)",
    "**[label[^note]](./doc.md)**",
  ])("preserves logical link wrappers around footnote references in %s", async (source) => {
    const mounted = await mountEditor(`${source}\n\n[^note]: Detail`);

    expect(mounted.getMarkdown()).toBe(`${source}\n\n[^note]: Detail\n`);
  });

  // A placeholder is a private-use opening that spells its index, padded to the width of the source
  // it stands for, so text holding the first few openings padded past any fixture's width holds
  // every placeholder those openings could spell.
  const placeholders = [0, 1, 2, 3]
    .map((index) =>
      String.fromCharCode(0xe000, 0xe002 + index).padEnd(64, String.fromCharCode(0xe001)),
    )
    .join(" ");

  it.each([
    `[before](https://example.com/${placeholders}) [plain **bold**](target)`,
    `[before](https://example.com "${placeholders}") [plain **bold**](target)`,
    `${placeholders} [plain **bold**](target) [**second** link\nlines](target)`,
    `[plain **bold** ${placeholders}](target)`,
  ])("avoids logical-link placeholder collisions in %s", async (source) => {
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });
});

// Each fixture is the source that produces the document, so a case that must lose an escape is
// written with the one it loses.
describe("Escape precision", () => {
  it.each([
    { saved: "garden_sensor_name", source: "garden\\_sensor\\_name" },
    { saved: "sensor.reading_value", source: "sensor.reading\\_value" },
    { saved: "foo__bar__baz", source: "foo\\_\\_bar\\_\\_baz" },
    { saved: "snake_case_ trailing", source: "snake\\_case\\_ trailing" },
    { saved: "*opening-only asterisk emphasis", source: "\\*opening-only asterisk emphasis" },
    { saved: "closing-only asterisk emphasis*", source: "closing-only asterisk emphasis\\*" },
    { saved: "a * b * c", source: "a \\* b \\* c" },
    { saved: "text with [ bracket", source: "text with \\[ bracket" },
    { saved: "text with ] bracket", source: "text with ] bracket" },
    {
      saved: "\\[intentionally literal](garden.md)",
      source: "\\[intentionally literal]\\(garden.md)",
    },
    {
      saved: "!\"#$%&'()*+,-./:;<=>?@[\\\\]^_`{|}~",
      source:
        "\\!\\\"\\#\\$\\%\\&\\'\\(\\)\\*\\+\\,\\-\\.\\/\\:\\;\\<\\=\\>\\?\\@\\[\\\\\\]\\^\\_\\`\\{\\|\\}\\~",
    },
    // `mdast-util-gfm-autolink-literal` escapes `.` and `@` around any word-shaped run beside a
    // `www` or protocol lead, even where the run cannot pass its own domain check and can never
    // read as a link, so the escape guards against a risk that is not present.
    { saved: "name@example", source: "name\\@example" },
    { saved: "a@b", source: "a\\@b" },
    { saved: "www.example_.com", source: "www\\.example\\_.com" },
    // A mark holds only a fragment of its line, so the `[` escapes stay while the `(` relaxes:
    // the `\[` alone already keeps the run literal.
    { saved: "**\\[a](b)**", source: "**\\[a]\\(b)**" },
    { saved: "*text \\[a](b) more*", source: "*text \\[a]\\(b) more*" },
    { saved: "**a \\[x](y) b**", source: "**a \\[x]\\(y) b**" },
    { saved: "~~\\[a](b)~~", source: "~~\\[a]\\(b)~~" },
    { saved: "***\\[a](b)***", source: "***\\[a]\\(b)***" },
    {
      saved: "| bed         |\n| ----------- |\n| **\\[a](b)** |",
      source: "| bed |\n| --- |\n| **\\[a]\\(b)** |",
    },
    // The enclosing delimiters pair only with a run of their own character, so the other
    // attention character has no counterpart to reach and keeps no escape.
    { saved: "**_a**", source: "**\\_a**" },
    { saved: "**a_**", source: "**a\\_**" },
    { saved: "*_a*", source: "*\\_a*" },
    { saved: "~~_a~~", source: "~~\\_a~~" },
    { saved: "[_a](u)", source: "[\\_a](u)" },
    { saved: "__*a__", source: "__\\*a__" },
    // A construct on the line writes its own delimiters and its content, so a marker reaches a
    // counterpart through what a sibling spells rather than through the sibling merely being there.
    { saved: "[a](b)*", source: "[a](b)\\*" },
    { saved: "[a](b)_", source: "[a](b)\\_" },
    { saved: "[a](b)~", source: "[a](b)\\~" },
    { saved: "<https://example.com>*", source: "<https://example.com>\\*" },
    { saved: "~**Bold** plain", source: "\\~**Bold** plain" },
    { saved: "`**Bold** plain", source: "\\`**Bold** plain" },
    // A counterpart the line does spell keeps the escape, whether a construct writes it as a
    // delimiter, holds it in its content, or writes an output the tree cannot be read for.
    { saved: "*em*x\\*", source: "*em*x\\*" },
    { saved: "![alt](x.png)\\*", source: "![alt](x.png)\\*" },
    // A run flush against a span's delimiters is not standing opposite them: the two spell one
    // longer run, and the surplus the span's own pairing leaves over is literal without a
    // backslash. The counterpart is looked for past the span instead.
    { saved: "***strong**", source: "\\***strong**" },
    { saved: "**strong***", source: "**strong**\\*" },
    { saved: "___strong__", source: "\\___strong__" },
    { saved: "__strong___", source: "__strong__\\_" },
    { saved: "***em*", source: "\\*\\**em*" },
    { saved: "**strong***trailing", source: "**strong**\\*trailing" },
    { saved: "x***strong**", source: "x\\***strong**" },
    // The sum of the two runs decides whether CommonMark pairs them at all, and the span's far
    // delimiters can open wherever the text past them admits it, so a sum of three keeps the
    // escape it cannot be shown to have outgrown.
    { saved: "\\**em*", source: "\\**em*" },
    // Two runs the same text holds are measured by that same sum, and here both parts are known,
    // so a pair the sum rules out leaves the run literal without a backslash. GFM lets a run
    // facing a tilde play both parts, which is the condition the sum is stated under.
    { saved: "~**a*", source: "~\\*\\*a*" },
    { saved: "x****strong**", source: "x\\*\\*\\*\\*strong**" },
    // A delimiter inside the span could take the pairing the merged run is measured against, and
    // one on the other side of the run is a counterpart the merge does not hide.
    { saved: "**bold *and* italic**\\*", source: "**bold *and* italic**\\*" },
    { saved: "\\***strong** and *em*", source: "\\***strong** and *em*" },
    // GFM closes a strikethrough only with a run of its own length, so a tilde run a literal tilde
    // lengthens spells nothing and the escape is what holds it.
    { saved: "~~strike~~\\~", source: "~~strike~~\\~" },
    // The line a mark sits on decides the bracket, so a `[` no `]` can reach loses its escape
    // inside the mark exactly as it does outside one.
    { saved: "**text with [ bracket**", source: "**text with \\[ bracket**" },
    { saved: "~~text with [ bracket~~", source: "~~text with \\[ bracket~~" },
    { saved: "*a **b** [ c*", source: "*a **b** \\[ c*" },
    // A code span closes on a run of the opening run's own length, so an opener with no closer, a
    // closer with no opener, and a mismatched pair are all literal where they sit.
    { saved: "a ` b", source: "a \\` b" },
    { saved: "`opening-only backtick", source: "\\`opening-only backtick" },
    { saved: "closing-only backtick`", source: "closing-only backtick\\`" },
    { saved: "a `` b", source: "a \\`\\` b" },
    { saved: "one opens but two close: ` a ``", source: "one opens but two close: \\` a \\`\\`" },
    // Block structure bounds the search: a span never crosses out of the block that opened it, so
    // two list items, two paragraphs, and a heading each answer only for their own.
    {
      saved: "- `a code span does not\n- cross a list-item boundary`",
      source: "- \\`a code span does not\n- cross a list-item boundary\\`",
    },
    {
      saved: "this ` does not cross\n\na paragraph boundary `",
      source: "this \\` does not cross\n\na paragraph boundary \\`",
    },
    { saved: "# a ` b", source: "# a \\` b" },
    { saved: "> a ` b", source: "> a \\` b" },
    { saved: "| a     |\n| ----- |\n| x ` y |", source: "| a |\n| --- |\n| x \\` y |" },
    // Escaping the opening run already breaks the pair, so the run it can no longer reach drops
    // its own escape.
    { saved: "\\`not code`", source: "\\`not code\\`" },
    { saved: "a \\`\\` b `` c", source: "a \\`\\` b \\`\\` c" },
    { saved: "a \\` b \\` c ` d", source: "a \\` b \\` c \\` d" },
    // A run three markers long spells a code fence only where a line starts at it, and only where
    // the rest of that line holds no backtick, which the info string of a backtick fence admits
    // none of.
    { saved: "a ``` b", source: "a \\`\\`\\` b" },
    {
      saved: "``` language`with-backtick",
      source: "\\`\\`\\` language\\`with-backtick",
    },
    // The assembled document decides a run whose block a construct shares, since a construct
    // writes delimiters of its own that the tree cannot be read for.
    { saved: "[a](b) c ` d", source: "[a](b) c \\` d" },
    { saved: "`code` a ` b", source: "`code` a \\` b" },
    { saved: "*a ` b*", source: "*a \\` b*" },
    { saved: "a \\` [b](c) ` d", source: "a \\` [b](c) \\` d" },
    // A tilde run reaches a counterpart only through a run of its own length, so an opener with no
    // closer, a closer with no opener, and a mismatched pair all stay literal where they sit.
    {
      saved: "~opening-only single-tilde strikethrough",
      source: "\\~opening-only single-tilde strikethrough",
    },
    {
      saved: "closing-only double-tilde strikethrough~~",
      source: "closing-only double-tilde strikethrough\\~\\~",
    },
    {
      saved: "~single tilde opens but double tildes close~~",
      source: "\\~single tilde opens but double tildes close\\~\\~",
    },
    {
      saved: "~ opening space~ and ~closing space ~ remain literal.",
      source: "\\~ opening space\\~ and \\~closing space \\~ remain literal.",
    },
    {
      saved: "Inline ~~~three tildes do not strike~~~ remains literal.",
      source: "Inline \\~\\~\\~three tildes do not strike\\~\\~\\~ remains literal.",
    },
    {
      saved: "Empty candidates: ~~ and ~~~~ remain literal inline text.",
      source: "Empty candidates: \\~\\~ and \\~\\~\\~\\~ remain literal inline text.",
    },
    {
      saved: "This ~~does not cross\n\na paragraph boundary~~.",
      source: "This \\~\\~does not cross\n\na paragraph boundary\\~\\~.",
    },
    // Escaping the opener already breaks the pair, so the run it can no longer reach drops its own
    // escape. The third run below reaches neither escaped run before it.
    {
      saved: "\\~not single-tilde strikethrough~",
      source: "\\~not single-tilde strikethrough\\~",
    },
    {
      saved: "\\~\\~not double-tilde strikethrough~~",
      source: "\\~\\~not double-tilde strikethrough\\~\\~",
    },
    { saved: "\\*not emphasis*", source: "\\*not emphasis\\*" },
    { saved: "\\_\\_not strong emphasis__", source: "\\_\\_not strong emphasis\\_\\_" },
    { saved: "[\\*a*](u)", source: "[\\*a\\*](u)" },
    { saved: "\\~a\\~b~", source: "\\~a\\~b\\~" },
    // An autolink needs a scheme of two to thirty-two characters, and a tag name admits neither a
    // `.` nor a `:`, so neither construct can open where the angle brackets sit.
    { saved: "<a:too-short>", source: "\\<a:too-short>" },
    { saved: "<foo.bar.baz>", source: "\\<foo.bar.baz>" },
    { saved: "<a.b>", source: "\\<a.b>" },
    {
      saved: "<abcdefghijklmnopqrstuvwxyzabcdefg:thirty-three>",
      source: "\\<abcdefghijklmnopqrstuvwxyzabcdefg:thirty-three>",
    },
    // A bracket run closes no link when the destination is never closed, the reference label is
    // never closed, or no definition resolves the label.
    { saved: "[missing destination](", source: "\\[missing destination]\\(" },
    { saved: "[full reference][unclosed", source: "\\[full reference]\\[unclosed" },
    { saved: "[collapsed reference][", source: "\\[collapsed reference]\\[" },
    { saved: "[missing destination]", source: "\\[missing destination]" },
    { saved: "[reference][label]", source: "\\[reference]\\[label]" },
    { saved: "**[reference][label]**", source: "**\\[reference]\\[label]**" },
    // The line decides a construct a sibling interrupts. A bare autolink leaves the `<` alone in
    // its own node, and raw HTML does the same, so neither is decidable from that node.
    { saved: "<https://example.com path>", source: "\\<https://example.com path>" },
    { saved: "<https://example.com", source: "\\<https://example.com" },
    {
      saved: "<data:text/html,<script>alert(1)</script>>",
      source: "\\<data:text/html,<script>alert(1)</script>>",
    },
    // The `]` on the far side of the mark closes nothing, since no definition resolves the label
    // it would spell.
    {
      saved: "**text with [ bracket** and ] after",
      source: "**text with \\[ bracket** and ] after",
    },
    // A tail that never closes its destination or its title closes no link either.
    {
      saved: "[Unbalanced](garden(section.md)",
      source: "\\[Unbalanced](garden(section.md)",
    },
    {
      saved: "[angle destination](<destination.md)",
      source: "\\[angle destination](<destination.md)",
    },
    {
      saved: "![angle image destination](<image.png)",
      source: "!\\[angle image destination](<image.png)",
    },
    {
      saved: '[double-quoted title](garden.md "unclosed)',
      source: '\\[double-quoted title](garden.md "unclosed)',
    },
    {
      saved: "[single-quoted title](garden.md 'unclosed)",
      source: "\\[single-quoted title](garden.md 'unclosed)",
    },
    {
      saved: "[parenthesized title](garden.md (unclosed)",
      source: "\\[parenthesized title](garden.md (unclosed)",
    },
    {
      saved: '![unclosed image title](garden.png "unclosed)',
      source: '!\\[unclosed image title](garden.png "unclosed)',
    },
    // A link that forms leaves every opener before it inactive, so a bracket run wrapping one can
    // never become a link of its own.
    {
      saved: "[outer [inner](inner.md) text](outer.md)",
      source: "\\[outer [inner](inner.md) text]\\(outer.md)",
    },
    { saved: "*a [ b* [link](u)", source: "*a \\[ b* [link](u)" },
    // A `&` only opens a reference. One that never closes, names nothing, or overruns its digit
    // budget is ordinary text.
    { saved: "&copy no semicolon", source: "&copy no semicolon" },
    { saved: "&MadeUpEntity; names nothing", source: "&MadeUpEntity; names nothing" },
    { saved: "&123; is not a name", source: "&123; is not a name" },
    { saved: "&#; and &#x; hold no digits", source: "&#; and &#x; hold no digits" },
    { saved: "&#12345678; overruns eight digits", source: "&#12345678; overruns eight digits" },
    { saved: "&#x1234567; overruns seven digits", source: "&#x1234567; overruns seven digits" },
    // An ATX heading needs a separator after its hashes and admits no more than six of them.
    { saved: "#no separator", source: "\\#no separator" },
    { saved: "####### seven hashes", source: "\\####### seven hashes" },
    // A list marker admits no more than nine digits, and only a list starting at one interrupts a
    // paragraph.
    {
      saved: "1234567890. ten digits remain paragraph text",
      source: "1234567890\\. ten digits remain paragraph text",
    },
    {
      saved: "1234567890) ten digits remain paragraph text",
      source: "1234567890\\) ten digits remain paragraph text",
    },
    {
      saved: "does not interrupt:\n2. remains paragraph text",
      source: "does not interrupt:\n2\\. remains paragraph text",
    },
    {
      saved: "does not interrupt:\n2) remains paragraph text",
      source: "does not interrupt:\n2\\) remains paragraph text",
    },
    // A marker with nothing between it and its content opens no list item at all.
    { saved: "does not interrupt:\n1)item", source: "does not interrupt:\n1\\)item" },
    // A thematic break spends three markers, so a shorter run is ordinary text wherever it sits.
    { saved: "**", source: "\\*\\*" },
    { saved: "_", source: "\\_" },
    { saved: "__", source: "\\_\\_" },
    { saved: "_ _", source: "\\_ \\_" },
    { saved: "a paragraph line\n**", source: "a paragraph line\n\\*\\*" },
    // The three are counted across the line rather than inside one run of it, and only the run
    // the line starts with stands where the break could open.
    { saved: "\\*\\* *", source: "\\*\\* \\*" },
    { saved: "\\* * *", source: "\\* \\* \\*" },
    { saved: "\\_ _ _", source: "\\_ \\_ \\_" },
    // An underscore opens no bullet marker, so a run standing off a span of its own character is
    // held by nothing once the line it shares spells fewer than three markers.
    { saved: "_ __a__", source: "\\_ __a__" },
    // A hyphen opens a bullet item with a separator after it, a thematic break with three across
    // the line, and a setext underline or a delimiter row under a line of its own block. A run
    // that reaches none of them is text as written, at the top level and inside a container that
    // writes no marker onto the line.
    { saved: "--", source: "\\--" },
    { saved: "-- more text", source: "\\-- more text" },
    { saved: "----- more text", source: "\\----- more text" },
    { saved: "-:", source: "\\-:" },
    { saved: "-|x", source: "\\-|x" },
    { saved: "> --", source: "> \\--" },
    { saved: "- > --", source: "- > \\--" },
    { saved: "[^1]: --\n\ntext[^1]", source: "[^1]: \\--\n\ntext[^1]" },
    { saved: "- a\n\n  --", source: "- a\n\n  \\--" },
    // A line the run does not fill can be neither underline nor delimiter row, so a continuation
    // line relaxes on the same terms as a block's first.
    { saved: "text\n-- more", source: "text\n\\-- more" },
    // Only the delimiter row has to stay broken for the table not to form, since a header row
    // takes any content at all.
    { saved: "-|x\n\\-|-", source: "\\-|x\n\\-|-" },
    // A list item's own marker stands on the line ahead of the run, and the break it can complete
    // there takes precedence over the item, so the run relaxes only where no break can form.
    { saved: "- -- more text", source: "- \\-- more text" },
    // A table needs a delimiter row whose cell count matches the header row above it.
    {
      saved: "| Header | Cells |\n| --- |\n| mismatch | stays text |",
      source: "\\| Header | Cells |\n\\| --- |\n\\| mismatch | stays text |",
    },
    {
      saved: "| No delimiter row | so these lines |\n| stay paragraph text | with pipes |",
      source: "\\| No delimiter row | so these lines |\n\\| stay paragraph text | with pipes |",
    },
    // A container prefixes every line of the paragraph it holds, which the cell count reads past.
    {
      saved: "> | Header | Cells |\n> | --- |",
      source: "> \\| Header | Cells |\n> \\| --- |",
    },
    {
      saved: "* | Header | Cells |\n  | --- |",
      source: "* \\| Header | Cells |\n  \\| --- |",
    },
    { saved: "> quoted\n> 2. remains paragraph", source: "> quoted\n> 2\\. remains paragraph" },
    { saved: "> #no separator", source: "> \\#no separator" },
    // A backslash spells a hard break only where a line of the same block follows the one it
    // closes, and a block's last line has none, so the character there is literal as written
    // and as escaped, at the document root and inside a container.
    {
      saved: "a paragraph ending in a backslash\\",
      source: "a paragraph ending in a backslash\\\\",
    },
    {
      saved: "> a quoted line ending in a backslash\\",
      source: "> a quoted line ending in a backslash\\\\",
    },
    { saved: "- an item ending in a backslash\\", source: "- an item ending in a backslash\\\\" },
    {
      saved: "# a heading ending in a backslash\\",
      source: "# a heading ending in a backslash\\\\",
    },
    // Only the line a block ends on relaxes; the lines above it still carry breaks.
    {
      saved: "a line\nand a backslash ending the last one\\",
      source: "a line\nand a backslash ending the last one\\\\",
    },
    // The escape a second backslash needs is the one holding it out of the first, which the
    // end of the block leaves in place.
    {
      saved: "two backslashes end this line\\\\\\",
      source: "two backslashes end this line\\\\\\\\",
    },
  ])("writes $saved without an escape it does not need", async ({ saved, source }) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${saved}\n`);
  });

  it.each([
    "\\*not emphasis*",
    "_\\*\\*a*",
    "\\*\\*not strong emphasis**",
    "\\_not emphasis_",
    "\\_\\_not strong emphasis__",
    "\\* not a list item",
    "1\\. not a list item",
    "\\*\\*\\*",
    "\\_\\_\\_",
    // A thematic break interrupts a paragraph, so a continuation line spending three needs it too.
    "a paragraph line\n\\*\\*\\*",
    "\\# not a heading",
    "\\> not a quote",
    "\\- not a list item",
    // A hyphen keeps its backslash wherever the line it opens spells a construct: a bullet item
    // with or without content, a thematic break counted across the line, a setext underline or a
    // delimiter row under a line of the same block, and a run a list marker completes a break for.
    "\\-",
    "\\---",
    "\\- - -",
    "text\n\\--",
    "> text\n> \\--",
    "- text\n  \\--",
    "a|b\n\\-|-",
    "a|b\n\\-:|:-",
    "- \\--",
    "- \\-----",
    "* \\--",
    "1. \\--",
    "> - \\--",
    "- - \\--",
    "\\[intentionally literal](garden.md)",
    "!\\[intentionally literal](garden.png)",
    "\\![literal bang before a live link](garden.png)",
    "\\`not code`",
    "\\~\\~not strikethrough~~",
    "\\<span>not html\\</span>",
    "| bed         |\n| ----------- |\n| alpha\\|beta |",
    "a \\ b",
    "C:\\Users\\me",
    "\\\\#",
    "\\\\[",
    // A `]` later on the line still closes a `[` inside a mark, wherever the two sit.
    "**\\[a** b](c)",
    // A mark inside the candidate does not put the rest of the tag out of reach.
    '\\<a href="**x**">',
    "\\<https://example.com/**a**>",
    "**\\[intentionally literal](garden.md)**",
    // A well-formed construct held as literal text keeps the escape that holds it there.
    "\\<https://example.com>",
    "\\<div>",
    '\\<a href="garden.md">',
    "\\<!-- comment -->",
    "\\[label](target.md)",
    "!\\[label](target.png)",
    // The same tails, closed. A destination may balance its own parentheses, may be empty, and may
    // hold a space inside angle brackets; a title closes in any of its three forms.
    "\\[Balanced](garden(section(one)).md)",
    "\\[Empty destination]()",
    "\\[angle destination](<folder name/file.md>)",
    '\\[Double quote](garden.md "Garden")',
    "\\[Single quote](garden.md 'Garden')",
    "\\[Parentheses](garden.md (Garden))",
    // No link-reference definition survives the editor, so a footnote definition is the one
    // resolvable label a document can still hold.
    "\\[^1] literal\n\n[^1]: Footnote text",
    // Whitespace between a run and the span beside it keeps them two runs rather than one, so the
    // run is still a bullet marker on its own and the span is not what holds it literal.
    "\\* **a**",
    // The enclosing delimiters remain available counterparts for a run of the same character.
    "**\\*a**",
    "**\\*opening-only asterisk**",
    "**text \\*mid asterisk**",
    "[\\*a*](u)",
    // A link label is closed by its own `](`, which no relaxation may assume away.
    "[x \\[ y](u)",
    "[x \\] y](u)",
    // Equal-length tilde runs reach each other, and a strikethrough's own delimiters stay reachable
    // from the text it wraps.
    "\\~not single-tilde strikethrough~",
    "\\~\\~not double-tilde strikethrough~~",
    "~~a\\~b~~",
    // The third run reaches neither escaped run before it, so two escapes hold the whole line.
    "\\~a\\~b~",
    // Three tildes at the start of a line open a code fence.
    "\\~\\~\\~",
    // So do three backticks, wherever a line can start, including one a paragraph continues onto
    // and one a container writes a prefix in front of. The escape is kept for a run the assembled
    // document decides, where the prefix cannot be told from the text a line holds.
    "\\`\\`\\`",
    "a paragraph line\n\\`\\`\\`",
    "> \\`\\`\\`",
    "[a](b) \\`\\`\\` c",
    // A run the block answers keeps its escape, whether the counterpart is literal text or the
    // delimiters a real code span writes.
    "a \\` b ` c",
    "a \\` b `code`",
    // A reference that would form on the next read has to stay broken, or two saves decode it.
    "\\&copy;",
    "\\&AElig;",
    "\\&amp;",
    "\\&#169;",
    "\\&#xA9;",
    // U+0000 is a well-formed reference; CommonMark decodes it to U+FFFD rather than rejecting it.
    "\\&#0;",
    // Hashes followed by a separator open a heading, and the end of the line separates as a space
    // does. Six is the last depth a heading admits.
    "\\###### six hashes",
    "\\#\nsecond line",
    // A backslash on the opening run is what holds a pair apart, and the closing run needs none
    // once that opener has stopped being a delimiter. The sum rule spares a pair whose lengths are
    // both multiples of three, and reaches none whose sum is not a multiple of three at all.
    "a\\*\\*\\*b***",
    "a\\*\\*b**",
    // At the start of a block any start number opens a list; on a continuation line only one
    // interrupts the paragraph.
    "2\\. not an ordered list item",
    "2\\) not an ordered list item",
    "123456789\\. nine digits",
    "does not interrupt:\n1\\. item",
    "does not interrupt:\n1\\) item",
    // The delimiter row matches the header row above it, so both rows open a table. Inside a
    // container the rows are counted past the prefix, which a list marker shares a width with.
    "\\| a | b |\n\\| --- | --- |",
    "> \\| a | b |\n> \\| --- | --- |",
    "* \\| a | b |\n  \\| --- | --- |",
    "* 2\\. not a nested ordered list",
    // A line of the same block under it is what makes a backslash a break, so a literal one
    // there keeps the escape holding it apart from the break it would otherwise spell. A
    // backslash a break or a mark follows keeps the escape holding it out of that character.
    "a\\\\\nb",
    "a\\\\\\\nb",
    "a\\\\*b*",
    "*a\\\\*",
  ])("keeps the escape the document needs in %j", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it("keeps emphasis next to a literal underscore and asterisk", async () => {
    const mounted = await mountEditor("_**underscore and one asterisk stay literal*");

    expect(mounted.view.dom.querySelector("em")?.textContent).toBe(
      "underscore and one asterisk stay literal",
    );
    expect(mounted.getMarkdown()).toBe("_\\**underscore and one asterisk stay literal*\n");

    const reopened = await mountEditor(mounted.getMarkdown());

    expect(reopened.view.state.doc.toJSON()).toEqual(mounted.view.state.doc.toJSON());
  });

  // Both spellings of a surplus delimiter reopen as the same document, which is why neither the
  // corpus round trip nor the document-preservation guard can see the escape. These rows assert
  // the bytes and the document together, so a relaxation that damaged the document fails here
  // rather than converging on its own output.
  it.each([
    "***strong**",
    "**strong***",
    "___strong__",
    "__strong___",
    "***em*",
    "****em*",
    "**strong***trailing",
    "x***strong**",
    "x___strong__",
    // A run the sum rule leaves nothing to pair with reopens as its own text whether or not a
    // backslash holds it, which is the same blind spot.
    "~**tilde and asterisks stay literal*",
    "x****strong**",
    // A backtick nothing can close reopens as its own text whether or not a backslash holds it,
    // which is the same blind spot, in the block that opened it and in the line a fence would take.
    "a ` b",
    "`unclosed",
    "- `a code span does not\n- cross a list-item boundary`",
    "\\`not code`",
    "a ``` b",
    "``` language`with-backtick",
    "[a](b) c ` d",
    "`code` a ` b",
    // A hyphen run that opens no block reopens as its own text whether or not a backslash holds
    // it, which is the same blind spot, at the top level and inside a container.
    "--",
    "-- more text",
    "-|x",
    "> --",
    "- -- more text",
    // A marker run too short to open a thematic break reopens as its own text whether or not a
    // backslash holds it, which puts it in the same blind spot.
    "**",
    "_",
    "__",
    "_ _",
    "_ __a__",
    "\\*\\*\\*",
    "\\_\\_\\_",
    "\\* * *",
    // A backslash ending a block's last line reopens as its own text whether or not a
    // backslash holds it, which is the same blind spot, at the document root and inside
    // every container.
    "The final backslash is at the end of the block and file.\\",
    "> a quoted line ending in a backslash\\",
    "- an item ending in a backslash\\",
    "- an item\n\n  whose second block ends in a backslash\\",
    "- > a quote inside an item ending in a backslash\\",
    "# a heading ending in a backslash\\",
    "[^1]: a footnote definition ending in a backslash\\",
    // An underline is not a line of the heading's content, and neither is a block written on
    // the line under a paragraph it interrupts, so a backslash above either closes its block.
    "an underlined heading ending in a backslash\\\n---",
    "a paragraph ending in a backslash\\\n# an adjacent heading",
    "- a\\\n- b",
  ])("writes %j as authored and reopens it as the same document", async (source) => {
    const mounted = await mountEditor(`${source}\n`);
    const document: unknown = mounted.view.state.doc.toJSON();

    expect(mounted.getMarkdown()).toBe(`${source}\n`);

    const reopened = await mountEditor(mounted.getMarkdown());

    expect(reopened.view.state.doc.toJSON()).toEqual(document);
  });
});

// A label whose formatting is mixed is written on its own and stood into its block as a
// placeholder, so each fixture pairs it with the uniform label that takes the ordinary path.
describe("Escapes inside a mixed-format link label", () => {
  it.each([
    "a [**a** \\] b](./doc.md) c",
    "a [a \\] b](./doc.md) c",
    "a [**a** \\[x b](./doc.md) c",
    "a [a \\[x b](./doc.md) c",
    "a [**a** \\[x\\] \\]y\\[ b](./doc.md) c",
    "a [**a** b\\]](./doc.md) c",
    "> a [**a** \\] b](./doc.md) c",
    "- a [**a** \\] b](./doc.md) c",
    "a [**a** \\] b\nc](./doc.md) d",
    "# a [**a** \\] b](./doc.md) c",
    "x[^f]\n\n[^f]: a [**a** \\] b](./doc.md) c",
    // A cell writes its own delimiter, which the label has to hold literal as any other cell content
    // does, and the column is as wide as the source the link is written with.
    "| h                          |\n| -------------------------- |\n| a [**b** \\| c](./doc.md) d |",
    "| h                          |\n| -------------------------- |\n| a [**b** \\` c](./doc.md) d |",
    "| h                          |\n| -------------------------- |\n| a [**b** \\] c](./doc.md) d |",
  ])("writes %j as authored and reopens it as the same document", async (source) => {
    const mounted = await mountEditor(`${source}\n`);
    const document: unknown = mounted.view.state.doc.toJSON();

    expect(mounted.getMarkdown()).toBe(`${source}\n`);

    const reopened = await mountEditor(mounted.getMarkdown());

    expect(reopened.view.state.doc.toJSON()).toEqual(document);
  });

  // An escape the label has no use for is dropped here as it is anywhere else: a `(` closes nothing
  // where the `]` before it is held literal.
  it.each([
    {
      saved: "a [**a** \\](x) b](./doc.md) c",
      source: "a [**a** \\]\\(x) b](./doc.md) c",
    },
    {
      saved: "a [a \\](x) b](./doc.md) c",
      source: "a [a \\]\\(x) b](./doc.md) c",
    },
  ])("writes $source as $saved", async ({ saved, source }) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${saved}\n`);
  });

  // The standard is the label the ordinary path writes: the same text under one formatting reaches
  // the same file. A run of attention markers is the exception, where a mixed label keeps an escape
  // the ordinary path finds a use for dropping; it holds the same text either way.
  it.each([
    "\\]",
    "\\[x",
    "\\[x\\]",
    "[x]",
    "\\]\\(x)",
    "\\`",
    "`",
    "\\_x\\_",
    "&copy;",
    "\\&copy;",
    "a](b)",
    "#x",
  ])("writes %j in a mixed-format label as it writes it in a uniform one", async (interior) => {
    const write = async (label: string) => {
      const mounted = await mountEditor(`a [${label}](./doc.md) d\n`);

      return mounted.getMarkdown();
    };

    expect((await write(`**b** ${interior} c`)).replace("**b**", "b")).toBe(
      await write(`b ${interior} c`),
    );
  });

  // A cell decides an escape against its own delimiter, so the pair is written there as well.
  it.each(["\\]", "\\|", "\\`", "`", "\\[x", "[x]", "a](b)"])(
    "writes %j in a mixed-format label in a table cell as it writes it in a uniform one",
    async (interior) => {
      const write = async (label: string) => {
        const mounted = await mountEditor(`| h |\n| - |\n| a [${label}](./doc.md) d |\n`);

        return mounted.getMarkdown().replaceAll(/[ -]+\|/gu, "|");
      };

      expect((await write(`**b** ${interior} c`)).replace("**b**", "b")).toBe(
        await write(`b ${interior} c`),
      );
    },
  );

  it("keeps the link an escaped bracket holds together", async () => {
    const mounted = await mountEditor("a [**a** \\] b](./doc.md) c\n");
    const { saved, reopened } = await saveAndReopen("a [**a** \\] b](./doc.md) c\n");
    const linkTexts: string[] = [];

    reopened.view.state.doc.descendants((node) => {
      if (node.marks.some((mark) => mark.type.name === "link")) {
        linkTexts.push(node.text ?? "");
      }

      return true;
    });

    expect(saved).toBe("a [**a** \\] b](./doc.md) c\n");
    expect(linkTexts.join("")).toBe("a ] b");
    expect(mounted.view.state.doc.toJSON()).toEqual(reopened.view.state.doc.toJSON());
  });
});

// A mixed-format link's text is written apart from the rest of the link, so what follows the text
// has to keep the cell's delimiter literal on its own.
describe("Escapes after a mixed-format link's text in a table cell", () => {
  const createTable = (cell: string) =>
    `| ${"h".padEnd(cell.length)} | i |\n| ${"-".repeat(cell.length)} | - |\n| ${cell} | x |\n`;
  const createHeaderTable = (cell: string) =>
    `| ${cell} | i |\n| ${"-".repeat(cell.length)} | - |\n| ${"x".padEnd(cell.length)} | y |\n`;

  it.each([
    { name: "a destination", source: createTable(String.raw`a [**b** c](./a\|b.md) d`) },
    { name: "a title", source: createTable(String.raw`a [**b** c](./doc.md "t\|u") d`) },
    {
      name: "a destination and a title",
      source: createTable(String.raw`a [**b** c](./a\|b.md "t\|u") d`),
    },
    {
      name: "a destination in a header cell",
      source: createHeaderTable(String.raw`a [**b** c](./a\|b.md) d`),
    },
  ])(
    "writes the escaped pipe in $name as authored and reopens the same row",
    async ({ source }) => {
      const mounted = await mountEditor(source);
      const document: unknown = mounted.view.state.doc.toJSON();

      expect(mounted.getMarkdown()).toBe(source);

      const reopened = await mountEditor(mounted.getMarkdown());

      expect(reopened.view.state.doc.toJSON()).toEqual(document);
    },
  );

  it.each([String.raw`(./a\|b.md)`, String.raw`(./doc.md "t\|u")`])(
    "writes %j after a mixed-format link's text as it writes it after a uniform one",
    async (tail) => {
      const write = async (label: string) => {
        const mounted = await mountEditor(`| h |\n| - |\n| a [${label}]${tail} d |\n`);

        return mounted.getMarkdown().replaceAll(/[ -]+\|/gu, "|");
      };

      expect((await write("**b** c")).replace("**b**", "b")).toBe(await write("b c"));
    },
  );
});

// A reference matches its definition on the label as the file spells it, escapes included, so the
// reference and the definition both keep that spelling, and a cell keeps the escape its `|` needs.
describe("Escapes in a reference label", () => {
  const createTable = (cell: string) =>
    `| ${"h".padEnd(cell.length)} | i |\n| ${"-".repeat(cell.length)} | - |\n| ${cell} | x |\n`;
  const withDefinitions = (block: string, ...definitions: string[]) =>
    `${block}\n${definitions.join("\n")}\n\nend\n`;
  const readResolved = (mounted: MountedMilkdownEditor) => {
    const resolved: string[] = [];

    mounted.view.state.doc.descendants((node) => {
      const link = node.marks.find((mark) => mark.type.name === "link");

      if (link) {
        resolved.push(`${node.text ?? ""} ${String(link.attrs.href)}`);
      } else if (node.type.name === "image") {
        resolved.push(`image ${String(node.attrs.src)}`);
      }

      return true;
    });

    return resolved;
  };

  const saveAndReopenResolved = async (source: string) => {
    const mounted = await mountEditor(source);

    setSelectionAtDocumentEnd(mounted.view);

    const document: unknown = mounted.view.state.doc.toJSON();
    const resolved = readResolved(mounted);
    const saved = mounted.getMarkdown();
    const reopened = await mountEditor(saved);

    setSelectionAtDocumentEnd(reopened.view);

    return {
      document,
      reopenedDocument: reopened.view.state.doc.toJSON() as unknown,
      reopenedResolved: readResolved(reopened),
      resolved,
      saved,
    };
  };

  beforeEach(() => {
    mockTauriApiCommand("resolveMarkdownImageTarget", ({ target }) => ({
      kind: "renderable",
      path: `C:/Notes/${target}`,
    }));
  });

  it.each([
    {
      name: "a full reference",
      cell: String.raw`a [b c][r\|s] d`,
      definition: String.raw`[r\|s]: ./doc.md`,
      resolved: ["b c ./doc.md"],
    },
    {
      name: "a collapsed reference",
      cell: String.raw`a [b\|c][] d`,
      definition: String.raw`[b\|c]: ./doc.md`,
      resolved: ["b|c ./doc.md"],
    },
    {
      name: "a shortcut reference",
      cell: String.raw`a [b\|c] d`,
      definition: String.raw`[b\|c]: ./doc.md`,
      resolved: ["b|c ./doc.md"],
    },
    {
      name: "a full reference whose text mixes formatting",
      cell: String.raw`a [**b** c][r\|s] d`,
      definition: String.raw`[r\|s]: ./doc.md`,
      resolved: ["b ./doc.md", " c ./doc.md"],
    },
    {
      name: "a shortcut reference whose text mixes formatting",
      cell: String.raw`a [**b**\|c] d`,
      definition: String.raw`[**b**\|c]: ./doc.md`,
      resolved: ["b ./doc.md", "|c ./doc.md"],
    },
    {
      name: "a full image reference",
      cell: String.raw`a ![b][r\|s] d`,
      definition: String.raw`[r\|s]: ./i.png`,
      resolved: ["image ./i.png"],
    },
    {
      name: "a collapsed image reference",
      cell: String.raw`a ![b\|c][] d`,
      definition: String.raw`[b\|c]: ./i.png`,
      resolved: ["image ./i.png"],
    },
    {
      name: "a shortcut image reference",
      cell: String.raw`a ![b\|c] d`,
      definition: String.raw`[b\|c]: ./i.png`,
      resolved: ["image ./i.png"],
    },
  ])(
    "writes $name in a table cell as authored and reopens the same row",
    async ({ cell, definition, resolved }) => {
      const source = withDefinitions(createTable(cell), definition);
      const result = await saveAndReopenResolved(source);

      expect(result.resolved).toEqual(resolved);
      expect(result.saved).toBe(source);
      expect(result.reopenedDocument).toEqual(result.document);
      expect(result.reopenedResolved).toEqual(resolved);
    },
  );

  it.each([
    {
      name: "an escaped pipe in a full reference",
      block: String.raw`a [b c][r\|s] d`,
      definitions: [String.raw`[r\|s]: ./doc.md`],
      resolved: ["b c ./doc.md"],
    },
    {
      name: "a bare pipe in a full reference",
      block: "a [b c][r|s] d",
      definitions: ["[r|s]: ./doc.md"],
      resolved: ["b c ./doc.md"],
    },
    {
      name: "an escaped pipe in a shortcut reference",
      block: String.raw`a [b\|c] d`,
      definitions: [String.raw`[b\|c]: ./doc.md`],
      resolved: ["b|c ./doc.md"],
    },
    {
      name: "an escaped backslash in a shortcut reference",
      block: String.raw`a [b\\c] d`,
      definitions: [String.raw`[b\\c]: ./doc.md`],
      resolved: [String.raw`b\c ./doc.md`],
    },
    {
      name: "an escaped pipe in a collapsed reference whose definition differs in case",
      block: String.raw`a [Foo\|Bar][] d`,
      definitions: [String.raw`[foo\|bar]: ./doc.md`],
      resolved: ["Foo|Bar ./doc.md"],
    },
    {
      name: "a character reference in a shortcut reference",
      block: "a [b &amp; c] d",
      definitions: ["[b &amp; c]: ./doc.md"],
      resolved: ["b  ./doc.md", "& ./doc.md", " c ./doc.md"],
    },
    {
      name: "an escaped pipe in a label broken across a block quote's lines",
      block: String.raw`> a [x][r\|
> s] d`,
      definitions: [String.raw`[r\| s]: ./doc.md`],
      resolved: ["x ./doc.md"],
    },
    // Two spellings of one text are two labels, each matching only its own definition.
    {
      name: "labels that differ only by an escape",
      block: String.raw`a [x][r|s] [y][r\|s] d`,
      definitions: ["[r|s]: ./a.md", String.raw`[r\|s]: ./b.md`],
      resolved: ["x ./a.md", "y ./b.md"],
    },
  ])(
    "writes $name outside a table as authored and reopens it resolved",
    async ({ block, definitions, resolved }) => {
      const source = withDefinitions(`${block}\n`, ...definitions);
      const result = await saveAndReopenResolved(source);

      expect(result.resolved).toEqual(resolved);
      expect(result.saved).toBe(source);
      expect(result.reopenedDocument).toEqual(result.document);
      expect(result.reopenedResolved).toEqual(resolved);
    },
  );

  // The label cannot keep both the row and the match, since the definition spells the bare pipe the
  // cell cannot hold, so it keeps the row.
  it("escapes a bare pipe in the label of a reference moved into a table cell", async () => {
    const mounted = await mountEditor("| h |\n| - |\n| x |\n\nend [b][r|s]\n\n[r|s]: ./doc.md\n");
    const { view } = mounted;
    const link = getEditorTextPosition(mounted, "b");
    const cell = getEditorTextPosition(mounted, "x");

    view.dispatch(view.state.tr.replace(cell, cell + 1, view.state.doc.slice(link, link + 1)));
    setSelectionAtDocumentEnd(view);

    const saved = mounted.getMarkdown();

    expect(saved).toBe(
      String.raw`| h         |
| --------- |
| [b][r\|s] |

end [b][r|s]

[r|s]: ./doc.md
`,
    );

    const reopened = await mountEditor(saved);

    expect(getTableCellTexts(reopened)).toEqual([["h"], ["[b][r|s]"]]);
  });

  it("renders a definition with the escapes its label was written with", async () => {
    const definition = String.raw`[r\|s]: ./doc.md`;
    const mounted = await mountEditor(`${definition}\n`);
    const label = mounted.root.querySelector('[data-type="definition-label"]');
    const destination = mounted.root.querySelector('[data-type="definition-destination"]');

    expect(label).toHaveTextContent(String.raw`r\|s`);
    expect(label).toHaveAttribute("data-before", "[");
    expect(label).toHaveAttribute("data-after", "]:");
    expect(destination).toHaveTextContent("./doc.md");
    expect(destination).toHaveAttribute("data-before", " ");
  });
});

// GFM matches a footnote to its definition on the label as the file spells it, escapes included, so
// two spellings of one text are two footnotes and each keeps its own.
describe("Escapes in a footnote label", () => {
  const readResolved = (mounted: MountedMilkdownEditor) => {
    const resolved: string[] = [];

    mounted.view.state.doc.descendants((node) => {
      if (node.type.name === "footnote_reference") {
        const label = String(node.attrs.label);
        const definition = findFootnoteDefinitionByLabel(mounted.view.state.doc, label);

        resolved.push(
          `${label} ${definition ? getFootnoteDefinitionPreviewText(definition.node) : "none"}`,
        );
      }

      return true;
    });

    return resolved;
  };

  const saveAndReopenResolved = async (source: string) => {
    const mounted = await mountEditor(source);

    setSelectionAtDocumentEnd(mounted.view);

    const document: unknown = mounted.view.state.doc.toJSON();
    const resolved = readResolved(mounted);
    const saved = mounted.getMarkdown();
    const reopened = await mountEditor(saved);

    setSelectionAtDocumentEnd(reopened.view);

    return {
      document,
      reopenedDocument: reopened.view.state.doc.toJSON() as unknown,
      reopenedResolved: readResolved(reopened),
      resolved,
      saved,
    };
  };

  it.each([
    {
      name: "an escaped asterisk",
      source: String.raw`Text[^a\*b] end

[^a\*b]: note
`,
      resolved: [String.raw`a\*b note`],
    },
    {
      name: "an escaped underscore",
      source: String.raw`Text[^a\_b] end

[^a\_b]: note
`,
      resolved: [String.raw`a\_b note`],
    },
    {
      name: "an escaped backslash",
      source: String.raw`Text[^a\\b] end

[^a\\b]: note
`,
      resolved: [String.raw`a\\b note`],
    },
    {
      name: "an escaped bracket",
      source: String.raw`Text[^a\]b] end

[^a\]b]: note
`,
      resolved: [String.raw`a\]b note`],
    },
    {
      name: "a label without escapes",
      source: "Text[^a*b] end\n\n[^a*b]: note\n",
      resolved: ["a*b note"],
    },
    {
      name: "labels that differ only by an escape",
      source: String.raw`Text[^a\*b] and [^a*b] end

[^a\*b]: escaped

[^a*b]: bare
`,
      resolved: [String.raw`a\*b escaped`, "a*b bare"],
    },
    {
      name: "a reference in a table cell",
      source: String.raw`| h        |
| -------- |
| x[^a\*b] |

[^a\*b]: note
`,
      resolved: [String.raw`a\*b note`],
    },
    {
      name: "a reference in a mixed-format link label",
      source: String.raw`Text [**x** y[^a\*b]](./doc.md) end

[^a\*b]: note
`,
      resolved: [String.raw`a\*b note`],
    },
    {
      name: "a reference in a marked fragment",
      source: String.raw`Text **x[^a\*b]** end

[^a\*b]: note
`,
      resolved: [String.raw`a\*b note`],
    },
    {
      name: "a definition in a block quote",
      source: String.raw`Text[^a\*b] end

> [^a\*b]: note
`,
      resolved: [String.raw`a\*b note`],
    },
  ])("writes $name as authored and reopens it resolved", async ({ resolved, source }) => {
    const result = await saveAndReopenResolved(source);

    expect(result.resolved).toEqual(resolved);
    expect(result.saved).toBe(source);
    expect(result.reopenedDocument).toEqual(result.document);
    expect(result.reopenedResolved).toEqual(resolved);
  });

  it("writes a definition no reference names with the escapes its label was written with", async () => {
    const source = String.raw`[^a\*b]: note
`;
    const result = await saveAndReopenResolved(source);

    expect(result.saved).toBe(source);
    expect(result.reopenedDocument).toEqual(result.document);
  });

  // GFM reads a reference no definition answers to as text, and no definition spelled that way makes
  // the text need an escape to stay text.
  it("writes a reference only another spelling defines as the literal text it reads as", async () => {
    const source = String.raw`Text[^a*b] end

[^a\*b]: note
`;
    const result = await saveAndReopenResolved(source);

    expect(result.resolved).toEqual([]);
    expect(result.saved).toBe(source);
    expect(result.reopenedDocument).toEqual(result.document);
  });
});

describe("Raw HTML inside a mixed-format link label", () => {
  it.each([
    "a [**x** y<br>z](./doc.md) b",
    "a [**x** y<br>](./doc.md) b",
    "a [**x<br>y** z](./doc.md) b",
    "a [**x** <!-- c --> z](./doc.md) b",
    'a [*x* <span>y</span>](./doc.md "t") b',
    "a [**x** <br>![i](./i.png) y[^f]](./doc.md) b\n\n[^f]: n",
    "a [**x** y\n<span>z</span>](./doc.md) b",
    "> a [**x** y<br>z](./doc.md) b",
    "- > a [**x** y\n  > <br>z](./doc.md) b",
    "# a [**x** y<br>z](./doc.md) b",
    "a [**x** y\\\nz<br>w](./doc.md) b\n===",
    "x[^f]\n\n[^f]: a [**x** y\n    <br>z](./doc.md) b",
    "| h                        |\n| ------------------------ |\n| [**x** y<br>z](./doc.md) |",
    '| h                                             |\n| --------------------------------------------- |\n| [**x** <span title="a\\|b">y</span>](./doc.md) |',
  ])("writes %j as one link and reopens it as the same document", async (source) => {
    const { mounted, reopened, saved } = await saveAndReopen(`${source}\n`);

    expect(saved).toBe(`${source}\n`);
    expect(reopened.view.state.doc.toJSON()).toEqual(mounted.view.state.doc.toJSON());
  });
});

describe("Raw link destination parentheses", () => {
  it.each([
    {
      saved: "[Balanced](garden(section(one)).md)",
      source: "[Balanced](garden\\(section\\(one\\)\\).md)",
    },
    { saved: "[Escaped](garden(section).md)", source: "[Escaped](garden\\(section\\).md)" },
    {
      saved: "[Inline script scheme](javascript:alert(1))",
      source: "[Inline script scheme](javascript:alert(1))",
    },
    { saved: '[Titled](garden(one).md "Garden")', source: '[Titled](garden(one).md "Garden")' },
    { saved: "![Image](garden(one).png)", source: "![Image](garden(one).png)" },
    {
      saved: '![a > b](<garden.png> "title > x")',
      source: '![a > b](<garden.png> "title > x")',
    },
  ])("writes $saved without an escape it does not need", async ({ saved, source }) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${saved}\n`);
  });

  // An unbalanced parenthesis cannot be written raw at all, so the angle-bracket form is the only
  // source that carries one into the document.
  it.each([
    {
      saved: "[Unbalanced open](garden\\(section.md)",
      source: "[Unbalanced open](<garden(section.md>)",
    },
    {
      saved: "[Unbalanced close](garden\\)section.md)",
      source: "[Unbalanced close](<garden)section.md>)",
    },
    // The image serializes inside the link handler, which has already relaxed the escapes its own
    // balanced destination does not need. Its authored angle destination is preserved.
    {
      saved: "[![alt](<img(1.png>)](target(2).md)",
      source: "[![alt](<img(1.png>)](target(2).md)",
    },
  ])("keeps the escape $saved needs", async ({ saved, source }) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${saved}\n`);
  });
});

describe("Raw link destination ampersands", () => {
  it.each([
    { saved: "[x](a.md?x=1&y=2)", source: "[x](a.md?x=1\\&y=2)" },
    { saved: "![x](a.png?x=1&y=2)", source: "![x](a.png?x=1\\&y=2)" },
    { saved: "[x](<a file.md?x=1&y=2>)", source: "[x](<a file.md?x=1\\&y=2>)" },
    // `&MadeUpEntity;` names nothing and `&123;` is not a name, so neither closes a reference.
    { saved: "[x](a.md?q=&MadeUpEntity;)", source: "[x](a.md?q=\\&MadeUpEntity;)" },
    { saved: "[x](a.md?q=&123;)", source: "[x](a.md?q=\\&123;)" },
  ])("writes $saved without an escape it does not need", async ({ saved, source }) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${saved}\n`);
  });

  // Writing one of these bare would decode it on the next read, which is a different destination
  // than the document holds.
  it.each([
    "[x](a.md?q=\\&copy;)",
    "[x](a.md?q=\\&#169;)",
    "[x](a.md?q=\\&#xA9;)",
    // Only the ampersands that open a reference are escaped; the rest of the query stays bare.
    "[x](a.md?a=1&b=2&q=\\&copy;)",
    "![x](a.png?q=\\&copy;)",
    // The label holds its own text, so the destination relaxing its ampersands leaves the label's
    // escape standing.
    "[\\&copy; x](a.md?q=&copy;)",
    "[\\&copy; x](a.md?x=1&y=2)",
  ])("keeps the escape the document needs in %j", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });
});

describe("Heading form", () => {
  it.each([
    "# Level one",
    "### Level three",
    "###### Level six",
    "# Level one #",
    "### Level three ###",
    "###### Level six ######",
    // CommonMark reads a closing sequence of any length, so the run the file wrote is not the
    // opening sequence read back.
    "# Trailing hashes ####",
    "### One hash closes three #",
    // An empty heading is its opening sequence, and a run after it closes rather than fills it.
    "#",
    "# #",
    "# ##",
    // A backslash keeps the hash literal, which leaves the heading with nothing closing it.
    "# Not a closer \\#",
    // The spaces or tabs after the opening sequence are the ones the file was written with.
    "#\tHeading after a tab separator",
    "#   Wide separator",
    "#  Padded closer  ##",
  ])("writes the ATX heading in %j as it was authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it.each([
    "Level one\n=========",
    "Level two\n---------",
    // The underline carries the level, not the length of the content above it.
    "Level two with *inline content*\n--------------------------------",
    "Paragraph becomes a heading\n---",
    "A paragraph that\n-",
    "Setext one\n=",
    "Quoted setext\n====================",
  ])("writes the setext heading in %j as it was authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it.each([
    { name: "a blockquote", source: "> Quoted setext\n> ====" },
    { name: "a list item", source: "- Item setext\n  ----" },
    { name: "a blockquote holding an ATX heading", source: "> # Quoted atx #" },
  ])("keeps the authored form inside $name", async ({ source }) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // Indentation before the opening sequence and whitespace closing the line stand outside the
  // characters the heading is spelled with, and Leafdown writes neither.
  it.each([
    { saved: "# Level one #", source: "   # Level one #" },
    { saved: "# Level one #", source: "# Level one #   " },
    { saved: "Level one\n=========", source: "Level one\n=========  " },
  ])("writes $source as the heading it spells", async ({ saved, source }) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${saved}\n`);
  });

  // `mdast-util-to-markdown` chooses one form for the whole document, so a file holding both is
  // what shows that preserving either cannot force the other onto its neighbours.
  it("writes both forms in one document", async () => {
    const source = "# Closed atx #\n\nSetext one\n===\n\n## Open atx\n\nSetext two\n-\n";
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(source);
  });

  // A heading the editor makes carries no authored form and writes the default.
  it("writes a heading made in the editor as ATX with nothing closing it", async () => {
    const mounted = await mountEditor("Paragraph\n");

    await runEditorCommand(mounted.editor, "format.heading2");

    expect(mounted.getMarkdown()).toBe("## Paragraph\n");
  });

  // A setext underline carries only levels one and two, so a heading moved past them is written
  // ATX. The authored run stays on the node, which is what returns the form to a heading moved
  // back into reach of it, at the length the file wrote and the character its level reads back as.
  it("writes a setext heading moved past level two as ATX", async () => {
    const mounted = await mountEditor("Setext one\n===\n");

    await runEditorCommand(mounted.editor, "format.increaseHeading");
    await runEditorCommand(mounted.editor, "format.increaseHeading");

    expect(mounted.getMarkdown()).toBe("### Setext one\n");

    await runEditorCommand(mounted.editor, "format.decreaseHeading");

    expect(mounted.getMarkdown()).toBe("Setext one\n---\n");
  });

  // A tight list item joins its children with a single newline, so a setext heading written after
  // a paragraph there is read back as more of that paragraph with the underline covering both. No
  // file holds one, because a setext heading written there underlines the paragraph to begin with,
  // so only an edit that puts text before it reaches this.
  it("writes a setext heading following a paragraph in a tight list item as ATX", async () => {
    const mounted = await mountEditor("- Item setext\n  ----\n");

    mounted.view.dispatch(mounted.view.state.tr.insertText("Lead", 3));

    expect(mounted.getMarkdown()).toBe("- Lead\n  ## Item setext\n");
  });

  // The document a save writes is the document that wrote it, whichever form each heading holds.
  it.each([
    "# Closed atx #",
    "Setext one\n===",
    "- Item setext\n  ----",
    "> Quoted setext\n> ====",
  ])("reopens %j as the document that wrote it", async (source) => {
    const mounted = await mountEditor(`${source}\n`);
    const reopened = await mountEditor(mounted.getMarkdown());

    expect(reopened.view.state.doc.toJSON()).toEqual(mounted.view.state.doc.toJSON());
  });

  // A heading stays a heading through a level change, so it keeps the form it was authored in. Two
  // commands reach the same level, and each row runs one document through both, so a level change
  // that keeps the form on one path cannot silently reset it on the other.
  it.each([
    { level: "format.heading2", saved: "Setext one\n---", source: "Setext one\n===", step: 1 },
    { level: "format.heading1", saved: "Setext two\n===", source: "Setext two\n---", step: -1 },
    { level: "format.heading2", saved: "## Closed atx #", source: "# Closed atx #", step: 1 },
    {
      level: "format.heading5",
      saved: "##### Level six ######",
      source: "###### Level six ######",
      step: -1,
    },
    { level: "format.heading2", saved: "##\tTab separator", source: "#\tTab separator", step: 1 },
    {
      level: "format.heading2",
      saved: "##   Wide separator",
      source: "#   Wide separator",
      step: 1,
    },
  ] satisfies { level: EditorCommandId; saved: string; source: string; step: number }[])(
    "keeps the form of $source through either command that reaches $level",
    async (row) => {
      const step: EditorCommandId =
        row.step > 0 ? "format.increaseHeading" : "format.decreaseHeading";

      for (const command of [row.level, step]) {
        const mounted = await mountEditor(`${row.source}\n`);

        await runEditorCommand(mounted.editor, command);

        expect(mounted.getMarkdown()).toBe(`${row.saved}\n`);
      }
    },
  );

  // One command reaches every block it covers, so a heading in the selection keeps its own form
  // while a paragraph beside it, which has none, takes the form the document prevails in: the one
  // ATX heading there closes its line, and the underline over the other leaves that axis alone
  // disagreeing.
  it("keeps each selected heading's own form through one level change", async () => {
    const mounted = await mountEditor("Setext one\n===\n\nParagraph\n\n# Closed atx #\n");

    await runEditorCommand(mounted.editor, "edit.selectAll");
    await runEditorCommand(mounted.editor, "format.heading2");

    expect(mounted.getMarkdown()).toBe("Setext one\n---\n\n## Paragraph ##\n\n## Closed atx #\n");
  });

  // A heading that becomes another construct has no form to keep, because the form belonged to the
  // heading that is gone. Making one again writes the default rather than the run the file held.
  it.each([
    { away: "format.heading1", name: "toggled off and back" },
    { away: "format.paragraph", name: "turned into a paragraph" },
    { away: "format.clearBlock", name: "cleared" },
  ] satisfies { away: EditorCommandId; name: string }[])(
    "writes the default form for a heading $name",
    async ({ away }) => {
      const mounted = await mountEditor("# Closed atx #\n");

      await runEditorCommand(mounted.editor, away);

      expect(mounted.getMarkdown()).toBe("Closed atx\n");

      await runEditorCommand(mounted.editor, "format.heading1");

      expect(mounted.getMarkdown()).toBe("# Closed atx\n");
    },
  );
});

describe("Thematic break form", () => {
  const setThematicBreakMarker = (mounted: MountedMilkdownEditor, marker: string) => {
    const position = getEditorNodePosition(mounted, "hr");
    const { attrs } = mounted.view.state.doc.nodeAt(position) ?? {};

    mounted.view.dispatch(
      mounted.view.state.tr.setNodeMarkup(position, undefined, { ...attrs, marker }),
    );
  };

  it.each([
    "***",
    "---",
    "___",
    "* * *",
    "- - -",
    "_ _ _",
    "----------",
    // A tab separates the characters the way a space does. The run is read off the file rather
    // than off the tab stops the parser expands it to, so the tabs stay where they were written.
    "*\t*\t*",
  ])("writes the break in %j as it was authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // Indentation before the run and whitespace after it stand outside the characters the break is
  // spelled with, and Leafdown writes neither.
  it.each([
    { saved: "---", source: "   ---" },
    { saved: "---", source: "--- " },
    { saved: "_ _ _", source: "  _ _ _\t" },
  ])("writes $source as the run it spells", async ({ saved, source }) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${saved}\n`);
  });

  it.each([
    { name: "a blockquote", source: "> Quote\n>\n> ---" },
    { name: "a list item", source: "* Item\n\n  ---" },
    { name: "a tight list item", source: "* Item\n  ***" },
    { name: "a list item whose bullet it cannot join", source: "* ---\n  Paragraph" },
  ])("keeps the authored run inside $name", async ({ source }) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // A bullet and a run spelled with the same character stand on one line and are read back as one
  // longer break with no list around it. No file holds that spelling, because it opens as the
  // longer break rather than as a list, so only a run edited into it can reach the collision. The
  // run is what gives way, the bullet keeping the marker its list was authored with.
  it.each([
    { marker: "---", saved: "- ***", source: "- ***" },
    { marker: "***", saved: "* ___", source: "* ---" },
  ])(
    "writes a $marker break opening $source in a run its bullet cannot join",
    async ({ marker, saved, source }) => {
      const mounted = await mountEditor(`${source}\n  Paragraph\n`);

      setThematicBreakMarker(mounted, marker);

      expect(mounted.getMarkdown()).toBe(`${saved}\n  Paragraph\n`);
    },
  );

  // A tight list item joins its children with a single newline, so a run of hyphens written after
  // a paragraph there underlines it and the file is read back holding a heading.
  it("writes a hyphen break following a paragraph in a tight list item as the default", async () => {
    const mounted = await mountEditor("* Paragraph\n  ***\n");

    setThematicBreakMarker(mounted, "---");

    expect(mounted.getMarkdown()).toBe("* Paragraph\n  ***\n");
  });
});

describe("Code block form", () => {
  it.each([
    "    four spaces open the block",
    // Indentation past the four that open the block is content, and stays in it.
    "    four spaces open the block\n      two further spaces stay in the content",
    // A blank line inside an indented block does not end it, so the block spans it.
    "    first\n\n    second",
    // A fence written inside indented code is content rather than a fence, which is what fencing
    // the block would have to spend a longer run to hold.
    "    ```\n    four leading spaces form indented code instead",
  ])("writes the indented block in %j as it was authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it.each([
    { name: "a list item", source: "-     five spaces changes the content indentation boundary" },
    { name: "a blockquote", source: ">     quoted indented code" },
    { name: "a list item holding a blockquote", source: "- >     deeply indented code" },
  ])("keeps an indented block inside $name", async ({ source }) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // An indented block's indentation survives only in the slice the block was built from, so the
  // tab a file spelled it with is recorded per line and written back over the canonical run.
  it.each([
    { name: "at the document root", source: "\tone tab opens the block" },
    { name: "spelled in spaces and a tab", source: "   \tthree spaces and a tab" },
    { name: "past the columns that open it", source: "\t\ta tab of content follows" },
    { name: "on each line it holds", source: "\tone\n    two\n\tthree" },
    { name: "across a blank line it spans", source: "\tone\n\n\tthree" },
    { name: "inside a blockquote", source: "> \t  quoted indented code" },
    { name: "inside two blockquotes", source: "> >\t\tdeeply quoted code" },
  ])("keeps the tab an indented block was indented with $name", async ({ source }) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // A tab covering the column a block's content stands at is expanded by the parse into content the
  // block holds, so writing the run back would move that column and the block would reopen a level
  // deeper. The canonical run is written instead, which is the boundary this record stops at.
  it.each([
    {
      expected: ">       quoted tab-stop content",
      name: "a quote whose content column is no tab stop",
      source: ">\t\tquoted tab-stop content",
    },
    {
      expected: "-       list item with tab indentation",
      name: "a bullet whose content column is no tab stop",
      source: "-\t\tlist item with tab indentation",
    },
  ])("writes the canonical run where a tab overshoots $name", async ({ expected, source }) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${expected}\n`);
  });

  // The content of an indented block is verbatim, so a backslash standing before a block marker is
  // one the file wrote rather than one the serializer added and a relaxation pass could take out.
  it("keeps a backslash a line of indented code spells before a block marker", async () => {
    const source = "\t\\# not a heading\n";
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(source);
  });

  // Both spellings put the block's content at the same column, so the reopened document is asserted
  // beside the bytes: neither the corpus round trip nor the document-preservation guard can see the
  // difference between a run written back and the canonical one.
  it.each([
    { name: "at the document root", source: "\tone\n\ttwo\n" },
    { name: "inside a blockquote", source: "> \t  quoted\n" },
  ])("reopens as the same document with the tab written back $name", async ({ source }) => {
    const { mounted, reopened, saved } = await saveAndReopen(source);

    expect(saved).toBe(source);
    expect(outlineBlocks(reopened)).toEqual(outlineBlocks(mounted));
  });

  // A record stands in place of everything written before the line's content, so one reaching a
  // marker another container owns would write that marker back over the one the document now holds.
  // A two-digit ordered marker puts its content column on a tab stop, which is where a block's own
  // indentation can be spelled by a run that starts at the marker; the record is refused there, and
  // the item's own spelling stays the axis its record owns.
  it("records no prefix reaching a marker another container owns", async () => {
    const mounted = await mountEditor("12. a\n\n13.\t\tcode\n");
    const position = getEditorTextPosition(mounted, "code");

    setTextSelection(mounted.view, position + "code".length);
    await runEditorCommand(mounted.editor, "format.unorderedList");
    await runEditorCommand(mounted.editor, "format.increaseListIndent");

    const saved = mounted.getMarkdown();
    const reopened = await mountEditor(saved);

    expect(saved).toBe("* a\n  *     code\n");
    expect(outlineBlocks(reopened)).toEqual(outlineBlocks(mounted));
  });

  // An indented block cannot carry an info string, so the two forms are not interchangeable and a
  // block holding one is fenced whatever the file wrote.
  it.each([
    "```typescript\nconst leaf = true;\n```",
    "```\nplain fence\n```",
    "> ```\n> quoted fence\n> ```",
  ])("writes the fenced block in %j as it was authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // A block made in the editor carries no authored form and writes the default.
  it.each([
    { commandId: "insert.codeBlock", saved: "Paragraph\n\n```\n```" },
    { commandId: "format.codeBlock", saved: "```\nParagraph\n```" },
  ] as const)("writes a block made by $commandId as a fence", async ({ commandId, saved }) => {
    const mounted = await mountEditor("Paragraph\n");

    await runEditorCommand(mounted.editor, commandId);

    expect(mounted.getMarkdown()).toBe(`${saved}\n`);
  });

  // CommonMark strips the blank lines around indented code, so a block whose content grows one
  // cannot be written in that form and gives way to a fence. The recorded form is what the block
  // returns to once the edit that reached this is undone.
  it("writes an indented block as a fence once its content opens on a blank line", async () => {
    const mounted = await mountEditor("    indented\n");
    const { view } = mounted;

    view.dispatch(view.state.tr.insertText("\n", 1));

    expect(mounted.getMarkdown()).toBe("```\n\nindented\n```\n");
  });

  it.each([
    // The fence character is the one the file spelled, and a tilde fence's info string may hold a
    // backtick where a backtick fence's may not.
    "~~~\ntilde fence\n~~~",
    "~~~ language`with-backtick\nvalid tilde info string\n~~~",
    // A run longer than the content needs is the length the file was written at.
    "````\nplain\n````",
    "~~~~~\nplain\n~~~~~",
    // The spacing between the run and the info string is the file's.
    "``` language+escaped\nvalid backtick info string\n```",
    "```\tafter-tab\nvalid\n```",
    // What follows the language is the fence's metadata, spacing and all, and the language carries
    // it rather than standing for the whole info string.
    '```js title="app.js" {1,3}\nmetadata\n```',
    "```  js   title  two\t\nspaced metadata\n```",
    "```js\ttitle\ntab before metadata\n```",
    "~~~ js meta`with-backtick\ntilde metadata\n~~~",
    "> ```js title=quoted\n> quoted metadata\n> ```",
    // A fence stays under the three spaces CommonMark still reads it under.
    "   ```\n   three leading spaces still open a fence\n   ```",
    " ```\n one leading space\n ```",
    // A blank line inside a container says nothing about the prefix the container wrote, so the
    // indentation is measured off the lines that do.
    "> ```\n>\n> quoted with a blank line\n> ```",
    // A fence holding nothing stands on one line, which is the whole of the block.
    "```",
    // A list item's own padding puts its content past the marker, so a block written against that
    // boundary carries no indentation of its own and the item's form answers for the whole column.
    "-    ```\n     item and indented\n     ```",
  ])("writes the fence in %j as it was authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // mdast names a container's prefix and a fence's own indentation as one column, and CommonMark
  // strips up to that indentation from each content line, so the two come apart only where some
  // line was written without it. A block indented uniformly reads the prefix as the whole column
  // and is written with less indentation than the file gave it, which CommonMark strips back off
  // on the way in, so the block still reopens as itself.
  it("writes a uniformly indented quoted fence with the indentation its own lines account for", async () => {
    const mounted = await mountEditor(">    ```\n>    quoted and indented\n>    ```\n");
    const written = mounted.getMarkdown();

    expect(written).toBe("> ```\n> quoted and indented\n> ```\n");
    expect((await mountEditor(written)).view.state.doc.toJSON()).toEqual(
      mounted.view.state.doc.toJSON(),
    );
  });

  // The parse decodes the metadata the way it decodes the language, so a reference in either is
  // written as the character it names and reopens as the same fence.
  it("writes a character reference in fence metadata as the character it names", async () => {
    const mounted = await mountEditor("```js a&copy;b\ncode\n```\n");
    const written = mounted.getMarkdown();

    expect(written).toBe("```js a©b\ncode\n```\n");
    expect((await mountEditor(written)).view.state.doc.toJSON()).toEqual(
      mounted.view.state.doc.toJSON(),
    );
  });

  // A run has to outrun anything inside it, so the length the file wrote is a floor the content can
  // still raise rather than a number written back whatever the block now holds.
  it("raises a recorded run the content has outgrown", async () => {
    const mounted = await mountEditor("```\nplain\n```\n");
    const { view } = mounted;

    view.dispatch(view.state.tr.insertText("\n```", 6));

    expect(mounted.getMarkdown()).toBe("````\nplain\n```\n````\n");
  });

  // The surplus over that floor is what the file spent, so a wide fence stays wide when its content
  // grows into the run the file wrote.
  it("keeps a recorded surplus above the run the content needs", async () => {
    const mounted = await mountEditor("`````\nplain\n`````\n");
    const { view } = mounted;

    view.dispatch(view.state.tr.insertText("\n```", 6));

    expect(mounted.getMarkdown()).toBe("``````\nplain\n```\n``````\n");
  });

  // A file ending on its opening fence writes that fence as the whole of the block, so the run has
  // to be read as the one that opened it rather than as one closing it.
  it("writes a fence standing alone with no final newline unclosed", async () => {
    const mounted = await mountEditor("```");

    expect(mounted.getMarkdown()).toBe("```\n");
  });

  it("writes a fence left unclosed at end of file unclosed", async () => {
    const source = "# Heading\n\n```\nThe code block continues through end of file.\n";
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(source);
  });

  // An open fence runs to the end of the block that holds it, so one standing last in a container
  // is ended by that container rather than by a run of its own and stays open. The blockquote's own
  // prefix is what closes it, which is why the paragraph after it is still outside the code.
  it.each([
    { name: "a blockquote", source: "> ```\n> code\n\nAfter.\n" },
    { name: "a list item", source: "- ```\n  code\n- second\n" },
    { name: "a list item holding a blockquote", source: "- > ```\n  > code\n\nAfter.\n" },
  ])("keeps a fence the file left open at the end of $name open", async ({ source }) => {
    const mounted = await mountEditor(source);
    const written = mounted.getMarkdown();

    expect(written).toBe(source);
    expect((await mountEditor(written)).view.state.doc.toJSON()).toEqual(
      mounted.view.state.doc.toJSON(),
    );
  });

  // A footnote definition writes its label on the line the block opens on and indents the lines
  // under it by four, so the column the fence opens at says nothing about indentation the file
  // wrote. Reading the difference as indentation writes it into the code the block holds.
  it("keeps a fence inside a footnote definition clear of the label's own width", async () => {
    const mounted = await mountEditor("[^a]: ```\n    code\n\nAfter.\n");
    const written = mounted.getMarkdown();

    expect(written).toBe("[^a]: ```\n    code\nAfter.\n");
    expect((await mountEditor(written)).view.state.doc.textContent).toBe(
      mounted.view.state.doc.textContent,
    );
    expect(mounted.view.state.doc.textContent).toContain("code");
    expect(mounted.view.state.doc.textContent).not.toContain("  code");
  });

  // A fence left open runs to the end of the file, so a block that stops ending the document has to
  // be closed or it reads the blocks after it as its own content.
  it("closes an unclosed fence once a block follows it", async () => {
    const mounted = await mountEditor("```\ncode\n");
    const { view } = mounted;
    const { paragraph } = view.state.schema.nodes;

    view.dispatch(
      view.state.tr.insert(
        view.state.doc.content.size,
        paragraph.create(null, [view.state.schema.text("After")]),
      ),
    );

    expect(mounted.getMarkdown()).toBe("```\ncode\n```\n\nAfter\n");
  });
});

describe("Code span form", () => {
  it.each([
    // The shortest run the content leaves free, which is the length the serializer arrives at on
    // its own.
    "`plain code`",
    // Content holding a single backtick leaves none free, so two is the shortest run.
    "``code with a ` backtick``",
    // A content run of two still leaves a single backtick free, so a longer run here is the length
    // the file was written at rather than one the content forces.
    "```code with `` two```",
    "``no backtick in the content at all``",
    // The edge spaces the parse strips are written back around the content it kept.
    "`  padded  `",
    // A span inside a mark carries its own run.
    "*`emphasized span`*",
  ])("writes the span in %j as it was authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);
    const written = mounted.getMarkdown();

    expect(written).toBe(`${source}\n`);
    expect((await mountEditor(written)).view.state.doc.toJSON()).toEqual(
      mounted.view.state.doc.toJSON(),
    );
  });

  // A cell is split on its pipes before its content is read, so the escape holding a pipe inside a
  // span has to survive the run written around it.
  it("keeps a pipe inside a span written in a table cell escaped", async () => {
    const mounted = await mountEditor(
      "| Form | Value |\n| --- | --- |\n| code | ```alpha\\|beta``` |\n",
    );
    const written = mounted.getMarkdown();

    expect(written).toContain("```alpha\\|beta```");
    expect((await mountEditor(written)).view.state.doc.toJSON()).toEqual(
      mounted.view.state.doc.toJSON(),
    );
  });

  describe("holding a backslash before a pipe in a table cell", () => {
    const getCodeSpanTexts = (mounted: MountedMilkdownEditor) => {
      const texts: string[] = [];

      mounted.view.state.doc.descendants((node) => {
        if (node.isText && getMarkNames(node).includes("inlineCode")) {
          texts.push(node.text ?? "");
        }
      });

      return texts;
    };

    it.each([
      { content: "b | c", typed: String.raw`${"`"}b \| c${"`"}` },
      { content: String.raw`b \\| c`, typed: String.raw`${"`"}b \\\| c${"`"}` },
    ])("reads typed $typed as the cell reads it", async ({ content, typed }) => {
      const mounted = await mountEditor("| h | i |\n| - | - |\n| a q d | x |\n\nend\n");

      setTextSelection(mounted.view, getEditorTextPosition(mounted, "q") + 1);
      typeText(mounted.view, typed);
      setSelectionAtDocumentEnd(mounted.view);

      expect(getCodeSpanTexts(mounted)).toEqual([content]);

      const cell = `a q${typed} d`;
      const saved = mounted.getMarkdown();

      expect(saved).toBe(
        `| ${"h".padEnd(cell.length)} | i |\n| ${"-".repeat(cell.length)} | - |\n| ${cell} | x |\n\nend\n`,
      );

      const reopened = await mountEditor(saved);

      setSelectionAtDocumentEnd(reopened.view);

      expect(reopened.view.state.doc.toJSON()).toEqual(mounted.view.state.doc.toJSON());
    });

    it("keeps the backslash in a span typed outside a table", async () => {
      const typed = String.raw`${"`"}b \| c${"`"}`;
      const mounted = await mountEditor("end\n");

      setSelectionAtDocumentEnd(mounted.view);
      typeText(mounted.view, ` ${typed}`);

      expect(getCodeSpanTexts(mounted)).toEqual([String.raw`b \| c`]);
      expect(mounted.getMarkdown()).toBe(`end ${typed}\n`);
    });

    // The split pairs backslashes from the left, so content ending an odd run of them on a pipe has
    // no spelling that reads back. It is written as it stands, which keeps the row.
    it.each([
      { cell: String.raw`${"`"}b \| c${"`"}`, reopened: "b | c", source: String.raw`b \| c` },
      {
        cell: String.raw`${"`"}b \\\| c${"`"}`,
        reopened: String.raw`b \\| c`,
        source: String.raw`b \\| c`,
      },
      {
        cell: String.raw`${"`"}b \\\| c${"`"}`,
        reopened: String.raw`b \\| c`,
        source: String.raw`b \\\| c`,
      },
      {
        cell: String.raw`${"`"}b \|\| c${"`"}`,
        reopened: "b || c",
        source: String.raw`b \|| c`,
      },
    ])(
      "writes a span holding $source moved into a cell as $cell",
      async ({ cell, reopened, source }) => {
        const span = `\`${source}\``;
        const mounted = await mountEditor(`| h |\n| - |\n| x |\n\n${span}\n\nend\n`);
        const { view } = mounted;
        const from = getEditorTextPosition(mounted, source);
        const target = getEditorTextPosition(mounted, "x");

        view.dispatch(
          view.state.tr.replace(
            target,
            target + 1,
            view.state.doc.slice(from, from + source.length),
          ),
        );
        setSelectionAtDocumentEnd(view);

        const saved = mounted.getMarkdown();

        expect(saved).toBe(
          `| ${"h".padEnd(cell.length)} |\n| ${"-".repeat(cell.length)} |\n| ${cell} |\n\n${span}\n\nend\n`,
        );

        const reopenedEditor = await mountEditor(saved);

        setSelectionAtDocumentEnd(reopenedEditor.view);

        expect(getTableCellTexts(reopenedEditor)).toEqual([["h"], [reopened]]);
        expect(getCodeSpanTexts(reopenedEditor)).toEqual([reopened, source]);
      },
    );
  });

  // A run has to be one the content leaves free, so the length the file wrote is a floor the
  // content can still raise rather than a number written back whatever the span now holds.
  it("raises a recorded run the content has outgrown", async () => {
    const mounted = await mountEditor("`plain`\n");
    const { view } = mounted;

    view.dispatch(view.state.tr.insertText("`", getEditorTextPosition(mounted, "plain") + 1));

    expect(mounted.getMarkdown()).toBe("``p`lain``\n");
  });

  // The surplus over that floor is what the file spent, so a wide run stays wide when its content
  // grows into the run the file wrote.
  it("keeps a recorded surplus above the run the content needs", async () => {
    const mounted = await mountEditor("``plain``\n");
    const { view } = mounted;

    view.dispatch(view.state.tr.insertText("`", getEditorTextPosition(mounted, "plain") + 1));

    expect(mounted.getMarkdown()).toBe("```p`lain```\n");
  });

  // A longer run is not free for being longer, which is where a span parts from a fence: content
  // edited to spell the recorded length exactly would close the span at itself, so the run the
  // content leaves free is written instead.
  it("gives up a recorded run the content has grown to spell", async () => {
    const mounted = await mountEditor("```ab```\n");
    const { view } = mounted;

    view.dispatch(view.state.tr.insertText("```", getEditorTextPosition(mounted, "ab") + 1));

    const written = mounted.getMarkdown();
    const reopened = await mountEditor(written);

    expect(written).toBe("`a```b`\n");
    // The record is what the fallback withdrew, so the reopened span is compared on the content and
    // the mark it still carries rather than on the run it no longer records.
    expect(reopened.view.state.doc.textContent).toBe(mounted.view.state.doc.textContent);
    expect(getMarkNames(findEditorTextNode(reopened, "a```b")!)).toContain("inlineCode");
  });

  // A span made in the editor carries no authored form and writes the default.
  it("writes a span made by format.inlineCode with the shortest run", async () => {
    const mounted = await mountEditor("Paragraph\n");
    const start = getEditorTextPosition(mounted, "Paragraph");

    setTextSelection(mounted.view, start, start + "Paragraph".length);
    await runEditorCommand(mounted.editor, "format.inlineCode");

    expect(mounted.getMarkdown()).toBe("`Paragraph`\n");
  });
});

describe("Table outer pipe form", () => {
  const BOTH_PIPES = "| Alpha | Bravo |\n| ----- | ----- |\n| Gamma | Delta |";
  const NO_PIPES = "Alpha | Bravo\n----- | -----\nGamma | Delta";
  const LEADING_PIPE = "| Alpha | Bravo\n| ----- | -----\n| Gamma | Delta";
  const TRAILING_PIPE = "Alpha | Bravo |\n----- | ----- |\nGamma | Delta |";

  const replaceCellText = (mounted: MountedMilkdownEditor, text: string, replacement: string) => {
    const position = getEditorTextPosition(mounted, text);
    const transaction = mounted.view.state.tr.delete(position, position + text.length);

    mounted.view.dispatch(
      replacement ? transaction.insertText(replacement, position) : transaction,
    );
  };

  it.each([
    BOTH_PIPES,
    NO_PIPES,
    LEADING_PIPE,
    TRAILING_PIPE,
    // A table with no body rows carries its form on the one row it has.
    "Alpha | Bravo\n----- | -----",
    // An alignment marker widens the delimiter cell past the lone hyphen that would open a bullet
    // list, so a one-character first column keeps the form it was authored with.
    "A  | Bravo\n:- | -----\nc  | Delta",
    // The delimiter row only has to answer for a bullet where no pipe precedes it.
    "| A | Bravo\n| - | -----\n| c | Delta",
  ])("writes the outer pipes in %j as they were authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it.each([
    { name: "a blockquote", source: "> Alpha | Bravo\n> ----- | -----\n> Gamma | Delta" },
    { name: "a list item", source: "* Alpha | Bravo\n  ----- | -----\n  Gamma | Delta" },
  ])("keeps the authored form inside $name", async ({ source }) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // One row's pipe answers for the table, so a form is dropped only where every row was authored
  // without it. Taking the pipes off the rows that carry them would rewrite more than it keeps.
  it("keeps an outer pipe the rows of a table disagree about", async () => {
    const mounted = await mountEditor("| Alpha | Bravo |\n| ----- | ----- |\nGamma | Delta\n");

    expect(mounted.getMarkdown()).toBe(`${BOTH_PIPES}\n`);
  });

  // A blank cell at either end of a row leaves the written row opening or closing on a pipe of its
  // own, which GFM strips before it splits the row. No source can author one into a table with no
  // outer pipes, and an edit can.
  it.each([
    {
      cell: "Gamma",
      name: "first",
      saved: "| Alpha | Bravo |\n| ----- | ----- |\n|       | Delta |\n",
    },
    {
      cell: "Delta",
      name: "last",
      saved: "| Alpha | Bravo |\n| ----- | ----- |\n| Gamma |       |\n",
    },
  ])(
    "writes a table whose $name cell an edit emptied with its outer pipes",
    async ({ cell, saved }) => {
      const mounted = await mountEditor(`${NO_PIPES}\n`);

      replaceCellText(mounted, cell, "");

      expect(mounted.getMarkdown()).toBe(saved);
    },
  );

  // A delimiter cell is as wide as its column, so a first column narrowed to one character is
  // written `-`, and that hyphen opens a bullet list where no pipe precedes it.
  it("writes a table whose first column an edit narrowed to a hyphen with its outer pipes", async () => {
    const mounted = await mountEditor("Alpha | Bravo\n----- | -----\n");

    replaceCellText(mounted, "Alpha", "A");

    expect(mounted.getMarkdown()).toBe("| A | Bravo |\n| - | ----- |\n");
  });
});

describe("List marker form", () => {
  const removeBlock = (mounted: MountedMilkdownEditor, index: number) => {
    const { doc, tr } = mounted.view.state;
    let start = 0;

    for (let child = 0; child < index; child += 1) {
      start += doc.child(child).nodeSize;
    }

    mounted.view.dispatch(tr.delete(start, start + doc.child(index).nodeSize));
  };

  it.each([
    "- Hyphen",
    "+ Plus",
    "* Asterisk",
    "1. Period",
    "1) Parenthesis",
    // CommonMark reads a change of marker as the start of another list, so adjacent lists were
    // each authored with a marker of their own.
    "- Hyphen\n\n+ Plus\n\n* Asterisk",
    "1. Period\n\n1) Parenthesis",
    // A nested list is a list of its own and carries its own marker.
    "- Outer\n  * Nested\n  * Nested again\n- Outer again",
    "1. Outer\n   + Nested\n2. Outer again",
    "+ Outer\n  1) Nested",
    // A task marker stands inside the item rather than in place of its marker.
    "- [ ] Todo\n- [x] Done",
    "1) [ ] Todo\n2) [x] Done",
  ])("writes the marker in %j as it was authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // Only an ordered list's first number sets the start it is read back with. The numbers after it
  // are the author's own counting, which a renumbering from the start would rewrite.
  it.each([
    "1. One\n2. Two\n3. Three",
    "3. Three\n8. Eight\n8. Eight again",
    "1. One\n1. One again\n1. One more",
    "0. Zero\n0. Zero again",
    "123456789. The longest marker CommonMark reads\n1. Short again",
  ])("writes the numbers in %j as they were authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it.each([
    "- one space",
    "-  two spaces",
    "-   three spaces",
    "-    four spaces",
    "10.  Padding is measured from the end of the marker",
    "-    [x] A task marker stands after the padding",
    // The widest marker and the widest padding together are the longest an item's form can be
    // read from, and the padding is measured against the character that ends it.
    "123456789.    The widest marker and the widest padding",
    "123456789.   One space short of the widest padding",
    // The padding is the column the item's own blocks are written at.
    "-   Paragraph\n\n    Second paragraph",
    "-  Paragraph\n   - Nested",
  ])("writes the marker padding in %j as it was authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // A tab spans the columns up to the next tab stop, so the run and the spaces standing for it put
  // the content at the same column, and the reopened document is asserted beside the bytes.
  it.each([
    "-\tA tab alone",
    "- \tA tab after a space",
    "1.\tA tab after an ordered marker",
    "10.\tA tab one column wide",
    "-\t[ ] A tab before a task marker",
    "1)\t[x] A tab before a checked task marker",
    "> -\tA tab one column wide past a quote",
    "-\tParagraph\n\n    Second paragraph",
    "-\tOuter\n    -\tNested",
    "- -\tNested on the marker's line",
    "  -\tAn item indented past its container",
    "-\tA paragraph\n\tcontinued past a tab",
    // The list interrupts the paragraph, so nothing but the line's own prefix stands between the two.
    "Paragraph\n-\tAn item interrupting it",
    "> Paragraph\n> -\tAn item interrupting it inside a quote",
    "Text[^note]\n\n[^note]: -\tAn item opening a footnote on its label's line",
  ])("writes the tab in the marker padding of %j as it was authored", async (source) => {
    const { mounted, reopened, saved } = await saveAndReopen(`${source}\n`);

    expect(saved).toBe(`${source}\n`);
    expect(outlineBlocks(reopened)).toEqual(outlineBlocks(mounted));
  });

  // Where a run no longer spans the item's padding at the column its marker lands at, the columns it
  // spanned are written in spaces, which keeps the content where the item holds it.
  it.each([
    {
      name: "a bullet list converted to ordered",
      run: async (mounted: MountedMilkdownEditor) => {
        await runEditorCommand(mounted.editor, "format.orderedList");
      },
      saved: "1.   One\n2.   Two\n",
      source: "-\tOne\n-\tTwo\n",
    },
    {
      name: "an ordered list converted to bullets",
      run: async (mounted: MountedMilkdownEditor) => {
        await runEditorCommand(mounted.editor, "format.unorderedList");
      },
      saved: "*  One\n*  Two\n",
      source: "1. \tOne\n2. \tTwo\n",
    },
  ])("writes the marker padding in spaces for $name", async ({ run, saved, source }) => {
    const mounted = await mountEditor(source);

    await run(mounted);

    expect(mounted.getMarkdown()).toBe(saved);

    const reopened = await mountEditor(saved);

    expect(outlineBlocks(reopened)).toEqual(outlineBlocks(mounted));
  });

  // The marker an item is nested under stands at its parent's content column, which is a tab stop
  // past a tab, so the nested item's run still spans the columns it did.
  it("keeps the tab in the marker padding of an item the editor nests", async () => {
    const mounted = await mountEditor("-\tFirst\n-\tSecond\n");

    setTextSelection(mounted.view, getEditorTextPosition(mounted, "Second"));

    expect(runKeyDownHandlers(mounted.view, "Tab").handled).toBe(true);
    expect(mounted.getMarkdown()).toBe("-\tFirst\n    -\tSecond\n");
  });

  // The padding is each item's own form rather than one the document prevails in.
  it("writes a list made in the editor with one space beside items padded with a tab", async () => {
    const mounted = await mountEditor("-\tTabbed\n\nParagraph\n");

    setTextSelection(mounted.view, getEditorTextPosition(mounted, "Paragraph"));
    await runEditorCommand(mounted.editor, "format.unorderedList");

    expect(mounted.getMarkdown()).toBe("-\tTabbed\n\n* Paragraph\n");
  });

  // A list the editor makes carries no authored marker and writes the default.
  it("writes a list made in the editor with the default marker", async () => {
    const mounted = await mountEditor("Paragraph\n");

    await runEditorCommand(mounted.editor, "format.unorderedList");

    expect(mounted.getMarkdown()).toBe("* Paragraph\n");
  });

  // Two adjacent lists sharing a marker are read back as one list. No file holds that, because a
  // repeated marker opens one list to begin with, but deleting what stood between two lists does.
  it.each([
    { name: "bullet", saved: "- a\n\n* b\n", source: "- a\n\n<!---->\n\n- b\n" },
    { name: "ordered", saved: "1. a\n\n1) b\n", source: "1. a\n\n<!---->\n\n1. b\n" },
  ])(
    "moves the second of two adjacent $name lists off the marker they share",
    async ({ saved, source }) => {
      const mounted = await mountEditor(source);

      removeBlock(mounted, 1);

      expect(mounted.getMarkdown()).toBe(saved);

      const reopened = await mountEditor(saved);

      expect(reopened.view.state.doc.childCount).toBe(2);
    },
  );

  it.each([
    "-\n  Content on the line after the marker",
    "-\n  First\n- Second",
    "1.\n   Content",
    "-\n  [x] A task marker opens the content wherever it stands",
    "-\n  > A block other than a paragraph",
  ])("writes the item in %j opening on the line after its marker", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // A list interrupts the paragraph above it only where its first item opens with content, so an
  // item that would open with a blank line there is written on the marker's line instead. Only a
  // tight item joins a paragraph to the list after it, and no file holds one: a list written there
  // is read as more of the paragraph, so only an edit that tightens the item reaches this.
  it("writes an item opening on the line after its marker where its list must interrupt a paragraph", async () => {
    const mounted = await mountEditor("- Paragraph\n\n  -\n    Nested\n");
    const position = getEditorNodePosition(mounted, "list_item");
    const { attrs } = mounted.view.state.doc.nodeAt(position) ?? {};

    mounted.view.dispatch(
      mounted.view.state.tr.setNodeMarkup(position, undefined, { ...attrs, spread: false }),
    );

    expect(mounted.getMarkdown()).toBe("- Paragraph\n  - Nested\n");
  });

  // A list converted to the other kind is a construct that is gone, so the marker and the numbers
  // it was authored with go with it and the list it becomes is written in the default form. Each
  // row asserts the node the command left behind beside the bytes, because a conversion that never
  // happened writes a file the bytes alone cannot tell from one that did.
  it.each([
    {
      command: "format.unorderedList",
      node: "bullet_list",
      saved: "* One\n* Two\n",
      source: "1) One\n1) Two\n",
    },
    {
      command: "format.unorderedList",
      node: "bullet_list",
      saved: "* Three\n* Eight\n",
      source: "3. Three\n8. Eight\n",
    },
    {
      command: "format.orderedList",
      node: "ordered_list",
      saved: "1. One\n2. Two\n",
      source: "+ One\n+ Two\n",
    },
    // Tightness is not a form the conversion replaces, and nothing about it asks for a blank line
    // between the items, so a loose list stays loose and a tight one stays tight.
    {
      command: "format.unorderedList",
      node: "bullet_list",
      saved: "* One\n\n* Two\n",
      source: "1. One\n\n2. Two\n",
    },
    {
      command: "format.orderedList",
      node: "ordered_list",
      saved: "1. One\n\n2. Two\n",
      source: "+ One\n\n+ Two\n",
    },
    // The items stay the items they were, so each keeps the form it holds itself.
    {
      command: "format.unorderedList",
      node: "bullet_list",
      saved: "*   One\n*   Two\n",
      source: "1)   One\n2)   Two\n",
    },
    {
      command: "format.orderedList",
      node: "ordered_list",
      saved: "1.   One\n2.   Two\n",
      source: "-   One\n-   Two\n",
    },
    {
      command: "format.unorderedList",
      node: "bullet_list",
      saved: "* [ ] Todo\n* [x] Done\n",
      source: "1) [ ] Todo\n2) [x] Done\n",
    },
    {
      command: "format.orderedList",
      node: "ordered_list",
      saved: "1.\n   Content\n",
      source: "-\n  Content\n",
    },
  ] satisfies { command: EditorCommandId; node: string; saved: string; source: string }[])(
    "writes $source converted to a $node in the default form for it",
    async ({ command, node, saved, source }) => {
      const mounted = await mountEditor(source);

      await runEditorCommand(mounted.editor, command);

      expect(mounted.view.state.doc.firstChild?.type.name).toBe(node);
      expect(mounted.getMarkdown()).toBe(saved);
    },
  );

  // The numbers belonged to the ordered list the first conversion left behind, so the second one
  // makes a list the editor made rather than bringing that one back.
  it("writes the default numbers for a list converted away from ordered and back", async () => {
    const mounted = await mountEditor("3. Three\n8. Eight\n");

    await runEditorCommand(mounted.editor, "format.unorderedList");
    await runEditorCommand(mounted.editor, "format.orderedList");

    expect(mounted.view.state.doc.firstChild?.type.name).toBe("ordered_list");
    expect(mounted.getMarkdown()).toBe("1. Three\n2. Eight\n");
  });
});

// A construct the editor creates carries no form of its own, so it takes the form the document it
// was created in prevails in. Each axis is settled on its own, over the whole document: either the
// nodes that can answer for it agree on one answer, or the serializer's own default stands rather
// than one of two answers being chosen for the author. A run sized to the heading holding it
// carries its presence across and not its length, which answers to that heading's own level or
// content.
describe("Prevailing form", () => {
  const runCommandOnText = async (
    mounted: MountedMilkdownEditor,
    text: string,
    command: EditorCommandId,
  ) => {
    setTextSelection(mounted.view, getEditorTextPosition(mounted, text));

    await runEditorCommand(mounted.editor, command);

    return mounted.getMarkdown();
  };

  it.each(["---", "___", "***", "----------", "- - -", "*\t*\t*"])(
    "writes an inserted break with the agreed run %j",
    async (marker) => {
      const source = `Intro\n\n${marker}\n\nBetween\n\n${marker}\n\nParagraph\n`;
      const mounted = await mountEditor(source);

      const saved = await runCommandOnText(mounted, "Paragraph", "insert.horizontalRule");

      expect(saved).toBe(`${source}\n${marker}\n\n`);
      const reopened = await mountEditor(saved);
      expect(reopened.getMarkdown()).toBe(saved);
      expect(reopened.view.dom.querySelectorAll("hr")).toHaveLength(3);
    },
  );

  it.each([
    { name: "different characters", source: "Intro\n\n---\n\n___\n\n---\n\nParagraph\n" },
    { name: "different lengths", source: "Intro\n\n---\n\n----\n\nParagraph\n" },
    { name: "different spacing", source: "Intro\n\n- - -\n\n-\t-\t-\n\nParagraph\n" },
    { name: "no breaks", source: "Paragraph\n" },
    {
      name: "only a setext underline and a code fence",
      source: "Heading\n---\n\n```\n___\n```\n\nParagraph\n",
    },
  ])("writes the default break where there are $name", async ({ source }) => {
    const mounted = await mountEditor(source);

    expect(await runCommandOnText(mounted, "Paragraph", "insert.horizontalRule")).toBe(
      `${source}\n***\n\n`,
    );
  });

  it("writes the default break in an empty document", async () => {
    const mounted = await mountEditor("");

    await runEditorCommand(mounted.editor, "insert.horizontalRule");

    expect(mounted.getMarkdown()).toBe("\n\n***\n\n");
  });

  it("takes a break's run from a nested container", async () => {
    const source = "> - - -\n\nParagraph\n";
    const mounted = await mountEditor(source);

    expect(await runCommandOnText(mounted, "Paragraph", "insert.horizontalRule")).toBe(
      `${source}\n- - -\n\n`,
    );
  });

  it("falls back where the agreed run would underline a tight item's paragraph", async () => {
    const mounted = await mountEditor("Intro\n\n---\n\n* Paragraph\n");

    const saved = await runCommandOnText(mounted, "Paragraph", "insert.horizontalRule");

    expect(mounted.view.state.doc.nodeAt(getEditorNodePosition(mounted, "hr"))?.attrs.marker).toBe(
      "---",
    );
    expect(saved).toBe("Intro\n\n---\n\n* Paragraph\n  ***\n");
    const reopened = await mountEditor(saved);
    expect(reopened.view.dom.querySelectorAll("li hr")).toHaveLength(1);
    expect(reopened.view.dom.querySelectorAll("h2")).toHaveLength(0);
  });

  it.each([
    { marker: "---", source: "- ***", saved: "- ***" },
    { marker: "***", source: "* ---", saved: "* ___" },
  ])(
    "falls back where an agreed $marker run would merge with its bullet",
    async ({ marker, source, saved }) => {
      const mounted = await mountEditor(`Intro\n\n${marker}\n\n${source}\n  Paragraph\n`);
      const position = getEditorNodePosition(mounted, "hr");
      const { schema, tr } = mounted.view.state;

      mounted.view.dispatch(tr.replaceWith(position, position + 1, schema.nodes.hr.create()));

      expect(mounted.view.state.doc.nodeAt(position)?.attrs.marker).toBe(marker);
      expect(mounted.getMarkdown()).toBe(`Intro\n\n${marker}\n\n${saved}\n  Paragraph\n`);
      const reopened = await mountEditor(mounted.getMarkdown());
      expect(outlineBlocks(reopened)).toEqual(outlineBlocks(mounted));
    },
  );

  it.each([
    { expected: "---", typed: "---" },
    { expected: "___", typed: "___ " },
    { expected: "***", typed: "*** " },
  ])("keeps a typed $expected break beside a different run", async ({ expected, typed }) => {
    const mounted = await mountEditor("- - -\n");

    await runEditorCommand(mounted.editor, "insert.paragraph");
    typeText(mounted.view, typed);

    expect(mounted.getMarkdown()).toBe(`- - -\n\n${expected}\n`);
  });

  it("keeps an inserted break's run after the document gains another form", async () => {
    const mounted = await mountEditor("Intro\n\n---\n\nParagraph\n");

    await runCommandOnText(mounted, "Paragraph", "insert.horizontalRule");
    const { doc, tr } = mounted.view.state;
    const position = doc.child(0).nodeSize;
    mounted.view.dispatch(
      tr.setNodeMarkup(position, undefined, { ...doc.nodeAt(position)?.attrs, marker: "___" }),
    );

    expect(mounted.getMarkdown()).toBe("Intro\n\n___\n\nParagraph\n\n---\n\n");
  });

  it.each([
    {
      command: "format.unorderedList",
      name: "the marker its bullet lists agree on",
      saved: "- Hyphen\n\nText\n\n- Paragraph\n",
      source: "- Hyphen\n\nText\n\nParagraph\n",
    },
    {
      command: "format.unorderedList",
      name: "the default where its bullet lists disagree",
      saved: "- Hyphen\n\n* Asterisk\n\nText\n\n* Paragraph\n",
      source: "- Hyphen\n\n* Asterisk\n\nText\n\nParagraph\n",
    },
    {
      command: "format.orderedList",
      name: "the delimiter its ordered lists agree on",
      saved: "1) One\n\nText\n\n1) Paragraph\n",
      source: "1) One\n\nText\n\nParagraph\n",
    },
    {
      command: "format.orderedList",
      name: "the default where its ordered lists disagree",
      saved: "1) One\n\n1. Two\n\nText\n\n1. Paragraph\n",
      source: "1) One\n\n1. Two\n\nText\n\nParagraph\n",
    },
    // A bullet list answers for the bullet axis alone, so an ordered list made beside one takes
    // the delimiter default rather than being left to a marker no ordered list can carry.
    {
      command: "format.orderedList",
      name: "the delimiter default where only its bullet lists agree",
      saved: "- Hyphen\n\nText\n\n1. Paragraph\n",
      source: "- Hyphen\n\nText\n\nParagraph\n",
    },
  ] satisfies { command: EditorCommandId; name: string; saved: string; source: string }[])(
    "writes a list made in $source with $name",
    async ({ command, saved, source }) => {
      const mounted = await mountEditor(source);

      expect(await runCommandOnText(mounted, "Paragraph", command)).toBe(saved);
    },
  );

  it.each([
    // The underline is sized to the content standing above it, because no length another heading
    // holds answers for it.
    {
      command: "format.heading2",
      name: "the setext underline its headings agree on, sized to its own content",
      saved: "Setext one\n===\n\nParagraph\n---------\n",
      source: "Setext one\n===\n\nParagraph\n",
    },
    {
      command: "format.heading3",
      name: "ATX where its level carries no underline",
      saved: "Setext one\n===\n\n### Paragraph\n",
      source: "Setext one\n===\n\nParagraph\n",
    },
    {
      command: "format.heading2",
      name: "the default where its headings disagree about the underline",
      saved: "Setext one\n===\n\n# Atx one\n\n## Paragraph\n",
      source: "Setext one\n===\n\n# Atx one\n\nParagraph\n",
    },
    {
      command: "format.heading1",
      name: "the separator its ATX headings agree on",
      saved: "#\tTab separator\n\n#\tParagraph\n",
      source: "#\tTab separator\n\nParagraph\n",
    },
    // A closing sequence is written at the level of the heading closing it, which is the length its
    // own opening sequence spells rather than the one another heading was closed at.
    {
      command: "format.heading2",
      name: "a closing sequence where its ATX headings all close",
      saved: "# Closed #\n\n## Paragraph ##\n",
      source: "# Closed #\n\nParagraph\n",
    },
    {
      command: "format.heading2",
      name: "the default where only some of its ATX headings close",
      saved: "# Closed #\n\n# Open\n\n## Paragraph\n",
      source: "# Closed #\n\n# Open\n\nParagraph\n",
    },
    // A setext heading opens on ordinary text and closes on its underline, so it answers for
    // neither ATX run and leaves both to the default.
    {
      command: "format.heading3",
      name: "the ATX defaults where only setext headings answer",
      saved: "Setext one\n===\n\n### Paragraph\n",
      source: "Setext one\n===\n\nParagraph\n",
    },
  ] satisfies { command: EditorCommandId; name: string; saved: string; source: string }[])(
    "writes a heading made in $source with $name",
    async ({ command, saved, source }) => {
      const mounted = await mountEditor(source);

      expect(await runCommandOnText(mounted, "Paragraph", command)).toBe(saved);
    },
  );

  it.each([
    { command: "format.unorderedList", saved: "* Paragraph\n" },
    { command: "format.orderedList", saved: "1. Paragraph\n" },
    { command: "format.heading2", saved: "## Paragraph\n" },
  ] satisfies { command: EditorCommandId; saved: string }[])(
    "writes $saved for a construct made in a document naming no form of its own",
    async ({ command, saved }) => {
      const mounted = await mountEditor("Paragraph\n");

      expect(await runCommandOnText(mounted, "Paragraph", command)).toBe(saved);
    },
  );

  it("writes the default form for a construct made in an empty document", async () => {
    const mounted = await mountEditor("");

    setSelectionAtDocumentEnd(mounted.view);
    typeText(mounted.view, "Item");

    await runEditorCommand(mounted.editor, "format.unorderedList");

    expect(mounted.getMarkdown()).toBe("* Item\n");
  });

  // A command is not the only way a construct reaches the document, so the survey runs over the
  // document rather than reaching each site that can open one. Nothing typed here names the axis
  // the document settles.
  it("writes a heading made by an input rule in the prevailing form", async () => {
    const mounted = await mountEditor("# Closed #\n");

    await runEditorCommand(mounted.editor, "insert.paragraph");
    typeText(mounted.view, "## Typed");

    expect(mounted.getMarkdown()).toBe("# Closed #\n\n## Typed ##\n");
  });

  // The form the survey settles is the construct's own from then on, so a document that stops
  // naming it does not move a construct already written in it.
  it("keeps the form a construct was created in after the document stops naming it", async () => {
    const mounted = await mountEditor("- Hyphen\n\nText\n\nParagraph\n");

    expect(await runCommandOnText(mounted, "Paragraph", "format.unorderedList")).toBe(
      "- Hyphen\n\nText\n\n- Paragraph\n",
    );

    const { doc, tr } = mounted.view.state;

    mounted.view.dispatch(tr.delete(0, doc.child(0).nodeSize));

    expect(mounted.getMarkdown()).toBe("Text\n\n- Paragraph\n");
  });

  // A created construct carries the form without carrying every run of it, so the bytes are
  // asserted to converge: a heading underlined at the width of its own content reopens as one
  // underlined at that width, and writes the same file again.
  it.each([
    "- Hyphen\n\nText\n\n- Paragraph\n",
    "1) One\n\nText\n\n1) Paragraph\n",
    "Setext one\n===\n\nParagraph\n---------\n",
    "#\tTab separator\n\n#\tParagraph\n",
    "# Closed #\n\n## Paragraph ##\n",
  ])("reopens %j as the document that wrote it", async (saved) => {
    const mounted = await mountEditor(saved);

    expect(mounted.getMarkdown()).toBe(saved);
  });
});

// An item's marker can stand past the column its container's content is written at, and the run it
// stands behind is one the file holds indivisibly: a tab covering both the container's prefix and
// the item's own columns is a single character. Both spellings nest the item in the same place, so
// the reopened document is asserted beside the bytes; neither the corpus round trip nor the
// document-preservation guard can see the difference. A withdrawal is asserted against the blocks
// the file reopens as rather than against the whole node, because the record itself is what the
// withdrawal changes.
describe("List item indentation", () => {
  it.each([
    { name: "a tab", source: "- parent\n\n\t- child\n" },
    { name: "a tab under an item the list interrupts", source: "- parent\n\t- child\n" },
    { name: "three spaces at the document root", source: "   - alpha\n" },
    // The record stands where the containers write their prefix, and the separator between two
    // blocks is decided on the line the second was written with, so that line is read without it.
    {
      name: "a root list the paragraph above it runs straight into",
      source: "Text\n   - alpha\n",
    },
    { name: "the run a nested list stacks", source: "- a\n\n\t- b\n\n\t\t- c\n\n\t\t\t- d\n" },
    { name: "a tab past a quote marker", source: ">\t- a\n" },
    { name: "a tab inside a blockquote", source: "> - parent\n>\n> \t- child\n" },
    {
      name: "two items the file wrote a column apart",
      source: "- parent\n\n\t- alpha\n\t - beta\n",
    },
    { name: "the lines under the item's own", source: "- parent\n\n\t- child\n\t  more\n" },
    { name: "a second block inside the item", source: "- parent\n\n\t- child\n\n\t  second\n" },
    {
      name: "an item whose content opens below its marker",
      source: "- parent\n\n\t-\n\t  below\n",
    },
    { name: "a task item", source: "- parent\n\n\t- [x] done\n" },
    {
      name: "a wide ordered marker holding the item",
      source: "10. parent\n\n\t- alpha\n\t  - beta\n",
    },
  ])("writes $name as it was authored", async ({ source }) => {
    const { mounted, reopened, saved } = await saveAndReopen(source);

    expect(saved).toBe(source);
    expect(reopened.view.state.doc.toJSON()).toEqual(mounted.view.state.doc.toJSON());
  });

  it.each([
    { lineEnding: "\n", name: "line feeds" },
    { lineEnding: "\r\n", name: "carriage returns and line feeds" },
    { lineEnding: "\r", name: "carriage returns" },
  ])(
    "reads each item's prefix off its own line in a file ending lines with $name",
    async ({ lineEnding }) => {
      const authored =
        "- parent\n\n\t- child\n\t - sibling\n\nText\n\n> - quoted\n>\n> \t- nested\n";
      const { mounted, reopened, saved } = await saveAndReopen(
        authored.replaceAll("\n", lineEnding),
      );

      expect(saved).toBe(authored);
      expect(reopened.view.state.doc.toJSON()).toEqual(mounted.view.state.doc.toJSON());
    },
  );

  // A marker written even one column past the item before it falls inside that item, so a list
  // standing right after another gives way: the file the record came from cannot have held that,
  // and the columns the containers write are no longer the ones the file wrote.
  it("writes a list standing after another in the same container at the containers' prefix", async () => {
    const { mounted, reopened, saved } = await saveAndReopen("- parent\n\n\t- alpha\n\n\t* beta\n");

    expect(saved).toBe("- parent\n\n\t- alpha\n\n  * beta\n");
    expect(outlineBlocks(reopened)).toEqual(outlineBlocks(mounted));
  });

  it.each([
    {
      command: "format.decreaseListIndent",
      name: "an item moved out of the container it was written in",
      saved: "- parent\n- child\n",
      source: "- parent\n\n\t- child\n",
      text: "child",
    },
    {
      command: "format.decreaseListIndent",
      name: "an item moved one container out of two",
      saved: "- parent\n\n\t- alpha\n  - beta\n",
      source: "- parent\n\n\t- alpha\n\n\t\t- beta\n",
      text: "beta",
    },
    {
      command: "format.increaseListIndent",
      name: "an item moved inside the one before it",
      // The list holding the moved item is one the editor made, so it is written with the marker
      // the document prevails in rather than with the default.
      saved: "- parent\n\n\t- alpha\n\t  - beta\n",
      source: "- parent\n\n\t- alpha\n\t- beta\n",
      text: "beta",
    },
  ] satisfies {
    command: EditorCommandId;
    name: string;
    saved: string;
    source: string;
    text: string;
  }[])(
    "writes $name at the prefix its containers spell",
    async ({ command, saved, source, text }) => {
      const mounted = await mountEditor(source);

      setTextSelection(mounted.view, getEditorTextPosition(mounted, text));
      await runEditorCommand(mounted.editor, command);

      const written = mounted.getMarkdown();
      const reopened = await mountEditor(written);

      expect(written).toBe(saved);
      expect(outlineBlocks(reopened)).toEqual(outlineBlocks(mounted));
    },
  );

  // An item whose leading paragraph is emptied writes its nested list on its own marker's line, so
  // that list's items stand behind a marker rather than behind a prefix and carry no indentation of
  // their own. Reading the record there would write it over the marker holding them.
  it.each([
    { name: "at the document root", saved: "- - c\n", source: "- b\n\n  - c\n" },
    {
      name: "under a recorded item",
      saved: "- a\n\n\t- - c\n",
      source: "- a\n\n\t- b\n\n\t\t- c\n",
    },
    {
      name: "under an item written with spaces",
      saved: "- a\n\n  - - c\n",
      source: "- a\n\n  - b\n\n    - c\n",
    },
  ])("writes an item opening on its container's marker line $name", async ({ saved, source }) => {
    const mounted = await mountEditor(source);
    const from = getEditorTextPosition(mounted, "b");

    mounted.view.dispatch(mounted.view.state.tr.delete(from, from + 1));

    const written = mounted.getMarkdown();
    const reopened = await mountEditor(written);

    expect(written).toBe(saved);
    expect(outlineBlocks(reopened)).toEqual(outlineBlocks(mounted));
  });

  // A record spelling as many quote markers as the containers do, at other columns, would move the
  // quote holding the item rather than the item.
  it("writes a quote moved into the item above it at the prefix its containers spell", async () => {
    const mounted = await mountEditor("- parent\n\n>   - child\n");
    const { doc, tr } = mounted.view.state;
    let quote = -1;
    let item = -1;

    doc.descendants((node, position) => {
      if (node.type.name === "blockquote") {
        quote = position;
      } else if (node.type.name === "list_item") {
        item = position + node.nodeSize - 1;
      }

      return quote < 0;
    });

    const moved = doc.slice(quote, quote + doc.nodeAt(quote)!.nodeSize).content;

    mounted.view.dispatch(
      tr.delete(quote, quote + doc.nodeAt(quote)!.nodeSize).insert(item, moved),
    );

    const written = mounted.getMarkdown();
    const reopened = await mountEditor(written);

    expect(written).toBe("- parent\n  > - child\n");
    expect(outlineBlocks(reopened)).toEqual(outlineBlocks(mounted));
  });

  // The separator between two blocks is cancelled by matching the prefix the containers wrote, so a
  // record standing a quote at another column would leave the blank line behind rather than the
  // indentation, which is the blockquote's own form and not the item's.
  it.each([
    { name: "one the quote's own lines carry", source: "  > Text\n  > - alpha\n" },
    { name: "one only the item's line carries", source: "> Text\n  > - alpha\n" },
  ])("writes a list under a quote indented $name without a blank line", async ({ source }) => {
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe("> Text\n> - alpha\n");
  });

  // An item split off a recorded one carries the same prefix, which stands it beside the item it
  // was split from rather than inside it.
  it("writes an item split off a recorded one at the prefix it was split from", async () => {
    const mounted = await mountEditor("- parent\n\n\t- alpha\n");

    setTextSelection(mounted.view, getEditorTextPosition(mounted, "alpha"));
    runKeyDownHandlers(mounted.view, "Enter");

    expect(mounted.getMarkdown()).toBe("- parent\n\n\t-\n\t- alpha\n");
  });

  // An item arriving with no prefix of its own, as one pasted or dragged into the list does, is
  // written at the containers' prefix and its content stands one column past that. Every recorded
  // item after it gives way, because a marker written where the file wrote it would fall inside it.
  it("writes the items after one carrying no prefix at the containers' prefix", async () => {
    const mounted = await mountEditor("- parent\n\n\t- alpha\n\t- beta\n");
    const { doc, schema, tr } = mounted.view.state;
    const added = schema.nodes.list_item?.createAndFill();
    let itemStart = -1;

    doc.descendants((node, position) => {
      if (itemStart < 0 && node.type.name === "list_item" && node.textContent === "alpha") {
        itemStart = position;
      }

      return itemStart < 0;
    });

    expect(added).not.toBeNull();
    mounted.view.dispatch(tr.insert(itemStart, added!));

    expect(mounted.getMarkdown()).toBe("- parent\n\n  -\n  - alpha\n  - beta\n");
  });
});

describe("Task marker form", () => {
  // GFM reads `x` and `X` as the same checked marker and a space and a tab as the same unchecked
  // one, so the state survives whichever is written and only the authored spelling is at stake.
  // The reopened document is asserted beside the bytes, because a marker written in a form the
  // next read does not answer for costs the state rather than the form.
  it.each([
    "- [ ] Unchecked",
    "- [x] Checked",
    "- [X] Checked in uppercase",
    "- [\t] Unchecked with a tab",
    "- [X] Outer\n  - [\t] Nested",
    "1) [X] Ordered",
    "-   [X] After the padding",
    "-\n  [X] Opening on the line after its marker",
    "> - [X] Inside a blockquote",
  ])("writes the task marker in %j as it was authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);
    const saved = mounted.getMarkdown();

    expect(saved).toBe(`${source}\n`);

    const reopened = await mountEditor(saved);

    expect(reopened.view.state.doc.toJSON()).toEqual(mounted.view.state.doc.toJSON());
  });

  // A marker spells one of the two states, so the state the editor moves an item to is one the
  // authored marker cannot answer for and the default for it is written.
  it.each([
    { name: "unchecks", saved: "- [ ] Task\n", source: "- [X] Task\n" },
    { name: "checks", saved: "- [x] Task\n", source: "- [\t] Task\n" },
  ])("writes the default marker for an item the editor $name", async ({ saved, source }) => {
    const mounted = await mountEditor(source);

    await runEditorCommand(mounted.editor, "format.toggleTaskChecked");

    expect(mounted.getMarkdown()).toBe(saved);
  });

  // The marker did not survive the edit to the state it spells, so it is gone rather than held for
  // a return to that state. Measured against Typora 1.14.9, which writes `[x]` here.
  it("writes the default marker for an item moved off its state and back", async () => {
    const mounted = await mountEditor("- [X] Task\n");

    await runEditorCommand(mounted.editor, "format.toggleTaskChecked");
    await runEditorCommand(mounted.editor, "format.toggleTaskChecked");

    expect(mounted.getMarkdown()).toBe("- [x] Task\n");
  });

  // Clicking the checkbox is the same move made through the rendered item rather than a command.
  it("writes the default marker for an item whose checkbox was clicked", async () => {
    const mounted = await mountEditor("- [X] Task\n");

    toggleTaskCheckedAt(mounted.view, getEditorNodePosition(mounted, "list_item"));

    expect(mounted.getMarkdown()).toBe("- [ ] Task\n");

    toggleTaskCheckedAt(mounted.view, getEditorNodePosition(mounted, "list_item"));

    expect(mounted.getMarkdown()).toBe("- [x] Task\n");
  });

  // The marker spells a checkbox, so it belongs to a construct that is gone once the item stops
  // being a task item, and the item made a task item again is one the editor made.
  it("writes the default marker for an item made a task item again", async () => {
    const mounted = await mountEditor("- [X] Task\n");

    await runEditorCommand(mounted.editor, "format.taskList");

    expect(mounted.getMarkdown()).toBe("- Task\n");

    await runEditorCommand(mounted.editor, "format.taskList");
    await runEditorCommand(mounted.editor, "format.toggleTaskChecked");

    expect(mounted.getMarkdown()).toBe("- [x] Task\n");
  });

  it("writes a task item made in the editor with the default marker", async () => {
    const mounted = await mountEditor("Paragraph\n");

    await runEditorCommand(mounted.editor, "format.taskList");

    expect(mounted.getMarkdown()).toBe("* [ ] Paragraph\n");

    await runEditorCommand(mounted.editor, "format.toggleTaskChecked");

    expect(mounted.getMarkdown()).toBe("* [x] Paragraph\n");
  });
});

describe("Link and image title form", () => {
  it.each([
    '[Double quote](garden.md "Garden")',
    "[Single quote](garden.md 'Garden')",
    "[Parentheses](garden.md (Garden))",
    '![Double quote](garden.png "Garden")',
    "![Single quote](garden.png 'Garden')",
    "![Parentheses](garden.png (Garden))",
    // A quote keeps the escape the author wrote rather than moving the title to another form.
    "[Apostrophe](garden.md 'It\\'s')",
    '[Quote](garden.md "He said \\"hi\\"")',
    // A parenthesized title holds either quote bare.
    '[Quote in parentheses](garden.md (He said "hi"))',
    "[Apostrophe in parentheses](garden.md (It's))",
    '[Both quotes in parentheses](garden.md (He said "it\'s"))',
    // The author's own backslash before a quote is not the marker's escape and stays where it is.
    "[Escaped backslash in parentheses](garden.md (a\\\\'b\"c))",
    // Each object answers for its own title while one serializes inside the other.
    "[![Alt](garden.png 'Image')](target.md 'Target')",
  ])("writes the title in %j as it was authored", async (source) => {
    mockTauriApiCommand("resolveMarkdownImageTarget", ({ target }) => ({
      kind: "renderable",
      path: `C:/Notes/${target}`,
    }));

    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // CommonMark reads a parenthesized title between matching parentheses, so a title holding one
  // moves to a quote that carries it bare rather than being escaped back into the authored form.
  it.each([
    {
      saved: '[Close](garden.md "Garden ) here")',
      source: "[Close](garden.md (Garden \\) here))",
    },
    {
      saved: "[Close and quote](garden.md 'He said \"hi\" ) end')",
      source: '[Close and quote](garden.md (He said "hi" \\) end))',
    },
    {
      saved: '![Close](garden.png "Garden ) here")',
      source: "![Close](garden.png (Garden \\) here))",
    },
  ])("writes $saved in a form that holds its title", async ({ saved, source }) => {
    mockTauriApiCommand("resolveMarkdownImageTarget", ({ target }) => ({
      kind: "renderable",
      path: `C:/Notes/${target}`,
    }));

    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${saved}\n`);
  });
});

describe("Reference link and image form", () => {
  const DEFINITION = '[garden report]: /garden "Report"';
  const IMAGE_DEFINITION = '[leaf]: ../assets/leaf.svg "Leaf"';

  it.each([
    `${DEFINITION}\n\n[Full reference][garden report]`,
    `${DEFINITION}\n\n[garden report][]`,
    `${DEFINITION}\n\n[garden report]`,
    // A definition placed after the reference that uses it resolves the same way.
    `[Full reference][garden report]\n\n${DEFINITION}`,
    `${IMAGE_DEFINITION}\n\n![Reference leaf][leaf]`,
    `${IMAGE_DEFINITION}\n\n![leaf][]`,
    `${IMAGE_DEFINITION}\n\n![leaf]`,
    // A definition needs neither a title nor a destination another form would rewrite.
    "[bare]: /bare\n\n[bare]",
    // Each reference keeps the casing and spacing it was written with, though both resolve
    // against the one definition.
    "[Normalized   Report]: /normalized\n\n[normalized report] and [NORMALIZED REPORT]",
    // A reference inside a mark, and a mark inside a reference's label.
    `${DEFINITION}\n\n**[Full reference][garden report]**`,
    `${DEFINITION}\n\n[*Full* reference][garden report]`,
    // A label mixing formatting is written apart from the link, and keeps the form it spells.
    "[**Mixed** report]: /mixed\n\n[**Mixed** report]",
    "[**Mixed** report]: /mixed\n\n[**Mixed** report][]",
    "[**Mixed** report]: /mixed\n\n> [**Mixed** report]",
    "[**Mixed** report]: /mixed\n\n[ **Mixed** report ] and [**MIXED**  report][]",
    "[**Mixed** report]: /mixed\n\n| [**Mixed** report] |\n| ------------------ |",
  ])("writes the reference in %j as it was authored", async (source) => {
    mockTauriApiCommand("resolveMarkdownImageTarget", ({ target }) => ({
      kind: "renderable",
      path: `C:/Notes/${target}`,
    }));

    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // A definition writes its title through the same option a link and an image do.
  it.each([
    '[quote]: /garden "Report"',
    "[apostrophe]: /garden 'Report'",
    "[parentheses]: /garden (Report)",
    '[quote in parentheses]: /garden (He said "hi")',
  ])("writes the definition title in %j as it was authored", async (definition) => {
    const mounted = await mountEditor(`${definition}\n`);

    expect(mounted.getMarkdown()).toBe(`${definition}\n`);
  });

  // CommonMark reads a parenthesized title between matching parentheses, so a definition title
  // holding one moves to a quote that carries it bare, as a link title already does.
  it("writes a parenthesized definition title holding a parenthesis in a form that holds it", async () => {
    const mounted = await mountEditor("[close]: /garden (Report \\) here)\n");

    expect(mounted.getMarkdown()).toBe('[close]: /garden "Report ) here"\n');
  });

  it("keeps a reference whose definition is missing as literal text", async () => {
    const mounted = await mountEditor("[missing]\n");

    expect(getMarkNames(mounted.view.state.doc)).not.toContain("link");
    expect(mounted.getMarkdown()).toBe("[missing]\n");
  });

  it("resolves a reference to the destination its definition names", async () => {
    const mounted = await mountEditor(`${DEFINITION}\n\n[Full reference][garden report]\n`);
    const anchor = mounted.root.querySelector("a");

    expect(anchor?.getAttribute("href")).toBe("/garden");
    expect(anchor?.getAttribute("title")).toBe("Report");
  });

  // The definition is one block rather than a line to type in, so removing it is a node deletion,
  // and the references it resolved are written as the text they spell.
  it("writes references as literal text once their definition block is deleted", async () => {
    const mounted = await mountEditor(`${DEFINITION}\n\n[Full reference][garden report]\n`);
    const { view } = mounted;

    view.dispatch(
      view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)).deleteSelection(),
    );

    expect(mounted.getMarkdown()).toBe("[Full reference][garden report]\n");

    const reopened = await mountEditor(mounted.getMarkdown());

    expect(getMarkNames(reopened.view.state.doc)).not.toContain("link");
  });

  it("renders a definition as editable fields between permanent chrome", async () => {
    const mounted = await mountEditor(`${DEFINITION}\n`);
    const definition = mounted.root.querySelector('[data-type="definition"]');
    const fields = mounted.view.state.doc.firstChild
      ? getDefinitionFieldNodes(mounted.view.state.doc.firstChild)
      : null;

    expect(definition?.querySelector('[data-type="definition-label"]')).toHaveTextContent(
      "garden report",
    );
    expect(definition?.querySelector('[data-type="definition-destination"]')).toHaveTextContent(
      "/garden",
    );
    expect(fields?.title.textContent).toBe("Report");
  });
});

describe("Definition form", () => {
  // The reopened document is asserted beside the bytes, because a destination written in a form the
  // next read does not answer for costs the destination rather than the form, and a definition
  // written across two lines is one construct whichever way its bytes are split.
  it.each([
    "[a]: <field-report.md>",
    "[a]: field-report.md",
    // A destination the bare form cannot spell.
    "[a]: <with space.md>",
    "[a]: <>",
    // A destination the bare form could spell keeps the brackets it was authored between.
    "[a]: <field(report).md>",
    "[a]: <field*report.md>",
    // The brackets close on the first unescaped `>`, so both of them keep their backslash.
    String.raw`[a]: <field\>report.md>`,
    String.raw`[a]: <field\<report.md>`,
    // The colon is followed by whichever run the file wrote, including none at all.
    "[a]:field-report.md",
    "[a]: field-report.md 'T'",
    "[a]: field-report.md\t'T'",
    "[a]: field-report.md   'T'",
    // A title on its own line, indented or not, and a destination on one of its own.
    "[a]: <field-report.md>\n    'Field report title'",
    '[a]: field-report.md\n"T"',
    "[a]:\n    /destination",
    "[a]:\n    /destination\n    'T'",
    // A container writes its own prefix back around every line it makes, so the run a continuation
    // line opens with is the one past that prefix.
    "> [a]: <field-report.md>\n>     'T'",
    "> > [a]: <field-report.md>\n> >     'T'",
    "- [a]: <field-report.md>\n      'T'",
    "- [a]:\n  <field-report.md>",
  ])("writes the definition in %j as it was authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);
    const saved = mounted.getMarkdown();

    expect(saved).toBe(`${source}\n`);

    const reopened = await mountEditor(saved);

    expect(reopened.view.state.doc.toJSON()).toEqual(mounted.view.state.doc.toJSON());
  });

  // A destination is written between angle brackets wherever the bare form would not be read back
  // as the destination the document holds, whatever form the file recorded for it. A character
  // reference is decoded into the destination, so a bare one can spell a destination that needs
  // them.
  it("writes the brackets a destination needs over the form it was authored in", async () => {
    const mounted = await mountEditor("[a]: field&#32;report.md\n");

    expect(mounted.getMarkdown()).toBe("[a]: <field report.md>\n");
  });

  // A line ending belongs to the generated separator chrome, so it keeps the authored layout while
  // staying outside the editable destination and title fields.
  it("renders a definition written across two lines with its authored separator", async () => {
    const source = "[field report]: <field-report.md>\n    'Field report title'";
    const mounted = await mountEditor(`${source}\n`);
    const destination = mounted.root.querySelector('[data-type="definition-destination"]');
    const title = mounted.root.querySelector('[data-type="definition-title"]');
    const titlePrefix = title?.querySelector("[data-definition-title-prefix]");
    const fields = mounted.view.state.doc.firstChild
      ? getDefinitionFieldNodes(mounted.view.state.doc.firstChild)
      : null;

    expect(destination).toHaveTextContent("field-report.md");
    expect(destination).toHaveAttribute("data-before", " <");
    expect(destination).toHaveAttribute("data-after", ">");
    expect(fields?.title.textContent).toBe("Field report title");
    expect(titlePrefix?.textContent).toBe("\n    '");
    expect(title).toHaveAttribute("data-after", "'");
  });

  // A blockquote's own form and a lazy continuation are settled elsewhere, so the layout is read
  // past whichever prefix the definition's column names and the line the container writes back is
  // the one it would have written anyway.
  it.each([
    {
      name: "a lazy continuation",
      saved: "> [a]: <b.md>\n> 'T'\n",
      source: "> [a]: <b.md>\n'T'\n",
    },
    {
      name: "a blockquote marker written without its space",
      saved: "> [a]: <b.md>\n>     'T'\n",
      source: ">[a]: <b.md>\n>    'T'\n",
    },
  ])("keeps the layout of a definition written with $name", async ({ saved, source }) => {
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(saved);
    expect((await mountEditor(saved)).getMarkdown()).toBe(saved);
  });
});

describe("Character references", () => {
  it.each([
    "&copy; &#169; &#xA9; &AElig;",
    // CommonMark decodes this to U+FFFD, and the reference writes back as the reference.
    "&#0;",
    // The decoded character is invisible, which is the form an author is most likely to want back.
    "&nbsp;x",
    "&#8212; em dash",
    // A reference is not syntax, so the run needs no escape and the marker stays where it was
    // authored rather than moving onto a backslash.
    "&#35; not a heading",
    "&#42;not emphasis&#42;",
    "&#42; not a list item",
    "&#124; pipe",
    // References written back to back are one run, whether they repeat, differ, or name more than
    // one character each.
    "A &copy;&copy; b",
    "A &copy;&reg; b",
    "A &copy;&copy;&copy; b",
    "A &fjlig;&fjlig; b",
    "A &copy;&#169;&#xA9; b",
    // A reference beside the character it names keeps them apart.
    "A &copy;© b",
    "A ©&copy; b",
    // An escaped ampersand is a reference the file spells out, and stays one.
    "&amp;copy;",
    "[&copy; label](/uri)",
    "# Heading with &copy;",
    "> quote &copy;",
  ])("writes %j as it was authored", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // A reference contributes the characters it will be written as, so neither it nor its neighbours
  // gain an escape from sitting next to one.
  it.each([
    "&copy; text with *star",
    "&copy; text with [ bracket",
    "&copy; garden_sensor_name",
    "&copy; *emphasis* and &#42;literal&#42;",
  ])("leaves %j unescaped beside a reference", async (source) => {
    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // A destination carries its authored form on the link and the image, so a reference there is
  // written back rather than resolved into the target it names.
  it.each([
    "[Entity-obfuscated scheme](&#106;avascript&#58;alert&lpar;1&rpar;)",
    "[Destination](folder/f&ouml;&ouml;.md)",
    "[Angle](<f&ouml;&ouml; one.md>)",
    "[Query](a.md?x=1&amp;y=2)",
    "![Image](f&ouml;&ouml;.png)",
  ])("writes the destination in %j as it was authored", async (source) => {
    mockTauriApiCommand("resolveMarkdownImageTarget", ({ target }) => ({
      kind: "renderable",
      path: `C:/Notes/${target}`,
    }));

    const mounted = await mountEditor(`${source}\n`);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  // A title and an image description carry their authored form on the object, so a reference there
  // is written back rather than decoded into the character it names.
  it.each([
    '[l](d.md "t &copy;")',
    "[l](d.md 't &copy;')",
    "[l](d.md (t &rpar;))",
    '![a](d.png "t &copy;")',
    '[l]: d.md "t &copy;"',
    "[l]: d.md (t &rpar; &copy;)",
    "![a &copy;](d.png)",
    "![a &copy; *b*](d.png)",
    "![a &copy;]\n\n[a &copy;]: d.png",
    // Each object answers for its own title while one serializes inside the other.
    String.raw`[![a](i.png "\&copy;")](t.md "&copy;")`,
    String.raw`[![a](i.png "&copy;")](t.md "\&copy;")`,
    // A definition is written outside any paragraph, and a reference its title escapes stays
    // escaped there too.
    String.raw`[l]: d.md "t \&copy;"`,
  ])("writes the title or description in %j as it was authored", async (fixture) => {
    mockTauriApiCommand("resolveMarkdownImageTarget", ({ target }) => ({
      kind: "renderable",
      path: `C:/Notes/${target}`,
    }));

    const source = `${fixture}\n\ntail\n`;
    const mounted = await mountEditor(source);

    setSelectionAtDocumentEnd(mounted.view);

    const opened = mounted.view.state.doc.toJSON();
    const saved = mounted.getMarkdown();
    const reopened = await mountEditor(saved);

    setSelectionAtDocumentEnd(reopened.view);

    expect(saved).toBe(source);
    expect(reopened.view.state.doc.toJSON()).toEqual(opened);
  });

  it.each([
    { source: '[l](d.md "t &copy;")', saved: '[l](d.md "u ©")' },
    { source: '![a](d.png "t &copy;")', saved: '![a](d.png "u ©")' },
    { source: '[l]: d.md "t &copy;"', saved: '[l]: d.md "u ©"' },
  ])(
    "writes the character once an edit changes the title of $source",
    async ({ source, saved }) => {
      mockTauriApiCommand("resolveMarkdownImageTarget", ({ target }) => ({
        kind: "renderable",
        path: `C:/Notes/${target}`,
      }));

      const mounted = await mountEditor(`${source}\n\ntail\n`);

      setSelectionAtDocumentEnd(mounted.view);

      const { state } = mounted.view;
      let tr = state.tr;

      state.doc.descendants((node, position) => {
        const link = node.marks.find((mark) => mark.type.name === "link");

        if (link) {
          tr = tr
            .removeMark(position, position + node.nodeSize, link.type)
            .addMark(
              position,
              position + node.nodeSize,
              link.type.create({ ...link.attrs, title: "u ©" }),
            );
        } else if (node.type.name === "image") {
          tr = tr.setNodeMarkup(position, undefined, { ...node.attrs, title: "u ©" });
        } else if (node.type.name === DEFINITION_NODE_NAME) {
          const fields = getDefinitionFieldNodes(node);

          if (fields) {
            const titleFrom = position + 2 + fields.label.nodeSize + fields.destination.nodeSize;

            tr = tr.insertText("u ©", titleFrom, titleFrom + fields.title.content.size);
          }
        }
      });
      mounted.view.dispatch(tr);

      expect(mounted.getMarkdown()).toBe(`${saved}\n\ntail\n`);
    },
  );

  it("writes the character rather than the reference once an edit replaces it", async () => {
    const mounted = await mountEditor("&copy;\n");
    const start = getEditorTextPosition(mounted, "©");

    setTextSelection(mounted.view, start, start + 1);
    typeText(mounted.view, "z");

    expect(mounted.getMarkdown()).toBe("z\n");
  });

  it("does not carry the reference onto text typed after it", async () => {
    const mounted = await mountEditor("&copy;\n");

    setSelectionAtDocumentEnd(mounted.view);
    typeText(mounted.view, "x");

    expect(mounted.getMarkdown()).toBe("&copy;x\n");
  });
});

describe("Typed link source", () => {
  const typedLinkSourceFixtures = [
    {
      expected: "\\[test link](./test.html)",
      name: "inline link",
      typed: "[test link](./test.html)",
    },
    { expected: "https://example.com", name: "autolink literal", typed: "https://example.com" },
    { expected: "\\<https://example.com>", name: "URI autolink", typed: "<https://example.com>" },
  ];

  it.each(typedLinkSourceFixtures)(
    "keeps a typed $name literal while the caret is still on it",
    async ({ expected, typed }) => {
      const mounted = await mountEditor("");

      setSelectionAtDocumentEnd(mounted.view);
      typeText(mounted.view, typed);

      expect(mounted.getMarkdown()).toBe(`${expected}\n`);
    },
  );

  it.each(typedLinkSourceFixtures)(
    "writes a typed $name as the link it describes once a space follows it",
    async ({ typed }) => {
      const mounted = await mountEditor("");

      setSelectionAtDocumentEnd(mounted.view);
      typeText(mounted.view, `${typed} `);

      expect(mounted.getMarkdown()).toBe(`${typed}\n`);
    },
  );

  it.each(["\\[test link](./test.html)", "\\[test link](./test.html) "])(
    "reloads a typed inline link as the text the editor presented in %j",
    async (source) => {
      const mounted = await mountEditor(source);

      expect(mounted.view.dom.querySelector("a")).toBeNull();
      expect(mounted.view.dom).toHaveTextContent("[test link](./test.html)");
    },
  );

  it("leaves the space that follows typed source out of the line it ends", async () => {
    const mounted = await mountEditor("");

    setSelectionAtDocumentEnd(mounted.view);
    typeText(mounted.view, "plain tail ");

    expect(mounted.getMarkdown()).toBe("plain tail\n");
  });
});

// A parse drops whitespace closing a line or a cell, so writing it produces a file that reloads as
// a different document. The corpus guard cannot reach this: a file it has opened once no longer
// holds such whitespace, so only an edit puts it there.
describe("Line-final whitespace", () => {
  const editThenReload = async (
    initial: string,
    edit: (mounted: MountedMilkdownEditor) => void,
  ) => {
    const edited = await mountEditor(initial);

    edit(edited);

    const firstSave = edited.getMarkdown();
    const reloaded = await mountEditor(firstSave);

    return {
      firstSave,
      reloadedText: reloaded.view.state.doc.textContent,
      secondSave: reloaded.getMarkdown(),
    };
  };

  const typeAtEnd = (typed: string) => (mounted: MountedMilkdownEditor) => {
    setSelectionAtDocumentEnd(mounted.view);
    typeText(mounted.view, typed);
  };

  it.each([
    { expected: "plain\n", initial: "plain", name: "a paragraph", typed: " " },
    {
      expected: "plain tail\n",
      initial: "plain tail",
      name: "a paragraph holding a space",
      typed: " ",
    },
    { expected: "*text*\n", initial: "*text*", name: "emphasis closing a paragraph", typed: " " },
    { expected: "plain\n", initial: "plain", name: "a paragraph, typed twice", typed: "  " },
    { expected: "plain\n", initial: "plain", name: "a paragraph, typed as a tab", typed: "\t" },
    { expected: "# head\n", initial: "# head", name: "a heading", typed: " " },
    { expected: "- item\n", initial: "- item", name: "a list item", typed: " " },
    { expected: "> quote\n", initial: "> quote", name: "a blockquote", typed: " " },
  ])(
    "converges on $name after a space is typed at its end",
    async ({ expected, initial, typed }) => {
      const { firstSave, secondSave } = await editThenReload(initial, typeAtEnd(typed));

      expect(firstSave).toBe(expected);
      expect(secondSave).toBe(firstSave);
    },
  );

  it("converges on a table cell after a space is typed at its end", async () => {
    const { firstSave, secondSave } = await editThenReload(BASIC_TABLE_MARKDOWN, typeAtEnd(" "));

    expect(secondSave).toBe(firstSave);
  });

  it("reloads the paragraph the editor showed before the space was typed", async () => {
    const { reloadedText } = await editThenReload("plain", typeAtEnd(" "));

    expect(reloadedText).toBe("plain");
  });

  it("converges where whitespace ends a line through a deletion rather than a keystroke", async () => {
    const { firstSave, secondSave } = await editThenReload("plain x", (mounted) => {
      const end = mounted.view.state.doc.content.size - 1;

      mounted.view.dispatch(mounted.view.state.tr.delete(end - 1, end));
    });

    expect(firstSave).toBe("plain\n");
    expect(secondSave).toBe(firstSave);
  });

  it("keeps a space that later text on the same line follows", async () => {
    const { firstSave, secondSave } = await editThenReload("plain", (mounted) => {
      setTextSelection(mounted.view, 6);
      typeText(mounted.view, " tail");
    });

    expect(firstSave).toBe("plain tail\n");
    expect(secondSave).toBe(firstSave);
  });

  it("keeps a space a hard break follows", async () => {
    const { firstSave, secondSave } = await editThenReload("a\\\nb\n", (mounted) => {
      setTextSelection(mounted.view, 2);
      typeText(mounted.view, " ");
    });

    expect(firstSave).toBe("a \\\nb\n");
    expect(secondSave).toBe(firstSave);
  });

  it("keeps whitespace inside fenced code, which no parse trims", async () => {
    const { firstSave, secondSave } = await editThenReload("```\ncode\n```", typeAtEnd(" "));

    expect(firstSave).toBe("```\ncode \n```\n");
    expect(secondSave).toBe(firstSave);
  });

  // A character CommonMark does not trim is content the line carries, so it reaches the file even
  // where it sits against the line ending. `TRAILING_WHITESPACE_PATTERN` decides both what is left
  // out and what `state.safe` never sees, which is why these are asserted through the escape it
  // would otherwise have skipped rather than through the saved character alone.
  const NO_BREAK_SPACE = "\u00a0";
  const EM_SPACE = "\u2003";
  const IDEOGRAPHIC_SPACE = "\u3000";

  const openThenReload = async (initial: string) => {
    const opened = await mountEditor(initial);
    const firstSave = opened.getMarkdown();
    const reloaded = await mountEditor(firstSave);

    return {
      firstSave,
      reloadedText: reloaded.view.state.doc.textContent,
      secondSave: reloaded.getMarkdown(),
    };
  };

  it.each([
    {
      expected: `plain${NO_BREAK_SPACE}\n`,
      initial: `plain${NO_BREAK_SPACE}`,
      name: "a paragraph",
    },
    {
      expected: `# head${NO_BREAK_SPACE}\n`,
      initial: `# head${NO_BREAK_SPACE}`,
      name: "a heading",
    },
    {
      expected: `- item${NO_BREAK_SPACE}\n`,
      initial: `- item${NO_BREAK_SPACE}`,
      name: "a list item",
    },
    {
      expected: `> quote${NO_BREAK_SPACE}\n`,
      initial: `> quote${NO_BREAK_SPACE}`,
      name: "a blockquote",
    },
  ])("keeps a no-break space ending $name", async ({ expected, initial }) => {
    const { firstSave, secondSave } = await openThenReload(initial);

    expect(firstSave).toBe(expected);
    expect(secondSave).toBe(firstSave);
  });

  it.each([
    { character: EM_SPACE, name: "an em space" },
    { character: IDEOGRAPHIC_SPACE, name: "an ideographic space" },
  ])("keeps $name ending a paragraph", async ({ character }) => {
    const { firstSave, secondSave } = await openThenReload(`plain${character}`);

    expect(firstSave).toBe(`plain${character}\n`);
    expect(secondSave).toBe(firstSave);
  });

  it("keeps a no-break space ending a table cell", async () => {
    const { firstSave, secondSave } = await openThenReload(
      `| A | B |\n| - | - |\n| C${NO_BREAK_SPACE} | D |`,
    );

    expect(firstSave).toContain(`C${NO_BREAK_SPACE}`);
    expect(secondSave).toBe(firstSave);
  });

  it("reloads the paragraph holding the character the file kept", async () => {
    const { reloadedText } = await openThenReload(`plain${NO_BREAK_SPACE}`);

    expect(reloadedText).toBe(`plain${NO_BREAK_SPACE}`);
  });

  // The two classes meet here: the space is what a parse trims and goes, the character beside it
  // is not and stays, whichever order the line puts them in.
  it.each([
    {
      expected: `plain ${NO_BREAK_SPACE}\n`,
      initial: `plain ${NO_BREAK_SPACE}`,
      name: "a space the character follows",
    },
    {
      expected: `plain${NO_BREAK_SPACE}\n`,
      initial: `plain${NO_BREAK_SPACE} `,
      name: "a space following the character",
    },
    {
      expected: `plain${NO_BREAK_SPACE}\n`,
      initial: `plain${NO_BREAK_SPACE}\t`,
      name: "a tab following the character",
    },
  ])("keeps a line ending in $name", async ({ expected, initial }) => {
    const { firstSave, secondSave } = await openThenReload(initial);

    expect(firstSave).toBe(expected);
    expect(secondSave).toBe(firstSave);
  });

  // `state.safe` sees the character now that it is no longer split off the value, so the escapes
  // it decides read the real line rather than one ending where the character starts.
  it("leaves a backslash the character separates from the line ending bare", async () => {
    const { firstSave, secondSave } = await openThenReload(`a\\${NO_BREAK_SPACE}`);

    expect(firstSave).toBe(`a\\${NO_BREAK_SPACE}\n`);
    expect(secondSave).toBe(firstSave);
  });

  it("keeps a bare autolink bare before the character", async () => {
    const { firstSave, secondSave } = await openThenReload(`https://example.com${NO_BREAK_SPACE}`);

    expect(firstSave).toBe(`https://example.com${NO_BREAK_SPACE}\n`);
    expect(secondSave).toBe(firstSave);
  });
});

// A parse trims what a line opens with just as it trims what a line closes with, so writing
// that whitespace produces a file the next open reads as a different document. The corpus guard
// cannot reach this either: only an edit puts it there.
describe("Line-initial whitespace", () => {
  const saveReloadSave = async (
    initial: string,
    edit?: (mounted: MountedMilkdownEditor) => void,
  ) => {
    const edited = await mountEditor(initial);

    edit?.(edited);

    const firstSave = edited.getMarkdown();
    const reloaded = await mountEditor(firstSave);

    return {
      firstSave,
      reloadedText: reloaded.view.state.doc.textContent,
      secondSave: reloaded.getMarkdown(),
    };
  };

  const typeBefore = (anchor: string, typed: string) => (mounted: MountedMilkdownEditor) => {
    setTextSelection(mounted.view, getEditorTextPosition(mounted, anchor));
    typeText(mounted.view, typed);
  };

  it.each([
    { anchor: "plain", expected: "plain\n", initial: "plain", name: "a paragraph", typed: " " },
    {
      anchor: "plain",
      expected: "plain\n",
      initial: "plain",
      name: "a paragraph, typed twice",
      typed: "  ",
    },
    {
      anchor: "plain",
      expected: "plain\n",
      initial: "plain",
      name: "a paragraph, typed as a tab",
      typed: "\t",
    },
    { anchor: "head", expected: "# head\n", initial: "# head", name: "a heading", typed: " " },
    { anchor: "item", expected: "- item\n", initial: "- item", name: "a list item", typed: " " },
    {
      anchor: "quote",
      expected: "> quote\n",
      initial: "> quote",
      name: "a blockquote",
      typed: " ",
    },
    {
      anchor: "two",
      expected: "one\n\ntwo\n",
      initial: "one\n\ntwo",
      name: "a later paragraph",
      typed: " ",
    },
    {
      anchor: "text",
      expected: "*text*\n",
      initial: "*text*",
      name: "emphasis opening a paragraph",
      typed: " ",
    },
  ])(
    "converges on $name after a space is typed at its start",
    async ({ anchor, expected, initial, typed }) => {
      const { firstSave, secondSave } = await saveReloadSave(initial, typeBefore(anchor, typed));

      expect(firstSave).toBe(expected);
      expect(secondSave).toBe(firstSave);
    },
  );

  it("converges on a table cell after a space is typed at its start", async () => {
    const { firstSave, secondSave } = await saveReloadSave(
      BASIC_TABLE_MARKDOWN,
      typeBefore("C", " "),
    );

    expect(firstSave).toBe(`${BASIC_TABLE_MARKDOWN}\n`);
    expect(secondSave).toBe(firstSave);
  });

  it("converges where whitespace opens the line a hard break left behind", async () => {
    const { firstSave, secondSave } = await saveReloadSave("a\\\nb", typeBefore("b", " "));

    expect(firstSave).toBe("a\\\nb\n");
    expect(secondSave).toBe(firstSave);
  });

  it("reloads the paragraph the editor showed before the space was typed", async () => {
    const { reloadedText } = await saveReloadSave("plain", typeBefore("plain", " "));

    expect(reloadedText).toBe("plain");
  });

  it.each([
    {
      expected: "a&#x20;b\n",
      initial: "a&#x20;b",
      name: "a character reference away from a line edge",
    },
    { expected: "&nbsp;plain\n", initial: "&nbsp;plain", name: "a no-break space" },
    {
      expected: "&#x9;plain\n",
      initial: "&#x9;plain",
      name: "a tab a character reference names",
    },
    {
      expected: "*text* tail\n",
      initial: "*text* tail",
      name: "a space a construct on the same line precedes",
    },
  ])("keeps $name", async ({ expected, initial }) => {
    const { firstSave, secondSave } = await saveReloadSave(initial);

    expect(firstSave).toBe(expected);
    expect(secondSave).toBe(firstSave);
  });

  it("keeps whitespace inside fenced code, which no parse trims", async () => {
    const { firstSave, secondSave } = await saveReloadSave(
      "```\ncode\n```",
      typeBefore("code", " "),
    );

    expect(firstSave).toBe("```\n code\n```\n");
    expect(secondSave).toBe(firstSave);
  });
});

// No parse trims the character a reference names, so it is content the file keeps rather than the
// whitespace the two blocks above leave out, and the reference is written wherever it stands. Two
// spaces spell a hard break where a line ending follows them, which is the document a file written
// with the character instead of the reference came back as.
describe("Whitespace a character reference names", () => {
  const readLineEndings = (mounted: MountedMilkdownEditor) => {
    const endings: string[] = [];

    mounted.view.state.doc.descendants((node) => {
      if (node.type.name === "hardbreak") {
        endings.push(node.attrs.isInline ? "soft" : `hard ${JSON.stringify(node.attrs.run)}`);
      }

      return true;
    });

    return endings;
  };

  // A mount leaves the caret at the start of the document, where a reference projects its source
  // into the text, so every fixture carries a paragraph of its own for the caret to rest in.
  const CARET_PARAGRAPH = "end";

  const openThenReload = async (initial: string) => {
    const opened = await mountEditor(`${initial}\n\n${CARET_PARAGRAPH}`);

    setSelectionAtDocumentEnd(opened.view);

    const openedText = opened.view.state.doc.textContent;
    const firstSave = opened.getMarkdown();
    const reloaded = await mountEditor(firstSave);

    setSelectionAtDocumentEnd(reloaded.view);

    return {
      firstSave,
      openedText,
      reloadedEndings: readLineEndings(reloaded),
      reloadedText: reloaded.view.state.doc.textContent,
      secondSave: reloaded.getMarkdown(),
      written: `${initial}\n\n${CARET_PARAGRAPH}\n`,
    };
  };

  it.each([
    { initial: "a &#x20;\nb", name: "a space the reference follows" },
    { initial: "a &#32;\nb", name: "a decimal reference" },
    { initial: "a&#x20;&#x20;\nb", name: "two references" },
    { initial: "a &#x20;&#x20;\nb", name: "a space two references follow" },
    { initial: "a&#x20;\nb", name: "a reference alone against the line ending" },
    { initial: "a &#x20;", name: "a reference closing the paragraph" },
    { initial: "a &nbsp;\nb", name: "a no-break space, which no parse trims either" },
    { initial: "a&#9;\nb", name: "a tab a reference names" },
  ])("writes $name ending a line as it was authored", async ({ initial }) => {
    const { firstSave, openedText, reloadedText, secondSave, written } =
      await openThenReload(initial);

    expect(firstSave).toBe(written);
    expect(reloadedText).toBe(openedText);
    expect(secondSave).toBe(firstSave);
  });

  // Nothing about a line edge decides the rule, so the same source is written wherever the
  // reference stands, and a mark or a break beside it is written as the file spelled it.
  it.each([
    { initial: "&#x20;plain", name: "the start of a line" },
    { initial: "# &#x20;head", name: "the start of a heading" },
    { initial: "a&#x20;b", name: "the middle of a line" },
    { initial: "# h &#x20;", name: "the end of a heading" },
    { initial: "- item &#x20;", name: "the end of a list item" },
    { initial: "> quote &#x20;", name: "the end of a quoted line" },
    { initial: "| a &#x20; | b |\n| -------- | - |\n| c        | d |", name: "the end of a cell" },
    { initial: "*a &#x20;*\nb", name: "the end of emphasis closing a line" },
    { initial: "a&#x20;  \nb", name: "the line a spaces hard break closes" },
    { initial: "a&#x20;\\\nb", name: "the line a backslash hard break closes" },
  ])("writes a reference naming a space at $name as it was authored", async ({ initial }) => {
    const { firstSave, openedText, reloadedText, secondSave, written } =
      await openThenReload(initial);

    expect(firstSave).toBe(written);
    expect(reloadedText).toBe(openedText);
    expect(secondSave).toBe(firstSave);
  });

  it.each([
    { initial: "a &#x20;\nb", name: "a space and a reference" },
    { initial: "a&#x20;&#x20;\nb", name: "two references" },
    { initial: "a &#x20;&#x20;\nb", name: "a space and two references" },
  ])("reopens the line $name ends with as a soft line ending", async ({ initial }) => {
    const { reloadedEndings } = await openThenReload(initial);

    expect(reloadedEndings).toStrictEqual(["soft"]);
  });

  it("keeps the run of the hard break a reference stands against", async () => {
    const { reloadedEndings } = await openThenReload("a&#x20;  \nb");

    expect(reloadedEndings).toStrictEqual(['hard "  "']);
  });

  // A container repeats its markers or indentation on every line its paragraph continues onto, and
  // the value the parser keeps holds neither.
  it.each([
    {
      initial: "> quote &#x20;\n> more",
      name: "a quote continues the line",
      opened: "quote  \nmore",
    },
    {
      initial: "> quote &#9;\n> more",
      name: "a quote continues the line, naming a tab",
      opened: "quote \t\nmore",
    },
    {
      initial: "- item &#x20;\n  more",
      name: "a list item continues the line",
      opened: "item  \nmore",
    },
    {
      initial: "[^a]: note &#x20;\n    more\n\nx[^a]",
      name: "a footnote definition continues the line",
      opened: "anote  \nmorex",
    },
    {
      initial: "> a\n> b &#x20;\n> c",
      name: "a quote continues its middle line",
      opened: "a\nb  \nc",
    },
    {
      initial: "> - item &#x20;\n>   more",
      name: "a list item in a quote continues the line",
      opened: "item  \nmore",
    },
    {
      initial: "1. x\n\n   > quote &#x20;\n   > more",
      name: "a quote in a list item continues the line",
      opened: "xquote  \nmore",
    },
    {
      initial: "> *a &#x20;\n> b*",
      name: "a quote continues emphasis past the line",
      opened: "a  \nb",
    },
    {
      initial: "> quote &nbsp;\n> more",
      name: "a quote continues the line, naming a no-break space",
      opened: `quote ${String.fromCodePoint(0xa0)}\nmore`,
    },
    {
      initial: "> a &copy;\n> b",
      name: "a quote continues the line, naming a symbol",
      opened: "a ©\nb",
    },
    {
      initial: "> quote\n> &#x20;more",
      name: "a reference opens the line a quote continues onto",
      opened: "quote\n more",
    },
  ])(
    "holds and writes the reference where $name as it was authored",
    async ({ initial, opened }) => {
      const { firstSave, openedText, reloadedText, secondSave, written } =
        await openThenReload(initial);

      expect(openedText).toBe(`${opened}${CARET_PARAGRAPH}`);
      expect(firstSave).toBe(written);
      expect(reloadedText).toBe(openedText);
      expect(secondSave).toBe(firstSave);
    },
  );

  it("reopens a quoted line a space and a reference end with as a soft line ending", async () => {
    const { reloadedEndings } = await openThenReload("> quote &#x20;\n> more");

    expect(reloadedEndings).toStrictEqual(["soft"]);
  });

  it.each([
    { initial: "> quote &#x20;\r\n> more", name: "a carriage return and line feed" },
    { initial: "> quote &#x20;\r> more", name: "a carriage return" },
  ])("writes a reference ending a quoted line $name closes", async ({ initial }) => {
    const { firstSave, openedText } = await openThenReload(initial);

    expect(openedText).toBe(`quote  \nmore${CARET_PARAGRAPH}`);
    expect(firstSave).toBe(`> quote &#x20;\n> more\n\n${CARET_PARAGRAPH}\n`);
  });

  // The parse drops the whitespace ending the line from the value, while the text node's slice of
  // the file still holds it.
  it.each([
    { initial: "&#x20;a \nb", name: "a space", opened: " a\nb" },
    { initial: "&#x20;a\t\nb", name: "a tab", opened: " a\nb" },
    { initial: "&#x20;a \t \nb", name: "mixed spaces and tabs", opened: " a\nb" },
    { initial: "- &#x20;a \n  b", name: "a space in a list item", opened: " a\nb" },
    { initial: "> &#x20;a \n> b", name: "a space in a quote", opened: " a\nb" },
    { initial: "a &#x20;b \nc", name: "a space after a mid-line reference", opened: "a  b\nc" },
    { initial: "&#x20;a \nb \nc", name: "a space on two lines", opened: " a\nb\nc" },
    { initial: "a \n&#x20;b", name: "a space before a line a reference opens", opened: "a\n b" },
  ])(
    "writes a reference on a line ending in $name as authored without that whitespace",
    async ({ initial, opened }) => {
      const { firstSave, openedText, reloadedText, secondSave } = await openThenReload(initial);

      expect(openedText).toBe(`${opened}${CARET_PARAGRAPH}`);
      expect(firstSave).toBe(`${initial.replaceAll(/[\t ]+\n/gu, "\n")}\n\n${CARET_PARAGRAPH}\n`);
      expect(reloadedText).toBe(openedText);
      expect(secondSave).toBe(firstSave);
    },
  );

  it("writes a reference on a line ending in a space as authored before a carriage return", async () => {
    const { firstSave, openedText } = await openThenReload("&#x20;a \r\nb");

    expect(openedText).toBe(` a\nb${CARET_PARAGRAPH}`);
    expect(firstSave).toBe(`&#x20;a\nb\n\n${CARET_PARAGRAPH}\n`);
  });

  it.each([
    { initial: "> quote \n> more", name: "a space" },
    { initial: "> quote\t\n> more", name: "a tab" },
    { initial: "- item \n  more", name: "a space ending a list item's line" },
  ])("still leaves out $name a parse trims where no reference names it", async ({ initial }) => {
    const { firstSave, openedText } = await openThenReload(initial);

    expect(openedText).not.toMatch(/[\t ]\n/u);
    expect(firstSave).toBe(`${initial.replace(/[\t ]\n/u, "\n")}\n\n${CARET_PARAGRAPH}\n`);
  });
});

// GFM reads a `www` literal the tokenizer passes over, one standing after a character other than
// whitespace or a delimiter in the file, from the text once it is decoded.
describe("Autolink literals read from decoded text", () => {
  const CARET_PARAGRAPH = "end";

  const openThenReload = async (initial: string) => {
    const opened = await mountEditor(`${initial}\n\n${CARET_PARAGRAPH}`);

    setSelectionAtDocumentEnd(opened.view);

    const openedDocument = opened.view.state.doc.toJSON();
    const firstSave = opened.getMarkdown();
    const reloaded = await mountEditor(firstSave);

    setSelectionAtDocumentEnd(reloaded.view);

    return {
      firstSave,
      openedDocument,
      reloaded,
      reloadedDocument: reloaded.view.state.doc.toJSON(),
      secondSave: reloaded.getMarkdown(),
      written: `${initial}\n\n${CARET_PARAGRAPH}\n`,
    };
  };

  it.each([
    { initial: "a &#x20;www.example.com", name: "a reference naming a space" },
    { initial: "a &#9;www.example.com", name: "a reference naming a tab" },
    { initial: "a &nbsp;www.example.com", name: "a reference naming a no-break space" },
    { initial: "a &#x20;www.example.com.", name: "a reference, before trimmed punctuation" },
    { initial: "*a*&#x20;www.example.com", name: "a reference after emphasis" },
    { initial: "&#x20;www.example.com", name: "a reference opening the paragraph" },
    { initial: "# &#x20;www.example.com", name: "a reference opening a heading" },
    { initial: "- item &#x20;www.example.com\n  more", name: "a reference in a list item" },
    {
      initial: "> quote\n> more &#x20;www.example.com",
      name: "a reference on a quote's later line",
    },
    {
      initial:
        "| &#x20;www.example.com b | c |\n| ----------------------- | - |\n| d                       | e |",
      name: "a reference opening a table cell",
    },
    { initial: 'a "www.example.com"', name: "a quote" },
    { initial: "a;www.example.com", name: "a semicolon" },
    { initial: 'a "www.example.com" and "www.example.org"', name: "a quote, twice" },
    { initial: '*"www.example.com"*', name: "a quote inside emphasis" },
  ])("writes a literal set off by $name as it was authored", async ({ initial }) => {
    const { firstSave, openedDocument, reloaded, reloadedDocument, secondSave, written } =
      await openThenReload(initial);

    expect(firstSave).toBe(written);
    expect(reloadedDocument).toEqual(openedDocument);
    expect(secondSave).toBe(firstSave);
    expect(getEditorLinkHref(reloaded, "www.example.com")).toBe("http://www.example.com");
  });

  it("writes a literal set off by a reference on a line ending in a space as authored", async () => {
    const { firstSave, openedDocument, reloaded, reloadedDocument, secondSave } =
      await openThenReload('&#x20;"www.example.com" \nb');

    expect(firstSave).toBe(`&#x20;"www.example.com"\nb\n\n${CARET_PARAGRAPH}\n`);
    expect(reloadedDocument).toEqual(openedDocument);
    expect(secondSave).toBe(firstSave);
    expect(getEditorLinkHref(reloaded, "www.example.com")).toBe("http://www.example.com");
  });

  it.each([
    "a  www.example.com",
    "a &copy; www.example.com",
    "x &copy; y www.example.com",
    "&copy; https://example.com",
    "https://example.com &copy;",
  ])("still writes %j as it was authored", async (initial) => {
    const { firstSave, openedDocument, reloadedDocument, written } = await openThenReload(initial);

    expect(firstSave).toBe(written);
    expect(reloadedDocument).toEqual(openedDocument);
  });

  // The tokenizer keeps a literal's text as the file spells it, so a bare literal spelled with a
  // reference would not be read back as the target this one decodes to.
  it.each([
    'a "www.example.com/p?q=1&amp;r=2" b',
    'a "&#119;ww.example.com"',
    "a &#x20;&#119;ww.example.com",
  ])(
    "reopens a literal spelled with a reference in %j as the document that wrote it",
    async (initial) => {
      const { openedDocument, reloadedDocument, secondSave, firstSave } =
        await openThenReload(initial);

      expect(reloadedDocument).toEqual(openedDocument);
      expect(secondSave).toBe(firstSave);
    },
  );

  // The search trims these characters off a literal, while its bare form is only written before
  // one that ends a literal wherever it stands.
  it.each([
    {
      initial: "| a | b |\n| - | - |\n| x <www.example.com> | d |",
      saved: "| x <[www.example.com](http://www.example.com)> | d |",
    },
    {
      initial: "| a | b |\n| - | - |\n| x <www.example.com> y | d |",
      saved: "| x <[www.example.com](http://www.example.com)> y | d |",
    },
    {
      initial: "| a | b |\n| - | - |\n| <www.example.com> | d |",
      saved: "| <[www.example.com](http://www.example.com)> | d |",
    },
    {
      initial: "a <www.example.com>",
      saved: "a <[www.example.com](http://www.example.com)>",
    },
    {
      initial: 'a "www.example.com}" b',
      saved: 'a "[www.example.com](http://www.example.com)}" b',
    },
    {
      initial: 'a "www.example.com&" b',
      saved: 'a "[www.example.com](http://www.example.com)&" b',
    },
    {
      initial: 'a "www.example.com`c`" b',
      saved: 'a "[www.example.com](http://www.example.com)`c`" b',
    },
  ])(
    "writes the literal in $initial as an inline link on every save",
    async ({ initial, saved }) => {
      const { firstSave, openedDocument, reloadedDocument, secondSave } =
        await openThenReload(initial);

      expect(firstSave).toContain(`${saved}\n`);
      expect(reloadedDocument).toEqual(openedDocument);
      expect(secondSave).toBe(firstSave);
    },
  );
});

describe("Typed inline mark source", () => {
  const typeInto = async (initial: string, typed: string) => {
    const mounted = await mountEditor(initial);

    setSelectionAtDocumentEnd(mounted.view);
    typeText(mounted.view, typed);

    return mounted.getMarkdown();
  };

  it.each([
    { expected: "~~text~~", name: "double-tilde strikethrough", typed: "~~text~~" },
    { expected: "~~text~~", name: "single-tilde strikethrough", typed: "~text~" },
    { expected: "~~a\\~b~~", name: "strikethrough holding a tilde", typed: "~~a~b~~" },
    { expected: "*text*", name: "emphasis", typed: "*text*" },
    { expected: "**text**", name: "strong emphasis", typed: "**text**" },
    { expected: "_text_", name: "underscore emphasis", typed: "_text_" },
    { expected: "__text__", name: "underscore strong emphasis", typed: "__text__" },
    { expected: "`text`", name: "inline code", typed: "`text`" },
  ])("writes a typed $name as the construct it spells", async ({ expected, typed }) => {
    expect(await typeInto("", typed)).toBe(`${expected}\n`);
  });

  // GFM reads a strikethrough only where the closing delimiter run matches the opening one.
  it.each([
    { expected: "~~", typed: "~~" },
    { expected: "~~text", typed: "~~text" },
    { expected: "~~text~", typed: "~~text~" },
    { expected: "~~ ~~", typed: "~~ ~~" },
  ])("keeps an unclosed tilde run in %j literal", async ({ expected, typed }) => {
    expect(await typeInto("", typed)).toBe(`${expected}\n`);
  });

  it.each([
    { expected: "- item ~~text~~", initial: "- item", name: "a list item" },
    { expected: "> quote ~~text~~", initial: "> quote", name: "a blockquote" },
  ])("writes a strikethrough typed in $name", async ({ expected, initial }) => {
    expect(await typeInto(initial, " ~~text~~")).toBe(`${expected}\n`);
  });

  it.each([
    { expected: "*text* tail", name: "emphasis", typed: "*text* tail" },
    { expected: "**text** tail", name: "strong emphasis", typed: "**text** tail" },
    { expected: "_text_ tail", name: "underscore emphasis", typed: "_text_ tail" },
    { expected: "__text__ tail", name: "underscore strong emphasis", typed: "__text__ tail" },
    { expected: "`text` tail", name: "inline code", typed: "`text` tail" },
    { expected: "~~text~~ tail", name: "strikethrough", typed: "~~text~~ tail" },
    { expected: "~~text~~ tail", name: "single-tilde strikethrough", typed: "~text~ tail" },
  ])("writes text typed after a completed $name outside it", async ({ expected, typed }) => {
    expect(await typeInto("", typed)).toBe(`${expected}\n`);
  });

  // The outer run only composes once the inner construct stops claiming what follows it.
  it.each([
    { expected: "**~~text~~**", typed: "**~~text~~**" },
    { expected: "**~~text~~**", typed: "~~**text**~~" },
  ])("writes %j nested with strong emphasis", async ({ expected, typed }) => {
    expect(await typeInto("", typed)).toBe(`${expected}\n`);
  });

  it("keeps typing at the end of an existing construct inside it", async () => {
    const mounted = await mountEditor("**text** plain");

    setTextSelection(mounted.view, getEditorTextPosition(mounted, "text") + "text".length);
    typeText(mounted.view, "X");

    expect(mounted.getMarkdown()).toBe("**textX** plain\n");
  });

  it.each(["~~text~~", "~text~"])(
    "types %j into the document that loading its source produces",
    async (typed) => {
      const typedEditor = await mountEditor("");

      setSelectionAtDocumentEnd(typedEditor.view);
      typeText(typedEditor.view, typed);

      const reloaded = await mountEditor(typedEditor.getMarkdown());
      const loaded = await mountEditor("~~text~~");

      expect(reloaded.view.state.doc.toJSON()).toEqual(loaded.view.state.doc.toJSON());
      expect(getMarkNames(findEditorTextNode(reloaded, "text")!)).toContain("strike_through");
    },
  );
});

describe("Authored raw line breaks", () => {
  it.each([
    "a <br /> b",
    "a<br>b",
    "a <br/> b",
    "a <br > b",
    "a <BR> b",
    "line<br>\nnext",
    "<br />",
    "<br>",
    "# a <br /> b",
    "* item <br /> tail",
    "> quoted <br /> text",
    "| left       | right |\n| ---------- | ----- |\n| x <br /> y | z     |",
    "Reference[^1]\n\n[^1]: definition <br /> tail",
    "`a <br /> b`",
    "```\na <br /> b\n```",
    "<div>\n<br />\n</div>",
  ])("preserves an authored line break in %j", async (source) => {
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it("preserves an authored line break through an edit", async () => {
    const mounted = await mountEditor("a <br /> b");

    setSelectionAtDocumentEnd(mounted.view);
    typeText(mounted.view, "!");

    expect(mounted.getMarkdown()).toBe("a <br /> b!\n");
  });

  it("keeps a footnote definition whose content is raw HTML", async () => {
    const source = "Reference[^1]\n\n[^1]: <div>x</div>";
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });
});

// Both spellings of a hard break reopen as the same node, so neither the corpus round trip nor the
// document-preservation guard can see the difference, and the coverage asserts the written bytes and
// the document the written file reopens as together.
describe("Hard break form", () => {
  const setHardBreakRun = (mounted: MountedMilkdownEditor, authored: string, run: string) => {
    const position = getEditorNodePosition(
      mounted,
      "hardbreak",
      (node) => node.attrs.run === authored,
    );
    const node = mounted.view.state.doc.nodeAt(position);

    mounted.view.dispatch(
      mounted.view.state.tr.setNodeMarkup(
        position,
        undefined,
        { ...node?.attrs, run },
        node?.marks,
      ),
    );
  };

  const expectSaved = async (source: string, expected: string) => {
    const before = await mountEditor(source);
    const beforeDocument: unknown = before.view.state.doc.toJSON();
    const written = before.getMarkdown();

    expect(written).toBe(expected);

    const after = await mountEditor(written);

    expect(after.view.state.doc.toJSON()).toEqual(beforeDocument);
  };

  it.each([
    "Two spaces follow this line.  \nThis line follows the break.",
    "Three spaces follow this line.   \nThis line follows the break.",
    "Ten spaces follow this line.          \nThis line follows the break.",
    "A backslash follows this line.\\\nThis line follows the break.",
    "*emphasis with a hard break  \ninside it*",
    "`code span`  \nThis line follows the break.",
    "Two breaks  \nfollow each other  \nin this paragraph.",
    "> A quoted line  \n> follows the break.",
    "- An item's line  \n  follows the break.",
    "# A heading\n\nThe paragraph under it  \nfollows the break.",
  ])("writes the break in %j as it was authored", async (source) => {
    await expectSaved(`${source}\n`, `${source}\n`);
  });

  // A run too short to open a break, or one a tab keeps from opening one, is whitespace the parse
  // trims at the line edge rather than characters a node carries, and is written by neither.
  it.each([
    {
      saved: "One space follows this line.\nThis line continues the paragraph.",
      source: "One space follows this line. \nThis line continues the paragraph.",
    },
    {
      saved: "A tab precedes the two spaces.\nThis line continues the paragraph.",
      source: "A tab precedes the two spaces.\t  \nThis line continues the paragraph.",
    },
    {
      saved: "Two spaces follow the end of this paragraph.",
      source: "Two spaces follow the end of this paragraph.  ",
    },
  ])("writes $source without the whitespace closing its line", async ({ saved, source }) => {
    await expectSaved(`${source}\n`, `${saved}\n`);
  });

  it("writes a break inserted with Shift+Enter as the default", async () => {
    const mounted = await mountEditor("Left right");

    setTextSelection(mounted.view, getEditorTextPosition(mounted, "right"));
    runKeyDownHandlers(mounted.view, "Enter", { shift: true });

    expect(mounted.getMarkdown()).toBe("Left \\\nright\n");
  });

  // A run of spaces spells a break only where the line it closes already holds a character of its
  // own: a line opening on the run is blank and ends the block, and a run written against
  // whitespace already there is trimmed into the break along with it. No file holds a run in
  // either position, so each is reached by editing one into it, and the run is what gives way.
  // These rows assert the bytes alone, because the file they write reopens holding the default the
  // fallback wrote rather than the run the edited document carries.
  it.each([
    { name: "opens its paragraph", source: "\\\nThis line follows the break.\n" },
    {
      name: "follows a space the line already holds",
      source: "A space precedes the break. \\\nThis line follows it.\n",
    },
    { name: "follows another break", source: "A line  \n\\\nfollows two breaks.\n" },
  ])("writes a break that $name as the default", async ({ source }) => {
    const mounted = await mountEditor(source);

    setHardBreakRun(mounted, "\\", "  ");

    expect(mounted.getMarkdown()).toBe(source);
  });
});

// Serialization used to write these as a space, so a byte round trip converges on a document that
// has already lost the break.
describe("Line breaks before raw HTML", () => {
  it.each([
    'Text before.\n<garden-card data-bed="north">',
    'Text before.\n<span class="leaf">x</span> tail',
    "Text before.\n<br />",
    "Text before.  \n<br />",
    "Text before.\\\n<br />",
    "> Text before.\n> <br />",
    "- Text before.\n  <br />",
    "Reference[^1]\n\n[^1]: Text before.\n    <br />",
  ])("keeps the break and adds no backslash in %j", async (source) => {
    const before = await mountEditor(source);
    const after = await mountEditor(before.getMarkdown());

    expect(after.view.state.doc.toJSON()).toEqual(before.view.state.doc.toJSON());
  });

  it("still writes a space before raw HTML that would interrupt the paragraph", async () => {
    const mounted = await mountEditor("Text <div> more");
    const { view } = mounted;

    view.dispatch(
      view.state.tr.insert(
        getEditorNodePosition(mounted, "html"),
        view.state.schema.nodes.hardbreak.create({ isInline: true }),
      ),
    );

    const reopened = await mountEditor(mounted.getMarkdown());

    expect(reopened.view.state.doc.childCount).toBe(1);
  });
});

// The value of an inline atom keeps the indentation the parse leaves on the lines it spans, which
// the paragraph's own record of those lines also holds. Each save used to write it from both.
describe("Indentation of a line inside an inline atom", () => {
  it.each([
    'Text <span\n  class="a"\n    id="b">c</span>',
    '- Text <span\n    class="a"\n      id="b">c</span>',
    '> Text <span\n>   class="a"\n>     id="b">c</span>',
    'Text <span\n        id="b">c</span>',
    'Text <span\n\tid="b">c</span>',
    'Text <span\n\t\tid="b">c</span>',
    '- Text <span\n\t\tid="b">c</span>',
    "Text <!--\n    \\# x -->",
    'Setext <span\n     id="b">c</span>\n===',
    '[Label <span\n     id="b">](target) tail',
    "Text `a\n    b`",
    "Text `a\n\tb`",
    "- Text `a\n      b`",
    "> Text `a\n>     b`",
    "Text `a\n    \\# b`",
    'Text `a\n  b` and <span\n    id="b">c</span>',
  ])("writes %j back unchanged on every save", async (source) => {
    const opened = await mountEditor(`${source}\n`);
    const firstSave = opened.getMarkdown();
    const reopened = await mountEditor(firstSave);

    expect(firstSave).toBe(`${source}\n`);
    expect(reopened.getMarkdown()).toBe(`${source}\n`);
    expect(reopened.view.state.doc.toJSON()).toEqual(opened.view.state.doc.toJSON());
  });

  // A tab the container takes only part of leaves the code span holding spaces for the rest, which
  // no spelling of the tab can put back behind the container.
  it.each([
    { expected: "- Text `a\n    b`\n", source: "- Text `a\n\tb`" },
    { expected: "> Text `a\n>   b`\n", source: "> Text `a\n>\tb`" },
  ])("keeps the code span $source holds and converges", async ({ expected, source }) => {
    const opened = await mountEditor(source);
    const firstSave = opened.getMarkdown();
    const reopened = await mountEditor(firstSave);

    expect(firstSave).toBe(expected);
    expect(reopened.getMarkdown()).toBe(expected);
    expect(reopened.view.state.doc.toJSON()).toEqual(opened.view.state.doc.toJSON());
  });
});

describe("Blank paragraphs", () => {
  it.each([
    "a\n\n\n\nb",
    "a\n\n\n\n\n\nb",
    "> a\n>\n>\n>\n> b",
    "Reference[^1]\n\n[^1]: one\n\n\n\n    two",
  ])("preserves the blank paragraphs in %j", async (source) => {
    const mounted = await mountEditor(source);

    expect(mounted.getMarkdown()).toBe(`${source}\n`);
  });

  it.each([1, 2, 3])(
    "writes and restores %i blank paragraphs made in the editor",
    async (count) => {
      const mounted = await mountEditor("a\n\nb");
      const { view } = mounted;
      const blankParagraphs = Array.from({ length: count }, () =>
        view.state.schema.nodes.paragraph.create(),
      );

      view.dispatch(view.state.tr.insert(view.state.doc.child(0).nodeSize, blankParagraphs));

      const markdown = mounted.getMarkdown();
      const reopened = await mountEditor(markdown);

      expect(reopened.view.state.doc.childCount).toBe(count + 2);
      expect(reopened.getMarkdown()).toBe(markdown);
    },
  );

  it("does not write a line break to represent a blank paragraph", async () => {
    const mounted = await mountEditor("a\n\nb");
    const { view } = mounted;

    view.dispatch(
      view.state.tr.insert(
        view.state.doc.child(0).nodeSize,
        view.state.schema.nodes.paragraph.create(),
      ),
    );

    expect(mounted.getMarkdown()).not.toContain("<br");
  });
});
