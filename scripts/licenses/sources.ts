import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

import { cargoInventory, cargoPackages } from "./cargo.js";
import { highlightingSources } from "./highlightSources.js";
import { npmPackages, npmNotices } from "./npm.js";

const frontend = npmPackages();
const npm = frontend.map(({ name, version, integrity, directory }) => {
  const file = basename(name) + "-" + version + ".tgz";
  return {
    name,
    version,
    path: "npm/" + name + "/" + file,
    directory,
    selected: highlightingSources({ name, version, directory }),
    url: "https://registry.npmjs.org/" + name + "/-/" + file,
    sha512: Buffer.from(integrity.slice("sha512-".length), "base64").toString("hex"),
  };
});
const crates = cargoPackages();
const notices = { npm: npmNotices(frontend), cargo: cargoInventory(crates) };
const cargo = crates.map(({ name, version, checksum, directory }) => {
  const file = name + "-" + version + ".crate";
  const registry = dirname(directory);
  return {
    name,
    version,
    path: "cargo/" + file,
    url: "https://static.crates.io/crates/" + name + "/" + file,
    sha256: checksum,
    cache: resolve(registry, "../../cache", basename(registry), file),
  };
});

// The theme tarball omits the stylesheet sources and the input to the variable generator.
const theme = {
  name: "@toeverything/theme",
  version: "1.1.23",
  path: "design.tar.gz",
  url: "https://codeload.github.com/toeverything/design/tar.gz/2ce2dfa5d9c207e270d874275b3b3d2dd5cfaf91",
  sha256: "72fd8a09ce232ec0447651394ae8ce7feb5b12f111fd9d50169421152a0a9639",
};
if (!npm.some((pkg) => pkg.name === theme.name && pkg.version === theme.version))
  throw new Error("Review theme source archive");
const textmate = {
  name: "tm-grammars",
  version: "1.31.0",
  path: "textmate.tar.gz",
  url: "https://codeload.github.com/shikijs/textmate-grammars-themes/tar.gz/912c7ab42bf4dd4a0f827cf0f3c46e053ba757e9",
  sha256: "f169c29f6f9ce84e91571bb53963eb6649ea0fff80854b0b660b945bff2f6f4e",
};
interface Revision {
  repo: string;
  commit: string;
  packages: string[];
  sha256: string;
}

const revisions: Revision[] = JSON.parse(
  readFileSync("scripts/licenses/source-revisions.json", "utf8"),
);
const installed = new Set(npm.map((pkg) => pkg.name + "@" + pkg.version));
const editable = revisions.map(({ repo, commit, packages, sha256 }) => {
  for (const key of packages) {
    if (!installed.has(key)) throw new Error("Review changed source revision for " + key);
  }
  return {
    name: repo,
    version: commit,
    packages,
    sha256,
    path: commit + ".tar.gz",
    url: "https://codeload.github.com/" + repo + "/tar.gz/" + commit,
  };
});
process.stdout.write(
  JSON.stringify({ notices, packages: [...npm, ...cargo, theme, textmate, ...editable] }),
);
