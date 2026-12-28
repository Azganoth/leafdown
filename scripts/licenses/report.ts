import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

import { cargoInventory, cargoPackages } from "./cargo.js";
import { npmNotices, npmPackages } from "./npm.js";
import { type Ecosystem, reviewPath, verifyReview } from "./review.js";

function index(rows: string) {
  const packages = new Map<string, string[]>();
  for (const line of rows.split("\n")) {
    if (!line) continue;
    const [name, license, hash] = line.split("\t");
    if (!name || !license || !/^[a-f0-9]{64}$/u.test(hash))
      throw new Error("Invalid license review row");
    const entries = packages.get(name) ?? [];
    entries.push(license + "\t" + hash);
    packages.set(name, entries);
  }
  return packages;
}

const labels = (entries: string[]) =>
  [...new Set(entries.map((entry) => entry.split("\t")[0]))].join(", ");
const code = (text: string) => "`" + text.replace(/[`\r\n|]/gu, " ") + "`";

export function changes(before: string | undefined, after: string) {
  const current = index(after);
  if (before === undefined)
    return [
      "Initial review for " + current.size + " package names. No previous fingerprints available.",
    ];
  const previous = index(before);
  const lines = [];
  for (const name of [...new Set([...previous.keys(), ...current.keys()])].toSorted()) {
    const old = previous.get(name);
    const next = current.get(name);
    if (!old && next) lines.push("Added " + code(name) + " under " + code(labels(next)));
    else if (old && !next) lines.push("Removed " + code(name) + " (" + code(labels(old)) + ")");
    else if (old && next && old.join("\n") !== next.join("\n")) {
      lines.push(
        labels(old) !== labels(next)
          ? "License changed for " +
              code(name) +
              " from " +
              code(labels(old)) +
              " to " +
              code(labels(next))
          : "Notices, attribution or reviewed source changed for " +
              code(name) +
              " (" +
              code(labels(next)) +
              ")",
      );
    }
  }
  return lines;
}

function baseline(kind: Ecosystem) {
  const base = process.env.LICENSE_BASE;
  const path = reviewPath(kind);
  if (!base || /^0+$/u.test(base)) return readFileSync(path, "utf8");
  if (!/^[0-9a-f]{40}$/u.test(base)) throw new Error("Invalid license comparison commit");
  if (
    !execFileSync("git", ["ls-tree", "--name-only", base, "--", path], { encoding: "utf8" }).trim()
  )
    return undefined;
  return execFileSync("git", ["show", base + ":" + path], { encoding: "utf8" });
}

if (import.meta.main) {
  const summary = ["## Dependency license changes"];
  const directory = "target/license-review";
  mkdirSync(directory, { recursive: true });
  for (const kind of ["npm", "Cargo"] as const) {
    summary.push("### " + kind);
    try {
      let candidate = "";
      const collect = (_kind: Ecosystem, rows: string) => {
        candidate = rows;
      };
      const text =
        kind === "npm"
          ? npmNotices(npmPackages(), collect)
          : cargoInventory(cargoPackages(), collect);
      writeFileSync(directory + "/" + basename(reviewPath(kind)), candidate);
      writeFileSync(directory + "/" + kind.toLowerCase() + ".txt", text);
      const lines = changes(baseline(kind), candidate);
      summary.push(
        ...(lines.length
          ? lines.map((line) => "- " + line)
          : ["No license or attribution changes."]),
      );
      verifyReview(kind, candidate);
    } catch (error) {
      process.exitCode = 1;
      summary.push("**Review required** " + code(String(error).slice(0, 500)));
    }
  }
  const markdown = summary.join("\n") + "\n";
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
}
