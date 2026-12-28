import { readFileSync, readdirSync } from "node:fs";
import type { Plugin } from "vite";

import { generateNotices } from "./generate.js";
import { checkBundledModules } from "./npm.js";

export function licenseAssets(replaced: Set<string>): Plugin {
  let mode = "";
  let packages: ReturnType<typeof generateNotices>;
  const files = new Map([
    ["leafdown-license.txt", "LICENSE"],
    ["blocksuite-notices.txt", "public/blocksuite-notices.txt"],
    ["npm-notices.txt", "licenses/npm.txt"],
  ]);
  for (const name of readdirSync("patches")) {
    if (name.startsWith("blocksuite-") && name.endsWith(".patch"))
      files.set("blocksuite-patches/" + name, "patches/" + name);
  }
  return {
    name: "leafdown:license-assets",
    configResolved(config) {
      mode = config.mode;
      if (mode === "test" && config.command === "serve") return;
      packages = generateNotices(mode !== "browser");
      if (config.mode !== "browser") files.set("cargo-notices.txt", "licenses/cargo.txt");
    },
    configureServer(server) {
      server.middlewares.use("/assets", (req, res, next) => {
        const path = files.get(req.url?.split("?")[0].slice(1) ?? "");
        if (!path) return next();
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(readFileSync(path));
      });
    },
    generateBundle(_, bundle) {
      checkBundledModules(
        packages,
        Object.values(bundle).flatMap((file) =>
          file.type === "chunk" ? Object.keys(file.modules) : file.originalFileNames,
        ),
        replaced,
        mode,
      );
      for (const [name, path] of files)
        this.emitFile({ type: "asset", fileName: "assets/" + name, source: readFileSync(path) });
    },
  };
}
