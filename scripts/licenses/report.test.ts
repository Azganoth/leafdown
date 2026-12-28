import assert from "node:assert/strict";
import { test } from "node:test";

import { changes } from "./report.js";
import { fingerprint } from "./review.js";

const npm = fingerprint("@example/editor", "MIT", "credits");
const crate = fingerprint("renderer", "Apache-2.0 OR MIT => MIT", ["authors", "terms"]);

void test("reports an initial inventory separately from additions and removals", () => {
  assert.match(changes(undefined, npm)[0], /Initial review for 1/u);
  assert.deepEqual(changes(npm, npm), []);
  assert.deepEqual(changes(npm, crate), [
    "Removed `@example/editor` (`MIT`)",
    "Added `renderer` under `Apache-2.0 OR MIT => MIT`",
  ]);
});

void test("distinguishes terms from changes to notices, credits and reviewed source", () => {
  const updated = fingerprint("@example/editor", "MIT", "new credits");
  assert.match(changes(npm, updated)[0], /attribution/u);
  assert.match(changes(npm, npm + "\n" + updated)[0], /attribution/u);
  const selected = fingerprint("renderer", "Apache-2.0 OR MIT => Apache-2.0", ["authors", "terms"]);
  assert.match(changes(crate, selected)[0], /License changed for `renderer`/u);
  assert.throws(() => changes("invalid", npm), /Invalid license review row/u);
});
