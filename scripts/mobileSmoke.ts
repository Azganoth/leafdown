/// <reference lib="dom" />
import assert from "node:assert/strict";
import { chromium, type Page, webkit } from "playwright-core";

const checkWidth = async (page: Page) => {
  assert.ok(
    await page.evaluate(() =>
      Array.from(
        document.querySelectorAll("#root, .web-workspace, .web-tools, [role=dialog], [role=menu]"),
      ).every((element) => element.scrollWidth <= element.clientWidth + 1),
    ),
  );
};

const shellPaths = async (page: Page, origin: string) => {
  const paths = await page.evaluate(async () => {
    const names = (await caches.keys()).filter((name) => name.startsWith("leafdown-shell-"));
    const cache = await caches.open(names[0]);
    return (await cache.keys()).map((request) => request.url);
  });
  assert.ok(paths.includes(origin + "/"));
  assert.ok(paths.every((url) => url === origin + "/" || url.startsWith(origin + "/assets/")));
  assert.ok(paths.includes(origin + "/assets/app.webmanifest"));
  return paths;
};

const checkShell = async (page: Page, origin: string) => {
  await page.evaluate(async () => {
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error("Shell did not install")), 15000);
      }),
    ]);
  });
  const paths = await shellPaths(page, origin);
  const context = page.context();
  await context.setOffline(true);
  try {
    const reply = await page.reload();
    assert.ok(reply?.fromServiceWorker());
    await page.getByLabel("One-time pairing code").waitFor();
    assert.ok(
      await page.evaluate(async () => {
        const probes = [
          "/auth/session",
          "/api/v1/example/documents",
          "/?private",
          "/assets/unknown.js",
        ];
        return (await Promise.allSettled(probes.map((path) => fetch(path)))).every(
          (result) => result.status === "rejected",
        );
      }),
    );
  } finally {
    await context.setOffline(false);
  }
  return paths;
};

