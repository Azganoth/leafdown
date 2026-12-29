// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";

import { setupMilkdownEditorMount, type MountedMilkdownEditor } from "@/test/utils/milkdown";
import { getEditorTextPosition, setTextSelection } from "@/test/utils/prosemirror";

import { describeHexColor } from "../utils/hexColor";

const mount = setupMilkdownEditorMount();
const colors = (mounted: MountedMilkdownEditor) =>
  Array.from(mounted.view.dom.querySelectorAll(".leafdown-hex"), (el) => el.textContent);

describe("hex color previews", () => {
  it("decorates whole literals in code and leaves prose, identifiers and malformed values alone", async () => {
    const source =
      "Intro #123\n\n`#AbC #1234 #abcdE #fffabcz #1234567 ##abc word#abc`\n\n~~~css\na { color:#FEab12; background:#11223380 }\n~~~\n\n    #000\n";
    const mounted = await mount(source);
    expect(colors(mounted)).toEqual(["#AbC", "#1234", "#FEab12", "#11223380", "#000"]);
    const before = mounted.getMarkdown();
    setTextSelection(mounted.view, getEditorTextPosition(mounted, "#AbC") + 1);
    expect(colors(mounted)).toEqual(["#AbC", "#1234", "#FEab12", "#11223380", "#000"]);
    expect(mounted.getMarkdown()).toBe(before);
  });

  it("maps edits, formatting changes and invalidated values without writing decoration text", async () => {
    const mounted = await mount("Intro\n\n#abc\n\n~~~\n#1234\n~~~\n");
    const { view } = mounted;
    const start = getEditorTextPosition(mounted, "#abc");
    const mark = view.state.schema.marks.inlineCode.create();
    view.dispatch(view.state.tr.addMark(start, start + 4, mark));
    expect(colors(mounted)).toEqual(["#abc", "#1234"]);
    view.dispatch(view.state.tr.removeMark(start, start + 4, mark).insertText("prefix ", start));
    expect(colors(mounted)).toEqual(["#1234"]);
    const end = getEditorTextPosition(mounted, "#1234") + 5;
    view.dispatch(view.state.tr.insertText("5", end));
    expect(colors(mounted)).toEqual([]);
    view.dispatch(view.state.tr.insertText("6", end + 1));
    expect(colors(mounted)).toEqual(["#123456"]);
    expect(mounted.getMarkdown()).toContain("#123456");
  });

  it.each([
    ["#000", "hsl(0 0% 0%)"],
    ["#fff", "hsl(0 0% 100%)"],
    ["#f0a", "hsl(320 100% 50%)"],
    ["#28b687", "hsl(160.14 63.96% 43.53%)"],
    ["#f59e0b99", "hsl(37.69 92.13% 50.2% / 0.6)"],
  ])("converts %s to CSS HSL", (hex, expected) => {
    expect(describeHexColor(hex).hsl).toBe(expected);
  });

  it("converts shorthand, opaque and translucent CSS colors", () => {
    expect(describeHexColor("#aBc")).toEqual({
      opacity: 100,
      rgb: "rgb(170 187 204)",
      hsl: "hsl(210 25% 73.33%)",
    });
    expect(describeHexColor("#aBc0")).toEqual({
      opacity: 0,
      rgb: "rgb(170 187 204 / 0)",
      hsl: "hsl(210 25% 73.33% / 0)",
    });
    expect(describeHexColor("#12345680")).toEqual({
      opacity: 50,
      rgb: "rgb(18 52 86 / 0.502)",
      hsl: "hsl(210 65.38% 20.39% / 0.502)",
    });
  });
});
