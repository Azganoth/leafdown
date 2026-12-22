import type { DocSnapshot } from "@blocksuite/store";
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { gzipSync } from "node:zlib";
import { format } from "oxfmt";
import { preview } from "vite";

const round = (value: number) => Math.round(value * 10) / 10;
const server = await preview({ preview: { port: 4815, host: "127.0.0.1", strictPort: true } });
try {
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const page = await browser.newPage({ viewport: { width: 1340, height: 1030 } });
    page.setDefaultTimeout(12000);
    const errors: string[] = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.stack);
    });
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    const start = async () => {
      await page.goto("http://127.0.0.1:4815/blocksuite.html");
      await page.waitForFunction(() => !!window.blockProbe);
    };
    await start();
    const encode = () => page.evaluate(() => window.blockProbe.encode());
    type Pair = Awaited<ReturnType<typeof encode>>;
    const read = (pair: Pair) => JSON.parse(pair.drawing) as { snapshot: DocSnapshot };
    const board = (pair: Pair) =>
      read(pair).snapshot.blocks.children.find((b) => b.flavour === "affine:surface")!;
    const marks = (pair: Pair) =>
      Object.values(board(pair).props.elements as Record<string, { type: string; xywh: string }>);
    const bounds = (pair: Pair) => board(pair).children.map((f) => f.props.xywh);
    const base = await encode();
    const content = read(base);
    const scene = content.snapshot.blocks.children.find((b) => b.flavour === "affine:surface")!;
    const [wide, detail] = scene.children;
    wide.props.xywh = "[0,300,700,240]";
    detail.props.xywh = "[150,300,500,170]";
    const source =
      "# Field guide\n\nA **shared** observation.\n\n![Whole](leafdown-frame:" +
      wide.id +
      ")\n\nThe same waterline nearby.\n\n![Detail](leafdown-frame:" +
      detail.id +
      ")\n\nTail preserved.\n";
    const reopen = async (pair: Pair) => {
      await page.evaluate((input) => window.blockProbe.reopen(input), pair);
      await page.locator(".embed frame-preview canvas").first().waitFor({ state: "attached" });
      await page.waitForTimeout(350);
    };
    await reopen({ markdown: source, drawing: JSON.stringify(content) });
    const frames = page.locator(".embed");
    const pixels = async () =>
      Promise.all(
        [0, 1].map(async (index) => {
          const encoded = (await frames.nth(index).screenshot()).toString("base64");
          return page.evaluate(async (png) => {
            const img = new Image();
            img.src = "data:image/png;base64," + png;
            await img.decode();
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext("2d")!;
            ctx.drawImage(img, 0, 0);
            const bytes = ctx.getImageData(0, 0, img.width, img.height).data;
            let ink = 0;
            for (let i = 0; i < bytes.length; i += 4)
              if (bytes[i] === 34 && bytes[i + 1] === 83 && bytes[i + 2] === 101) ink++;
            return ink;
          }, encoded);
        }),
      );
    assert.deepEqual(await pixels(), [0, 0]);
    const enter = async (index: number) => {
      await frames.nth(index).focus();
      await page.keyboard.press("Enter");
      await page.locator("edgeless-brush-tool-button").first().waitFor();
      await page.waitForTimeout(420);
    };
    const done = async () => {
      await page.locator("#close").click();
      await page.waitForTimeout(350);
    };
    await enter(0);
    await page.locator("#pen").click();
    await page.mouse.move(490, 445);
    await page.mouse.down();
    await page.mouse.move(825, 527, { steps: 20 });
    await page.mouse.up();
    await page.waitForTimeout(260);
    const ink = await encode();
    assert.equal(marks(ink).length, 1);
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(180);
    assert.equal(marks(await encode()).length, 0);
    await page.keyboard.press("Control+y");
    await page.waitForTimeout(180);
    assert.deepEqual(marks(await encode()), marks(ink));
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(180);
    assert.equal(marks(await encode()).length, 0);
    await page.keyboard.press("Control+Shift+Z");
    await page.waitForTimeout(180);
    assert.deepEqual(marks(await encode()), marks(ink));
    await done();
    assert.ok(await frames.first().evaluate((el) => document.activeElement === el));
    const overlap = await pixels();
    console.log({ overlap });
    assert.ok(overlap.every((n) => n > 100));
    await page.screenshot({ path: "evidence/blocksuite-overlap.png" });
    await enter(1);
    const crop = async (values: Record<string, number>) => {
      await page.locator("#crop").click();
      for (const [id, value] of Object.entries(values))
        await page.locator("#" + id).fill(String(value));
      await page.getByText("Apply crop").click();
      await page.waitForTimeout(240);
    };
    await crop({ x: 750 });
    const moved = await encode();
    assert.deepEqual(bounds(moved), ["[0,300,700,240]", "[750,300,500,170]"]);
    assert.deepEqual(marks(moved), marks(ink));
    await done();
    const away = await pixels();
    console.log({ away });
    assert.equal(away[1], 0);
    assert.equal(away[0], overlap[0]);
    await enter(1);
    await crop({ x: 150 });
    await crop({ w: 400, h: 155 });
    await done();
    const resized = await encode();
    assert.deepEqual(bounds(resized), ["[0,300,700,240]", "[150,300,400,155]"]);
    assert.equal(resized.markdown, source);
    assert.deepEqual(marks(resized), marks(ink));
    const resizedInk = await pixels();
    assert.equal(resizedInk[0], overlap[0]);
    assert.ok(resizedInk[1] > 100);
    await start();
    await reopen(resized);
    assert.equal((await encode()).markdown, source);
    assert.deepEqual(await pixels(), resizedInk);
    await frames.last().click();
    await page.getByText("Remove from page").last().click();
    assert.equal(await frames.count(), 1);
    assert.deepEqual(marks(await encode()), marks(ink));
    await page.locator("#prose h1").click();
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(320);
    assert.equal(await frames.count(), 2);
    assert.equal((await encode()).markdown, source);
    assert.deepEqual(await pixels(), resizedInk);
    console.log("Overlap, history, move, resize and reopen passed");
    const exported = await page.evaluate(async () => {
      const result = document.implementation.createHTMLDocument("Field guide");
      const policy = result.createElement("meta");
      policy.httpEquiv = "Content-Security-Policy";
      policy.content = "default-src 'none'; img-src data:";
      result.head.append(policy);
      const charset = result.createElement("meta");
      charset.setAttribute("charset", "utf-8");
      result.head.prepend(charset);
      for (const block of window.blockProbe.paragraphs()) {
        if (block.frame) {
          const image = result.createElement("img");
          image.alt = block.text;
          image.src = window.blockProbe.rasterize(block.frame);
          result.body.append(image);
        } else {
          const el = result.createElement(block.heading ? "h1" : "p");
          el.textContent = block.text;
          result.body.append(el);
        }
      }
      return "<!doctype html>" + result.documentElement.outerHTML;
    });
    assert.ok(!exported.includes("leafdown-frame:") && !exported.includes("<script"));
    writeFileSync("evidence/blocksuite-export.html", exported);
    const offline = await browser.newContext({ offline: true });
    const reader = await offline.newPage();
    await reader.setContent(exported);
    const crops = await reader.evaluate(async () =>
      Promise.all(
        [...document.images].map(async (image) => {
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const ctx = canvas.getContext("2d")!;
          ctx.drawImage(image, 0, 0);
          const bytes = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          return [canvas.width, canvas.height, bytes.some((value, i) => i % 4 === 3 && value > 0)];
        }),
      ),
    );
    assert.deepEqual(crops, [
      [700, 240, true],
      [400, 155, true],
    ]);
    await reader.screenshot({ path: "evidence/blocksuite-export.png" });
    await offline.close();
    assert.deepEqual(await encode(), resized);
    console.log("Offline export passed");
    if (process.argv.includes("--interactions")) {
      assert.deepEqual(errors, []);
    } else {
      const session = await page.context().newCDPSession(page);
      const heap = async () => {
        await session.send("HeapProfiler.collectGarbage");
        return Math.round((await session.send("Runtime.getHeapUsage")).usedSize / 104857.6) / 10;
      };
      const samples = [];
      for (const count of [100, 1000]) {
        const fixture = read(resized);
        const surface = fixture.snapshot.blocks.children.find(
          (b) => b.flavour === "affine:surface",
        )!;
        const template = marks(resized)[0];
        const elements = Object.fromEntries(
          Array.from({ length: count }, (_, i) => {
            const id = "mark" + i;
            const [, , w, h] = JSON.parse(template.xywh) as number[];
            return [
              id,
              {
                ...template,
                id,
                index: "a" + String(i + 1000),
                seed: 8192 + i,
                xywh: JSON.stringify([(i * 37) % 490, 300 + ((i * 53) % 184), w, h]),
              },
            ];
          }),
        );
        surface.props.elements = elements;
        const list = Array.from({ length: 12 }, (_, i) => {
          const frame = structuredClone(surface.children[i % 2]);
          frame.id = "view" + i;
          frame.props.childElementIds = {};
          frame.props.xywh = JSON.stringify([i * 10, 300, 600, 165]);
          return frame;
        });
        surface.children = list;
        const drawing = JSON.stringify(fixture);
        const markdown = list
          .map(
            (f, i) => "## View " + (i + 1) + "\n\n![Crop " + i + "](leafdown-frame:" + f.id + ")\n",
          )
          .join("\n");
        const pair = { drawing, markdown };
        const bench = [];
        for (const cached of [false, true]) {
          await start();
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.waitForTimeout(250);
          const baseline = await heap();
          const timing = await page.evaluate(
            async ({ pair: input, cached: useCache }) => {
              const begin = performance.now();
              window.blockProbe.cached = useCache;
              await window.blockProbe.reopen(input);
              const loaded = performance.now();
              for (
                let i = 0;
                i < 40 && !document.querySelector(".embed affine-surface canvas");
                i++
              )
                await new Promise<number>((resolve) => {
                  requestAnimationFrame(resolve);
                });
              await new Promise<number>((resolve) => {
                requestAnimationFrame(resolve);
              });
              await new Promise<number>((resolve) => {
                requestAnimationFrame(resolve);
              });
              const ready = performance.now();
              const views = [...document.querySelectorAll<HTMLElement>(".embed")];
              const liveCount = document.querySelectorAll("frame-preview").length;
              const images = views.map((frame) => {
                const img = new Image();
                img.alt = "Frame";
                img.style.width = "100%";
                img.src = window.blockProbe.rasterize(frame.dataset.frame!);
                return img;
              });
              await Promise.all(images.map((image) => image.decode()));
              const rendered = performance.now();
              window.blockProbe.changeInk("mark0");
              const original = images[0].src;
              if (useCache) {
                for (const [i, frame] of views.entries())
                  images[i].src = window.blockProbe.rasterize(frame.dataset.frame!);
                await Promise.all(images.map((image) => image.decode()));
                window.blockProbe.showCrops(images);
              }
              await new Promise<number>((resolve) => {
                requestAnimationFrame(resolve);
              });
              await new Promise<number>((resolve) => {
                requestAnimationFrame(resolve);
              });
              const update = performance.now() - rendered;
              if (useCache && original === images[0].src) throw new Error("Stroke update missing");
              return {
                update,
                liveCount,
                load: loaded - begin,
                ready: ready - begin,
                raster: rendered - ready,
              };
            },
            { pair, cached },
          );
          await page.waitForTimeout(220);
          const memory = await heap();
          const result = await page.evaluate(async () => {
            const max = document.documentElement.scrollHeight - innerHeight;
            const delta: number[] = [];
            let last = await new Promise<number>((resolve) => {
              requestAnimationFrame(resolve);
            });
            let peak = 0;
            for (let i = 1; i <= 80; i++) {
              window.scrollTo(0, max * (i / 80));
              const t = await new Promise<number>((resolve) => {
                requestAnimationFrame(resolve);
              });
              delta.push(t - last);
              last = t;
              peak = Math.max(peak, document.querySelectorAll("frame-preview").length);
            }
            for (let i = 0; i < 8; i++)
              await new Promise<number>((resolve) => {
                requestAnimationFrame(resolve);
              });
            const firstGone = !document.querySelector(".embed")?.querySelector("frame-preview");
            const lastMounted = !!document.querySelector(".embed[data-frame=view11] canvas");
            const endCount = document.querySelectorAll("frame-preview").length;
            delta.sort((a, b) => a - b);
            return {
              peak,
              endCount,
              firstGone,
              lastMounted,
              p50: delta[39],
              p95: delta[75],
              max: delta[79],
            };
          });
          assert.ok(result.firstGone);
          if (!cached) {
            assert.ok(result.lastMounted);
            assert.ok(result.peak < 12);
          } else {
            assert.equal(result.peak, 0);
            assert.equal(await page.locator(".embed img").count(), 12);
          }
          const after = await heap();
          bench.push({
            mode: cached ? "cached PNGs" : "live previews",
            loadMs: round(timing.load),
            readyMs: round(timing.ready),
            rasterAllMs: round(timing.raster),
            initialLive: timing.liveCount,
            editToTwoTicksMs: round(timing.update),
            baselineMiB: baseline,
            loadedMiB: memory,
            scrolledMiB: after,
            peakPreviews: result.peak,
            endPreviews: result.endCount,
            scrollMs: [result.p50, result.p95, result.max].map(round),
          });
        }
        samples.push({
          count,
          frames: 12,
          bytes: Buffer.byteLength(drawing),
          gzipBytes: gzipSync(drawing).byteLength,
          bench,
        });
        console.log(count, bench);
      }
      const report = "evidence/blocksuite-frames.json";
      assert.deepEqual(errors, []);
      writeFileSync(
        report,
        (
          await format(
            report,
            JSON.stringify({
              browser: browser.version(),
              cpu: cpus()[0].model,
              overlap,
              away,
              resizedInk,
              crops,
              samples,
            }),
          )
        ).code,
      );
      assert.deepEqual(errors, []);
    }
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
