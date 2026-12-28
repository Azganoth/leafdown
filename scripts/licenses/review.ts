import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export type Ecosystem = "npm" | "Cargo";

export function fingerprint(name: string, license: string, evidence: unknown) {
  const hash = createHash("sha256").update(JSON.stringify(evidence)).digest("hex");
  return [name, license, hash].join("\t");
}

export const reviewPath = (kind: Ecosystem) => "licenses/" + kind.toLowerCase() + ".tsv";

export function verifyReview(kind: Ecosystem, rows: string) {
  if (readFileSync(reviewPath(kind), "utf8") !== rows)
    throw new Error("Review " + kind + " licenses and attributions with pnpm licenses:report.");
}
