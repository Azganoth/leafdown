/// <reference lib="dom" />
import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";

import { exerciseMobile } from "./mobileSmoke.js";

const input = createInterface({ input: process.stdin });
const lines = input[Symbol.asyncIterator]();
const {
  origin,
  code,
  movePath,
  mobileCode,
  mobileReconnectCode,
  certificate,
}: {
  origin: string;
  code: string;
  movePath: string;
  mobileCode: string;
  mobileReconnectCode: string;
  certificate: string;
} = JSON.parse((await lines.next()).value ?? "");
assert.equal(new URL(origin).hostname, "127.0.0.1");
const leaf = new X509Certificate(Buffer.from(certificate, "base64"));
const spki = createHash("sha256")
  .update(leaf.publicKey.export({ type: "spki", format: "der" }))
  .digest("base64");
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--ignore-certificate-errors-spki-list=" + spki],
});
try {
  await exerciseMobile(spki, origin, mobileCode, mobileReconnectCode, async () => {
    process.stdout.write("mobile\n");
    assert.equal((await lines.next()).value, "mobile updated");
  });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const writes: (string | undefined)[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT") writes.push(request.headers()["if-none-match"]);
    if (request.url().includes(code)) errors.push("Unexpected credential in URL");
  });
  page.setDefaultTimeout(10000);
  await page.goto(origin);
  assert.equal(await page.evaluate(() => "__TAURI_INTERNALS__" in window), false);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Licenses").click();
  const licenses = page.getByRole("dialog", { name: "Licenses and source" });
  const noticeText = (name: string, hasText: string) =>
    licenses.getByRole("tabpanel", { name }).filter({ hasText });
  await noticeText("Leafdown", "GNU GENERAL PUBLIC LICENSE").waitFor();
  await licenses.getByRole("tab", { name: "npm" }).click();
  await noticeText("npm", "Leafdown npm dependency notices").waitFor();
  await licenses.getByRole("tab", { name: "BlockSuite" }).click();
  const notice = await noticeText("BlockSuite", "blocksuite-patches/").innerText();
  await licenses.getByRole("button", { name: "Close" }).click();
  for (const name of readdirSync("patches").filter((file) =>
    /^blocksuite-.*\.patch$/u.test(file),
  )) {
    const path = "blocksuite-patches/" + name;
    assert.ok(notice.includes(path));
    const patch = await page.evaluate(async (url) => (await fetch(url)).text(), "/assets/" + path);
    assert.equal(patch, readFileSync("patches/" + name, "utf8"));
  }
  await page.getByRole("button", { name: "Use a one-time code" }).click();
  await page.getByLabel("One-time pairing code").fill(code);
  const passphrase = "temporary offline test";
  await page.getByRole("checkbox", { name: "Keep an offline copy on this device" }).check();
  await page.getByLabel("Local name").fill("Travel");
  await page.getByLabel("Offline passphrase").fill(passphrase);
  await button("Pair this browser").click();
  const entry = (name: string) => page.getByRole("treeitem", { name, exact: true });
  const activePage = page.locator(".web-page:not([hidden])");
  const externalRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/remote-images")) externalRequests.push(request.url());
    if (request.url() === "https://127.0.0.1/test.png") errors.push("Direct external request");
  });
  await entry("Links.md").click();
  const diagram = activePage.getByRole("img", { name: "Mermaid diagram" });
  await diagram.evaluate((image: HTMLImageElement) => image.decode());
  assert.ok((await diagram.getAttribute("src"))?.startsWith("blob:"));
  const renderer = page.locator('iframe[src="/assets/mermaid-renderer.html"]');
  assert.equal(await renderer.getAttribute("sandbox"), "allow-scripts");
  assert.ok(await renderer.evaluate((frame: HTMLIFrameElement) => frame.contentDocument === null));
  await button("Load image").waitFor();
  assert.equal(externalRequests.length, 0);
  await button("Load image").click();
  await button("Retry").waitFor();
  assert.equal(externalRequests.length, 1);
  assert.equal(externalRequests[0].includes("test.png"), false);
  for (const selector of ["a", '[data-type="wiki-link"]']) {
    await activePage.getByRole("heading", { name: "Links" }).waitFor();
    await activePage.locator(selector).click({ modifiers: ["ControlOrMeta"] });
    await activePage.getByRole("heading", { name: "Percent" }).waitFor();
    await entry("Links.md").click();
  }
  await activePage.getByRole("heading", { name: "Links", exact: true }).waitFor();
  await entry("Guide.md").click();
  const readOnly = activePage.locator(".ProseMirror[contenteditable=false]");
  await readOnly.getByRole("heading", { name: "Guide", exact: true }).waitFor();
  const properties = readOnly.locator(".leafdown-frontmatter");
  await properties.getByText("title: Original").click();
  assert.equal(await properties.locator("button:visible,input,textarea").count(), 0);
  const title = readOnly.locator(".leafdown-callout-title");
  assert.equal(await title.isEditable(), false);
  await title.click();
  await page.keyboard.type("wrong");
  assert.equal(await title.inputValue(), "Read more");
  await readOnly.locator(".leafdown-callout-toggle").click();
  await readOnly.getByText("Visible on request.").waitFor();
  assert.equal(
    await page.locator(".leafdown-block-gutter-layer,.leafdown-table-controls-layer").count(),
    0,
  );
  await readOnly.getByText("Task").click();
  await page.keyboard.type("wrong");
  await readOnly.evaluate((element) => {
    const data = new DataTransfer();
    data.setData("text/plain", "wrong");
    element.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  const task = readOnly.locator("li[data-checked]");
  await task.click({ position: { x: 4, y: 6 } });
  assert.equal(await task.getAttribute("data-checked"), "false");
  assert.doesNotMatch(await readOnly.innerText(), /wrong/u);
  assert.equal(await button("Save").count(), 0);
  await readOnly.locator('[data-type="wiki-link"]').click({ modifiers: ["ControlOrMeta"] });
  await page.getByRole("heading", { name: "Notes" }).waitFor();
  await entry("Welcome.md").click();
  const editor = activePage.locator(".ProseMirror[contenteditable=true]");
  await editor.getByRole("link", { name: "Notes" }).click({ modifiers: ["ControlOrMeta"] });
  await editor.getByRole("heading", { name: "Notes" }).waitFor();
  const image = editor.locator("img[alt=Map]");
  await image.evaluate((element: HTMLImageElement) => element.decode());
  assert.ok((await image.getAttribute("src"))?.startsWith("blob:"));
  const append = async (text: string) => {
    await editor.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(text);
  };
  await append(" Browser edit");
  await button("Save").click();
  await page.getByText("Synced", { exact: true }).waitFor();
  await append(" Keep draft");
  await page.getByText("Unsaved", { exact: true }).waitFor();
  process.stdout.write("saved\n");
  assert.equal((await lines.next()).value, "updated");
  await button("Save").click();
  await page.locator("pre").filter({ hasText: "Desktop version" }).waitFor();
  assert.match(await editor.innerText(), /Keep draft/u);
  await entry("Welcome.md").click();
  await editor.getByRole("heading", { name: "Welcome" }).waitFor();
  await entry("Notes.md").click();
  await editor.getByText(/Keep draft/u).waitFor();
  await editor.click();
  await page.keyboard.press("Control+z");
  await page.waitForFunction(
    () =>
      !document
        .querySelector(".web-page:not([hidden]) .ProseMirror")
        ?.textContent?.includes("Keep draft"),
  );
  await page.keyboard.press("Control+y");
  await editor.getByText(/Keep draft/u).waitFor();
  await button("Save as new file").and(page.locator(":enabled")).waitFor();
  await page.keyboard.press("Control+Shift+s");
  const dialog = page.locator('[role="dialog"]:not([data-slot="toast"])');
  assert.equal(writes.length, 2);
  await dialog.getByLabel("Relative path").fill("Draft.md");
  await dialog.getByRole("button", { name: "Save as new file" }).click();
  await entry("Draft.md").waitFor();
  assert.equal(writes[2], "*");
  assert.match(await editor.innerText(), /Keep draft/u);
  await image.waitFor({ state: "hidden" });
  await button("New folder").click();
  await dialog.getByLabel("Relative path").fill("Archive");
  await dialog.getByRole("button", { name: "New folder" }).click();
  await entry("Archive").waitFor();
  const organize = async (name: string, action: string, destination?: string) => {
    await entry(name).click({ button: "right" });
    await page.getByRole("menuitem", { name: action }).click();
    if (destination) await dialog.getByLabel("Relative path").fill(destination);
    await dialog.getByRole("button", { name: action }).click();
    await dialog.waitFor({ state: "hidden" });
  };
  await organize("Draft.md", "Move or rename", "Archive/Renamed.md");
  await image.evaluate((element: HTMLImageElement) => element.decode());
  await append(" In archive");
  await button("Save").click();
  await page.getByText("Synced", { exact: true }).waitFor();
  await organize("Archive", "Move or rename", "NotesArchive");
  await entry("NotesArchive").waitFor();
  await organize("NotesArchive", "Delete permanently");
  await entry("NotesArchive").waitFor({ state: "hidden" });
  await button("New document").click();
  await dialog.getByLabel("Relative path").fill("Draft.md");
  await dialog.getByRole("button", { name: "New document" }).click();
  await entry("Draft.md").waitFor();
  await append(" New article");
  await page.keyboard.press("Control+s");
  await page.getByText("Synced", { exact: true }).waitFor();
  let release!: () => void;
  const allowed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.context().setOffline(true);
  await page.getByText("Offline", { exact: true }).waitFor();
  await append(" First offline");
  await button("Save").click();
  await page.getByText("1 pending save").waitFor();
  await page.goto("about:blank");
  await page.context().setOffline(false);
  const count = writes.length;
  await page.goto(origin);
  await page.context().setOffline(true);
  await button("Travel").click();
  await page.getByLabel("Offline passphrase").fill("incorrect local password");
  await button("Open offline copy").click();
  await page.getByRole("alert").filter({ hasText: "Could not unlock" }).waitFor();
  await page.getByLabel("Offline passphrase").fill(passphrase);
  await button("Open offline copy").click();
  await entry("Draft.md").click();
  await editor.getByText(/First offline/u).waitFor();
  await button("Licenses").click();
  await noticeText("Leafdown", "GNU GENERAL PUBLIC LICENSE").waitFor();
  await page.keyboard.press("Escape");
  await licenses.waitFor({ state: "hidden" });
  await append(" Second offline");
  await button("Save").click();
  await page.getByText("2 pending saves").waitFor();
  await page.context().setOffline(false);
  assert.equal(writes.length, count);
  const uploads: { id: string; expected: string; revision: string; replayed: boolean }[] = [];
  await page.evaluate(() => {
    const request = window.fetch;
    window.fetch = async (resource, init) => {
      const response = await request(resource, init);
      if (init?.method === "PUT" && response.status === 204) {
        window.fetch = request;
        throw new TypeError("Interrupted acknowledgement");
      }
      return response;
    };
  });
  page.on("response", (result) => {
    const req = result.request();
    if (req.method() !== "PUT" || !result.url().endsWith("/documents?path=Draft.md")) return;
    uploads.push({
      id: req.headers()["x-leafdown-operation"],
      expected: req.headers()["if-match"],
      revision: result.headers().etag,
      replayed: result.headers()["x-leafdown-replayed"] === "true",
    });
  });
  await button("Reconnect").click();
  await button("Use a one-time code").click();
  await page.getByLabel("One-time pairing code").fill((await lines.next()).value ?? "");
  await button("Pair this browser").click();
  await page
    .locator("header [role=status]")
    .filter({ hasText: /^Offline/u })
    .waitFor();
  await button("Refresh access").click();
  await page.getByText("Synced", { exact: true }).waitFor();
  assert.equal(writes.length, count + 3);
  assert.equal(uploads.length, 3);
  assert.ok(uploads[0].id && uploads[1].revision);
  assert.deepEqual(uploads[1], { ...uploads[0], replayed: true });
  assert.notEqual(uploads[2].id, uploads[1].id);
  assert.equal(uploads[2].expected, uploads[1].revision);
  assert.match(await editor.innerText(), /Second offline/u);
  await entry("Pair.md").click();
  await editor.getByRole("heading", { name: "Pair" }).waitFor();
  await entry(movePath).click();
  await editor.getByRole("heading", { name: "Move" }).waitFor();
  await page.context().setOffline(true);
  await page.getByText("Offline", { exact: true }).waitFor();
  await append(" before the move");
  await button("Save").click();
  await page.getByText("1 pending save").waitFor();
  await entry("Pair.md").click();
  await editor.getByRole("heading", { name: "Pair" }).waitFor();
  await append(" before the drawing");
  await button("Save").click();
  await page.getByText("2 pending saves").waitFor();
  process.stdout.write("pending\n");
  assert.equal((await lines.next()).value, "ready");
  await page.context().setOffline(false);
  await page.locator("pre").filter({ hasText: "# Pair" }).waitFor();
  assert.equal(await button("Replace this version with my draft").count(), 0);
  assert.match(await editor.innerText(), /before the drawing/u);
  for (const [width, height] of [
    [375, 240],
    [320, 290],
    [375, 320],
    [820, 310],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => {
      const box = document.querySelector(".web-page:not([hidden])")?.getBoundingClientRect();
      const panel = document.querySelector(".web-comparison")?.getBoundingClientRect();
      return box && panel && box.height >= 48 && box.bottom <= innerHeight && panel.height >= 40;
    });
    await editor.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.insertText("!");
    assert.match(await editor.innerText(), /before the drawing!/u);
  }
  await page.setViewportSize({ width: 375, height: 667 });
  const draft = page.locator(".web-drafts button").filter({ hasText: movePath });
  await draft.scrollIntoViewIfNeeded();
  assert.ok(
    await draft.getByText("Conflict").evaluate((label) => {
      const box = label.getBoundingClientRect();
      const bounds = label.closest("button")!.getBoundingClientRect();
      return box.left >= bounds.left && box.right <= bounds.right && box.right <= innerWidth;
    }),
  );
  await draft.click();
  await page.getByText("The saved file is missing.", { exact: false }).waitFor();
  assert.match(await editor.innerText(), /before the move/u);
  const download = page.waitForEvent("download");
  await button("Export draft").click();
  assert.equal((await download).suggestedFilename(), movePath);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.route("**/auth/session", async (route) => {
    await allowed;
    await route.continue();
  });
  await button("Disconnect").click();
  await button("Discard drafts").click();
  await page.locator("[inert] .web-page:not([hidden]) .ProseMirror").waitFor();
  await page.keyboard.type("ignored");
  assert.doesNotMatch(await editor.innerText(), /ignored/u);
  release();
  await button("Request access").waitFor();
  assert.deepEqual(errors, []);
} finally {
  input.close();
  await browser.close();
}
