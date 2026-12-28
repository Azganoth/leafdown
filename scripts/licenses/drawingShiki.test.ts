import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { pathToFileURL } from "node:url";
import type { LanguageRegistration } from "shiki/core";

import { drawingShiki } from "./drawingShiki.js";
import { replacementGrammars } from "./grammars.js";

const fromAffine = createRequire(createRequire(import.meta.url).resolve("@blocksuite/affine"));
const code = fromAffine.resolve("@blocksuite/affine-block-code");
const latex = fromAffine.resolve("@blocksuite/affine-inline-latex");
const fromCode = createRequire(code);

void test("only the three reviewed grammar files use Leafdown's replacements", () => {
  const { load } = drawingShiki();
  const path = "/node_modules/@shikijs/langs/dist/dax.mjs";
  assert.ok(load(path));
  assert.equal(load(path.replaceAll("/", "\\")), load(path));
  for (const other of [
    path + "?raw",
    path + ".map",
    path.replace("langs", "themes"),
    path.replace("@shikijs", "other"),
    path.replace("dax", "javascript"),
    path.replace("dist/", "dist/extra/"),
  ])
    assert.equal(load(other), undefined);
  assert.deepEqual([...replacementGrammars.keys()].toSorted(), ["dax", "glsl", "tcl"]);
});

void test("drawing grammars load as Shiki modules and tokenize with the JavaScript engine", async (t) => {
  const fromShiki = createRequire(fromCode.resolve("shiki"));
  const core: typeof import("shiki/core") = fromCode("shiki/core");
  const engine: typeof import("shiki/engine/javascript") = fromCode("shiki/engine/javascript");
  const theme: typeof import("shiki/themes/dark-plus.mjs") = fromCode("shiki/themes/dark-plus.mjs");
  const highlighter = await core.createHighlighterCore({
    engine: engine.createJavaScriptRegexEngine(),
    themes: [theme.default],
  });
  t.after(() => highlighter.dispose());
  const { load } = drawingShiki();
  for (const [lang, source, expected] of [
    [
      "dax",
      "var x = SUM('Sales'[Price]) + 10.5 -- demo\nRETURN \"total\"",
      {
        var: "keyword.control",
        SUM: "support.function",
        "[Price]": "variable.other.member",
        "10.5": "constant.numeric",
        "-- demo": "comment.line",
        '"total"': "string.quoted.double",
      },
    ],
    [
      "glsl",
      '#include "x.glsl"\nvec4 p = gl_Position;\nif (p.x > 1.0) discard; /*\ntest\n*/',
      {
        "#include": "keyword.control.directive",
        '"x.glsl"': "string.quoted.double",
        gl_Position: "variable.language",
        vec4: "storage.type",
        "1.0": "constant.numeric",
        discard: "keyword.control",
        test: "comment.block",
      },
    ],
    [
      "tcl",
      '# demo\nproc run {} { set x 42; puts "hi"; return $x }',
      {
        "# demo": "comment.line",
        proc: "keyword.control",
        set: "support.function",
        "42": "constant.numeric",
        '"hi"': "string.quoted.double",
        $x: "variable.other",
      },
    ],
  ] as const) {
    const output = load(fromShiki.resolve("@shikijs/langs/" + lang));
    assert.ok(output, lang);
    const module: { default: LanguageRegistration[] } = await import(
      "data:text/javascript," + encodeURIComponent(output)
    );
    assert.deepEqual(module.default, replacementGrammars.get(lang));
    assert.equal(module.default.length, 1);
    assert.equal(module.default[0].name, lang);
    assert.equal(module.default[0].scopeName, "source." + lang);
    await highlighter.loadLanguage(module.default);
    const tokens = highlighter.codeToTokensBase(source, {
      lang,
      theme: "dark-plus",
      includeExplanation: "scopeName",
    });
    const scopes = new Map<string, string>();
    for (const token of tokens.flat()) {
      for (const part of token.explanation ?? []) {
        scopes.set(part.content, part.scopes.at(-1)!.scopeName);
      }
    }
    for (const [text, scope] of Object.entries(expected))
      assert.equal(scopes.get(text), scope, text);
  }
});

void test("only bare Shiki imports from BlockSuite code and equation editors use the adapter", () => {
  const { resolveId } = drawingShiki();
  const adapter = resolveId("shiki", code);
  assert.ok(adapter);
  assert.equal(resolveId("shiki", latex), adapter);
  assert.equal(resolveId("shiki", code.replaceAll("\\", "/")), adapter);
  assert.equal(resolveId("shiki", fromAffine.resolve("@blocksuite/affine-model")), undefined);
  assert.equal(resolveId("shiki", "src/features/editor/utils/highlighting.ts"), undefined);
  assert.equal(resolveId("shiki/core", code), undefined);
  assert.equal(resolveId("shiki/engine/javascript", latex), undefined);
  assert.equal(resolveId("shiki/langs"), undefined);
});

void test("drawing keeps the installed grammar catalog and highlights LaTeX without Oniguruma", async (t) => {
  const { resolveId } = drawingShiki();
  const adapter = resolveId("shiki", code);
  assert.ok(adapter);
  const url = pathToFileURL(adapter).href;
  const imports = new Set<string>();
  const hooks = registerHooks({
    resolve(source, context, nextResolve) {
      if (context.parentURL !== url) return nextResolve(source);
      const target = resolveId(source, adapter);
      assert.ok(target, source);
      imports.add(source);
      return nextResolve(pathToFileURL(target).href);
    },
  });
  t.after(() => hooks.deregister());

  const drawing: typeof import("../../src/features/editor/utils/drawingShiki.js") = await import(
    url
  );
  const original: typeof import("shiki/langs") = await import(
    pathToFileURL(fromCode.resolve("shiki/langs")).href
  );
  const core: typeof import("shiki/core") = await import(
    pathToFileURL(fromCode.resolve("shiki/core")).href
  );
  assert.equal(drawing.bundledLanguagesInfo, original.bundledLanguagesInfo);
  assert.equal(drawing.createHighlighterCore, core.createHighlighterCore);
  const formula = String.raw`\frac{x}{2}`;
  for (const theme of ["dark-plus", "light-plus"] as const) {
    const [tokens] = await drawing.codeToTokensBase(formula, { lang: "latex", theme });
    assert.equal(tokens.map(({ content }) => content).join(""), formula);
    assert.ok(tokens.some(({ color }) => color));
  }
  assert.deepEqual(
    imports,
    new Set([
      "shiki/core",
      "shiki/engine/javascript",
      "shiki/langs",
      "shiki/langs/latex.mjs",
      "shiki/themes/dark-plus.mjs",
      "shiki/themes/light-plus.mjs",
    ]),
  );
});
