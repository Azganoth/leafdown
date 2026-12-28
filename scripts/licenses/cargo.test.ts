import assert from "node:assert/strict";
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { cargoInventory, cargoPackages, crateNotices, releasePackages } from "./cargo.js";

const source = "registry+https://github.com/rust-lang/crates.io-index";
const checksum = "ab".repeat(32);
const lock = ["app-lib", "builder", "transitive"]
  .map(
    (name) =>
      `[[package]]
name = "${name}"
version = "1.0.0"
source = "${source}"
checksum = "${checksum}"
`,
  )
  .join("\n");

function fixture(): Parameters<typeof releasePackages>[0] {
  return {
    packages: ["app-lib", "builder", "transitive"].map((name) => ({
      id: name,
      name,
      version: "1.0.0",
      source,
      authors: [],
      license: "MIT OR Apache-2.0",
      license_file: null,
      repository: null,
      manifest_path: name + "/Cargo.toml",
    })),
    resolve: {
      root: "leafdown",
      nodes: [
        {
          id: "leafdown",
          features: [],
          deps: [
            { pkg: "dev-only", dep_kinds: [{ kind: "dev" }] },
            { pkg: "builder", dep_kinds: [{ kind: "build" }] },
            { pkg: "app-lib", dep_kinds: [{ kind: "dev" }, { kind: null }] },
          ],
        },
        { id: "builder", features: [], deps: [{ pkg: "transitive", dep_kinds: [{ kind: null }] }] },
        { id: "app-lib", features: [], deps: [{ pkg: "transitive", dep_kinds: [{ kind: null }] }] },
        { id: "transitive", features: [], deps: [] },
      ],
    },
  };
}

void test("includes build and ordinary dependencies once while excluding dev-only edges", () => {
  const crates = releasePackages(fixture(), lock);
  assert.deepEqual(
    crates.map((crate) => crate.name),
    ["app-lib", "builder", "transitive"],
  );
  assert.ok(crates.every((crate) => crate.checksum === checksum && crate.selected === "MIT"));
});

void test("rejects unreviewed sources, declarations and missing lockfile checksums", () => {
  const graph = fixture();
  assert.throws(() => releasePackages(graph, lock.replace(checksum, "bad")), /checksum/u);
  graph.packages[0].source = null;
  assert.throws(() => releasePackages(graph, lock), /source/u);
  graph.packages[0].source = source;
  graph.packages[0].license = "MIT AND LicenseRef-Unknown";
  assert.throws(() => releasePackages(graph, lock), /license/u);
});

void test("requires license evidence and includes nested notices and third-party terms", () => {
  using folder = mkdtempDisposableSync(join(tmpdir(), "leafdown-cargo-"));
  const crate = { ...releasePackages(fixture(), lock)[0], directory: folder.path };
  assert.throws(() => crateNotices(crate), /Missing Cargo license/u);
  writeFileSync(join(folder.path, "LICENSE-MIT"), "   ");
  assert.throws(() => crateNotices(crate), /Invalid Cargo notice/u);
  writeFileSync(join(folder.path, "LICENSE-MIT"), "Copyright owner\r\nTerms\r\n");
  writeFileSync(join(folder.path, "LICENSE-APACHE"), "Alternative");
  mkdirSync(join(folder.path, "vendor"));
  writeFileSync(join(folder.path, "vendor", "LICENSE-APACHE"), "Vendored license");
  writeFileSync(join(folder.path, "vendor", "NOTICE.txt"), "Vendored attribution");
  assert.deepEqual(
    [...crateNotices(crate)],
    [
      ["LICENSE-MIT", "Copyright owner\nTerms"],
      ["vendor/LICENSE-APACHE", "Vendored license"],
      ["vendor/NOTICE.txt", "Vendored attribution"],
    ],
  );
});

void test("the Windows inventory covers native code, inherited terms and attribution changes", () => {
  const packages = cargoPackages();
  assert.ok(packages.every((pkg) => /^[0-9a-f]{64}$/u.test(pkg.checksum)));
  assert.ok(!packages.some(({ name }) => name.startsWith("tauri-plugin-wdio")));
  assert.ok(packages.some(({ name }) => name === "tauri-build"));
  const inventory = cargoInventory(packages);
  assert.equal(
    inventory,
    readFileSync(new URL("../../licenses/cargo.txt", import.meta.url), "utf8"),
  );
  assert.match(inventory, /aws-lc-sys \S+  aws-lc\/third_party\/fiat\/LICENSE/u);
  assert.match(inventory, /ring \S+  LICENSE-BoringSSL/u);
  assert.match(inventory, /ring \S+  src\/polyfill\/once_cell\/LICENSE-MIT/u);
  assert.match(inventory, /Copyright 2016 Simon Sapin\./u);
  assert.match(inventory, /section 3\.3 of MPL 2\.0/u);
  assert.match(
    inventory,
    /webview2-com-sys \S+  Microsoft\.Web\.WebView2 \S+ \(BSD-3-Clause\) NOTICE.txt/u,
  );
  assert.match(
    inventory,
    /tauri-store \S+  https:\/\/github\.com\/ferreira-tb\/tauri-store\/blob\/[0-9a-f]{40}\/LICENSE/u,
  );
  const altered = packages.map((pkg) =>
    pkg.name === "tauri" ? { ...pkg, authors: ["Changed attribution"] } : pkg,
  );
  assert.throws(() => cargoInventory(altered), /Review the changed Cargo licenses/u);
  const changedSource = packages.map((pkg) =>
    pkg.name === "option-ext" ? { ...pkg, checksum } : pkg,
  );
  assert.throws(() => cargoInventory(changedSource), /Review the changed Cargo licenses/u);
});
