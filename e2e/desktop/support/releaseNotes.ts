import { readFileSync } from "node:fs";

export const CURRENT_VERSION = (
  JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

export const CURRENT_RELEASE_HIGHLIGHT =
  "Draw on a shared canvas and show different parts of it as frames in your Markdown.";
