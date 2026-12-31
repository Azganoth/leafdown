/// <reference lib="dom" />
import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { chromium, type Page, webkit } from "playwright-core";

const input = createInterface({ input: process.stdin });
const lines = input[Symbol.asyncIterator]();
const profile = await mkdtemp(join(tmpdir(), "leafdown-approval-"));
const passphrase = "temporary approval test";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const request = async (page: Page) => {
  await button(page, "Request access").tap();
  const comparison = await page.locator("output").innerText();
  assert.match(comparison, /^\d{6}$/u);
  return comparison;
};
const decide = (comparison: string) => process.stdout.write(comparison + "\n");

const dismissApprovedRequest = async (page: Page) => {
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = async (...args) => {
      const result = await original(...args);
      if (args[0] === "/auth/requests" && args[1]?.method === "PUT" && result.status === 200) {
        window.fetch = original;
        const dialog = document.querySelector('[role="dialog"]')!;
        await new Promise<void>((resolve) => {
          const observer = new MutationObserver(() => {
            if (dialog.hasAttribute("data-closed") || !dialog.isConnected) {
              observer.disconnect();
              resolve();
            }
          });
          observer.observe(document.body, { attributes: true, childList: true, subtree: true });
          dialog.setAttribute("data-ready-to-dismiss", "");
        });
      }
      return result;
    };
  });
  decide(await request(page));
  await page.locator("[data-ready-to-dismiss]").waitFor();
  const logout = page.waitForResponse(
    (r) => r.url().endsWith("/auth/session") && r.request().method() === "DELETE",
  );
  await page.keyboard.press("Escape");
  assert.equal((await logout).status(), 204);
  await page.getByText("1 pending save").waitFor();
};

