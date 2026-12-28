import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { transform as transformStyles } from "@vanilla-extract/integration";
import { vanillaExtractPlugin } from "@vanilla-extract/vite-plugin";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { transformSync } from "esbuild";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

import { licenseAssets } from "./scripts/licenses/assets.js";
import { drawingShiki } from "./scripts/licenses/drawingShiki.js";

// BlockSuite exports TypeScript with decorated auto-accessors. Lower them before
// the Vite transform leaves TypeScript-only override modifiers in JavaScript.
const blockSuiteDecorators = (): Plugin => ({
  name: "leafdown:blocksuite-decorators",
  enforce: "pre",
  transform: {
    filter: { id: /[/\\]@blocksuite[/\\].*\.ts$/u, code: /\baccessor\b|^\s*@\w+/mu },
    handler(code, id) {
      return transformSync(code, {
        loader: "ts",
        target: "es2022",
        sourcefile: id,
        sourcemap: true,
      });
    },
  },
});

const host = process.env.TAURI_DEV_HOST;

const standaloneBrowser = (): Plugin => ({
  name: "leafdown:standalone-browser",
  apply: (_, env) => env.mode === "browser",
  config: () => ({
    build: { outDir: "dist-browser", copyPublicDir: false },
    experimental: {
      renderBuiltUrl: (name, { type }) => (type === "public" ? "/assets/" + name : undefined),
    },
  }),
  transformIndexHtml: {
    order: "pre",
    handler: (html) =>
      html
        .replace("/src/main.tsx", "/src/browser.tsx")
        .replace(
          "initial-scale=1.0",
          "initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content",
        )
        .replace(
          "<title>",
          `<meta name="theme-color" content="#f5f5f6" />
    <link rel="manifest" href="/assets/app.webmanifest" />
    <link rel="apple-touch-icon" href="/assets/leafdown-192.png" />
    <title>`,
        ),
  },
  generateBundle(_, bundle) {
    const directory = new URL("./public/", import.meta.url);
    for (const name of readdirSync(directory)) {
      if (name.endsWith(".svg")) {
        this.emitFile({
          type: "asset",
          fileName: "assets/" + name,
          source: readFileSync(new URL(name, directory)),
        });
      }
    }
    this.emitFile({
      type: "asset",
      fileName: "assets/mermaid-renderer.html",
      source: browserMermaidFrame(),
    });
    for (const [fileName, path] of [
      ["app.webmanifest", "./web/app.webmanifest"],
      ["leafdown-192.png", "./web/leafdown-192.png"],
      ["leafdown-512.png", "./src-tauri/icons/icon.png"],
    ]) {
      this.emitFile({
        type: "asset",
        fileName: "assets/" + fileName,
        source: readFileSync(new URL(path, import.meta.url)),
      });
    }
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== "chunk") continue;
      for (const id of Object.keys(chunk.modules)) {
        if (/[\\/](@tauri-apps|@tauri-store)[\\/]/u.test(id)) {
          this.error("Desktop dependency in browser build: " + id);
        }
      }
    }
  },
});

const browserShell = (): Plugin => ({
  name: "leafdown:browser-shell",
  apply: (_, env) => env.mode === "browser" && env.command === "build",
  enforce: "post",
  generateBundle: {
    order: "post",
    handler(_, bundle) {
      const worker = transformSync(
        readFileSync(new URL("./scripts/shellWorker.ts", import.meta.url), "utf8"),
        { loader: "ts", target: "es2022" },
      ).code;
      const hash = createHash("sha256").update(worker);
      const paths = ["/"];
      const scripts = new Set<string>();
      const includeScript = (name: string) => {
        const chunk = bundle[name];
        if (chunk?.type !== "chunk" || scripts.has(name)) return;
        scripts.add(name);
        chunk.imports.forEach(includeScript);
      };
      for (const file of Object.values(bundle)) {
        if (file.type === "chunk" && file.isEntry) includeScript(file.fileName);
      }
      for (const name of Object.keys(bundle).toSorted()) {
        if (
          name.startsWith("assets/") &&
          (scripts.has(name) || /\.(?:css|woff2|png|svg|webmanifest|txt|patch)$/u.test(name))
        )
          paths.push("/" + name);
        else if (name !== "index.html") continue;
        const file = bundle[name];
        hash.update(name).update(file.type === "chunk" ? file.code : file.source);
      }
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source:
          `const version = "${hash.digest("hex")}";\nconst paths = ${JSON.stringify(paths)};\n` +
          worker,
      });
    },
  },
});

const mermaidFrameScript = () =>
  transformSync(
    readFileSync(
      new URL("./src/features/editor/services/mermaidFrame.ts", import.meta.url),
      "utf8",
    ),
    { loader: "ts", target: "es2022", format: "iife" },
  ).code;

