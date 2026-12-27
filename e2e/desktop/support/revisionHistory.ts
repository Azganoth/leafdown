import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";

interface Revision {
  id: string;
}

export const listRevisions = (documentPath: string) =>
  browser.tauri.execute(
    ({ core }, path: string) => core.invoke<Revision[]>("list_document_revisions", { path }),
    documentPath,
  );

export const readRevision = (documentPath: string, id: string) =>
  browser.tauri.execute(
    async ({ core }, path: string, revisionId: string) => {
      const bytes = await core.invoke<ArrayBuffer>("read_document_revision", {
        path,
        revisionId,
      });
      return new TextDecoder().decode(new Uint8Array(bytes));
    },
    documentPath,
    id,
  );

export const editAndSave = async (text: string) => {
  const editor = $('[data-testid=active-document-host] [contenteditable="true"]');
  await editor.click();
  await browser.keys([Key.Ctrl, "a", Key.NULL]);
  await editor.addValue(text);
  await browser.keys([Key.Ctrl, "s", Key.NULL]);
};
