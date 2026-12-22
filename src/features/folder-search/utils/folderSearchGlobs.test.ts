import { describe, expect, it } from "vitest";

import { filterFolderSearchPaths, getFolderSearchIncludeGlob } from "./folderSearchGlobs";

const ROOT = "/notes";
const paths = [
  "/notes/docs/readme.md",
  "/notes/docs/guide.markdown",
  "/notes/docs/archive/old.md",
  "/notes/reference/index.md",
  "/notes/docs [draft]{a,b}/overview.md",
  "/notes/docs drafta/unrelated.md",
  "/notes/docs [draft]{a,b}/nested/detail.md",
];

describe("folder search globs", () => {
  it("matches slash-separated relative paths and lets Exclude win", () => {
    expect(
      filterFolderSearchPaths(ROOT, paths, {
        include: "{docs,reference}/**/*.{md,markdown}",
        exclude: "**/archive/**",
      }),
    ).toEqual(paths.slice(0, 2).concat(paths[3]));
  });

  it("uses a directory name literally when opening from its context menu", () => {
    const include = getFolderSearchIncludeGlob(ROOT, "/notes/docs [draft]{a,b}");

    expect(include).not.toBeNull();
    expect(filterFolderSearchPaths(ROOT, paths, { include: include!, exclude: "" })).toEqual([
      paths[4],
      paths[6],
    ]);
    expect(getFolderSearchIncludeGlob(ROOT, "/notes-other/docs")).toBeNull();
  });

  it("treats an empty Include as all candidate articles", () => {
    expect(filterFolderSearchPaths(ROOT, paths, { include: " ", exclude: "reference/**" })).toEqual(
      paths.filter((path) => path !== "/notes/reference/index.md"),
    );
  });
});
