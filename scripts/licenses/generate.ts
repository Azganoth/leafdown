import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { cargoInventory, cargoPackages } from "./cargo.js";
import { npmNotices, npmPackages } from "./npm.js";

function publish(path: string, text: string, verify: boolean) {
  if (existsSync(path) && readFileSync(path, "utf8") === text) return;
  if (verify) throw new Error("Missing or stale notices: " + path);
  writeFileSync(path, text);
}

export function generateNotices(desktop: boolean, verify = false) {
  const packages = npmPackages();
  publish("licenses/npm.txt", npmNotices(packages), verify);
  if (desktop) publish("licenses/cargo.txt", cargoInventory(cargoPackages()), verify);
  return packages;
}

if (import.meta.main) generateNotices(true, process.argv.includes("--verify"));
