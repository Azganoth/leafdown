import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const target = "x86_64-pc-windows-msvc";
const registry = "registry+https://github.com/rust-lang/crates.io-index";
const output = join(root, "licenses/cargo.txt");

interface Package {
  id: string;
  name: string;
  version: string;
  source: string | null;
  authors: string[];
  license: string | null;
  license_file: string | null;
  repository: string | null;
  manifest_path: string;
}

interface Metadata {
  packages: Package[];
  resolve: {
    root: string;
    nodes: {
      id: string;
      features: string[];
      deps: { pkg: string; dep_kinds: { kind: "dev" | "build" | null }[] }[];
    }[];
  };
}

// Keys are exact Cargo declarations. Older manifests used "/" for an alternative.
const choices = new Map([
  ["MIT", "MIT"],
  ["MIT OR Apache-2.0", "MIT"],
  ["Apache-2.0 OR MIT", "MIT"],
  ["MIT/Apache-2.0", "MIT"],
  ["Apache-2.0 / MIT", "MIT"],
  ["MIT OR Apache-2.0 OR Zlib", "MIT"],
  ["MIT OR Zlib OR Apache-2.0", "MIT"],
  ["Zlib OR Apache-2.0 OR MIT", "MIT"],
  ["0BSD OR MIT OR Apache-2.0", "MIT"],
  ["Unlicense OR MIT", "MIT"],
  ["Unlicense/MIT", "MIT"],
  ["Apache-2.0 OR ISC OR MIT", "MIT"],
  ["Apache-2.0", "Apache-2.0"],
  ["Apache-2.0 AND MIT", "Apache-2.0 AND MIT"],
  ["Apache-2.0 AND ISC", "Apache-2.0 AND ISC"],
  ["ISC AND (Apache-2.0 OR ISC)", "ISC AND Apache-2.0"],
  [
    "ISC AND (Apache-2.0 OR ISC) AND Apache-2.0 AND MIT AND BSD-3-Clause AND (Apache-2.0 OR ISC OR MIT) AND (Apache-2.0 OR ISC OR MIT-0)",
    "ISC AND Apache-2.0 AND MIT AND BSD-3-Clause",
  ],
  ["BSD-3-Clause", "BSD-3-Clause"],
  ["BSD-3-Clause OR Apache-2.0", "BSD-3-Clause"],
  ["BSD-3-Clause/MIT", "BSD-3-Clause"],
  ["BSD-3-Clause AND MIT", "BSD-3-Clause AND MIT"],
  ["MIT AND BSD-3-Clause", "MIT AND BSD-3-Clause"],
  ["(Apache-2.0 OR MIT) AND BSD-3-Clause", "MIT AND BSD-3-Clause"],
  ["Unicode-3.0", "Unicode-3.0"],
  ["(MIT OR Apache-2.0) AND Unicode-3.0", "MIT AND Unicode-3.0"],
  ["BSL-1.0", "BSL-1.0"],
  ["Apache-2.0 OR BSL-1.0", "BSL-1.0"],
  ["CC0-1.0", "CC0-1.0"],
  ["CC0-1.0 OR MIT-0 OR Apache-2.0", "CC0-1.0"],
  ["ISC", "ISC"],
  ["MPL-2.0", "MPL-2.0"],
  ["Zlib", "Zlib"],
]);

