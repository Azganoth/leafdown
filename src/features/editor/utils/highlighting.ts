import type { Decoration } from "@milkdown/kit/prose/view";
import { createParser, type Parser } from "@milkdown/plugin-highlight/shiki";
import bash from "@shikijs/langs/bash";
import css from "@shikijs/langs/css";
import javascript from "@shikijs/langs/javascript";
import json from "@shikijs/langs/json";
import markdown from "@shikijs/langs/markdown";
import mermaid from "@shikijs/langs/mermaid";
import rust from "@shikijs/langs/rust";
import typescript from "@shikijs/langs/typescript";
import githubDark from "@shikijs/themes/github-dark";
import githubLight from "@shikijs/themes/github-light";
import { createHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

import { AsyncLazy } from "@/lib/async";

import { normalizeHighlightLanguage } from "./highlightLanguages";

// `defaultColor: false` keeps either palette from being written as a bare `color`, which would
// leak one appearance into the other. Each token carries both as variables instead, and the editor
// stylesheet paints the one the appearance in effect selects.
const SHIKI_THEMES = { light: "github-light", dark: "github-dark" } as const;

const highlighterCore = new AsyncLazy(
  () =>
    createHighlighterCore({
      themes: [githubLight, githubDark],
      langs: [markdown, mermaid, typescript, javascript, json, rust, bash, css],
      engine: createJavaScriptRegexEngine(),
    }),
  { retryOnFailure: true },
);

export const loadLeafdownHighlighter = () => highlighterCore.value;

export type LeafdownHighlightParser = (options: Parameters<Parser>[0]) => Decoration[];

// The highlighter has loaded before the parser exists, so Shiki never answers with the promise a
// still-loading highlighter would.
const loadParser = async (): Promise<LeafdownHighlightParser> => {
  const highlighter = await highlighterCore.value;
  const parser = createParser(highlighter, { themes: SHIKI_THEMES, defaultColor: false });

  return (options) => {
    const decorations = parser({
      ...options,
      language: normalizeHighlightLanguage(options.language),
    });

    return Array.isArray(decorations) ? decorations : [];
  };
};

const highlightParser = new AsyncLazy(loadParser, { retryOnFailure: true });

export const createLeafdownHighlightParser = () => highlightParser.value;
