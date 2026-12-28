import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { parseAllDocuments } from "yaml";

import { highlightingSources } from "./highlightSources.js";

type Dependencies = Record<string, { version: string }>;
type Lock = {
  importers: Record<
    string,
    {
      dependencies: Dependencies;
      optionalDependencies?: Dependencies;
      devDependencies: Dependencies;
    }
  >;
  packages: Record<string, { resolution: { integrity: string } }>;
  snapshots: Record<
    string,
    { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }
  >;
};
type Manifest = { name: string; version: string; license?: string; licenses?: { type: string }[] };
type NpmPackage = {
  name: string;
  version: string;
  license: string;
  directory: string;
  integrity: string;
};

const supplemental = new Map([
  ["@shikijs/themes@3.23.0", "shiki"],
  ["@shikijs/themes@4.8.2", "shiki"],
  ["@shikijs/langs@3.23.0", "shiki"],
  ["@shikijs/langs@4.8.2", "shiki"],
  ["@radix-ui/utils@0.0.8", "ariakit"],
  ["react-dom@19.3.1", "murmurhash"],
  ["katex@0.16.47", "katex"],
  ["katex@0.19.4", "katex"],
  ["pako@1.0.11", "pako"],
  ["shiki@3.23.0", "oniguruma"],
  ["shiki@4.8.2", "oniguruma"],
  ["@shikijs/engine-oniguruma@3.23.0", "oniguruma"],
  ["@shikijs/engine-oniguruma@4.8.2", "oniguruma"],
  ["qrcode.react@4.2.0", "qrcode"],
  ["vfile@6.0.3", "vfile"],
  ["pdf-lib@1.17.1", "pdf-lib"],
  ["@babel/runtime@7.29.20", "regenerator"],
  ["@babel/runtime@8.1.8", "regenerator"],
  ["dompurify@3.5.2", "regenerator"],
  ["emoji-mart@5.6.0", "regenerator"],
  ["source-map@0.5.7", "base64-vlq"],
  ["source-map-js@1.3.0", "base64-vlq"],
  ["@vue/compiler-sfc@3.5.48", "base64-vlq"],
  ["@lit-labs/ssr-dom-shim@1.6.0", "ssr-dom-shim"],
  ["format@0.2.2", "format"],
  ["media-query-parser@2.0.2", "media-query-parser"],
  ["remark-math@6.0.0", "remark-math"],
  ["upper-case@2.0.2", "upper-case"],
  ["@tauri-apps/plugin-dialog@2.9.0", "tauri-plugins"],
  ["@tauri-apps/plugin-log@2.10.2", "tauri-plugins"],
  ["@tauri-apps/plugin-opener@2.7.3", "tauri-plugins"],
  ["@tauri-apps/plugin-window-state@2.5.1", "tauri-plugins"],
]);

const licenses = new Set([
  "MIT",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "Apache-2.0",
  "0BSD",
  "BlueOak-1.0.0",
  "CC0-1.0",
  "OFL-1.1",
  "(MIT AND Zlib)",
  "(MPL-2.0 OR Apache-2.0)",
  "Apache-2.0 OR MIT",
  "MIT OR Apache-2.0",
]);

function manifest(path: string): Manifest {
  return JSON.parse(readFileSync(path, "utf8")) as Manifest;
}

export function npmPackages() {
  const documents = parseAllDocuments(readFileSync("pnpm-lock.yaml", "utf8"));
  const lock: Lock = documents.at(-1)!.toJS();
  const root = lock.importers["."];
  const packages = new Map<string, NpmPackage>();
  const seen = new Set<string>();
  function visit(name: string, ref: string, from: string, styleOnly = false) {
    const id = lock.snapshots[name + "@" + ref] ? name + "@" + ref : ref;
    if (seen.has(id)) return;
    seen.add(id);
    const key = id.split("(")[0];
    const snapshot = lock.snapshots[id];
    const integrity = lock.packages[key]?.resolution.integrity;
    if (!snapshot || !/^sha512-[\w+/]{86}==$/u.test(integrity))
      throw new Error("Missing registry integrity for " + key);
    const file = createRequire(resolve(from, "package.json"))
      .resolve.paths(name)
      ?.map((path) => join(path, name, "package.json"))
      .find((path) => existsSync(path));
    if (!file) throw new Error("Missing installed dependency " + key);
    const directory = dirname(realpathSync(file));
    const pkg = manifest(file);
    if (pkg.name + "@" + pkg.version !== key)
      throw new Error("Installed package differs from lockfile for " + key);
    const license =
      key === "@toeverything/theme@1.1.23" ? "MPL-2.0" : (pkg.license ?? pkg.licenses?.[0]?.type);
    if (!license) throw new Error("Missing license for " + key);
    packages.set(key, { name: pkg.name, version: pkg.version, license, integrity, directory });
    if (styleOnly) return;
    for (const [child, version] of Object.entries(snapshot.dependencies ?? {}))
      visit(child, version, directory);
    for (const [child, version] of Object.entries(snapshot.optionalDependencies ?? {})) {
      // TypeScript's per-host compiler executables are never bundled in the client.
      if (pkg.name === "typescript" && child.startsWith("@typescript/typescript-")) continue;
      visit(child, version, directory);
    }
  }
  for (const [name, entry] of Object.entries({
    ...root.dependencies,
    ...root.optionalDependencies,
  }))
    visit(name, entry.version, ".");
  for (const name of ["tw-animate-css", "shadcn"])
    visit(name, root.devDependencies[name].version, ".", true);
  return [...packages.keys()].toSorted().map((key) => packages.get(key)!);
}

