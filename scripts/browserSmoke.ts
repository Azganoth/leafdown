/// <reference lib="dom" />
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { preview } from "vite";

const checkOfflineLicenses = async (page: Page) => {
  const { version }: { version: string } = JSON.parse(readFileSync("package.json", "utf8"));
  await page.setViewportSize({ width: 320, height: 480 });
  const trigger = page.getByRole("button", { name: "Licenses" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Licenses and source" });
  if (process.env.GITHUB_REF === "refs/tags/v" + version) {
    await dialog
      .getByText(`https://github.com/Azganoth/leafdown/releases/tag/v${version}`)
      .waitFor();
    await dialog.getByText(`Leafdown-${version}-source.tar.gz`, { exact: false }).waitFor();
  } else await dialog.getByText(/no release source link/u).waitFor();
  assert.equal(await dialog.getByRole("tab", { name: "Cargo" }).count(), 0);
  for (const [name, text] of [
    ["Leafdown", "GNU GENERAL PUBLIC LICENSE"],
    ["npm", "Leafdown npm dependency notices"],
    ["BlockSuite", "blocksuite-patches/"],
  ]) {
    await dialog.getByRole("tab", { name }).click();
    const panel = dialog.getByRole("tabpanel", { name }).filter({ hasText: text });
    await panel.waitFor();
    assert.ok(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth));
  }
  assert.ok(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await trigger.and(page.locator(":focus")).waitFor();
};

const exercise = async (page: Page, url: string) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("filechooser", () => errors.push("Unexpected file picker"));
  page.on("popup", () => errors.push("Unexpected external window"));
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (
      response.status() >= 400 ||
      (response.url().startsWith(url) && path !== "/" && !path.startsWith("/assets/"))
    )
      errors.push(response.url());
  });
  page.on("requestfailed", (request) => errors.push(request.url()));
  const copies: string[] = [];
  await page.exposeFunction("recordCopy", (text: string) => {
    copies.push(text);
  });
  await page.addInitScript(() => {
    if (window !== window.top) return;
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: Reflect.get(window, "recordCopy"),
    });
  });
  page.setDefaultTimeout(6000);
  await page.goto(url);
  assert.equal(await page.evaluate(() => "__TAURI_INTERNALS__" in window), false);
  const editor = page.locator(".ProseMirror[contenteditable=true]");
  const welcome = page.getByRole("treeitem", { name: "Welcome.md" });
  const notes = page.getByRole("treeitem", { name: "Notes.md" });
  const title = (name: string) => editor.getByRole("heading", { name, exact: true }).waitFor();
  await title("Welcome to Leafdown");
  assert.equal(await editor.locator("strong").innerText(), "Markdown");
  await editor.click();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
  await page.keyboard.type("A short walk");
  const copy = page.getByRole("button", { name: "Copy Markdown" });
  await copy.click();
  const edited = copies[0];
  assert.match(edited, /^# Welcome to Leafdown\n\nEdit \*\*Markdown\*\*/u);
  assert.match(edited, /\[Field notes\]\(Notes.md\).*\n\nA short walk\n$/u);

  const items = (name: string) =>
    page.getByRole("menu", { name, exact: true }).getByRole("menuitem");
  const fileMenu = items("File actions");
  const formats = items("Copy as");
  await notes.click({ button: "right" });
  await fileMenu.first().waitFor();
  assert.deepEqual(await fileMenu.allTextContents(), ["Select", "Selection", "Open", "Copy as"]);
  await fileMenu.getByText("Copy as").hover();
  await formats.first().waitFor();
  assert.deepEqual(await formats.allTextContents(), [
    "Filename",
    "Relative path",
    "Markdown link",
    "Wiki link",
  ]);
  await formats.getByText("Markdown link").click();
  assert.equal(copies[1], "[Notes.md](Notes.md)");

  await notes.focus();
  for (const key of ["c", "x", "v", "d", "F2", "Delete"]) {
    await notes.dispatchEvent("keydown", {
      key,
      ctrlKey: key.length === 1 && process.platform !== "darwin",
      metaKey: key.length === 1 && process.platform === "darwin",
    });
  }
  assert.equal(copies.length, 2);
  assert.equal(await page.getByRole("complementary").getByRole("textbox").count(), 1);
  await notes.press("Shift+F10");
  await fileMenu.getByText("Open", { exact: true }).click();
  await title("Field notes");
  assert.equal(await editor.getByRole("listitem").count(), 2);
  await welcome.press("Enter");
  await title("Welcome to Leafdown");
  await editor.getByText("A short walk").waitFor();
  await editor.getByRole("link", { name: "Field notes" }).click({ modifiers: ["ControlOrMeta"] });
  await title("Field notes");
  await welcome.click();
  await title("Welcome to Leafdown");

  for (const target of [notes, editor]) {
    const blocked = await target.evaluate((element) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["unexpected"], "private.md"));
      dataTransfer.setData("text/plain", "C:\\Private\\private.md");
      return ["dragover", "drop"].every(
        (type) =>
          !element.dispatchEvent(
            new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
          ),
      );
    });
    assert.ok(blocked);
  }
  await copy.click();
  assert.deepEqual(copies, [edited, "[Notes.md](Notes.md)", edited]);
  assert.equal(await page.getByRole("treeitem").count(), 2);
  assert.doesNotMatch(
    await page.locator("body").innerText(),
    /private\.md|[a-z]:[\\/]|\/Examples\//iu,
  );
  assert.equal(page.url(), url);
  await page.reload();
  await title("Welcome to Leafdown");
  assert.doesNotMatch(await editor.innerText(), /A short walk/u);
  await editor.click();
  await editor.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/html",
      '<figure data-leafdown-frame="a" data-description="One"></figure>',
    );
    element.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  });
  await page.getByRole("button", { name: "Paste description" }).click();
  await copy.click();
  assert.match(copies[3], /One/u);
  await editor.click();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
  await editor.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/plain",
      "> [!NOTE]\n> Check the trail map.\n\n```mermaid\ngraph LR\nA-->B\n```\n\nEnd",
    );
    element.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  });
  const callout = editor.locator("[data-leafdown-callout]").getByText("Check the trail map.");
  for (const width of [768, 767, 360, 768]) {
    await page.setViewportSize({ width, height: 800 });
    await page.locator(".web-panes > aside").waitFor({ state: width < 768 ? "hidden" : "visible" });
    await callout.waitFor({ state: "visible" });
  }
  const diagram = editor.getByRole("img", { name: "Mermaid diagram" });
  await diagram.waitFor();
  await diagram.evaluate((image: HTMLImageElement) => image.decode());
  await diagram.click();
  await editor.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "graph TD\n  A[Hello\n");
    element.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  });
  const jump = editor.getByRole("button", { name: "Go to line 2, column 4" });
  await jump.focus();
  await page.keyboard.press("Enter");
  assert.ok(await editor.evaluate((element) => document.activeElement === element));
  assert.equal(await page.evaluate(() => window.getSelection()?.toString()), "[");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
  const source = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n");
  await editor.evaluate((element, code) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/plain",
      "\n\nTrail `#28b687`\n\n```css title=example\n" + code + "\n```\n\nEnd",
    );
    element.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  }, source);
  const block = editor.locator('pre[data-language="css"]');
  await block.getByRole("button", { name: "Collapse block", exact: true }).click();
  const expand = block.getByRole("button", { name: "Show 4 more lines" });
  await expand.hover();
  assert.equal(
    await expand.evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgba(0, 0, 0, 0)",
  );
  await block.getByRole("button", { name: "Copy code", exact: true }).click();
  await block.getByRole("button", { name: "Copied", exact: true }).waitFor();
  assert.equal(copies.at(-1), source);
  await block.getByRole("button", { name: "Code block options" }).click();
  await block.getByRole("button", { name: "Copy with Markdown fences" }).click();
  assert.equal(copies.at(-1)?.trimEnd(), "```css title=example\n" + source + "\n```");
  const hex = editor.locator('[data-hex="#28b687"]');
  await hex.scrollIntoViewIfNeeded();
  const box = await hex.boundingBox();
  assert.ok(box);
  const colorPreview = page.getByRole("dialog", { name: "Color preview" });
  await page.mouse.click(box.x + 12, box.y + box.height - 1);
  await colorPreview.waitFor();
  const colorButtons = colorPreview.getByRole("button");
  assert.deepEqual(await colorButtons.allTextContents(), ["HEX", "RGB", "HSL"]);
  const widths = await colorButtons.evaluateAll((buttons) =>
    buttons.map((button) => button.clientWidth),
  );
  assert.ok(Math.max(...widths) - Math.min(...widths) <= 1);
  for (const [format, value] of [
    ["HEX", "#28b687"],
    ["RGB", "rgb(40 182 135)"],
    ["HSL", "hsl(160.14 63.96% 43.53%)"],
  ]) {
    await colorPreview.getByRole("button", { name: "Copy " + format }).click();
    assert.equal(copies.at(-1), value);
  }
  await page.keyboard.press("Escape");
  await colorPreview.waitFor({ state: "hidden" });
  assert.ok(
    await editor.evaluate(
      (element) => document.activeElement === element && window.getSelection()?.isCollapsed,
    ),
  );
  await hex.click();
  assert.equal(await colorPreview.count(), 0);
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Alt+p" : "Control+Alt+p");
  await colorPreview.waitFor();
  await page.keyboard.press("Escape");
  await colorPreview.waitFor({ state: "hidden" });
  assert.ok(await editor.evaluate((element) => document.activeElement === element));
  const projected = await hex.boundingBox();
  assert.ok(projected);
  await page.mouse.move(projected.x + 1, projected.y + projected.height);
  await page.mouse.down();
  await page.mouse.move(projected.x + projected.width - 1, projected.y + projected.height / 2, {
    steps: 6,
  });
  await page.mouse.up();
  assert.equal(await colorPreview.count(), 0);
  assert.equal(await page.evaluate(() => window.getSelection()?.toString()), "#28b687");
  assert.deepEqual(errors, []);
};