// An opaque sandbox cannot fetch scripts from loopback in Chrome. Pin the bundled
// scripts in the frame's policy so it needs no network access or same-origin privileges.
const browserMermaidFrame = () => {
  const scripts = [
    readFileSync(new URL(import.meta.resolve("mermaid/dist/mermaid.min.js")), "utf8"),
    mermaidFrameScript(),
  ].map((script) => script.replaceAll("\r\n", "\n").replaceAll(/<\/script/giu, "<\\/script"));
  const hashes = scripts.map(
    (script) => "'sha256-" + createHash("sha256").update(script).digest("base64") + "'",
  );
  return readFileSync(new URL("./public/mermaid-renderer.html", import.meta.url), "utf8")
    .replace(/script-src [^;]+/u, "script-src " + hashes.join(" "))
    .replace('<script src="/mermaid.min.js"></script>', () => "<script>" + scripts[0] + "</script>")
    .replace(
      '<script src="/mermaid-frame.js"></script>',
      () => "<script>" + scripts[1] + "</script>",
    );
};

const bundledMermaidFrame = (): Plugin => ({
  apply: (_, env) => env.mode !== "browser" || env.command === "serve",
  name: "leafdown:bundled-mermaid-frame",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const asset = request.url?.split("?", 1)[0];
      if (asset !== "/mermaid.min.js" && asset !== "/mermaid-frame.js") return next();
      response.setHeader("Content-Type", "text/javascript; charset=utf-8");
      response.end(
        asset === "/mermaid.min.js"
          ? readFileSync(new URL(import.meta.resolve("mermaid/dist/mermaid.min.js")))
          : mermaidFrameScript(),
      );
    });
  },
  generateBundle() {
    this.emitFile({
      type: "asset",
      fileName: "mermaid.min.js",
      source: readFileSync(new URL(import.meta.resolve("mermaid/dist/mermaid.min.js"))),
    });
    this.emitFile({
      type: "asset",
      fileName: "mermaid-frame.js",
      source: mermaidFrameScript(),
    });
  },
});

const KATEX_STYLESHEET_PATTERN = /[\\/]katex[\\/]dist[\\/]katex(?:\.min)?\.css(?:\?|$)/u;
const KATEX_FALLBACK_FONT_PATTERN =
  /,\s*url\([^)]*\.woff\)\s*format\("woff"\),\s*url\([^)]*\.ttf\)\s*format\("truetype"\)/gu;

// KaTeX lists woff and ttf copies after each woff2 font. Every WebView Leafdown runs in loads
// woff2, so the copies would only ship about 800 KiB of fonts that are never requested.
const katexWoff2Fonts = (): Plugin => ({
  name: "leafdown:katex-woff2-fonts",
  enforce: "pre",
  transform(code, id) {
    if (!KATEX_STYLESHEET_PATTERN.test(id)) {
      return;
    }
    const stylesheet = code.replace(KATEX_FALLBACK_FONT_PATTERN, "");
    if (/\.(?:woff|ttf)\)/u.test(stylesheet)) {
      this.error("KaTeX's font sources changed shape; update the woff2-only font transform.");
    }
    return stylesheet;
  },
});

const pkg: { version: string } = JSON.parse(readFileSync("package.json", "utf8"));
const replacedGrammars = new Set<string>();

export default defineConfig({
  define: {
    "import.meta.env.VITE_LEAFDOWN_VERSION": JSON.stringify(
      process.env.GITHUB_REF === "refs/tags/v" + pkg.version ? pkg.version : "",
    ),
  },
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    licenseAssets(replacedGrammars),
    standaloneBrowser(),
    browserShell(),
    katexWoff2Fonts(),
    bundledMermaidFrame(),
    drawingShiki(replacedGrammars),
    blockSuiteDecorators(),
    vanillaExtractPlugin(
      process.env.NODE_ENV === "production" ? {} : { unstable_mode: "transform" },
    ),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
  ],
  // The dev server prebundles BlockSuite before Vite's CSS plugin can assign file scopes.
  optimizeDeps: {
    rolldownOptions: {
      plugins: [
        drawingShiki(),
        {
          name: "leafdown:blocksuite-style-scopes",
          transform: {
            filter: { id: /[/\\]@blocksuite[/\\].*\.css\.ts$/u },
            handler(source, filePath) {
              return transformStyles({
                source,
                filePath,
                rootPath: import.meta.dirname,
                packageName: "leafdown",
                identOption: "short",
              });
            },
          },
        },
      ],
    },
  },
  clearScreen: false,
  build: {
    // BlockSuite resolves services by constructor name.
    rolldownOptions: { output: { keepNames: true } },
    // Inlined fonts become data URIs that `font-src 'self'` blocks, and the assets
    // ship with the app anyway.
    assetsInlineLimit: (filePath) => (filePath.endsWith(".woff2") ? false : undefined),
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    ws: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test/setup/common.ts", "./src/test/setup/dom.ts"],
    restoreMocks: true,
    clearMocks: true,
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/test/**",
        "src/**/*.test.{ts,tsx}",
        "src/main.tsx",
        "src/vite-env.d.ts",
        "src/components/ui/!(virtual-list).tsx",
      ],
      thresholds: {
        statements: 88,
        branches: 78,
        functions: 89,
        lines: 89,
      },
    },
  },
});