let address: string | undefined;
try {
  for (const stage of ["first", "changed", "return", "wrong", "readOnly", "renewed", "revoked"]) {
    const { origin, certificate }: { origin: string; certificate: string } = JSON.parse(
      (await lines.next()).value ?? "",
    );
    assert.equal(new URL(origin).hostname, "127.0.0.1");
    address ??= origin;
    assert.equal(origin, address);
    const leaf = new X509Certificate(Buffer.from(certificate, "base64"));
    const spki = createHash("sha256")
      .update(leaf.publicKey.export({ type: "spki", format: "der" }))
      .digest("base64");
    const device = { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true };
    const context =
      process.env.LEAFDOWN_TEST_WEBKIT === "1"
        ? await webkit.launchPersistentContext(profile, { ...device, ignoreHTTPSErrors: true })
        : await chromium.launchPersistentContext(profile, {
            ...device,
            channel: "chrome",
            args: ["--ignore-certificate-errors-spki-list=" + spki],
          });
    try {
      context.setDefaultTimeout(15000);
      const page = await context.newPage();
      const api: string[] = [];
      page.on("request", (message) => {
        if (message.url().startsWith(origin + "/api/")) api.push(message.method());
      });
      await page.goto(address + "/");
      const editor = page.locator(".web-page:not([hidden]) .ProseMirror[contenteditable=true]");
      if (stage === "first") {
        await button(page, "Request access").waitFor();
        assert.equal(api.length, 0);
        const release = Promise.withResolvers<void>();
        await page.route("**/auth/requests", async (route) => {
          if (route.request().method() === "PUT") await release.promise;
          await route.continue();
        });
        const poll = page.waitForRequest(
          (r) => r.url().endsWith("/auth/requests") && r.method() === "PUT",
        );
        await request(page);
        await poll;
        const cancelled = page.waitForResponse(
          (r) => r.url() === origin + "/auth/requests" && r.request().method() === "DELETE",
        );
        try {
          await button(page, "Cancel request").tap();
          assert.equal((await cancelled).status(), 204);
          await button(page, "Request access").waitFor();
        } finally {
          release.resolve();
          await page.unrouteAll({ behavior: "wait" });
        }
        await page.getByRole("checkbox", { name: "Keep an offline copy on this device" }).check();
        await page.getByLabel("Local name").fill("Travel");
        await page.getByLabel("Offline passphrase").fill(passphrase);
        const first = await request(page);
        const second = await context.newPage();
        await second.goto(address);
        const other = await request(second);
        assert.notEqual(first, other);
        decide(other);
        decide(first);
        await second.getByRole("alert").filter({ hasText: "denied" }).waitFor();
        await page.getByRole("treeitem", { name: "Book.md" }).tap();
        await second.reload();
        await button(second, "Request access").waitFor();
        assert.equal(await second.getByRole("treeitem").count(), 0);
        await second.close();
        await editor.getByText("Text", { exact: true }).tap();
        await context.setOffline(true);
        await page.getByText("Offline", { exact: true }).waitFor();
        await page.keyboard.press("End");
        await page.keyboard.insertText(" Pending marker");
        await button(page, "Save").tap();
        await page.getByText("1 pending save").waitFor();
        assert.equal(api.includes("PUT"), false);
      } else if (stage === "changed" || stage === "return") {
        await button(page, "Travel").tap();
        await page.getByLabel("Offline passphrase").fill(passphrase);
        await button(page, "Open offline copy").tap();
        await button(page, "Book.md").tap();
        await editor.getByText(/Pending marker/u).waitFor();
        await button(page, "Reconnect").tap();
        decide(await request(page));
        const error = stage === "changed" ? "different host or folder" : "does not allow";
        await page.getByRole("alert").filter({ hasText: error }).waitFor();
        assert.deepEqual(api, []);
        assert.match(await editor.innerText(), /Pending marker/u);
        await page.getByText("1 pending save").waitFor();
        if (stage === "return") {
          await dismissApprovedRequest(page);
          assert.deepEqual(api, []);
          await button(page, "Reconnect").tap();
          decide(await request(page));
          await page.getByText("Synced", { exact: true }).waitFor();
          assert.equal(await page.getByText(/pending save/u).count(), 0);
          assert.equal(api.filter((method) => method === "PUT").length, 1);
          await page.reload();
          await button(page, "Request access").waitFor();
          assert.equal(await page.getByRole("treeitem").count(), 0);
          assert.equal(await button(page, "Use remembered access").count(), 0);
          await page.getByRole("checkbox", { name: /Ask Desktop to remember/u }).check();
          await page.getByRole("checkbox", { name: "Keep an offline copy on this device" }).check();
          await page.getByLabel("Local name").fill("Personal");
          await page.getByLabel("Offline passphrase").fill(passphrase);
          decide(await request(page));
          await page.getByRole("treeitem", { name: "Book.md" }).tap();
          await editor.getByText(/Pending marker/u).waitFor();
          await page.reload();
          await button(page, "Use remembered access").waitFor();
          await page.getByRole("checkbox", { name: /Ask Desktop to remember/u }).check();
          await page.getByRole("checkbox", { name: "Keep an offline copy on this device" }).check();
          await page.getByLabel("Local name").fill("New copy");
          await page.getByLabel("Offline passphrase").fill(passphrase);
          await page.getByLabel("Offline passphrase").press("Enter");
          await page.locator("output").waitFor();
          await button(page, "Cancel request").tap();
          await page.getByLabel("Local name").fill("Personal");
          await page.getByLabel("Offline passphrase").fill(passphrase);
          const rolledBack = page.waitForResponse(
            (r) => r.url().endsWith("/auth/devices") && r.status() === 204,
          );
          decide(await request(page));
          await page.getByRole("alert").filter({ hasText: "already in use" }).waitFor();
          await rolledBack;
          await page.reload();
          await button(page, "Use remembered access").waitFor();
          assert.equal(await button(page, "Use remembered access").count(), 1);
          await button(page, "Use remembered access").tap();
          await page.getByRole("treeitem", { name: "Book.md" }).waitFor();
          await page.reload();
          await button(page, "Personal").tap();
          await page.getByLabel("Offline passphrase").fill(passphrase);
          await button(page, "Open offline copy").tap();
          await page.getByRole("treeitem", { name: "Book.md" }).tap();
          await editor.getByText(/Pending marker/u).tap();
          await page.keyboard.press("End");
          await page.keyboard.insertText(" Remembered marker");
          await button(page, "Save").tap();
          await page.getByText("1 pending save").waitFor();
          assert.equal(api.filter((method) => method === "PUT").length, 1);
        }
      } else {
        const revoked = stage === "revoked";
        const marker = revoked ? /Revoked marker/u : /Remembered marker/u;
        await button(page, revoked ? "Lost" : "Personal").tap();
        await page.getByLabel("Offline passphrase").fill(passphrase);
        await button(page, "Open offline copy").tap();
        await button(page, "Book.md").tap();
        await editor.getByText(marker).waitFor();
        await button(page, "Reconnect").tap();
        await button(page, "Use remembered access").tap();
        if (stage !== "renewed") {
          await page
            .getByRole("alert")
            .filter({ hasText: "Could not verify remembered access" })
            .waitFor();
          assert.deepEqual(api, []);
          assert.match(await editor.innerText(), marker);
          await page.getByText("1 pending save").waitFor();
        } else {
          await page.getByText("Synced", { exact: true }).waitFor();
          assert.equal(await page.getByText(/pending save/u).count(), 0);
          assert.equal(api.filter((method) => method === "PUT").length, 1);
          await page.reload();
          const forgotten = page.waitForResponse(
            (r) => r.url().endsWith("/auth/devices") && r.status() === 204,
          );
          await button(page, "Forget this browser").tap();
          await forgotten;
          await button(page, "Use remembered access").waitFor({ state: "detached" });
          await page.reload();
          await button(page, "Personal").waitFor();
          assert.equal(await button(page, "Use remembered access").count(), 0);
          await page.getByRole("checkbox", { name: /Ask Desktop to remember/u }).check();
          await page.getByRole("checkbox", { name: "Keep an offline copy on this device" }).check();
          await page.getByLabel("Local name").fill("Lost");
          await page.getByLabel("Offline passphrase").fill(passphrase);
          decide(await request(page));
          await page.getByRole("treeitem", { name: "Book.md" }).tap();
          await editor.getByText(/Remembered marker/u).tap();
          await context.setOffline(true);
          await page.getByText("Offline", { exact: true }).waitFor();
          await page.keyboard.press("End");
          await page.keyboard.insertText(" Revoked marker");
          await button(page, "Save").tap();
          await page.getByText("1 pending save").waitFor();
          assert.equal(api.filter((method) => method === "PUT").length, 1);
        }
      }
    } finally {
      await context.close();
    }
    process.stdout.write("closed\n");
  }
} finally {
  input.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
