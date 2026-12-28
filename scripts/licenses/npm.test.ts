import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { highlightingSources } from "./highlightSources.js";
import { checkBundledModules, checkNpm, npmNotices } from "./npm.js";

const packages = checkNpm();

void test("direct stylesheet imports and the separately bundled Mermaid renderer have notices", () => {
  const styles = readFileSync("src/app.css", "utf8").matchAll(
    /@import\s+"((?:@[^/]+\/)?[^"/]+)[^"]*"/gu,
  );
  for (const name of ["mermaid", ...Array.from(styles, (match) => match[1])]) {
    assert.ok(
      packages.some((pkg) => pkg.name === name),
      name,
    );
  }
  const text = readFileSync("licenses/npm.txt", "utf8");
  for (const part of [
    "@lit-labs/ssr-dom-shim@",
    "Copyright 2010 - 2014 Sami Samhuri",
    "Tom Golden",
    "KaTeX_AMS",
    "Jean-loup Gailly",
    "blocksuite-notices.txt",
    "The Tauri Programme",
    "tm-grammars",
  ]) {
    assert.ok(text.includes(part), part);
  }
});

void test("only reviewed highlighting modules are distributed with matching source", () => {
  const langs = packages.find((pkg) => pkg.name === "@shikijs/langs" && pkg.version === "3.23.0")!;
  const files = highlightingSources(langs)!;
  assert.ok(files.includes("dist/latex.mjs"));
  for (const id of ["dax", "glsl", "tcl"]) assert.ok(!files.includes("dist/" + id + ".mjs"));
  assert.throws(
    () => checkBundledModules(packages, ["node_modules/@shikijs/themes/dist/aurora-x.mjs"]),
    /Unreviewed highlighting module/u,
  );
});

void test("only desktop E2E may bundle the WebdriverIO bridge", () => {
  const bridge = ["node_modules/@wdio/tauri-plugin/dist-js/index.js"];
  checkBundledModules(packages, bridge, undefined, "desktop-e2e");
  for (const mode of ["production", "browser"])
    assert.throws(
      () => checkBundledModules(packages, bridge, undefined, mode),
      /missing from npm notices/u,
    );
  assert.throws(
    () =>
      checkBundledModules(
        packages,
        ["node_modules/vite/dist/node/index.js"],
        undefined,
        "desktop-e2e",
      ),
    /missing from npm notices/u,
  );
});

void test("a dev-only package entering the production output must be reviewed", () => {
  checkBundledModules(packages, [
    "src/main.tsx",
    "node_modules/react/index.js",
    "node_modules/@tauri-apps/api/core.js?foo",
  ]);
  assert.throws(
    () => checkBundledModules(packages, ["node_modules/vite/dist/node/index.js"]),
    /missing from npm notices/u,
  );
});

void test("missing license texts, unknown terms and changed attributions block regeneration", () => {
  const pkg = { ...packages[0], name: "example", license: "MIT", directory: "scripts" };
  assert.throws(() => npmNotices([pkg]), /No license text/u);
  assert.throws(() => npmNotices([{ ...pkg, license: "UNLICENSED" }]), /Unreviewed/u);
  assert.throws(
    () => npmNotices([{ ...pkg, directory: "node_modules/react" }]),
    /Review npm licenses/u,
  );
});
