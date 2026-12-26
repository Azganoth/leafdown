import { beforeEach, describe, expect, it, vi } from "vitest";

import { readLinkDestinations } from "@/features/editor";
import { useSettingsStore } from "@/features/preferences";
import { requestConfirmation, requestDecision } from "@/lib/confirmation";
import { getPathParts, isSamePath, PathMap } from "@/lib/path";
import { createSavedDocument, TEST_FILE_FINGERPRINT } from "@/test/factories/document";
import { createArticleTree, createFolderContext } from "@/test/factories/folderContext";
import { setDefaultSession, setDefaultSettings } from "@/test/utils/appStores";
import { countTauriApiCalls, getLastTauriApiArgs, mockTauriApi } from "@/test/utils/tauriApi";

import { useOtherWindowDocumentsStore } from "../stores/otherWindowDocuments";
import { useSessionStore } from "../stores/session";
import { copyFolderEntries, renameFolderEntry } from "./folderEntryWorkflows";

vi.mock("@/lib/confirmation", () => ({ requestDecision: vi.fn(), requestConfirmation: vi.fn() }));

const folder = "/Notes";
const source = "/Notes/source.md";
const old = "/Notes/Old.md";
const renamed = "/Notes/New name.md";
const content = '[Old](Old.md#fragment "Title")\r\n[[Old#Heading|Label]]\r\n';
const next = '[Old](<New name.md#fragment> "Title")\r\n[[New name#Heading|Label]]\r\n';
const resolvePath = (documentPath: string | null, target: string) =>
  decodeURIComponent(new URL(target, "file://" + documentPath).pathname);
const control = () => ({ signal: new AbortController().signal, onProgress: vi.fn() });

const setup = (
  text = content,
  handlers: Parameters<typeof mockTauriApi>[0] = {},
  extra: string[] = [],
) => {
  const documents = [source, old, ...extra];
  const context = createFolderContext({
    path: folder,
    tree: createArticleTree({
      path: folder,
      children: documents.map((path) => ({ kind: "file", path, name: getPathParts(path).name })),
    }),
  });
  const files = new PathMap<string>();
  for (const path of documents) files.set(path, isSamePath(path, source) ? text : "");
  setDefaultSession({ folderContext: context, documents: [] });
  mockTauriApi({
    readFolderSearchFiles: ({ files: requests }) =>
      requests.map(({ path }) => ({
        kind: "read",
        ...createSavedDocument({ path, content: files.get(path) ?? "" }),
      })),
    resolveMarkdownLinkTarget: ({ target, documentPath }) => ({
      kind: "localFile",
      path: resolvePath(documentPath, target),
    }),
    resolveWikiLinkTarget: ({ target, documentPath }) => ({
      kind: "localMarkdown",
      path: resolvePath(documentPath, target + ".md"),
    }),
    renameFolderEntry: () => ({ path: renamed }),
    writeFolderReplacementFiles: ({ files: changes }) =>
      changes.map(({ path, content: written }) => {
        files.set(path, written);
        return { kind: "written", path };
      }),
    scanMarkdownFolder: () => context,
    ...handlers,
  });
  return { context, files };
};