export function releasePackages(metadata: Metadata, lock: string) {
  const packages = new Map(metadata.packages.map((pkg) => [pkg.id, pkg]));
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
  const checksums = new Map<string, string>();
  // Cargo metadata omits registry checksums. Match only Cargo's generated lockfile blocks.
  for (const block of lock.split("[[package]]").slice(1)) {
    const name = /^name = "([^"]+)"$/mu.exec(block)?.[1];
    const version = /^version = "([^"]+)"$/mu.exec(block)?.[1];
    const source = /^source = "([^"]+)"$/mu.exec(block)?.[1];
    const checksum = /^checksum = "([a-f0-9]{64})"$/mu.exec(block)?.[1];
    if (source === registry && name && version && checksum) {
      checksums.set(name + "@" + version, checksum);
    }
  }

  // The target-filtered resolver can retain more feature dependencies than the final link.
  const included = new Set([metadata.resolve.root]);
  for (const id of included) {
    const node = nodes.get(id);
    if (!node) throw new Error("Missing Cargo resolver node " + id);
    for (const { pkg, dep_kinds } of node.deps) {
      if (dep_kinds.some(({ kind }) => kind !== "dev")) included.add(pkg);
    }
  }
  included.delete(metadata.resolve.root);
  const crates = Array.from(included, (id) => {
    const pkg = packages.get(id);
    if (!pkg || pkg.source !== registry) throw new Error("Unreviewed Cargo source " + id);
    const checksum = checksums.get(pkg.name + "@" + pkg.version);
    if (!checksum) throw new Error("Missing Cargo.lock checksum for " + id);
    const selected = pkg.license && choices.get(pkg.license);
    if (!selected || pkg.license_file) throw new Error("Unreviewed Cargo license for " + id);
    const { name, version, authors, license, repository } = pkg;
    return {
      id,
      name,
      version,
      authors,
      license,
      repository,
      checksum,
      selected,
      directory: dirname(pkg.manifest_path),
    };
  });
  return crates.toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function cargoPackages() {
  const metadata = JSON.parse(
    execFileSync(
      "cargo",
      [
        "metadata",
        "--format-version",
        "1",
        "--locked",
        "--manifest-path",
        "src-tauri/Cargo.toml",
        "--filter-platform",
        target,
        "--features",
        "tauri/custom-protocol",
      ],
      { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
    ),
  ) as Metadata;
  const crates = releasePackages(
    metadata,
    readFileSync(join(root, "src-tauri/Cargo.lock"), "utf8"),
  );
  const tauri = crates.find((pkg) => pkg.name === "tauri");
  if (
    !tauri ||
    !metadata.resolve.nodes
      .find((node) => node.id === tauri.id)
      ?.features.includes("custom-protocol")
  ) {
    throw new Error("Missing Tauri release protocol");
  }
  return crates;
}

type Crate = ReturnType<typeof cargoPackages>[number];

// These workspace crates omit the repository license from the published archive.
const inherited = new Map<string, [string, string]>([
  ["alloc-stdlib", ["alloc-stdlib.txt", "LICENSE"]],
  ["asn1-rs-impl", ["asn1-rs-impl.txt", "LICENSE-MIT"]],
  ["tauri-plugin", ["tauri-plugin.txt", "LICENSE-MIT"]],
  ["tauri-plugin-zustand", ["tauri-store.txt", "LICENSE"]],
  ["tauri-store", ["tauri-store.txt", "LICENSE"]],
  ["tauri-store-macros", ["tauri-store.txt", "LICENSE"]],
  ["tauri-store-utils", ["tauri-store.txt", "LICENSE"]],
  ["webview2-com", ["webview2.txt", "LICENSE"]],
  ["webview2-com-macros", ["webview2.txt", "LICENSE"]],
  ["webview2-com-sys", ["webview2.txt", "LICENSE"]],
]);

function noticeText(path: string) {
  const text = new TextDecoder("utf-8", { fatal: true })
    .decode(readFileSync(path))
    .replace(/[ \t]*\r?\n/gu, "\n")
    .trim();
  if (!text || text.includes("\0")) throw new Error("Invalid Cargo notice " + path);
  return text;
}

function sha256(value: string | Buffer) {
  return createHash("sha256").update(value).digest("hex");
}

function evidence(file: string) {
  return noticeText(join(root, "licenses/cargo", file));
}

// These crates give additional ISC attributions in individual source files.
function iscOwners(directory: string, files: string[]) {
  const owners = new Set<string>();
  for (const path of files) {
    if (!/\.(?:rs|c|h|s|pl|asm|inc|cc|cpp)$/iu.test(path)) continue;
    const header = readFileSync(join(directory, path), "utf8").slice(0, 4096);
    const permission = header.indexOf("Permission to use, copy, modify, and/or distribute");
    if (permission < 0) continue;
    for (const line of header.slice(0, permission).split("\n")) {
      const holder = line.replace(/^[\s;/*#]+/u, "").trim();
      if (/^(?:Portions )?Copyright /u.test(holder)) owners.add(holder);
    }
  }
  if (!owners.size) throw new Error("Missing ISC attributions in " + directory);
  return [...owners].toSorted().join("\n");
}

export function crateNotices(crate: Crate) {
  const { directory, name } = crate;
  const files = readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((file) => file.isFile())
    .map((file) => relative(directory, join(file.parentPath, file.name)).split(sep).join("/"))
    .toSorted();
  const sources = new Map<string, string>();
  for (const path of files) {
    if (
      !/(?:^|\/)(?:unlicen[cs]e|licen[cs]e|copying|copyright|notices?|authors|credits|patents|third[-_]party)(?:[._-]|$)/iu.test(
        path,
      )
    )
      continue;
    // Only omit standalone alternatives at the crate root. Keep nested vendored terms.
    const option = /^license[-_](apache|zlib|0bsd|isc)/iu.exec(path)?.[1];
    if (option && !crate.selected.toLowerCase().includes(option.toLowerCase())) continue;
    sources.set(path, noticeText(join(directory, path)));
  }
  if (name === "ring" || name === "rustls-webpki" || name === "untrusted") {
    sources.set("ISC source file attributions", iscOwners(directory, files));
  }
  const upstream = inherited.get(name);
  if (upstream) {
    const [file, path] = upstream;
    const { git } = JSON.parse(readFileSync(join(directory, ".cargo_vcs_info.json"), "utf8")) as {
      git: { sha1: string };
    };
    const repo = crate.repository?.replace(/\.git$/u, "");
    if (!repo || !/^[a-f0-9]{40}$/u.test(git.sha1))
      throw new Error("Missing license origin for " + name);
    sources.set(repo + "/blob/" + git.sha1 + "/" + path, evidence(file));
  }
  if (name === "selectors") {
    sources.set("https://www.mozilla.org/MPL/2.0/", evidence("MPL-2.0.txt"));
  }
  if (name === "webview2-com-sys") {
    const loader = readFileSync(join(directory, "x64/WebView2LoaderStatic.lib"));
    if (sha256(loader) !== "89c6b872783b8f6c3cedbff618adb42082d455c615453ae10cfc753f1e8f25d8") {
      throw new Error("Review the bundled WebView2 SDK loader and notices");
    }
    const sdk = "Microsoft.Web.WebView2 1.0.3800.47 (BSD-3-Clause)";
    sources.set(sdk + " LICENSE.txt", evidence("webview2-sdk-license.txt"));
    sources.set(sdk + " NOTICE.txt", evidence("webview2-sdk-notice.txt"));
  }
  if (sources.size === 0) throw new Error("Missing Cargo license for " + name);
  return sources;
}

// Independent of the generated file, so --write cannot silently approve new terms.
const reviewed = "61d7f3e8a04111e8bbd904b4081e24d27b0ee5e8c058c9e2ef200eb6bc71d886";

export function cargoInventory(crates: Crate[]) {
  const entries: string[] = [];
  const documents = new Map<string, string[]>();
  const terms = new Set<string>();
  for (const crate of crates) {
    const { name, version, authors, selected, license } = crate;
    const label = name + " " + version;
    const sources = crateNotices(crate);
    const fingerprints = [];
    for (const [path, text] of sources) {
      const refs = documents.get(text) ?? [];
      refs.push(label + "  " + path);
      documents.set(text, refs);
      fingerprints.push([path, sha256(text)]);
    }
    // An MPL secondary-license restriction can appear in a source header alone.
    const sourceReview = selected === "MPL-2.0" ? crate.checksum : null;
    terms.add(JSON.stringify([name, license, selected, authors, fingerprints, sourceReview]));
    entries.push(label + "  " + selected);
    if (authors.length) entries.push("  Authors: " + authors.join(", "));
    entries.push(
      "  https://static.crates.io/crates/" + name + "/" + name + "-" + version + ".crate",
    );
  }
  const digest = sha256([...terms].toSorted().join("\n"));
  if (digest !== reviewed) {
    throw new Error(
      "Review the changed Cargo licenses and attributions before updating the reviewed digest in cargo.ts: " +
        digest,
    );
  }
  const sections = [
    "Leafdown Rust dependencies for Windows x64 (MSVC)",
    "This inventory includes build tools and may include crates absent from the final executable.\n" +
      "Each entry lists the selected license and links to the original crate source.\n" +
      "The notices below include bundled components and may also mention alternative licenses.",
    "The source of each crate marked MPL-2.0 remains available under that license.\n" +
      "Where Leafdown combines this code with its GPL-3.0-or-later code in a larger work,\n" +
      "Leafdown also distributes the covered source under GPL-3.0-or-later as permitted\n" +
      "by section 3.3 of MPL 2.0. Recipients may redistribute those portions under either\n" +
      "license. This additional option excludes separate build tools and any code\n" +
      "incompatible with secondary licenses under section 1.5 of MPL 2.0.",
    "Packages and source archives",
    entries.join("\n"),
    "License texts and notices",
  ];
  for (const [text, refs] of documents) {
    sections.push("=".repeat(72) + "\n" + refs.join("\n") + "\n\n" + text);
  }
  return sections.join("\n\n") + "\n";
}

if (import.meta.main) {
  const text = cargoInventory(cargoPackages());
  if (process.argv.includes("--write")) {
    writeFileSync(output, text);
  } else if (readFileSync(output, "utf8") !== text) {
    throw new Error(
      "Stale licenses/cargo.txt. Run pnpm exec tsx scripts/licenses/cargo.ts --write",
    );
  }
}
