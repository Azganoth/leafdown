import { createBundledHighlighter, createSingletonShorthands } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

export { createHighlighterCore } from "shiki/core";
export { bundledLanguagesInfo } from "shiki/langs";

// Only BlockSuite's inline equation editor uses the shorthand. Code blocks load
// grammars from the full language list and supply their own highlighter.
const createHighlighter = createBundledHighlighter({
  engine: createJavaScriptRegexEngine,
  langs: { latex: () => import("shiki/langs/latex.mjs") },
  themes: {
    "dark-plus": () => import("shiki/themes/dark-plus.mjs"),
    "light-plus": () => import("shiki/themes/light-plus.mjs"),
  },
});

export const { codeToTokensBase } = createSingletonShorthands(createHighlighter);
