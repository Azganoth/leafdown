import { describe, expect, it, vi } from "vitest";

import { createSavedDocument, createFileMetadata } from "@/test/factories/document";
import { setDefaultSession } from "@/test/utils/appStores";

import { useSessionStore } from "../stores/session";
import { getDocumentNotice } from "./documentNotices";
import { openMarkdownFileAtPath } from "./documentOpenWorkflows";
import { saveDocumentTabAs } from "./documentWorkflows";

vi.mock("./documentOpenWorkflows", async (original) => ({
  ...(await original<typeof import("./documentOpenWorkflows")>()),
  openMarkdownFileAtPath: vi.fn(async () => false),
}));
vi.mock("./documentWorkflows", async (original) => ({
  ...(await original<typeof import("./documentWorkflows")>()),
  saveDocumentTabAs: vi.fn(async () => false),
}));

const missingDocument = () => createSavedDocument({ externalChange: { kind: "missing" } });
const notices = () =>
  useSessionStore
    .getState()
    .tabs.map(getDocumentNotice)
    .filter((n) => n !== null);
describe("document notices", () => {
  it("keeps all affected tabs until resolved or closed", () => {
    const first = missingDocument();
    setDefaultSession({ documents: [first] });
    useSessionStore
      .getState()
      .openTab(
        createSavedDocument({ path: "C:/notes/other.md", externalChange: { kind: "missing" } }),
      );
    expect(notices()).toHaveLength(2);
    useSessionStore
      .getState()
      .setDocumentFileState(first.path, { metadata: first.metadata, externalChange: null });
    expect(notices()).toHaveLength(1);
    useSessionStore.getState().closeTabs([useSessionStore.getState().activeTabId!]);
    expect(notices()).toHaveLength(0);
  });
  it("targets the original tab after switching and keeps a cancelled save notice", async () => {
    setDefaultSession({ documents: [missingDocument()] });
    const original = useSessionStore.getState().activeTabId!;

    const items = notices()[0].items;
    useSessionStore.getState().openTab(createSavedDocument({ path: "C:/notes/other.md" }));
    items[1].run();
    await Promise.resolve();
    expect(saveDocumentTabAs).toHaveBeenCalledWith(original);
    expect(notices()).toHaveLength(1);
    items[0].run();
    expect(useSessionStore.getState().activeTabId).toBe(original);
    useSessionStore.getState().closeTabs([original]);
    items[1].run();
    expect(saveDocumentTabAs).toHaveBeenCalledOnce();
  });

  it("reloads only the affected file and retires stale actions", () => {
    const document = createSavedDocument({
      isDirty: true,
      externalChange: { kind: "modified", fingerprint: "changed", metadata: createFileMetadata() },
    });
    setDefaultSession({ documents: [document] });

    const items = notices()[0].items;
    items[2].run();
    expect(openMarkdownFileAtPath).toHaveBeenCalledWith(document.path, {
      reload: true,
      activate: false,
    });
    useSessionStore
      .getState()
      .setDocumentFileState(document.path, { metadata: document.metadata, externalChange: null });
    items[2].run();
    expect(openMarkdownFileAtPath).toHaveBeenCalledOnce();
  });
});
