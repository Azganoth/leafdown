import { readdirSync } from "node:fs";
import { join } from "node:path";

import { replacementGrammars } from "./grammars.js";

const approved = new Map([
  ["@shikijs/themes@3.23.0", new Set(["dark-plus", "light-plus"])],
  ["@shikijs/themes@4.8.2", new Set(["github-dark", "github-light"])],
  [
    "@shikijs/langs@4.8.2",
    new Set([
      "bash",
      "css",
      "shellscript",
      "javascript",
      "json",
      "markdown",
      "mermaid",
      "rust",
      "typescript",
    ]),
  ],
]);

export function highlightingSources(pkg: { name: string; version: string; directory: string }) {
  if (pkg.name !== "@shikijs/langs" && pkg.name !== "@shikijs/themes") return;
  const key = pkg.name + "@" + pkg.version;
  const allowed = approved.get(key);
  if (!allowed && key !== "@shikijs/langs@3.23.0")
    throw new Error("Unreviewed highlighting package: " + key);
  const files = readdirSync(join(pkg.directory, "dist"))
    .filter((file) => {
      if (!file.endsWith(".mjs")) return false;
      const id = file.slice(0, -4);
      return allowed ? allowed.has(id) : !replacementGrammars.has(id);
    })
    .toSorted();
  if (allowed && files.length !== allowed.size)
    throw new Error("Incomplete highlighting package: " + key);
  return ["LICENSE", "package.json", ...files.map((file) => "dist/" + file)];
}
