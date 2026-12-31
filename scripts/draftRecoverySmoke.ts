/// <reference lib="dom" />
import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { chromium, webkit } from "playwright-core";

interface Host {
  origin: string;
  certificate: string;
  codes: string[];
}

const input = createInterface({ input: process.stdin });
const lines = input[Symbol.asyncIterator]();
const host = async () => {
  const value: Host = JSON.parse((await lines.next()).value ?? "");
  assert.equal(new URL(value.origin).hostname, "127.0.0.1");
  return value;
};
const pin = ({ certificate }: Host) => {
  const leaf = new X509Certificate(Buffer.from(certificate, "base64"));
  return createHash("sha256")
    .update(leaf.publicKey.export({ type: "spki", format: "der" }))
    .digest("base64");
};
const profiles = await mkdtemp(join(tmpdir(), "leafdown-recovery-"));
const passphrase = "temporary local draft";
const devices = ["North.md", "South.md"];

const visit = async (current: Host, changed?: Host) => {
  for (const [index, name] of devices.entries()) {
    const profile = join(profiles, String(index));
    const mobile = { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true };
    const pins = changed ? [pin(current), pin(changed)] : [pin(current)];
    const context =
      process.env.LEAFDOWN_TEST_WEBKIT === "1"
        ? await webkit.launchPersistentContext(profile, { ...mobile, ignoreHTTPSErrors: true })
        : await chromium.launchPersistentContext(profile, {
            ...mobile,
            channel: "chrome",
            args: ["--ignore-certificate-errors-spki-list=" + pins.join(",")],
          });
    try {
      context.setDefaultTimeout(15000);
      const page = await context.newPage();
      const writes: string[] = [];
      page.on("request", (request) => {
        if (request.method() === "PUT" && request.url().includes("/documents?"))
          writes.push(request.url());
      });
      const button = (label: string) => page.getByRole("button", { name: label, exact: true });
      const editor = page.locator(".web-page:not([hidden]) .ProseMirror[contenteditable=true]");
      const code = async (target: Host) => {
        await button("Use a one-time code").tap();
        await page.getByLabel("One-time pairing code").fill(target.codes[index]);
      };
      const open = async () => {
        await button("Travel").tap();
        await page.getByLabel("Offline passphrase").fill(passphrase);
        await button("Open offline copy").tap();
        await button(name).tap();
      };
      await page.goto(current.origin);
      if (!changed) {
        await code(current);
        await page.getByRole("checkbox", { name: "Keep an offline copy on this device" }).check();
        await page.getByLabel("Local name").fill("Travel");
        await page.getByLabel("Offline passphrase").fill(passphrase);
        await button("Pair this browser").tap();
        await page.getByRole("treeitem", { name, exact: true }).tap();
        await editor.getByText("Original").waitFor();
      } else {
        await open();
        await page.getByText("1 pending save").waitFor();
        await button("Reconnect").tap();
        await code(current);
        await button("Pair this browser").tap();
        await page.getByText("Synced", { exact: true }).waitFor();
        assert.equal(await page.getByText(/pending save/u).count(), 0);
        assert.equal(writes.length, 1);
        assert.equal((await editor.innerText()).trim(), "Original synced " + name);
      }
      await context.setOffline(true);
      await page.getByText("Offline", { exact: true }).waitFor();
      await editor.getByText(/Original/u).click();
      await page.keyboard.press("Control+End");
      await page.keyboard.insertText(changed ? " local draft" : " synced " + name);
      await button("Save").tap();
      await page.getByText("1 pending save").waitFor();
      assert.equal(
        (await editor.innerText()).trim(),
        "Original synced " + name + (changed ? " local draft" : ""),
      );
      if (!changed) {
        assert.equal(writes.length, 0);
        continue;
      }
      const download = page.waitForEvent("download");
      await button("Export draft").tap();
      const draft = await readFile(await (await download).path(), "utf8");
      assert.equal(draft.trim(), "Original synced " + name + " local draft");
      await page.goto("about:blank");
      await context.setOffline(false);
      await page.goto(changed.origin);
      await code(changed);
      assert.equal(await button("Travel").count(), 0);
      await button("Pair this browser").tap();
      await page.getByRole("treeitem", { name, exact: true }).waitFor();
      assert.equal(writes.length, 1);
      await button("New document").tap();
      const dialog = page.locator('[role="dialog"]:not([data-slot="toast"])');
      await dialog.getByLabel("Relative path").fill("Recovered-" + name);
      await dialog.getByRole("button", { name: "New document" }).tap();
      await editor.tap();
      await page.keyboard.insertText(draft.trim());
      await button("Save").tap();
      await page.getByText("Synced", { exact: true }).waitFor();
      await page.goto(current.origin);
      await open();
      await page.getByText("1 pending save").waitFor();
      assert.equal((await editor.innerText()).trim(), draft.trim());
      assert.equal(writes.filter((url) => url.startsWith(current.origin + "/")).length, 1);
    } finally {
      await context.close();
    }
  }
};
try {
  await visit(await host());
  process.stdout.write("pending\n");
  await visit(await host(), await host());
} finally {
  input.close();
  await rm(profiles, { recursive: true, force: true, maxRetries: 5 });
}
