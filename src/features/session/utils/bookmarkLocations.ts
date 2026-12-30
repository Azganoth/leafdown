import { getPathParts } from "@/lib/path";

interface Destination {
  name: string;
  path: string;
  isFile?: boolean;
}

const prefixLocation = (parent: string, location: string) =>
  parent.endsWith("/") ? parent + location : [parent, location].join(" / ");

// Start with two components, then expand only the paths that still look alike.
export const bookmarkLocations = (entries: readonly Destination[]) => {
  const rows = entries.map(({ name, path, isFile }) => {
    const target = getPathParts(path);
    const leaf =
      isFile && target.name === name && target.parent ? getPathParts(target.parent) : target;
    const parent = getPathParts(leaf.parent);
    return {
      name,
      location: parent.name ? prefixLocation(parent.name, leaf.name) : leaf.name,
      remaining: parent.parent,
    };
  });

  let expanded;
  do {
    expanded = false;
    const keys = rows.map(({ name, location }) => [name, location].join("\0").toLocaleLowerCase());
    const counts = new Map<string, number>();
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
    rows.forEach((row, index) => {
      if (!row.remaining || counts.get(keys[index]) === 1) return;
      const { name, parent } = getPathParts(row.remaining);
      row.location = prefixLocation(name, row.location);
      row.remaining = parent;
      expanded = true;
    });
  } while (expanded);

  return rows.map((row) => row.location);
};
