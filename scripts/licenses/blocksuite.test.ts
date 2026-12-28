import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse, parseAllDocuments } from "yaml";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const notice = read(join(root, "public/blocksuite-notices.txt"));
const workspace = parse(read(join(root, "pnpm-workspace.yaml"))) as {
  overrides: Record<string, string>;
  patchedDependencies: Record<string, string>;
};
const lock = parseAllDocuments(read(join(root, "pnpm-lock.yaml")))
  .find((document) => document.has("patchedDependencies"))
  ?.toJS() as {
  packages: Record<string, unknown>;
  patchedDependencies: Record<string, string>;
};
const fromRoot = createRequire(import.meta.url);
const fromAffine = createRequire(fromRoot.resolve("@blocksuite/affine"));
const requireNotice = (text: string) =>
  assert.ok(notice.includes(text), `Missing notice for ${text.split("\n")[0]}`);

void test("the sources and license terms match the reviewed BlockSuite, theme and icon releases", () => {
  const pkg = JSON.parse(read(join(root, "package.json"))) as {
    license: string;
    dependencies: Record<string, string>;
  };
  assert.equal(pkg.license, "GPL-3.0-or-later");
  assert.equal(pkg.dependencies["@blocksuite/affine"], "0.22.4");
  assert.equal(pkg.dependencies["@toeverything/theme"], "1.1.23");
  assert.equal(workspace.overrides["@blocksuite/icons"], "2.2.17");
  const packages = Object.keys(lock.packages).filter(
    (name) => name.startsWith("@blocksuite/") || name.startsWith("@toeverything/theme@"),
  );
  for (const name of packages) {
    if (name === "@blocksuite/icons@2.2.17" || name === "@toeverything/theme@1.1.23") continue;
    assert.match(name, /^@blocksuite\/(?!icons@)[\w-]+@0\.22\.4$/u);
  }
  for (const name of [
    "@blocksuite/affine@0.22.4",
    "@blocksuite/icons@2.2.17",
    "@toeverything/theme@1.1.23",
  ])
    assert.ok(packages.includes(name), name);
  requireNotice("https://github.com/toeverything/blocksuite/tree/v0.22.4");
  requireNotice(
    "https://github.com/toeverything/AFFiNE/blob/dc55518c5be20e2c46f9c840c74b7cf78cf693b4/LICENSE-MIT",
  );
  requireNotice("https://github.com/toeverything/design/tree/1.1.23/packages/theme");
  requireNotice("https://registry.npmjs.org/@blocksuite/icons/-/icons-2.2.17.tgz");
  requireNotice("https://github.com/Azganoth/leafdown/releases");
  requireNotice("Leafdown-<version>-source.tar.gz");
  requireNotice("Leafdown modified the BlockSuite files");
  requireNotice("2026-12-27");
  requireNotice("section 3.3 of MPL-2.0");
  requireNotice("in this combination under GPL-3.0-or-later");
});

void test("each BlockSuite patch has the matching upstream archive, local file and lock hash", () => {
  const expected = Object.entries(workspace.patchedDependencies)
    .filter(([key]) => key.startsWith("@blocksuite/"))
    .map(([key, path]) => {
      assert.ok(key in lock.packages, key);
      const [name, version] = key.slice("@blocksuite/".length).split("@");
      const file = `blocksuite-${name}.patch`;
      assert.equal(path, `patches/${file}`);
      assert.equal(sha256(read(join(root, path))), lock.patchedDependencies[key], path);
      requireNotice(
        `@blocksuite/${name}\nhttps://registry.npmjs.org/@blocksuite/${name}/-/${name}-${version}.tgz\nblocksuite-patches/${file}\n`,
      );
      return file;
    })
    .toSorted();
  assert.ok(expected.length);
  const files = readdirSync(join(root, "patches")).filter((name) =>
    /^blocksuite-.*\.patch$/u.test(name),
  );
  const listed = Array.from(notice.matchAll(/^blocksuite-patches\/(.+)$/gmu), (match) => match[1]);
  assert.deepEqual(files.toSorted(), expected);
  assert.deepEqual(listed.toSorted(), expected);
});

void test("the notice retains the published licenses and embedded component credits", () => {
  const fromBrush = createRequire(fromAffine.resolve("@blocksuite/affine-gfx-brush"));
  const icons = dirname(fromBrush.resolve("@blocksuite/icons/lit"));
  const iconsLicense = read(join(icons, "../LICENSE")).trim();
  requireNotice(iconsLicense);
  const terms = iconsLicense.slice(iconsLicense.indexOf("Permission is hereby granted"));
  requireNotice(
    "Copyright (c) 2022-present TOEVERYTHING PTE. LTD. and its affiliates.\n\n" + terms,
  );
  requireNotice("MIT License\n\n" + terms);

  const surface = dirname(fromAffine.resolve("@blocksuite/affine-block-surface"));
  const gfx = dirname(fromAffine.resolve("@blocksuite/global/gfx"));
  for (const path of [
    join(gfx, "perfect-freehand"),
    ...["path-data-parser", "points-on-curve", "points-on-path", "rough"].map((name) =>
      join(surface, "utils", name),
    ),
  ]) {
    const license = read(join(path, "LICENSE")).trim();
    assert.ok(license.endsWith(terms), path);
    requireNotice(`/${basename(path)}/LICENSE`);
    requireNotice(license.split("\n")[2] + "\n");
  }
  for (const credit of [
    "Copyright (c) 2020 Titus Wormer <tituswormer@gmail.com>",
    "Copyright (c) 2021 Tien Pham",
    "Created by Shu Ding. Released under the MIT License.",
    "Copyright (c) 2015-20 [these people](https://github.com/Rich-Harris/estree-walker/graphs/contributors)",
    "Copyright (c) 2021-present Floating UI contributors",
    "Copyright (c) 2020 Excalidraw",
    "Copyright JS Foundation and other contributors, https://js.foundation/",
  ])
    requireNotice(credit);
  const bsd = notice
    .slice(notice.indexOf("BSD 3-Clause License"), notice.indexOf("Fonts distributed with"))
    .trim();
  assert.equal(
    sha256(bsd),
    "42ee20ee68fdb1e1e5cbe9acc4935c523acd531e7a85b68b746e8b0396f47927",
    "Lit preact-signals LICENSE",
  );
});

void test("the theme and all bundled fonts retain their license texts and copyright notices", () => {
  const fonts = dirname(fromRoot.resolve("@toeverything/theme/fonts.css"));
  requireNotice(read(join(fonts, "../LICENSE")).trim());
  requireNotice("© 2010 - 2020 Adobe Systems Incorporated");
  const normalized = notice.replaceAll(/\s+/gu, " ");
  for (const family of readdirSync(fonts, { withFileTypes: true }).filter((entry) =>
    entry.isDirectory(),
  )) {
    const license = read(join(fonts, family.name, "OFL.txt"));
    const start = license.indexOf("SIL OPEN FONT LICENSE Version");
    assert.notEqual(start, -1, family.name);
    assert.ok(
      normalized.includes(license.slice(start).trim().replaceAll(/\s+/gu, " ")),
      family.name,
    );
    // Source Serif's copyright is in the font metadata instead of OFL.txt.
    requireNotice(
      family.name === "source-serif-4"
        ? "© 2014 - 2021 Adobe Systems Incorporated (http://www.adobe.com/), with Reserved Font Name ‘Source’."
        : license.split("\n")[0],
    );
  }
});
