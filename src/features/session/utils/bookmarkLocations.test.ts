import { describe, expect, it } from "vitest";

import { bookmarkLocations } from "./bookmarkLocations";

describe("bookmark locations", () => {
  it("keeps the distinguishing parent when two destinations share a long suffix", () => {
    expect(
      bookmarkLocations([
        { name: "Notes", path: "C:/Archive/North/Team/Notes" },
        { name: "Notes", path: "C:/Archive/South/Team/Notes" },
        { name: "Guide", path: "C:/Archive/North/Guide" },
      ]),
    ).toEqual(["North / Team / Notes", "South / Team / Notes", "North / Guide"]);
  });
  it("retains roots and the file name when a shortcut has a custom label", () => {
    expect(
      bookmarkLocations([
        { name: "Draft.md", path: "C:\\Notes\\Draft.md", isFile: true },
        { name: "Tomorrow", path: "/home/notes/Plan.md", isFile: true },
        { name: "Root", path: "/" },
        { name: "Drive", path: "D:/" },
      ]),
    ).toEqual(["C:/Notes", "notes / Plan.md", "/", "D:/"]);
  });
});
