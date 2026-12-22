import { chromium, type Download } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = path.dirname(fileURLToPath(import.meta.url));
const evidence = path.join(root, "evidence");
await mkdir(evidence, { recursive: true });
const server = await createServer({
  root,
  server: { host: "127.0.0.1", port: 4814, strictPort: true },
});
let browser;
const errors: string[] = [];
const external: string[] = [];
try {
  await server.listen();
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1500 },
    acceptDownloads: true,
  });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    if (
      /^https?:/u.test(route.request().url()) &&
      !route.request().url().startsWith("http://127.0.0.1:4814/")
    ) {
      external.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  await page.goto("http://127.0.0.1:4814/sibling.html");
  await page.waitForFunction(() => Boolean(window.siblingProbe));
  assert.equal(await page.locator("canvas").count(), 0);
  const initial = await page.evaluate(() => window.siblingProbe.encode());
  const initialCount = await page.evaluate(() => window.siblingProbe.pair.drawing.elements.length);
  await page.locator('[data-frame="overview"]').click();
  assert.equal(await page.locator("dialog[open]").count(), 0);
  await page.locator('[data-frame="overview"]').dblclick();
  await page.waitForFunction(() => window.siblingProbe.editorCount === 1);
  await page.getByRole("button", { name: "Pen", exact: true }).first().click();
  const canvas = await page.locator("canvas.interactive").boundingBox();
  assert.ok(canvas);
  await page.mouse.move(canvas.x + 200, canvas.y + 180);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 320, canvas.y + 230, { steps: 12 });
  await page.mouse.up();
  await page.waitForFunction(
    (count) => window.siblingProbe.pair.drawing.elements.length > count,
    initialCount,
  );
  assert.equal(await page.evaluate(() => window.siblingProbe.pair.markdown), initial.markdown);
  await page.getByRole("button", { name: "Create surface frame", exact: false }).click();
  assert.equal(await page.evaluate(() => window.siblingProbe.pair.markdown), initial.markdown);
  await page.getByRole("button", { name: "Insert into document", exact: true }).click();
  assert.notEqual(await page.evaluate(() => window.siblingProbe.pair.markdown), initial.markdown);
  await page.screenshot({ path: path.join(evidence, "sibling-surface.png") });
  await page.getByRole("button", { name: "Close surface", exact: true }).click();
  assert.equal(await page.locator("canvas").count(), 0);
  await page.screenshot({ path: path.join(evidence, "sibling-page.png") });
  const heapTwoEditors = null;
  const downloads: Download[] = [];
  const saved = new Promise<void>((resolve) => {
    page.on("download", (download) => {
      downloads.push(download);
      if (downloads.length === 2) resolve();
    });
  });
  await page.getByRole("button", { name: "Save pair", exact: true }).click();
  await saved;
  const files = await Promise.all(
    downloads.map(async (download) => {
      const destination = path.join(evidence, download.suggestedFilename());
      await download.saveAs(destination);
      return destination;
    }),
  );
  const expected = await page.evaluate(() => window.siblingProbe.encode());
  await page.setViewportSize({ width: 1440, height: 1800 });
  await page.reload();
  await page.waitForFunction(() => Boolean(window.siblingProbe));
  await page.getByLabel("Open Markdown and drawing pair").setInputFiles(files);
  await page.waitForFunction(
    (text) => window.siblingProbe.encode().drawing === text,
    expected.drawing,
  );
  assert.deepEqual(await page.evaluate(() => window.siblingProbe.encode()), expected);
  await page
    .getByLabel("Open Markdown and drawing pair")
    .setInputFiles(files.filter((file) => file.endsWith(".md")));
  await page.getByRole("status").filter({ hasText: "Choose article.md" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.siblingProbe.encode()), expected);

  const nativeRoot = await mkdtemp(path.join(evidence, "native-run-"));
  const documentDir = path.join(nativeRoot, "documents");
  const stateDir = path.join(nativeRoot, "app-data");
  const executable = path.join(root, "native/target/debug/drawing-pair-probe.exe");
  const input = path.join(nativeRoot, "pair.json");
  const run = (operation: string, ...args: string[]) =>
    execFileSync(executable, [operation, documentDir, stateDir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  await writeFile(input, JSON.stringify(initial));
  run("save", input);
  await writeFile(input, JSON.stringify(expected));
  assert.throws(() => run("save", input, "drawing"));
  assert.throws(() => run("open"));
  assert.equal(run("recover").trim(), "true");
  assert.deepEqual(JSON.parse(run("open")), expected);
  assert.equal(await readFile(path.join(documentDir, "article.md"), "utf8"), expected.markdown);
  const draft = {
    ...expected,
    markdown: expected.markdown + "\nUnsaved draft survives restart.\n",
  };
  await writeFile(input, JSON.stringify(draft));
  run("snapshot", input);
  assert.deepEqual(JSON.parse(run("restore")), [draft, false]);
  assert.deepEqual(JSON.parse(run("open")), expected);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  const report = {
    date: "2026-11-07",
    browser: browser.version(),
    initialElementCount: initialCount,
    heapTwoEditors,
    checks: [
      "read-only preview and double-click modal",
      "drawing in modal",
      "shared scene and unchanged Markdown",
      "surface frame creation separate from linking",
      "explicit frame linking changes only document references",
      "two-file download/reopen",
      "missing companion preserves current document",
      "native recovery of browser-created drawing after process exit",
      "native draft recovery without saving",
    ],
    errors,
    external,
  };
  await writeFile(
    path.join(evidence, "sibling-results.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
