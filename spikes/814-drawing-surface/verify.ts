import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { createServer } from "vite";

import { read, references } from "./model.ts";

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
  browser = await chromium.launch({
    channel: process.env.SPIKE_BROWSER ?? "msedge",
    headless: true,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1600 },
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
  await page.goto("http://127.0.0.1:4814");
  await page.waitForFunction(
    () =>
      document.querySelectorAll<HTMLImageElement>("figure img").length === 2 &&
      [...document.querySelectorAll<HTMLImageElement>("figure img")].every(
        (image) => image.complete,
      ),
  );
  const original = await page.evaluate(() => window.spike.text);
  await page.screenshot({ path: path.join(evidence, "prose.png"), fullPage: true });
  const bluePixels = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("figure")].map((figure) => {
      const image = figure.querySelector("img");
      const frame = window.spike.surface.frames[figure.dataset.frame ?? ""];
      const canvas = document.createElement("canvas");
      canvas.width = frame.width;
      canvas.height = frame.height;
      const context = canvas.getContext("2d");
      if (!context || !image) throw new Error("Missing preview image");
      context.drawImage(image, 0, 0);
      return [...context.getImageData(280 - frame.x, 170 - frame.y, 1, 1).data];
    }),
  );
  assert.deepEqual(bluePixels[0], bluePixels[1]);
  assert.ok(bluePixels[0][2] > bluePixels[0][0] && bluePixels[0][3] === 255);
  await page.getByRole("button", { name: "Edit shared drawing" }).nth(1).click();
  await page.waitForSelector(".excalidraw canvas");
  assert.equal(
    await page.evaluate(() => window.spike.text),
    original,
    "opening drawing must not dirty the file",
  );
  await page.getByTestId("toolbar-rectangle").locator("..").click();
  const drawingCanvas = await page.locator("canvas.excalidraw__canvas.interactive").boundingBox();
  if (!drawingCanvas) throw new Error("Missing canvas");
  await page.mouse.move(drawingCanvas.x + 450, drawingCanvas.y + 280);
  await page.mouse.down();
  await page.mouse.move(drawingCanvas.x + 495, drawingCanvas.y + 315, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(() => window.spike.surface.elements.length === 3);
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => window.spike.surface.elements.length === 2);
  await page.keyboard.press("Control+Shift+z");
  await page.waitForFunction(() => window.spike.surface.elements.length === 3);
  await page.getByRole("spinbutton", { name: "Frame x", exact: true }).fill("220");
  await page.getByRole("spinbutton", { name: "Frame width", exact: true }).fill("350");
  const edited = await page.evaluate(() => window.spike.text);
  assert.equal(read(edited).surface.frames.detail.x, 220);
  assert.equal(read(edited).surface.frames.detail.width, 350);
  assert.deepEqual(read(original).surface.frames.overview, read(edited).surface.frames.overview);
  assert.deepEqual(references(original), references(edited));
  await page.screenshot({ path: path.join(evidence, "surface.png") });
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(
    await page.evaluate(() => document.activeElement?.textContent),
    "Edit shared drawing",
  );
  await page.evaluate(() => {
    const surface = structuredClone(window.spike.surface);
    surface.elements[0].backgroundColor = "#ffc9c9";
    window.spike.setSurface(surface);
  });
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll<HTMLImageElement>("figure img")].length === 2 &&
      [...document.querySelectorAll<HTMLImageElement>("figure img")].every(
        (image) => image.complete && Number(image.dataset.version) === window.spike.revision,
      ),
  );
  const updatedPixels = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("figure")].map((figure) => {
      const frame = window.spike.surface.frames[figure.dataset.frame ?? ""];
      const image = figure.querySelector("img");
      const canvas = document.createElement("canvas");
      canvas.width = frame.width;
      canvas.height = frame.height;
      const context = canvas.getContext("2d");
      if (!image || !context) throw new Error("Missing updated preview");
      context.drawImage(image, 0, 0);
      return [...context.getImageData(340 - frame.x, 200 - frame.y, 1, 1).data];
    }),
  );
  assert.deepEqual(updatedPixels, [
    [255, 201, 201, 255],
    [255, 201, 201, 255],
  ]);
  const beforeDelete = await page.evaluate(() => window.spike.surface.elements);
  await page.getByRole("button", { name: "Remove reference" }).first().click();
  assert.equal(references(await page.evaluate(() => window.spike.text)).length, 1);
  assert.deepEqual(await page.evaluate(() => window.spike.surface.elements), beforeDelete);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  assert.equal(references(await page.evaluate(() => window.spike.text)).length, 2);
  const savedDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save Markdown" }).click();
  const savedPath = path.join(evidence, "reopened.md");
  await (await savedDownload).saveAs(savedPath);
  const saved = await readFile(savedPath, "utf8");
  await page.getByRole("button", { name: "Remove reference" }).first().click();
  await page.locator("input[type=file]").setInputFiles(savedPath);
  await page.waitForFunction((text) => window.spike.text === text, saved);
  const exportDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export frame images" }).click();
  const exportPath = path.join(evidence, "frames.html");
  await (await exportDownload).saveAs(exportPath);
  const exported = await readFile(exportPath, "utf8");
  assert.equal((exported.match(/data:image\/svg\+xml/gu) ?? []).length, 2);
  assert.ok(!exported.includes("<script"));
  await page.evaluate(() => {
    const spacer = document.createElement("div");
    spacer.id = "scroll-spacer";
    spacer.style.height = "3000px";
    document.body.append(spacer);
    window.scrollTo(0, document.body.scrollHeight);
  });
  await page.waitForFunction(
    () => document.querySelectorAll<HTMLImageElement>("figure img").length === 0,
  );
  const offscreen = await page.evaluate(() => window.spike.metrics);
  await page.evaluate(() => {
    const surface = structuredClone(window.spike.surface);
    surface.elements[0].x += 10;
    window.spike.setSurface(surface);
  });
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => window.spike.metrics.exports), offscreen.exports);
  await page.evaluate(() => {
    document.getElementById("scroll-spacer")?.remove();
    window.scrollTo(0, 0);
  });
  await page.waitForFunction(
    () => document.querySelectorAll<HTMLImageElement>("figure img").length === 2,
  );
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const benchStyle = await page.addStyleTag({
    content:
      "main { max-width: 1400px; display: grid; grid-template-columns: repeat(4,1fr); gap: 10px; } main > p, main > h1, main > details { display:none; } figure { margin:0; } .preview { height:120px; aspect-ratio:auto!important; } figcaption { font-size:10px; } figcaption button { font-size:10px; }",
  });
  const measurements = [];
  for (const [count, kind] of [
    [100, "shapes"],
    [500, "shapes"],
    [1000, "shapes"],
    [500, "mixed"],
  ] as const) {
    for (const frameCount of [2, 8]) {
      const samples: (Awaited<ReturnType<Window["spike"]["benchmark"]>> & {
        visibleReadyMs: number;
      })[] = [];
      for (let repeat = 0; repeat < 5; repeat++) {
        const start = await page.evaluate(() => performance.now());
        const sample = await page.evaluate(
          ([size, views, type]) => window.spike.benchmark(size, views, type),
          [count, frameCount, kind] as const,
        );
        await page.waitForFunction((views) => {
          const images = [...document.querySelectorAll<HTMLImageElement>("figure img")];
          return (
            images.length === views &&
            images.every(
              (image) =>
                image.complete &&
                image.naturalWidth > 0 &&
                Number(image.dataset.version) === window.spike.revision,
            )
          );
        }, frameCount);
        const visibleReadyMs = await page.evaluate((started) => performance.now() - started, start);
        samples.push({ ...sample, visibleReadyMs });
      }
      const text = await page.evaluate(() => window.spike.text);
      await cdp.send("HeapProfiler.collectGarbage");
      const heap = (await cdp.send("Performance.getMetrics")).metrics.find(
        (metric) => metric.name === "JSHeapUsedSize",
      )?.value;
      const med = (key: "parseWriteMs" | "previewMs" | "exportMs" | "visibleReadyMs") =>
        samples.map((sample) => sample[key]).toSorted((a, b) => a - b)[2];
      measurements.push({
        count,
        kind,
        frameCount,
        bytes: Buffer.byteLength(text),
        gzipBytes: gzipSync(text).byteLength,
        parseWriteMs: med("parseWriteMs"),
        previewMs: med("previewMs"),
        exportMs: med("exportMs"),
        visibleReadyMs: med("visibleReadyMs"),
        jsHeapBytes: heap,
      });
    }
  }
  await benchStyle.evaluate((node) => node.parentNode?.removeChild(node));
  await page.evaluate(() => window.spike.benchmark(1000, 20));
  await page.setViewportSize({ width: 1440, height: 900 });
  const scroll = await page.evaluate(async () => {
    const times = [];
    let previous = performance.now();
    for (let index = 0; index < 90; index++) {
      window.scrollTo(0, index < 45 ? index * 25 : (90 - index) * 25);
      await new Promise(requestAnimationFrame);
      const now = performance.now();
      times.push(now - previous);
      previous = now;
    }
    times.sort((a, b) => a - b);
    return {
      medianMs: times[45],
      p95Ms: times[Math.floor(times.length * 0.95)],
      maxMs: times.at(-1),
    };
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  const report = {
    date: "2026-11-01",
    browser: browser.version(),
    node: process.version,
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    cpu: os.cpus()[0].model,
    bluePixels,
    checks: [
      "overlap pixels",
      "shared edit updates both crop images",
      "opening leaves source clean",
      "pointer drawing and keyboard undo/redo",
      "independent frame move and resize",
      "stable references",
      "reference deletion preserves strokes",
      "undo deletion",
      "download/reopen exact Markdown",
      "two inert exported images",
      "offscreen disposal and no export work",
      "focus return",
    ],
    measurements,
    scroll,
    errors,
    external,
  };
  await writeFile(path.join(evidence, "measurements.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
