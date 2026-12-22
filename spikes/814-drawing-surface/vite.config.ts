import { cpSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const publicFonts = fileURLToPath(new URL("./public/fonts/", import.meta.url));
mkdirSync(publicFonts, { recursive: true });
cpSync(
  fileURLToPath(new URL("./node_modules/@excalidraw/excalidraw/dist/prod/fonts/", import.meta.url)),
  publicFonts,
  { recursive: true },
);

export default defineConfig({
  server: { fs: { strict: true }, watch: { ignored: ["**/evidence/**"] } },
  build: {
    chunkSizeWarningLimit: 3000,
    rolldownOptions: {
      // BlockSuite resolves services by constructor name.
      output: { keepNames: true },
      input: {
        blocksuite: fileURLToPath(new URL("./blocksuite.html", import.meta.url)),
        inline: fileURLToPath(new URL("./index.html", import.meta.url)),
        sibling: fileURLToPath(new URL("./sibling.html", import.meta.url)),
      },
    },
  },
});