export function checkBundledModules(
  packages: NpmPackage[],
  ids: string[],
  replaced = new Set<string>(),
  mode = "production",
) {
  const known = new Set(packages.map((pkg) => pkg.name + "@" + pkg.version));
  if (mode === "desktop-e2e") {
    const plugin = manifest("node_modules/@wdio/tauri-plugin/package.json");
    known.add("@wdio/tauri-plugin@" + plugin.version);
  }
  const selected = new Map<string, Set<string>>();
  const seen = new Set<string>();
  for (const id of ids) {
    const path = id.replaceAll("\\", "/").split("?")[0].replace(/^\0/u, "");
    const root = /^(.*\bnode_modules\/(?:@[^/]+\/)?[^/]+)/u.exec(path)?.[1];
    if (!root) continue;
    if (!seen.has(root)) {
      seen.add(root);
      const pkg = manifest(join(root, "package.json"));
      if (!known.has(pkg.name + "@" + pkg.version))
        throw new Error("Bundled dependency missing from npm notices: " + id);
      const files = highlightingSources({ ...pkg, directory: root });
      if (files) selected.set(root, new Set(files));
    }
    const files = selected.get(root);
    const file = path.slice(root.length + 1);
    if (files && !files.has(file) && !replaced.has(path))
      throw new Error("Unreviewed highlighting module: " + id);
  }
}

function readText(path: string) {
  const text = readFileSync(path, "utf8")
    .replaceAll(/\r\n?/gu, "\n")
    .replaceAll(/[ \t]+$/gmu, "")
    .trim();
  if (!text || text.includes("\uFFFD")) throw new Error("Invalid notice " + path);
  return text;
}

function notices(pkg: NpmPackage) {
  const key = pkg.name + "@" + pkg.version;
  if (
    !licenses.has(pkg.license) &&
    !(key === "@toeverything/theme@1.1.23" && pkg.license === "MPL-2.0")
  )
    throw new Error("Unreviewed npm license for " + key + ": " + pkg.license);
  if (pkg.name.startsWith("@blocksuite/") && pkg.version === "0.22.4" && pkg.license === "MIT")
    return [
      "See blocksuite-notices.txt for the AFFiNE MIT grant, BlockSuite MPL 2.0, modifications and source.",
    ];
  const files = readdirSync(pkg.directory, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => /licen[cs]e|notice|copyright|^authors|^copying|^ofl\b/iu.test(name))
    .toSorted();
  const texts = files.map((name) => readText(join(pkg.directory, name)));
  if (key === "typescript@7.1.2")
    texts.push(readText(join(pkg.directory, "vendor/vscode-jsonrpc/License.txt")));
  const supplement = supplemental.get(key);
  if (supplement) texts.push(readText("licenses/npm/" + supplement + ".txt"));
  if (!supplement && !files.some((name) => /^(?:licen[cs]e(?!\.spdx)|copying|ofl)/iu.test(name)))
    throw new Error("No license text for " + key);
  return texts;
}

const reviewed = "d7bb5c6262dea150dba3b9059a33ff95af6ec0721b1d6031af15331e0f137691";

export function npmNotices(packages: NpmPackage[]) {
  const texts = new Map<string, string>();
  const terms = new Set<string>();
  const rows = packages.map((pkg) => {
    const refs = notices(pkg).map((text) => {
      const id = createHash("sha256").update(text).digest("hex").slice(0, 16);
      texts.set(id, text);
      return id;
    });
    const reviewSource =
      pkg.name.startsWith("@blocksuite/") ||
      pkg.name === "@toeverything/theme" ||
      supplemental.has(pkg.name + "@" + pkg.version);
    terms.add(JSON.stringify([pkg.name, pkg.license, refs, reviewSource ? pkg.integrity : null]));
    return pkg.name + "@" + pkg.version + "  " + pkg.license + "  " + refs.join(", ");
  });
  const digest = createHash("sha256")
    .update([...terms].toSorted().join("\n"))
    .digest("hex");
  if (digest !== reviewed)
    throw new Error(
      "Review npm licenses and attributions before updating the reviewed digest in npm.ts: " +
        digest,
    );
  const sections = [...texts.keys()].toSorted().map((id) => "[" + id + "]\n" + texts.get(id));
  return (
    [
      "Leafdown npm dependency notices",
      "This inventory covers the production dependency graph and bundled styles. Some dependencies are only used in one client or are removed during bundling. Each identifier refers to a text below.",
      "For DOMPurify we use Apache-2.0. For Tauri packages we use MIT. For BlockSuite and theme sources, patches and additional credits see blocksuite-notices.txt.",
      rows.join("\n"),
      ...sections,
    ].join("\n\n") + "\n"
  );
}

export function checkNpm(write = false) {
  const packages = npmPackages();
  const output = npmNotices(packages);
  const path = "licenses/npm.txt";
  if (write) writeFileSync(path, output);
  if (readFileSync(path, "utf8") !== output)
    throw new Error(
      "Stale npm notices. Review changes with pnpm exec tsx scripts/licenses/npm.ts --write.",
    );
  return packages;
}

if (import.meta.main)
  console.log(
    "Checked npm notices for",
    checkNpm(process.argv.includes("--write")).length,
    "packages",
  );
