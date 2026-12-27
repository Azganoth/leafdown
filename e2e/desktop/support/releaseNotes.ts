import { readFileSync } from "node:fs";

export const CURRENT_VERSION = (
  JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

export const CURRENT_RELEASE_HIGHLIGHT =
  "Share a folder from your Windows PC and approve your phone’s browser on the same private network.";