let upgrade = false;
const server = await preview({
  mode: "browser",
  preview: { host: "127.0.0.1", port: 0 },
  plugins: [
    {
      name: "test-shell-upgrade",
      configurePreviewServer(host) {
        host.middlewares.use((request, response, next) => {
          if (!upgrade || request.url !== "/sw.js") return next();
          response.setHeader("Content-Type", "text/javascript");
          response.end(
            readFileSync("dist-browser/sw.js", "utf8").replace(
              'const version = "',
              'const version = "next-',
            ),
          );
        });
      },
    },
  ],
});
try {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    console.log("Testing Leafdown in Chrome", browser.version());
    const url = server.resolvedUrls!.local[0];
    await exercise(page, url);
    await page.reload();
    await page.locator(".ProseMirror").waitFor();
    await page.evaluate(async () => {
      await caches.open("separate-cache");
      if (!navigator.serviceWorker.controller) throw new Error("No active shell");
    });
    upgrade = true;
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
      const worker = registration.installing ?? registration.waiting;
      if (!worker) throw new Error("Missing worker update");
      if (worker.state === "installing")
        await new Promise<void>((resolve) => {
          worker.addEventListener("statechange", () => resolve(), { once: true });
        });
      if (worker.state !== "installed") throw new Error("Update did not wait");
    });
    await page.goto("about:blank");
    await page.context().setOffline(true);
    const cached = await page.goto(url);
    assert.ok(cached?.fromServiceWorker());
    await page.getByRole("heading", { name: "Welcome to Leafdown" }).waitFor();
    await checkOfflineLicenses(page);
    const keys = await page.evaluate(() => caches.keys());
    assert.ok(keys.includes("separate-cache"));
    assert.deepEqual(
      keys
        .filter((key) => key.startsWith("leafdown-shell-"))
        .map((key) => key.startsWith("leafdown-shell-next-")),
      [true],
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
