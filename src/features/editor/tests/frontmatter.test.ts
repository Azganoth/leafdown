// @vitest-environment happy-dom

import { NodeSelection, TextSelection } from "@milkdown/kit/prose/state";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { setupMilkdownEditorMount } from "@/test/utils/milkdown";

import { EDITOR_COMMANDS, runEditorCommand } from "../commands";
import { validateFrontmatter } from "../plugins/frontmatter";
import { getDefaultClipboardPayload } from "../utils/clipboard";

const mountEditor = setupMilkdownEditorMount();

describe("frontmatter", () => {
  it.each([
    ["yaml", "---", "title: 'Garden'\ntags: [one, two]"],
    ["toml", "+++", "title = 'Garden'\ntags = ['one', 'two']"],
    ["json", ";;;", '{"title":"Garden","tags":["one","two"]}'],
  ] as const)("preserves %s authored source", async (format, delimiter, body) => {
    const source = `${delimiter}\n${body}\n${delimiter}\n\n# Heading\n`;
    const mounted = await mountEditor(source);
    expect(mounted.view.state.doc.firstChild?.type.name).toBe("frontmatter");
    expect(mounted.view.state.doc.firstChild?.attrs.format).toBe(format);
    expect(mounted.view.state.doc.firstChild?.textContent).toBe(body);
    expect(mounted.getMarkdown()).toBe(source);
  });

  it("keeps a closed invalid body editable and reports its error", async () => {
    const mounted = await mountEditor(";;;\n{broken\n;;;\n");
    expect(mounted.view.state.doc.firstChild?.type.name).toBe("frontmatter");
    expect(mounted.view.dom.querySelector("[data-validation='invalid']")).not.toBeNull();
    expect(mounted.getMarkdown()).toBe(";;;\n{broken\n;;;\n");
  });

  it.each(["---", "+++", ";;;"])("keeps an empty %s block", async (delimiter) => {
    const source = `${delimiter}\n${delimiter}\n`;
    const mounted = await mountEditor(source);
    expect(mounted.view.state.doc.firstChild?.type.name).toBe("frontmatter");
    expect(mounted.getMarkdown()).toBe(source);
  });

  it("leaves unclosed and non-leading delimiters as ordinary markdown", async () => {
    const unclosed = await mountEditor("---\ntitle: Garden\n");
    expect(unclosed.view.state.doc.firstChild?.type.name).not.toBe("frontmatter");

    const later = await mountEditor("Text\n\n---\ntitle: Garden\n---\n");
    expect(
      later.view.state.doc.content.content.some((node) => node.type.name === "frontmatter"),
    ).toBe(false);
  });

  it("validates bodies without changing their source", () => {
    expect(validateFrontmatter("yaml", "a: [").error).toBeTruthy();
    expect(validateFrontmatter("toml", "a = [").error).toBeTruthy();
    expect(validateFrontmatter("json", "{").error).toBeTruthy();
    expect(validateFrontmatter("yaml", "").error).toBeNull();
  });

  it("preserves comments, nested values, quotes, and delimiter-like metadata content", async () => {
    const sources = [
      "---\n# comment\nname: 'A: B'\nnested:\n  values: [one, two]\ntext: '--- not a fence'\n---\n",
      "+++\n# comment\nname = 'A: B'\nvalues = ['one', 'two']\ntext = '+++ not a fence'\n+++\n",
      ';;;\n{"name":"A: B","values":["one","two"],"text":";;; not a fence"}\n;;;\n',
    ];
    for (const source of sources) {
      const mounted = await mountEditor(source);
      expect(mounted.getMarkdown()).toBe(source);
      expect(mounted.view.dom.querySelector("[data-validation='valid']")).not.toBeNull();
    }
  });

  it("edits source in the document and updates validation without normalizing it", async () => {
    const mounted = await mountEditor(";;;\n{broken\n;;;\n");
    const body = mounted.view.state.doc.firstChild!;
    mounted.view.dispatch(
      mounted.view.state.tr.replaceWith(
        1,
        1 + body.content.size,
        mounted.view.state.schema.text('{"a": 1}'),
      ),
    );

    expect(mounted.view.dom.querySelector("[data-validation='valid']")).not.toBeNull();
    expect(mounted.getMarkdown()).toBe(';;;\n{"a": 1}\n;;;\n');
    const reopened = await mountEditor(mounted.getMarkdown());
    expect(reopened.view.state.doc.firstChild?.textContent).toBe('{"a": 1}');
  });

  it.each([
    {
      fence: "---",
      body: "# Top\ntitle: 'Garden'  # keep\ncount: 0xA\ndraft: TRUE\ndate: 2026-10-03\nlist: [one,   'two', 3]\nnested: {keep: yes}  # unchanged",
      edited:
        "# Top\ntitle: 'New''s'  # keep\ncount: 0xF\ndraft: FALSE\ndate: 2026-10-03\nlist: [one,   'second', 3]\nnested: {keep: yes}  # unchanged",
    },
    {
      fence: "+++",
      body: "# Top\ntitle = 'Garden'  # keep\ncount = 0xA\ndraft = true\ndate = 2026-10-03\nlist = [\"one\",   'two', 3]\nnested = {keep = 'yes'}  # unchanged",
      edited:
        "# Top\ntitle = \"New's\"  # keep\ncount = 0xF\ndraft = false\ndate = 2026-10-03\nlist = [\"one\",   'second', 3]\nnested = {keep = 'yes'}  # unchanged",
    },
    {
      fence: ";;;",
      body: '{ "title": "Garden",  "count": 10, "draft": true, "date": "2026-10-03", "list": ["one",   "two", 3], "nested": { "keep": "yes" } }',
      edited:
        '{ "title": "New\'s",  "count": 15, "draft": false, "date": "2026-10-03", "list": ["one",   "second", 3], "nested": { "keep": "yes" } }',
    },
  ])(
    "edits scalar controls and array entries through $fence fields",
    async ({ fence, body, edited }) => {
      const markdown = (text: string) => `${fence}\n${text}\n${fence}\n\n# Heading\n`;
      const onContentChanged = vi.fn();
      const mounted = await mountEditor(markdown(body), { onContentChanged });
      const ui = within(mounted.root);
      await ui.findByRole("button", { name: /^Edit title,/u });
      expect(onContentChanged).not.toHaveBeenCalled();
      expect(mounted.getMarkdown()).toBe(markdown(body));
      expect(mounted.view.dom.querySelector("pre")).not.toBeVisible();
      expect(ui.getByLabelText("Read-only source for nested").textContent).toContain("keep");
      fireEvent.click(ui.getByRole("button", { name: /^Edit date,/u }));
      const date = await ui.findByLabelText("date");
      expect(date.getAttribute("type")).toBe(fence === "+++" ? "date" : null);
      fireEvent.keyDown(date, { key: "Escape" });
      const change = async (input: HTMLElement, value: string, expected: string) => {
        fireEvent.change(input, { target: { value } });
        fireEvent.keyDown(input, { key: "Enter" });
        await waitFor(() => expect(mounted.getMarkdown()).toContain(expected));
      };
      fireEvent.click(ui.getByRole("button", { name: /^Edit title,/u }));
      await change(await ui.findByRole("textbox", { name: "title" }), "New's", "New");
      fireEvent.click(ui.getByRole("button", { name: /^Edit count,/u }));
      await change(
        await ui.findByRole("spinbutton", { name: "count" }),
        "15",
        fence === ";;;" ? "15" : "0xF",
      );
      fireEvent.click(ui.getByRole("checkbox", { name: "draft" }));
      await waitFor(() => expect(mounted.getMarkdown()).toMatch(/(?:false|FALSE)/u));
      fireEvent.click(ui.getByRole("button", { name: "Edit list list" }));
      fireEvent.click(ui.getByRole("button", { name: /^Edit list, entry 2,/u }));
      await change(await ui.findByRole("textbox", { name: "list, entry 2" }), "second", "second");
      expect(mounted.getMarkdown()).toBe(markdown(edited));
      expect(onContentChanged).toHaveBeenCalled();

      expect(await runEditorCommand(mounted.editor, "edit.undo")).toBe(true);
      expect(mounted.getMarkdown()).toBe(markdown(edited.replace("second", "two")));
      expect(await runEditorCommand(mounted.editor, "edit.redo")).toBe(true);
      expect(mounted.getMarkdown()).toBe(markdown(edited));
      fireEvent.click(ui.getByRole("button", { name: "Edit source" }));
      expect(mounted.view.dom.querySelector("code")?.textContent).toBe(edited);
      expect(mounted.view.dom.querySelector("code")).toBeVisible();
      const reopened = await mountEditor(mounted.getMarkdown());
      expect(
        await within(reopened.root).findByRole("button", { name: /^Edit title,/u }),
      ).toHaveTextContent("New's");
    },
  );

  it.each([
    "---\n---\n",
    "+++\n   \n+++\n",
    "---\n[one, two]\n---\n",
    "---\n!!set\n? a\n? b\n---\n",
    "---\na: [\n---\n",
    ";;;\n[]\n;;;\n",
    ';;;\n{"a": 1,}\n;;;\n',
  ])("shows source alone for empty, invalid, or non-mapping frontmatter %j", async (source) => {
    const mounted = await mountEditor(source);
    expect(within(mounted.root).queryByRole("button", { name: "Show properties" })).toBeNull();
    expect(within(mounted.root).queryByRole("button", { name: "Properties" })).toBeNull();
    expect(mounted.getMarkdown()).toBe(source);
  });

  it("keeps metadata edits in history and copies a selected block as Markdown", async () => {
    const mounted = await mountEditor("---\ntitle: Original\n---\n");
    const original = mounted.getMarkdown();
    mounted.view.dispatch(mounted.view.state.tr.insertText(" new", 1 + "title: Original".length));
    expect(mounted.getMarkdown()).toContain("title: Original new");
    expect(await runEditorCommand(mounted.editor, "edit.undo")).toBe(true);
    expect(mounted.getMarkdown()).toBe(original);
    expect(await runEditorCommand(mounted.editor, "edit.redo")).toBe(true);
    mounted.view.dispatch(
      mounted.view.state.tr.setSelection(NodeSelection.create(mounted.view.state.doc, 0)),
    );
    expect(getDefaultClipboardPayload(mounted.view)?.text).toContain("title: Original new");
    expect(getDefaultClipboardPayload(mounted.view)?.text).toContain("---");
  });

  it.each(["yaml", "toml", "json"] as const)(
    "inserts empty %s in one undoable action",
    async (format) => {
      const mounted = await mountEditor("# Existing\n");
      const commandId = `insert.frontmatter.${format}` as const;
      expect(EDITOR_COMMANDS[commandId].canRun(mounted.view.state)).toBe(true);
      expect(await runEditorCommand(mounted.editor, commandId)).toBe(true);
      expect(mounted.view.state.doc.firstChild?.type.name).toBe("frontmatter");
      expect(mounted.view.state.doc.firstChild?.attrs.format).toBe(format);
      expect(mounted.view.state.selection.from).toBe(1);
      const delimiter = { yaml: "---", toml: "+++", json: ";;;" }[format];
      expect(mounted.getMarkdown()).toBe(`${delimiter}\n${delimiter}\n\n# Existing\n`);
      expect(EDITOR_COMMANDS[commandId].canRun(mounted.view.state)).toBe(false);
      expect(await runEditorCommand(mounted.editor, commandId)).toBe(false);
      expect(await runEditorCommand(mounted.editor, "edit.undo")).toBe(true);
      expect(mounted.view.state.doc.firstChild?.type.name).toBe("heading");
    },
  );

  it("removes the last indentless YAML list entry and supports undo from a field control", async () => {
    const source = "---\ntags:\n- one # keep\ntitle: Test\n---\n";
    const mounted = await mountEditor(source);
    const ui = within(mounted.root);
    fireEvent.click(await ui.findByRole("button", { name: "Edit list tags" }));
    fireEvent.click(await ui.findByRole("button", { name: "Remove entry 1 from tags" }));
    await waitFor(() =>
      expect(mounted.getMarkdown()).toBe("---\ntags:\n  [] # keep\ntitle: Test\n---\n"),
    );
    const title = ui.getByRole("button", { name: /^Edit title,/u });
    fireEvent.keyDown(title, { ctrlKey: true, key: "z" });
    expect(mounted.getMarkdown()).toBe(source);
    fireEvent.keyDown(title, { ctrlKey: true, shiftKey: true, key: "z" });
    expect(mounted.getMarkdown()).toContain("  [] # keep");
    const { state } = mounted.view;
    mounted.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, 2)));
    expect(ui.getByRole("button", { name: "Show properties" })).toBeVisible();
  });

  it("preserves CRLF inside the original fenced block when adding a field", async () => {
    const source = "+++\r\nfirst = 'one'\r\nsecond = 'two'\r\n+++\n";
    const mounted = await mountEditor(source);
    const ui = within(mounted.root);
    fireEvent.click(await ui.findByRole("button", { name: "Add property" }));
    fireEvent.change(await ui.findByRole("textbox", { name: "Property name" }), {
      target: { value: "third" },
    });
    fireEvent.change(ui.getByRole("textbox", { name: "Text value" }), {
      target: { value: "three" },
    });
    fireEvent.submit(ui.getByRole("button", { name: "Add" }).closest("form")!);
    await waitFor(() =>
      expect(mounted.getMarkdown()).toBe(
        "+++\r\nfirst = 'one'\r\nsecond = 'two'\r\n\"third\" = \"three\"\r\n+++\n",
      ),
    );
  });

  it("collapses without updating the file and separates a draft from its typed committed value", async () => {
    const original = ';;;\n{"draft": "false", "published": false, "count": 3}\n;;;\n\n# Garden\n';
    const mounted = await mountEditor(original);
    const ui = within(mounted.root);
    const disclosure = ui.getByRole("button", { name: "Properties" });
    expect(mounted.view.state.selection.$from.parent.type.name).toBe("heading");
    expect(ui.queryByRole("textbox", { name: "draft" })).toBeNull();
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(ui.queryByRole("button", { name: "Edit draft, false" })).toBeNull();
    expect(mounted.getMarkdown()).toBe(original);
    fireEvent.click(disclosure);
    fireEvent.click(await ui.findByRole("button", { name: "Edit draft, false" }));
    const draft = ui.getByRole("textbox", { name: "draft" });
    expect(draft).toHaveFocus();
    fireEvent.change(draft, { target: { value: "discarded" } });
    fireEvent.keyDown(draft, { key: "Escape" });
    expect(ui.getByRole("button", { name: "Edit draft, false" })).toHaveFocus();
    expect(mounted.getMarkdown()).toBe(original);

    fireEvent.click(ui.getByRole("button", { name: "Edit draft, false" }));
    const edited = ui.getByRole("textbox", { name: "draft" });
    fireEvent.change(edited, { target: { value: "review" } });
    fireEvent.blur(edited);
    fireEvent.click(ui.getByRole("checkbox", { name: "published" }));
    await waitFor(() =>
      expect(mounted.getMarkdown()).toBe(
        original.replace(
          '"draft": "false", "published": false',
          '"draft": "review", "published": true',
        ),
      ),
    );
    expect(await runEditorCommand(mounted.editor, "edit.undo")).toBe(true);
    expect(mounted.getMarkdown()).toContain('"draft": "review", "published": false');
    expect(await runEditorCommand(mounted.editor, "edit.undo")).toBe(true);
    expect(mounted.getMarkdown()).toBe(original);
  });

  it("uses the ordinary source editor and reflects type changes when returning to properties", async () => {
    const mounted = await mountEditor(';;;\n{"published":"false"}\n;;;\n\n# Garden\n');
    const ui = within(mounted.root);
    fireEvent.click(ui.getByRole("button", { name: "Edit source" }));
    expect(mounted.view.state.selection.from).toBe(1);
    const edit = (text: string) => {
      const { state } = mounted.view;
      mounted.view.dispatch(state.tr.insertText(text, 1, state.doc.firstChild!.nodeSize - 1));
    };
    edit('{"published":');
    expect(ui.queryByRole("button", { name: "Show properties" })).toBeNull();
    expect(mounted.getMarkdown()).toContain('{"published":');
    edit('{"published":false}');
    fireEvent.click(ui.getByRole("button", { name: "Show properties" }));
    expect(await ui.findByRole("checkbox", { name: "published" })).not.toBeChecked();
    expect(ui.getByRole("button", { name: "Properties" })).toHaveFocus();
    expect(ui.queryByRole("button", { name: "Apply" })).toBeNull();
  });

  it.each(["", "\n---\n"])(
    "keeps a safe caret when frontmatter has no following text block %j",
    async (following) => {
      const source = "---\ntitle: Garden\n---\n" + following;
      const mounted = await mountEditor(source);
      const ui = within(mounted.root);
      expect(mounted.view.state.selection).toBeInstanceOf(TextSelection);
      fireEvent.click(await ui.findByRole("button", { name: "Edit title, Garden" }));
      const title = ui.getByRole("textbox", { name: "title" });
      fireEvent.change(title, { target: { value: "Orchard" } });
      fireEvent.keyDown(title, { key: "Enter" });
      expect(await ui.findByRole("button", { name: "Edit title, Orchard" })).toHaveFocus();
      expect(mounted.getMarkdown()).toBe(source.replace("Garden", "Orchard"));

      mounted.view.dom.focus();
      fireEvent.focus(mounted.view.dom);
      expect(ui.getByRole("button", { name: "Show properties" })).toBeVisible();
      fireEvent.click(ui.getByRole("button", { name: "Show properties" }));
      expect(ui.getByRole("button", { name: "Properties" })).toHaveFocus();
      expect(mounted.view.state.selection).toBeInstanceOf(TextSelection);
      expect(mounted.view.state.selection.$from.parent.type.name).toBe("frontmatter");
    },
  );

  it.each([false, true])(
    "recognizes a complete block pasted into an empty document with HTML=%s",
    async (withHtml) => {
      const mounted = await mountEditor("");
      const text = "+++\ntitle = 'Pasted'\n+++";
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      if (withHtml) clipboardData.setData("text/html", "<p>Other formatting</p>");
      mounted.view.pasteText(text, new ClipboardEvent("paste", { clipboardData }));
      expect(mounted.view.state.doc.firstChild?.type.name).toBe("frontmatter");
      expect(mounted.getMarkdown()).toBe("+++\ntitle = 'Pasted'\n+++\n");
    },
  );

  it.each(["yaml", "toml", "json"] as const)(
    "recognizes %s when its closing line is typed",
    async (format) => {
      const mounted = await mountEditor("");
      const { schema } = mounted.view.state;
      const delimiter = { yaml: "---", toml: "+++", json: ";;;" }[format];
      const opening =
        format === "yaml"
          ? schema.nodes.hr.create({ marker: "---" })
          : schema.nodes.paragraph.create(null, schema.text(delimiter));
      const body = schema.nodes.paragraph.create(null, schema.text("key: value"));
      mounted.view.dispatch(
        mounted.view.state.tr.replaceWith(0, mounted.view.state.doc.content.size, [opening, body]),
      );
      expect(mounted.view.state.doc.firstChild?.type.name).not.toBe("frontmatter");
      const closing =
        format === "yaml"
          ? schema.nodes.hr.create({ marker: "---" })
          : schema.nodes.paragraph.create(null, schema.text(delimiter));
      mounted.view.dispatch(
        mounted.view.state.tr.insert(mounted.view.state.doc.content.size, closing),
      );
      expect(mounted.getMarkdown()).toBe(`${delimiter}\nkey: value\n${delimiter}\n`);
      expect(mounted.view.state.doc.firstChild?.type.name).toBe("frontmatter");
      expect(mounted.view.state.doc.firstChild?.attrs.format).toBe(format);
    },
  );
});
