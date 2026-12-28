import type { LanguageRegistration } from "shiki/core";

const blockComment = { name: "comment.block", begin: "/\\*", end: "\\*/" };
const quoted = { name: "string.quoted.double", match: String.raw`"(?:\\.|[^"\\])*"` };
const number = {
  name: "constant.numeric",
  match: String.raw`(?:\b0[xX][\da-fA-F]+|\b\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?[uUfF]?\b`,
};

const grammar = (
  name: string,
  displayName: string,
  rules: LanguageRegistration["patterns"],
): [string, LanguageRegistration[]] => [
  name,
  [
    {
      name,
      displayName,
      scopeName: "source." + name,
      patterns: [...rules, number],
      repository: {},
    },
  ],
];

export const replacementGrammars = new Map<string, LanguageRegistration[]>([
  grammar("dax", "DAX", [
    blockComment,
    { name: "comment.line", match: "(?://|--).*$" },
    { name: "string.quoted.double", match: '"(?:""|[^"])*"' },
    { name: "entity.name.type", match: "'(?:''|[^'])*'" },
    { name: "variable.other.member", match: String.raw`\[[^\]]+\]` },
    {
      name: "keyword.control",
      match: String.raw`(?i:\b(?:VAR|RETURN|DEFINE|EVALUATE|MEASURE|TABLE|COLUMN|ORDER|BY|ASC|DESC|IN|NOT)\b)`,
    },
    { name: "support.function", match: String.raw`\b[A-Za-z_][\w.]*(?=\s*\()` },
  ]),
  grammar("glsl", "GLSL", [
    blockComment,
    { name: "comment.line", match: "//.*$" },
    quoted,
    { name: "keyword.control.directive", match: String.raw`^\s*#\s*\w+` },
    {
      name: "keyword.control",
      match: String.raw`\b(?:if|else|for|while|do|break|continue|discard|return|switch|case|default)\b`,
    },
    {
      name: "storage.modifier",
      match: String.raw`\b(?:uniform|in|out|inout|attribute|varying|layout|const|precision|lowp|mediump|highp)\b`,
    },
    {
      name: "storage.type",
      match: String.raw`\b(?:void|bool|u?int|float|double|struct|[bdiu]?vec[234]|d?mat[234](?:x[234])?|sampler\w+)\b`,
    },
    { name: "variable.language", match: String.raw`\bgl_\w+` },
  ]),
  grammar("tcl", "Tcl", [
    { name: "comment.line", match: String.raw`(?:^|(?<=;))\s*#.*$` },
    quoted,
    { name: "variable.other", match: String.raw`\$(?:\{[^}]+\}|[\w:]+(?:\([^)]*\))?)` },
    {
      name: "keyword.control",
      match: String.raw`\b(?:if|elseif|else|then|switch|while|for|foreach|break|continue|return|proc|catch|try|error)\b`,
    },
    {
      name: "support.function",
      match: String.raw`\b(?:set|unset|puts|gets|expr|incr|append|list|lappend|lindex|dict|string|format|source|namespace)\b`,
    },
  ]),
]);
