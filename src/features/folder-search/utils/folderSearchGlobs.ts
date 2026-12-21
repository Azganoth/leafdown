import { escape, Minimatch } from "minimatch";

import { getRelativePath, isSameOrParentPath } from "@/lib/path";
import { isWindowsPlatform } from "@/lib/platform";

export interface FolderSearchGlobs {
  include: string;
  exclude: string;
}

export const getFolderSearchIncludeGlob = (folderPath: string, directoryPath: string) => {
  if (!isSameOrParentPath(folderPath, directoryPath)) {
    return null;
  }

  const relative = getRelativePath(folderPath, directoryPath);

  return relative === null
    ? null
    : relative === "."
      ? ""
      : `${escape(relative, { magicalBraces: true })}/**`;
};

export const filterFolderSearchPaths = (
  folderPath: string,
  paths: readonly string[],
  { include, exclude }: FolderSearchGlobs,
) => {
  const included = include.trim();
  const excluded = exclude.trim();

  if (!included && !excluded) {
    return paths;
  }

  const options = {
    dot: true,
    nocase: isWindowsPlatform(),
    nocomment: true,
    nonegate: true,
  };

  try {
    const includeMatcher = included ? new Minimatch(included, options) : null;
    const excludeMatcher = excluded ? new Minimatch(excluded, options) : null;

    return paths.filter((path) => {
      const relative = getRelativePath(folderPath, path);

      return (
        relative !== null &&
        (includeMatcher === null || includeMatcher.match(relative)) &&
        (excludeMatcher === null || !excludeMatcher.match(relative))
      );
    });
  } catch {
    // A pattern the matcher refuses must not make a replacement broader than requested.
    return [];
  }
};
