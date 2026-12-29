import { describe, expect, it } from "vitest";

import { createArticleTree } from "@/test/factories/folderContext";

import {
  buildArticleNavigatorRows,
  filterArticleTreeByArticleName,
  filterArticleTreeToArticles,
  getArticleAncestorDirectoryPaths,
  getArticleDirectoryPaths,
  getArticleFileCount,
  getArticlePaths,
  getArticleTreeEntryPaths,
} from "./articleNavigatorRows";

const articleTree = createArticleTree({
  children: [
    {
      kind: "directory",
      name: "docs",
      path: "C:/Notes/docs",
      children: [{ kind: "file", name: "guide.md", path: "C:/Notes/docs/guide.md" }],
    },
    {
      kind: "directory",
      name: "drafts",
      path: "C:/Notes/drafts",
      children: [
        {
          kind: "directory",
          name: "archive",
          path: "C:/Notes/drafts/archive",
          children: [{ kind: "file", name: "old.md", path: "C:/Notes/drafts/archive/old.md" }],
        },
      ],
    },
    { kind: "file", name: "readme.md", path: "C:/Notes/readme.md" },
  ],
});

describe("article navigator rows", () => {
  it("builds visible rows from expanded article directories", () => {
    expect(
      buildArticleNavigatorRows({
        activeArticlePath: "c:\\notes\\docs\\guide.md",
        expandedDirectoryPaths: ["c:\\notes\\docs\\"],
        tree: articleTree,
        unsavedArticlePaths: ["c:\\notes\\readme.md"],
      }),
    ).toEqual([
      {
        kind: "directory",
        depth: 0,
        hasChildren: true,
        isExpanded: true,
        name: "docs",
        parentIndex: null,
        path: "C:/Notes/docs",
        posInSet: 1,
        setSize: 3,
      },
      {
        kind: "file",
        depth: 1,
        isActive: true,
        isDirty: false,
        name: "guide.md",
        parentIndex: 0,
        path: "C:/Notes/docs/guide.md",
        posInSet: 1,
        setSize: 1,
      },
      {
        kind: "directory",
        depth: 0,
        hasChildren: true,
        isExpanded: false,
        name: "drafts",
        parentIndex: null,
        path: "C:/Notes/drafts",
        posInSet: 2,
        setSize: 3,
      },
      {
        kind: "file",
        depth: 0,
        isActive: false,
        isDirty: true,
        name: "readme.md",
        parentIndex: null,
        path: "C:/Notes/readme.md",
        posInSet: 3,
        setSize: 3,
      },
    ]);
  });

  it("scopes position and size to siblings under the same parent", () => {
    expect(
      buildArticleNavigatorRows({
        activeArticlePath: null,
        expandedDirectoryPaths: ["C:/Notes/docs", "C:/Notes/drafts", "C:/Notes/drafts/archive"],
        tree: articleTree,
      }).map(({ depth, name, parentIndex, posInSet, setSize }) => ({
        depth,
        name,
        parentIndex,
        posInSet,
        setSize,
      })),
    ).toEqual([
      { depth: 0, name: "docs", parentIndex: null, posInSet: 1, setSize: 3 },
      { depth: 1, name: "guide.md", parentIndex: 0, posInSet: 1, setSize: 1 },
      { depth: 0, name: "drafts", parentIndex: null, posInSet: 2, setSize: 3 },
      { depth: 1, name: "archive", parentIndex: 2, posInSet: 1, setSize: 1 },
      { depth: 2, name: "old.md", parentIndex: 3, posInSet: 1, setSize: 1 },
      { depth: 0, name: "readme.md", parentIndex: null, posInSet: 3, setSize: 3 },
    ]);
  });

  it("keeps sibling size independent of how many descendants are expanded", () => {
    const collapsedRows = buildArticleNavigatorRows({
      activeArticlePath: null,
      expandedDirectoryPaths: [],
      tree: articleTree,
    });
    const expandedRows = buildArticleNavigatorRows({
      activeArticlePath: null,
      expandedDirectoryPaths: ["C:/Notes/docs"],
      tree: articleTree,
    });

    expect(collapsedRows.map(({ posInSet, setSize }) => [posInSet, setSize])).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
    expect(
      expandedRows
        .filter(({ depth }) => depth === 0)
        .map(({ posInSet, setSize }) => [posInSet, setSize]),
    ).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it("collects directory paths in tree order", () => {
    expect(getArticleDirectoryPaths(articleTree)).toEqual([
      "C:/Notes/docs",
      "C:/Notes/drafts",
      "C:/Notes/drafts/archive",
    ]);
  });

  it("finds article ancestor directory paths", () => {
    expect(
      getArticleAncestorDirectoryPaths(articleTree, "c:\\notes\\drafts\\archive\\old.md"),
    ).toEqual(["C:/Notes/drafts", "C:/Notes/drafts/archive"]);
    expect(getArticleAncestorDirectoryPaths(articleTree, "C:/Notes/missing.md")).toBeNull();
  });

  describe("with unsupported files", () => {
    const mixedTree = createArticleTree({
      children: [
        {
          kind: "directory",
          name: "assets",
          path: "C:/Notes/assets",
          children: [
            { kind: "unsupportedFile", name: "cover.png", path: "C:/Notes/assets/cover.png" },
          ],
        },
        { kind: "directory", name: "empty", path: "C:/Notes/empty", children: [] },
        { kind: "file", name: "guide.md", path: "C:/Notes/guide.md" },
        { kind: "unsupportedFile", name: "guide.pdf", path: "C:/Notes/guide.pdf" },
      ],
    });

    it("builds unsupported file rows and tells unsupported-only directories from empty ones", () => {
      const rows = buildArticleNavigatorRows({
        activeArticlePath: "C:/Notes/guide.pdf",
        expandedDirectoryPaths: ["C:/Notes/assets"],
        tree: mixedTree,
      });

      expect(rows.map(({ kind, name }) => [kind, name])).toEqual([
        ["directory", "assets"],
        ["unsupportedFile", "cover.png"],
        ["directory", "empty"],
        ["file", "guide.md"],
        ["unsupportedFile", "guide.pdf"],
      ]);
      expect(rows[0]).toMatchObject({ hasChildren: true });
      expect(rows[2]).toMatchObject({ hasChildren: false });
      expect(rows[4]).toEqual({
        kind: "unsupportedFile",
        depth: 0,
        name: "guide.pdf",
        parentIndex: null,
        path: "C:/Notes/guide.pdf",
        posInSet: 4,
        setSize: 4,
      });
    });

    it("counts, lists, and filters only articles", () => {
      expect(getArticleFileCount(mixedTree)).toBe(1);
      expect(getArticlePaths(mixedTree)).toEqual(["C:/Notes/guide.md"]);
      expect(filterArticleTreeByArticleName(mixedTree, /guide/iu).children).toEqual([
        { kind: "file", name: "guide.md", path: "C:/Notes/guide.md" },
      ]);
      expect(filterArticleTreeByArticleName(mixedTree, /cover/iu).children).toEqual([]);
    });

    it("collects every shown entry path in tree order", () => {
      expect(getArticleTreeEntryPaths(mixedTree)).toEqual([
        "C:/Notes/assets",
        "C:/Notes/assets/cover.png",
        "C:/Notes/empty",
        "C:/Notes/guide.md",
        "C:/Notes/guide.pdf",
      ]);
    });

    it("keeps articles, directories leading to them, and directories holding no file", () => {
      const tree = createArticleTree({
        children: [
          {
            kind: "directory",
            name: "assets",
            path: "C:/Notes/assets",
            children: [
              { kind: "directory", name: "raw", path: "C:/Notes/assets/raw", children: [] },
              { kind: "unsupportedFile", name: "cover.png", path: "C:/Notes/assets/cover.png" },
            ],
          },
          {
            kind: "directory",
            name: "docs",
            path: "C:/Notes/docs",
            children: [
              {
                kind: "directory",
                name: "media",
                path: "C:/Notes/docs/media",
                children: [
                  { kind: "unsupportedFile", name: "a.png", path: "C:/Notes/docs/media/a.png" },
                ],
              },
              {
                kind: "directory",
                name: "nested",
                path: "C:/Notes/docs/nested",
                children: [
                  { kind: "file", name: "deep.md", path: "C:/Notes/docs/nested/deep.md" },
                  { kind: "unsupportedFile", name: "b.txt", path: "C:/Notes/docs/nested/b.txt" },
                ],
              },
              { kind: "directory", name: "todo", path: "C:/Notes/docs/todo", children: [] },
            ],
          },
          {
            kind: "directory",
            name: "empty",
            path: "C:/Notes/empty",
            children: [
              { kind: "directory", name: "inner", path: "C:/Notes/empty/inner", children: [] },
            ],
          },
          { kind: "file", name: "guide.md", path: "C:/Notes/guide.md" },
          { kind: "unsupportedFile", name: "guide.pdf", path: "C:/Notes/guide.pdf" },
        ],
      });

      expect(getArticleTreeEntryPaths(filterArticleTreeToArticles(tree))).toEqual([
        "C:/Notes/docs",
        "C:/Notes/docs/nested",
        "C:/Notes/docs/nested/deep.md",
        "C:/Notes/docs/todo",
        "C:/Notes/empty",
        "C:/Notes/empty/inner",
        "C:/Notes/guide.md",
      ]);
    });

    it("lists nothing for a folder holding only unsupported files", () => {
      const tree = createArticleTree({
        children: [
          {
            kind: "directory",
            name: "assets",
            path: "C:/Notes/assets",
            children: [
              { kind: "unsupportedFile", name: "cover.png", path: "C:/Notes/assets/cover.png" },
            ],
          },
          { kind: "unsupportedFile", name: "guide.pdf", path: "C:/Notes/guide.pdf" },
        ],
      });

      expect(filterArticleTreeToArticles(tree).children).toEqual([]);
    });

    it("builds rows from the article listing without unsupported-only directories", () => {
      const rows = buildArticleNavigatorRows({
        activeArticlePath: null,
        expandedDirectoryPaths: ["C:/Notes/assets"],
        tree: filterArticleTreeToArticles(mixedTree),
      });

      expect(rows.map(({ kind, name }) => [kind, name])).toEqual([
        ["directory", "empty"],
        ["file", "guide.md"],
      ]);
      expect(rows[1]).toMatchObject({ posInSet: 2, setSize: 2 });
    });
  });
});