const checkLargeFolder = async (page: Page, origin: string) => {
  const root = "00000000-0000-4000-8000-000000000001";
  await page.route("**/auth/session", (route) =>
    route.fulfill({
      json: {
        root,
        name: "Reading",
        csrf: "fixture",
        expiresAt: 2_000_000_000,
        permissions: { read: true, write: false, moveEntries: false, delete: false },
      },
    }),
  );
  await page.route("**/api/v1/" + root + "/**", (route) => {
    const listing = route.request().url().includes("/directories?");
    return route.fulfill({
      headers: { etag: '"' + "a".repeat(64) + '"' },
      body: listing
        ? JSON.stringify(
            Array.from({ length: 1000 }, (_, index) => ({ path: index + ".md", directory: false })),
          )
        : "# Sample",
    });
  });
  await page.goto(origin);
  await page.getByLabel("One-time pairing code").fill("fixture");
  await page.getByRole("button", { name: "Pair this browser" }).tap();
  const rows = page.locator('[role="treeitem"]');
  await rows.first().tap();
  await page.getByRole("heading", { name: "Sample" }).waitFor();
  assert.ok((await rows.count()) < 100);
  await page.getByText("Reading", { exact: true }).first().waitFor();
  await page.getByText(origin, { exact: true }).waitFor();
  await page.getByText("Read only", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Save" }).count(), 0);
  await page.getByRole("button", { name: "Article navigator" }).tap();
  await rows.first().waitFor();
  assert.ok((await rows.count()) < 100);
  await page.close();
};

export const exerciseMobile = async (
  spki: string,
  origin: string,
  code: string,
  reconnectCode: string,
) => {
  const safariEngine = process.env.LEAFDOWN_TEST_WEBKIT === "1";
  const phone = { width: 375, height: 667 };
  const device = { viewport: phone, isMobile: true, hasTouch: true };
  const context = safariEngine
    ? await webkit.launchPersistentContext("", { ...device, ignoreHTTPSErrors: true })
    : await chromium.launchPersistentContext("", {
        ...device,
        channel: "chrome",
        args: ["--ignore-certificate-errors-spki-list=" + spki],
      });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const row = (name: string) => page.getByRole("treeitem", { name, exact: true });
    const dialog = page.getByRole("dialog");
    const editor = page.locator(".ProseMirror[contenteditable=true]");
    await page.goto(origin);
    await page.getByLabel("One-time pairing code").waitFor();
    await checkWidth(page);
    const offline = process.env.LEAFDOWN_TEST_OFFLINE === "1";
    let beforePairing: string[] | undefined;
    if (!safariEngine) {
      const client = await context.newCDPSession(page);
      assert.deepEqual(
        (await client.send("Page.getInstallabilityErrors")).installabilityErrors,
        [],
      );
      beforePairing = await checkShell(page, origin);
      await checkLargeFolder(await context.newPage(), origin);
    } else if (offline) {
      beforePairing = await checkShell(page, origin);
    }
    await page.getByLabel("One-time pairing code").fill(code);
    const passphrase = "mobile restart test";
    if (offline) {
      await page.getByLabel("Keep an offline copy on this device").check();
      await page.getByLabel("Local name").fill("Pocket");
      await page.getByLabel("Offline passphrase").fill(passphrase);
    }
    await button("Pair this browser").tap();
    await row("Welcome.md").tap();
    const heading = editor.getByRole("heading");
    await heading.tap();
    await page.getByText(origin, { exact: true }).waitFor();
    await page.locator("header").getByText("Books", { exact: true }).waitFor();
    const marker = await heading.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element, "::before");
      return {
        x: rect.right - parseFloat(style.right) - parseFloat(style.width) / 2,
        y: rect.top + parseFloat(getComputedStyle(element).lineHeight) / 2,
      };
    });
    assert.ok(marker.x > 0);
    await page.touchscreen.tap(marker.x, marker.y);
    await editor.locator('[data-leafdown-fold="folded"]').waitFor();
    await page.touchscreen.tap(marker.x, marker.y);
    await editor.locator('[data-leafdown-fold="folded"]').waitFor({ state: "hidden" });
    await heading.tap();
    await page.keyboard.press("End");
    await page.keyboard.insertText(" keep me");
    await page.getByText("Unsaved", { exact: true }).waitFor();
    await page.setViewportSize({ width: 320, height: 290 });
    await checkWidth(page);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Shift+ArrowLeft");
    assert.equal(await page.evaluate(() => getSelection()?.toString()), "m");
    await page.keyboard.press("ArrowRight");
    await page.setViewportSize(phone);
    await button("Article navigator").tap();
    const handles = page.locator("[data-leafdown-block-handle]");
    await handles.first().waitFor({ state: "attached" });
    assert.equal(await handles.filter({ visible: true }).count(), 0);
    await button("Select").tap();
    await button("Cancel").waitFor();
    await row("Guide.md").tap();
    await button("1 selected").waitFor();
    await row("Welcome.md").tap();
    await button("2 selected").tap();
    await dialog.getByText("Guide.md").waitFor();
    await dialog.getByText("Welcome.md").waitFor();
    await dialog.getByRole("button", { name: "Close" }).tap();
    await page.setViewportSize({ width: 844, height: 220 });
    const filter = page.getByRole("complementary").getByRole("textbox");
    await filter.tap();
    await row("Welcome.md").scrollIntoViewIfNeeded();
    assert.ok(
      await row("Welcome.md").evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return (
          bounds.height > 0 &&
          bounds.top >= 0 &&
          bounds.bottom <= innerHeight &&
          element.contains(document.elementFromPoint(bounds.x + 10, bounds.y + bounds.height / 2))
        );
      }),
    );
    await page.setViewportSize({ width: 375, height: 315 });
    await button("Actions for Welcome.md").tap();
    const menu = page.getByRole("menu", { name: "File actions" });
    await menu.getByRole("menuitem").last().scrollIntoViewIfNeeded();
    await checkWidth(page);
    await menu.getByRole("menuitem", { name: "Move or rename" }).tap();
    await dialog.getByLabel("Destination folder").selectOption("sub");
    assert.equal(await dialog.getByLabel("Relative path").inputValue(), "sub/Welcome.md");
    await checkWidth(page);
    await dialog.getByRole("button", { name: "Cancel" }).tap();
    assert.equal(await page.locator("[role=treeitem][aria-selected=true]").count(), 2);
    await page.setViewportSize(phone);
    await button("Clear selection").tap();
    assert.equal(await page.locator("[role=treeitem][aria-selected=true]").count(), 0);
    await button("Back to document").tap();
    await handles.first().waitFor();
    assert.match(await editor.innerText(), /keep me/u);
    await page.setViewportSize({ width: 820, height: 1024 });
    await row("Welcome.md").waitFor();
    await editor.waitFor();
    await checkWidth(page);
    await button("Actions for Welcome.md").tap();
    await page.getByRole("menuitem", { name: "Move or rename" }).tap();
    await dialog.getByLabel("Relative path").fill("Mobile.md");
    await dialog.getByRole("button", { name: "Move or rename" }).tap();
    await row("Mobile.md").waitFor();
    assert.match(await editor.innerText(), /keep me/u);
    await button("Actions for Mobile.md").tap();
    await page.getByRole("menuitem", { name: "Move or rename" }).tap();
    await dialog.getByLabel("Relative path").fill("Welcome.md");
    await dialog.getByRole("button", { name: "Move or rename" }).tap();
    await row("Welcome.md").waitFor();
    await page.setViewportSize(phone);
    await heading.tap();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("Last line");
    await editor.getByText("Last line", { exact: true }).waitFor();
    await page.setViewportSize({ width: 375, height: 240 });
    await page.waitForFunction(() => {
      const viewport = window.visualViewport;
      const root = document.getElementById("root");
      if (!viewport || viewport.height !== 240 || root?.clientHeight !== 240) return false;
      const pane = document.querySelector(".web-page")?.getBoundingClientRect();
      const selection = getSelection();
      if (!pane || !selection?.isCollapsed || !selection.rangeCount) return false;
      const line = selection.getRangeAt(0).cloneRange();
      if (!line.startOffset) return false;
      line.setStart(line.startContainer, line.startOffset - 1);
      const bounds = line.getBoundingClientRect();
      return (
        bounds.height > 0 &&
        bounds.top >= Math.max(pane.top, viewport.offsetTop) &&
        bounds.bottom <= Math.min(pane.bottom, viewport.offsetTop + viewport.height)
      );
    });
    if (beforePairing) assert.deepEqual(await shellPaths(page, origin), beforePairing);
    if (offline) {
      await page.setViewportSize(phone);
      await context.setOffline(true);
      await page.getByText("Offline", { exact: true }).waitFor();
      await button("Save").tap();
      await page.getByText("1 pending save").waitFor();
      await page.goto("about:blank");
      const restart = await page.goto(origin);
      assert.ok(restart?.fromServiceWorker());
      await button("Pocket").tap();
      await page.getByLabel("Offline passphrase").fill(passphrase);
      await button("Open offline copy").tap();
      await page.getByText("Local drafts", { exact: true }).waitFor();
      await button("Welcome.md").tap();
      await editor.getByText(/keep me/u).waitFor();
      await page.getByText("1 pending save").waitFor();
      await button("Article navigator").tap();
      await button("Actions for Welcome.md").tap();
      await menu.waitFor();
      assert.equal(await page.getByRole("menuitem", { name: "Move or rename" }).count(), 0);
      await page.keyboard.press("Escape");
      await button("Back to document").tap();
      await page.getByText("Saved on this device", { exact: true }).waitFor();
      await context.setOffline(false);
      await button("Reconnect").tap();
      await dialog.getByLabel("One-time pairing code").fill(reconnectCode);
      await checkWidth(page);
      await button("Pair this browser").tap();
      await page.getByText("Synced", { exact: true }).waitFor();
      assert.equal(await page.getByText("1 pending save").count(), 0);
      assert.match(await editor.innerText(), /Last line/u);
      assert.deepEqual(await shellPaths(page, origin), beforePairing);
    } else {
      await page.setViewportSize(phone);
      await button("Article navigator").tap();
      await row("Guide.md").tap();
      await page.locator(".ProseMirror[contenteditable=false]").waitFor();
      await button("Article navigator").tap();
      await context.setOffline(true);
      await page.getByText("Offline", { exact: true }).waitFor();
      await row("Pair.md").tap();
      await page.getByRole("alert").filter({ hasText: "Cannot reach the host" }).waitFor();
      await row("Pair.md").waitFor();
      await button("Welcome.md").tap();
      await editor.getByText(/keep me/u).waitFor();
      assert.ok(await button("Save").isDisabled());
    }
  } finally {
    await context.close();
  }
};
