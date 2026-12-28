import { readFileSync } from "node:fs";

export const CURRENT_VERSION = (
  JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

export const CURRENT_RELEASE_HIGHLIGHT =
  "Right-click a folder search result, recent item or bookmark to see its available actions.";
