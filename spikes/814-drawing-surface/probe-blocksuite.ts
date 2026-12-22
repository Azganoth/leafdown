import type { DocSnapshot } from "@blocksuite/store";
import { chromium, type Download } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { format } from "oxfmt";
import { createServer, preview } from "vite";
const options = { port: 4814, strictPort: true, host: "127.0.0.1" };
const built = process.argv.includes("--built");
const server = built
  ? await preview({ preview: options })
  : await createServer({ server: options });
const browser = await chromium.launch({ channel: "msedge" });
try {
  if ("listen" in server) await server.listen();
  const page = await browser.newPage({ viewport: { width: 1340, height: 890 } });
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text().slice(0, 120));
  });
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.log(e.stack);
  });
  page.setDefaultTimeout(6000);
  const start = async () => {
    await page.goto("http://127.0.0.1:4814/blocksuite.html", { timeout: 90000 });
    await page.waitForFunction(() => !!window.blockProbe, undefined, { timeout: 60000 });
    await page.locator(".embed frame-preview canvas").first().waitFor({ state: "attached" });
    await page.waitForTimeout(450);
  };
  const encode = () => page.evaluate(() => window.blockProbe.encode());
  type Pair = Awaited<ReturnType<typeof encode>>;
  const read = (p: Pair) =>
    JSON.parse(p.drawing) as { snapshot: DocSnapshot; assets: { data: string }[] };
  const elements = (p: Pair) =>
    Object.values(
      read(p).snapshot.blocks.children.find((b) => b.flavour === "affine:surface")!.props
        .elements as Record<
        string,
        {
          type: string;
          color?: unknown;
          lineWidth?: number;
          frontEndpointStyle?: string;
          rearEndpointStyle?: string;
        }
      >,
    );
  const shot = async (name: string) => {
    await page.waitForTimeout(300);
    await page.screenshot({ path: "evidence/blocksuite-" + name + ".png" });
  };
  const tool = async (name: string) => {
    await page
      .locator("edgeless-" + name + "-tool-button")
      .first()
      .click();
    await page.waitForTimeout(230);
    console.log(name, await page.evaluate(() => window.blockProbe.tool));
  };
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 14 });
    await page.mouse.up();
    await page.waitForTimeout(180);
  };
  await start();
  const initial = await encode();
  const embed = page.locator(".embed").first();
  await embed.click();
  await page.locator(".embed.selected").waitFor();
  assert.ok(!(await page.locator("#surface").isVisible()));
  await shot("selected");
  await embed.dblclick();
  await page.locator("edgeless-brush-tool-button").first().waitFor();
  await page.waitForTimeout(500);
  assert.deepEqual(await page.evaluate(() => window.blockProbe.center), { x: 300, y: 105 });
  await tool("default");
  await drag(900, 580, 120, 40);
  assert.notEqual((await page.evaluate(() => window.blockProbe.center)).x, 300);
  await page.locator("#focus").click();
  await tool("default");
  await tool("frame");
  await shot("presets");
  assert.deepEqual(
    await page
      .locator("edgeless-frame-menu [data-name]")
      .allTextContents()
      .then((items) => items.map((item) => item.trim())),
    ["1:1", "4:3", "16:9", "2:1"],
  );
  await drag(910, 290, 200, 135);
  console.log("frame count", await page.evaluate(() => window.blockProbe.count));
  assert.equal(await page.evaluate(() => window.blockProbe.count), 3);
  assert.equal((await encode()).markdown, initial.markdown);
  await shot("frame-context");
  await page.locator('[aria-label="Insert into Page"]').click();
  const linked = await encode();
  assert.notEqual(linked.markdown, initial.markdown);
  assert.ok(!linked.drawing.includes("affine:surface-ref"));
  await tool("brush");
  await drag(249, 605, 165, 48);
  assert.ok(elements(await encode()).some((e) => e.type === "brush"));
  await tool("eraser");
  await drag(315, 590, 0, 80);
  assert.ok(!elements(await encode()).some((e) => e.type === "brush"));
  await page.locator("#highlight").click();
  await drag(210, 490, 380, 0);
  assert.ok(
    elements(await encode()).some(
      (e) => e.lineWidth === 12 && JSON.stringify(e.color).includes("#ffc92870"),
    ),
  );
  await page.locator("#pen").click();
  await drag(230, 597, 190, 42);
  await tool("connector");
  await shot("connectors");
  const modes = page.locator(
    "edgeless-connector-menu .connector-mode-button-group edgeless-tool-icon-button",
  );
  assert.equal(await modes.count(), 3);
  for (const i of [1, 2, 0]) await modes.nth(i).click();
  await page.mouse.move(497, 537);
  await page.waitForTimeout(300);
  await drag(497, 537, 235, 109);
  await shot("connector-context");
  const context = async (labels: string[]) => {
    for (const label of labels)
      await page
        .locator('#canvas [aria-label="' + label + '"]')
        .first()
        .waitFor();
  };
  await context(["Stroke style", "Start point style", "End point style", "Shape", "Add text"]);
  const endpoints = async () => {
    const c = elements(await encode()).find((e) => e.type === "connector")!;
    return [c.frontEndpointStyle, c.rearEndpointStyle];
  };
  const before = await endpoints();
  assert.notEqual(before[0], before[1]);
  await page.locator('[aria-label="Flip direction"]').click();
  assert.deepEqual(await endpoints(), before.toReversed());
  const label = async (text: string) => {
    await page.locator('#canvas [aria-label="Add text"]').first().click();
    await page.waitForTimeout(280);
    await page.keyboard.type(text, { delay: 50 });
    await page.mouse.click(1220, 500);
    await page.waitForTimeout(180);
    assert.ok(JSON.stringify(elements(await encode()).at(-1)).includes(text), text);
  };
  await label("Flow");
  await tool("shape");
  await shot("shapes");
  assert.equal(await page.locator(".shape-type-container edgeless-tool-icon-button").count(), 5);
  await drag(760, 559, 150, 86);
  console.log(
    "elements",
    elements(await encode()).map((e) => e.type),
  );
  await shot("shape-context");
  await context(["Switch type", "Fill color", "Border style", "Add text"]);
  await label("Site");
  await page.locator("edgeless-note-senior-button").first().click();
  await shot("note");
  await page.mouse.click(1080, 640);
  await page.waitForTimeout(280);
  await page.keyboard.type("Bank survey");
  await page.waitForTimeout(250);
  assert.ok((await encode()).drawing.includes("Bank survey"));
  await page.locator("#image").setInputFiles({
    name: "sample.png",
    mimeType: "image/png",
    buffer: await page.locator("edgeless-brush-tool-button").first().screenshot(),
  });
  await page.waitForTimeout(500);
  assert.equal(read(await encode()).assets.length, 1);
  await tool("link");
  await page.locator("#search").waitFor();
  await page.locator("#catalog").setInputFiles({
    name: "reeds.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Reed survey\n"),
  });
  await page.getByRole("searchbox").fill("reed");
  await page.locator("#results button").click();
  await page.waitForTimeout(400);
  await shot("surface");
  const art = await encode();
  assert.equal(art.markdown, linked.markdown);
  for (const kind of ["shape", "brush", "connector"])
    assert.ok(
      elements(art).some((e) => e.type === kind),
      kind,
    );
  assert.ok(art.drawing.includes("affine:embed-linked-doc"));
  await page.locator("#targets").selectOption({ label: "Follow-up" });
  await page.locator("#link").click();
  await page.locator("#close").click();
  await page.waitForFunction(() => document.querySelectorAll(".embed").length === 3);
  await shot("page");
  await page.locator(".embed").last().dblclick();
  await page.waitForTimeout(600);
  const center = await page.evaluate(() => window.blockProbe.center);
  assert.ok(Math.hypot(center.x - 1040, center.y - 105) < 0.01);
  await page.keyboard.press("Escape");
  await page.locator("#surface").waitFor({ state: "hidden" });
  await page.locator(".embed").last().click();
  await page.getByText("Remove from page", { exact: true }).last().click();
  assert.equal(await page.locator(".embed").count(), 2);
  assert.equal(await page.evaluate(() => window.blockProbe.count), 3);
  await page.locator("#frames").selectOption({ label: "Follow-up" });
  await page.locator("#insert").click();
  const saved = await encode();
  const downloads: Download[] = [];
  page.on("download", (item) => downloads.push(item));
  await page.locator("#save").click();
  for (let i = 0; i < 50 && downloads.length < 2; i++) await page.waitForTimeout(100);
  assert.equal(downloads.length, 2);
  const folder = mkdtempSync(path.resolve("evidence/native-run-blocksuite-"));
  const paths = await Promise.all(
    downloads.map(async (item) => {
      const target = path.join(folder, item.suggestedFilename());
      await item.saveAs(target);
      return target;
    }),
  );
  await start();
  await page.locator("#files").setInputFiles(paths.slice(0, 1));
  await page.getByText(/Select both files/u).waitFor();
  await page.locator("#files").setInputFiles(paths);
  await page.getByText("Pair reopened").waitFor();
  await page.waitForTimeout(500);
  await shot("reopened");
  assert.match(await page.locator(".embed").first().innerText(), /Reed survey/u);
  const broken = { ...saved, drawing: JSON.stringify({ ...read(saved), assets: [] }) };
  await assert.rejects(
    page.evaluate((pair) => window.blockProbe.reopen(pair), broken),
    /Missing image bytes/u,
  );
  const restored = await encode();
  assert.equal(restored.markdown, saved.markdown);
  assert.deepEqual(read(restored), read(saved));
  console.log("Verified pair reopen");
  const documents = path.join(folder, "documents"),
    state = path.join(folder, "state");
  mkdirSync(documents);
  mkdirSync(state);
  const input = path.join(folder, "pair.json");
  const run = (action: string, ...args: string[]) =>
    execFileSync(
      path.resolve(
        "native/target/debug/drawing-pair-probe" + (process.platform === "win32" ? ".exe" : ""),
      ),
      [action, documents, state, ...args],
      { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
    );
  writeFileSync(input, JSON.stringify(initial));
  run("save", input);
  writeFileSync(input, JSON.stringify(saved));
  assert.throws(() => run("save", input, "drawing"), { status: 73 });
  assert.equal(readFileSync(path.join(documents, "article.md"), "utf8"), initial.markdown);
  assert.equal(readFileSync(path.join(documents, "article.drawing.json"), "utf8"), saved.drawing);
  run("recover");
  const recovered = JSON.parse(run("open")) as Pair;
  assert.deepEqual(recovered, saved);
  await page.evaluate((pair) => window.blockProbe.reopen(pair), recovered);
  await page.locator("#prose h1").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" draft");
  await page.locator("#open").click();
  await page.waitForTimeout(500);
  await page.locator("#pen").click();
  await drag(400, 665, 66, 23);
  await page.locator("#close").click();
  const draft = await encode();
  assert.notEqual(draft.markdown, saved.markdown);
  assert.ok(elements(draft).length > elements(saved).length);
  writeFileSync(input, JSON.stringify(draft));
  run("snapshot", input);
  const [dirty, conflict] = JSON.parse(run("restore")) as [Pair, boolean];
  assert.equal(conflict, false);
  assert.deepEqual(dirty, draft);
  assert.deepEqual(JSON.parse(run("open")), saved);
  await start();
  await page.evaluate((pair) => window.blockProbe.reopen(pair), dirty);
  assert.deepEqual(read(await encode()), read(draft));
  assert.equal((await encode()).markdown, draft.markdown);
  assert.deepEqual(errors, []);
  const report = "evidence/blocksuite-results.json";
  writeFileSync(
    report,
    (
      await format(
        report,
        JSON.stringify(
          {
            browser: browser.version(),
            built,
            engine: "blocksuite@0.19.5",
            markdownBytes: Buffer.byteLength(saved.markdown),
            companionBytes: Buffer.byteLength(saved.drawing),
            references: saved.markdown.split("leafdown-frame:").length - 1,
            assets: read(saved).assets.length,
            objects: elements(saved).map((e) => e.type),
            checks: [
              "select and focus",
              "pan and refocus",
              "link from frame and document",
              "unlink preserves surface",
              "erase ink",
              "highlight",
              "flip connector ends",
              "label connector and shape",
              "edit note",
              "restore document card",
              "reject incomplete pair and missing image",
              "reopen exact pair",
              "recover interrupted save",
              "restore dirty draft",
            ],
          },
          null,
          2,
        ),
      )
    ).code,
  );
  console.log("Verified native recovery and dirty draft");
} finally {
  await browser.close();
  await server.close();
}
