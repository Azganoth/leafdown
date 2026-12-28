import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { normalizePath, type Plugin } from "vite";

import { replacementGrammars } from "./grammars.js";

const adapter = normalizePath(
  fileURLToPath(new URL("../../src/features/editor/utils/drawingShiki.ts", import.meta.url)),
);
const drawingImport = /[/\\]@blocksuite[/\\]affine-(?:block-code|inline-latex)[/\\]src[/\\]/u;

export function drawingShiki(replaced = new Set<string>()) {
  const fromAffine = createRequire(createRequire(import.meta.url).resolve("@blocksuite/affine"));
  const fromCode = createRequire(fromAffine.resolve("@blocksuite/affine-block-code"));
  return {
    name: "leafdown:drawing-shiki",
    enforce: "pre",
    load: (id: string) => {
      const name = /[/\\]@shikijs[/\\]langs[/\\]dist[/\\]([a-z]+)\.mjs$/u.exec(id)?.[1];
      const grammar = name && replacementGrammars.get(name);
      if (!grammar) return;
      replaced.add(normalizePath(id));
      return "export default " + JSON.stringify(grammar) + ";";
    },
    resolveId: (source: string, importer?: string) => {
      if (!importer) return;
      if (source === "shiki" && drawingImport.test(importer)) return adapter;
      // Preserve BlockSuite's release of Shiki, including its language names and aliases.
      if (source.startsWith("shiki/") && normalizePath(importer) === adapter) {
        return normalizePath(fromCode.resolve(source));
      }
    },
  } satisfies Plugin;
}