describe("link updates in navigator operations", () => {
  beforeEach(() => {
    setDefaultSettings();
    vi.mocked(requestDecision).mockResolvedValue("confirm");
  });

  it("previews authored destinations before committing a rename, then reloads a clean tab", async () => {
    const { context, files } = setup();
    setDefaultSession({
      folderContext: context,
      activeDocument: createSavedDocument({ path: source, content }),
    });
    vi.mocked(requestDecision).mockImplementationOnce(async (options) => {
      expect(countTauriApiCalls("renameFolderEntry")).toBe(0);
      expect(options.message).toBe("2 links in 1 document will change.");
      expect(options.review?.text).toContain("Old → New name");
      expect(options.alternateLabel).toBe("Rename without updating");
      return "confirm";
    });
    await expect(renameFolderEntry(old, "New name")).resolves.toBe(renamed);
    expect(requestDecision).toHaveBeenCalledOnce();
    expect(files.get(source)).toBe(next);
    expect(useSessionStore.getState().tabs[0].document).toMatchObject({
      content: next,
      isDirty: false,
    });
    expect(getLastTauriApiArgs("writeFolderReplacementFiles")?.files[0]).toMatchObject({
      expectedFingerprint: TEST_FILE_FINGERPRINT,
      path: source,
      content: next,
    });
    expect(requestConfirmation).not.toHaveBeenCalled();
  });

  it.each(["cancel", "alternate"] as const)("honors %s before writing", async (decision) => {
    setup();
    vi.mocked(requestDecision).mockResolvedValueOnce(decision);
    await renameFolderEntry(old, "New name");
    expect(countTauriApiCalls("renameFolderEntry")).toBe(decision === "cancel" ? 0 : 1);
    expect(countTauriApiCalls("writeFolderReplacementFiles")).toBe(0);
  });

  it("never scans on Never or a copy", async () => {
    setup(content, {
      duplicateFolderEntry: () => ({ kind: "copied", path: "/Notes/dest/source.md" }),
    });
    useSettingsStore.getState().updateSetting("updateLinksOnMove", "never");
    await renameFolderEntry(old, "New name");
    useSettingsStore.getState().updateSetting("updateLinksOnMove", "always");
    const result = await copyFolderEntries([{ kind: "file", path: source }], control(), {
      parent: "/Notes/dest",
      resolve: vi.fn(),
    });
    expect(result.copied).toEqual(["/Notes/dest/source.md"]);
    expect(countTauriApiCalls("readFolderSearchFiles")).toBe(0);
  });

  it("does not overwrite a document claimed by another window during review", async () => {
    setup();
    vi.mocked(requestDecision).mockImplementationOnce(async () => {
      const { applySnapshot, revision } = useOtherWindowDocumentsStore.getState();
      applySnapshot(
        {
          revision: revision + 1,
          windows: [{ windowLabel: "other", documents: [{ path: source, unsaved: false }] }],
        },
        "here",
      );
      return "confirm";
    });
    await renameFolderEntry(old, "New name");
    expect(countTauriApiCalls("writeFolderReplacementFiles")).toBe(0);
    expect(requestConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ detail: expect.stringContaining(source) }),
    );
  });

  it("retains escapes, URL encoding, titles and line endings when a parent changes", async () => {
    const text =
      '[one](fig/a\\(b\\).png "Title")\r\n![two](<fig/a &amp; b.png>)\n[three](file:///Notes/fig/a%20b.md#section)';
    const { files } = setup(text, { renameFolderEntry: () => ({ path: "/Notes/map" }) });
    await renameFolderEntry("/Notes/fig", "map", "directory");
    expect(files.get(source)).toBe(text.replaceAll("fig/", "map/"));
  });

  it("checks a newly ambiguous wiki name and keeps a working target explicit", async () => {
    const { files } = setup(
      "[[Old|Label]]",
      {
        renameFolderEntry: () => ({ path: "/Notes/Old.markdown" }),
        resolveWikiLinkTarget: ({ target }) => ({
          kind: "localMarkdown",
          path: target === "Old" ? old : "/Notes/" + target,
        }),
      },
      ["/Notes/second.markdown"],
    );
    await renameFolderEntry("/Notes/second.markdown", "Old.markdown");
    expect(files.get(source)).toBe("[[Old.md|Label]]");
  });

  it("handles case-only renames, keeps definitions, angles, escapes and surrounding syntax", async () => {
    const text =
      '[a][ref]\n\n[ref]:  <Old.md?x#y>  "Keep"\n\n![a](Old.md) [b](./Old.md) [[Old|Alias]]';
    const { files } = setup(text, { renameFolderEntry: () => ({ path: "/Notes/old.md" }) });
    setDefaultSettings({ updateLinksOnMove: "always" });
    await renameFolderEntry(old, "old");
    expect(requestDecision).not.toHaveBeenCalled();
    expect(files.get(source)).toBe(text.replaceAll("Old", "old"));
  });

  it("leaves a file reopened as Windows-1252 alone even if its ASCII bytes match UTF-8", async () => {
    const { context } = setup("[Old](Old.md)", {
      renameFolderEntry: () => ({ path: "/Notes/Café.md" }),
    });
    setDefaultSession({
      folderContext: context,
      activeDocument: createSavedDocument({
        path: source,
        content: "[Old](Old.md)",
        encoding: { name: "windows-1252", bom: false },
      }),
    });
    await renameFolderEntry(old, "Café");
    expect(countTauriApiCalls("writeFolderReplacementFiles")).toBe(0);
    expect(requestConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ detail: expect.stringContaining("encoding") }),
    );
  });

  it("discards edits belonging to a replaced article even when both sources have identical bytes", async () => {
    const incoming = "/Notes/z/note.md";
    const replaced = "/Notes/a/note.md";
    const image = "/Notes/a/pics/map.png";
    const { files } = setup(
      "",
      {
        duplicateFolderEntry: ({ request }) => {
          if (request.path === incoming && !request.destination?.resolution)
            return { kind: "conflict", path: replaced, merge: false, fingerprint: "before" };
          return {
            kind: "moved",
            path: request.path === image ? "/Notes/a/map.png" : replaced,
            sessionSaved: true,
            remainingPath: null,
            drawingVersions: null,
          };
        },
      },
      [replaced, incoming],
    );
    for (const path of [incoming, replaced]) files.set(path, "[p](pics/map.png)");
    const result = await copyFolderEntries(
      [
        { kind: "file", path: incoming },
        { kind: "file", path: image },
      ],
      control(),
      {
        parent: "/Notes/a",
        move: true,
        resolve: async () => ({ choice: "replace", applyAll: false }),
      },
    );
    expect(result.failures).toEqual([]);
    expect(files.get(replaced)).toBe("[p](../z/pics/map.png)");
    expect(countTauriApiCalls("writeFolderReplacementFiles")).toBe(1);
  });

  it("separates numeric character references from authored fragment markers", async () => {
    const { files } = setup("[x](Old&#32;Name.md#section) [y](Old&#32;Name.md\\#heading)", {
      renameFolderEntry: () => ({ path: "/Notes/Book.md" }),
    });
    await renameFolderEntry("/Notes/Old Name.md", "Book");
    expect(files.get(source)).toBe("[x](Book.md#section) [y](Book.md\\#heading)");
  });

  it("skips ambiguous wiki references while updating explicit links", async () => {
    const { files } = setup(content, {}, ["/Notes/Old.markdown"]);
    await renameFolderEntry(old, "New name");
    expect(files.get(source)).toBe(next.replace("[[New name", "[[Old"));
    expect(requestConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ detail: expect.stringContaining("Ambiguous") }),
    );
  });

  it("keeps the rename and reports a denied conditional link edit", async () => {
    const { files } = setup(content, {
      writeFolderReplacementFiles: () => [
        { kind: "failed", path: source, error: { kind: "permissionDenied", message: "denied" } },
      ],
    });
    useSettingsStore.getState().updateSetting("updateLinksOnMove", "always");
    await expect(renameFolderEntry(old, "New name")).resolves.toBe(renamed);
    expect(files.get(source)).toBe(content);
    expect(countTauriApiCalls("writeFolderReplacementFiles")).toBe(1);
    expect(countTauriApiCalls("renameFolderEntry")).toBe(1);
    expect(requestConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ detail: expect.stringContaining(source) }),
    );
  });

  it.each(["draft", "dirty", "stale", "missing", "changed", "failed"] as const)(
    "reports a %s source or target without overwriting unrelated edits",
    async (kind) => {
      let moved = false;
      const { context, files } = setup(content, {
        renameFolderEntry: () => {
          moved = true;
          return { path: renamed };
        },
        listOtherDrafts: () =>
          moved && kind === "draft" ? [{ path: source, contextId: "parked" }] : [],
        readFolderSearchFiles: ({ files: requests }) =>
          requests.map(({ path }) => ({
            kind: "read",
            ...createSavedDocument({
              path,
              content: path === source ? content : "",
              fingerprint: moved && kind === "changed" ? "external" : TEST_FILE_FINGERPRINT,
            }),
          })),
        resolveMarkdownLinkTarget: ({ target, documentPath }) => ({
          kind: moved && kind === "missing" ? "missing" : "localMarkdown",
          path: resolvePath(documentPath, target),
        }),
        resolveWikiLinkTarget: ({ target, documentPath }) => ({
          kind: moved && kind === "missing" ? "missing" : "localMarkdown",
          path: resolvePath(documentPath, target + ".md"),
        }),
        writeFolderReplacementFiles: () =>
          kind === "failed"
            ? [{ kind: "failed", path: source, error: { kind: "writeFailed", message: "locked" } }]
            : [{ kind: "stale", path: source, missing: false }],
      });
      if (kind === "dirty")
        setDefaultSession({
          folderContext: context,
          activeDocument: createSavedDocument({
            path: source,
            isDirty: true,
            content: "Unsaved! [[Old]]",
          }),
        });
      await renameFolderEntry(old, "New name");
      expect(files.get(source)).toBe(content);
      expect(countTauriApiCalls("writeFolderReplacementFiles")).toBe(
        kind === "stale" || kind === "failed" ? 1 : 0,
      );
      expect(countTauriApiCalls("saveMarkdownFile")).toBe(0);
      expect(useSessionStore.getState().tabs[0]?.document.content).toBe(
        kind === "dirty" ? "Unsaved! [[Old]]" : undefined,
      );
      expect(requestConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({ detail: expect.stringContaining(renamed) }),
      );
    },
  );

  const moveBatch = async (mode: "cancel" | "confirm" | "partial") => {
    const dest = "/Notes/archive";
    const nested = "/Notes/docs/deep/note.md";
    const asset = "/Notes/photo.png";
    const nestedText = "[relative](../../Old.md) ![photo](../../photo.png) [same](other.md)";
    const { files } = setup(
      "[incoming](docs/deep/note.md) ![asset](photo.png)",
      {
        duplicateFolderEntry: ({ request }) => {
          if (mode === "partial" && request.path === asset) return { kind: "cancelled" };
          const path = dest + "/" + getPathParts(request.path).name;
          return {
            kind: "moved",
            path,
            drawingVersions: null,
            sessionSaved: true,
            remainingPath: null,
          };
        },
      },
      [nested],
    );
    files.set(nested, nestedText);
    files.set(dest + "/docs/deep/note.md", nestedText);
    vi.mocked(requestDecision).mockResolvedValueOnce(mode === "cancel" ? "cancel" : "confirm");
    const result = await copyFolderEntries(
      [
        { kind: "directory", path: "/Notes/docs" },
        { kind: "file", path: asset },
      ],
      control(),
      { parent: dest, move: true, resolve: vi.fn() },
    );
    expect(requestDecision).toHaveBeenCalledOnce();
    return { result, files, dest, nestedText };
  };
  it("cancels the whole batch before the first move", async () => {
    const { result } = await moveBatch("cancel");
    expect(countTauriApiCalls("duplicateFolderEntry")).toBe(0);
    expect(result.cancelled).toBe(true);
  });
  it("reconciles a partially completed batch without silently adding unreviewed edits", async () => {
    const { files, dest } = await moveBatch("partial");
    expect(files.get(dest + "/docs/deep/note.md")).toBe(
      "[relative](../../../Old.md) ![photo](../../photo.png) [same](other.md)",
    );
    expect(files.get(source)).toBe("[incoming](archive/docs/deep/note.md) ![asset](photo.png)");
    expect(requestConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ detail: expect.stringContaining(dest + "/docs/deep/note.md") }),
    );
  });
  it("updates mixed nested moves once and leaves links between moved files intact", async () => {
    const { files, dest, nestedText } = await moveBatch("confirm");
    expect(files.get(source)).toBe(
      "[incoming](archive/docs/deep/note.md) ![asset](archive/photo.png)",
    );
    expect(files.get(dest + "/docs/deep/note.md")).toBe(
      nestedText.replace("../../Old", "../../../Old"),
    );
    expect(countTauriApiCalls("writeFolderReplacementFiles")).toBe(2);
  });

  it("updates links that traverse the old folder but leaves direct siblings alone", async () => {
    const before = "/Notes/docs/note.md";
    const after = "/Notes/guides/note.md";
    const text = "[x](../docs/photo.png) [[../docs/Other|Alias]] [keep](./photo.png)";
    const { files } = setup("", { renameFolderEntry: () => ({ path: "/Notes/guides" }) }, [
      before,
      "/Notes/docs/Other.md",
    ]);
    files.set(before, text);
    files.set(after, text);
    await renameFolderEntry("/Notes/docs", "guides", "directory");
    expect(files.get(after)).toBe("[x](photo.png) [[Other|Alias]] [keep](./photo.png)");
  });

  it("updates representable links alongside unsupported wiki targets", async () => {
    const { files } = setup("[old](Old.md) [[Old]]", {
      renameFolderEntry: () => ({ path: "/Notes/Plan#1.md" }),
    });
    await renameFolderEntry(old, "Plan#1");
    expect(files.get(source)).toBe("[old](file:///Notes/Plan%231.md) [[Old]]");
    expect(requestConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ detail: expect.stringContaining("Old") }),
    );
  });

  it("ignores prose, frontmatter, math, code, remote URLs, embeds and escaped links", () => {
    const text =
      '---\ntitle: "[[Old]]"\n---\nOld.md [x](https://test.com) ![[Old]] \\[x](Old.md) $[x](Old.md)$\n\n~~~\n[[Old]]\n~~~\n\n[![x](img.png)](Old.md)';
    expect(readLinkDestinations(text).map(({ raw }) => raw)).toEqual(["img.png", "Old.md"]);
  });
});
