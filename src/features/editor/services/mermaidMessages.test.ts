import { expect, it } from "vitest";

import { mermaidRenderError, MermaidSourceError } from "./mermaidMessages";

it.each([
  [undefined, undefined],
  [-1, 1],
  [1.5, 1],
  [0, -1],
  [1, Number.NaN],
  [4, 1],
  [5, 0],
])("ignores invalid renderer coordinates at offset %s with length %s", (offset, length) => {
  const error = mermaidRenderError("abcd", "Invalid diagram", offset, length);
  expect(error.message).toBe("Invalid diagram");
  expect(error).not.toBeInstanceOf(MermaidSourceError);
});
