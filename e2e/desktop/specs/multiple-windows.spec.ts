import { $, browser, expect } from "@wdio/globals";
import { withExecuteOptions } from "@wdio/tauri-service";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Key } from "webdriverio";

import { getDiagnosticsSummary } from "../support/diagnostics.js";
import { getDesktopE2ERunContext } from "../support/runContext.js";
import {
  countDocumentTabs,
  dismissToasts,
  dispatchContextMenu,
  findDocumentTab,
  findMenuItem,
  openRecentPath,
  selectFileMenuItem,
} from "../support/ui.js";

const ACTIVE_EDITOR = "[data-testid=active-document-host] .ProseMirror";
const OPEN_DIALOG = '[data-slot="dialog-content"][data-open]';

const hostingAddress = () =>
  browser.tauri.execute(async ({ core }) => {
    const status = await core.invoke<{ url: string } | null>("hosting_status");
    return status?.url ?? null;
  });

const isProcessRunning = (processId: number) => {
  try {
    process.kill(processId, 0);
    return true;
  } catch {
    return false;
  }
};

const waitForProcessExit = async (processId: number) => {
  const deadline = Date.now() + 10_000;

  while (Date.now() < deadline) {
    if (!isProcessRunning(processId)) {
      return;
    }

    await delay(100);
  }

  throw new Error(`The application process ${processId} did not exit after Quit.`);
};

const appendToActiveEditor = async (text: string) => {
  const editor = $(ACTIVE_EDITOR);

  await editor.click();
  await editor.addValue(text);
  await expect(editor).toHaveText(expect.stringContaining(text));
};

// Typing reaches a window reliably only while it is in front, so the steps below type in a window
// just after it opened or was brought forward.
const openNewWindow = async () => {
  const handles = await browser.getWindowHandles();

  await selectFileMenuItem("New window");

  let opened: string | undefined;

  await browser.waitUntil(
    async () => {
      opened = (await browser.getWindowHandles()).find((handle) => !handles.includes(handle));
      return opened !== undefined;
    },
    { timeoutMsg: "File > New window did not open a window." },
  );

  await browser.switchToWindow(opened!);
  await expect($("aria/New document")).toBeDisplayed();

  return opened!;
};

describe("desktop multiple windows", () => {
  it("moves a dirty saved tab to a new window without saving it", async () => {
    const { document: fixture } = await getDesktopE2ERunContext();
    const source = await browser.getWindowHandle();
    const name = path.basename(fixture.path);
    const saved = await readFile(fixture.path, "utf8");
    await openRecentPath(fixture.path);
    await appendToActiveEditor("Moved draft");
    await selectFileMenuItem("New");
    await expect(await findDocumentTab("Untitled")).toHaveAttribute("aria-selected", "true");
    const original = await findDocumentTab(name);
    await dispatchContextMenu(original);
    await (await findMenuItem((text) => text === "Open in new window")).click();

    await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 2);
    const destination = (await browser.getWindowHandles()).find((handle) => handle !== source)!;
    await browser.switchToWindow(destination);
    await expect(await findDocumentTab(name)).toHaveAttribute("aria-selected", "true");
    await expect($(ACTIVE_EDITOR)).toHaveText(expect.stringContaining("Moved draft"));
    await expect($('[data-testid="status-bar-document-state"]')).toHaveText("Unsaved");
    expect(await readFile(fixture.path, "utf8")).toBe(saved);

    await browser.switchToWindow(source);
    await browser.waitUntil(async () => (await countDocumentTabs()) === 1);
    await expect(await findDocumentTab("Untitled")).toHaveAttribute("aria-selected", "true");
    await browser.switchToWindow(destination);
    await selectFileMenuItem("Close document");
    await $(OPEN_DIALOG).$("button=Discard changes").click();
    await selectFileMenuItem("Close window");
    await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 1);
    await browser.switchToWindow(source);
    await selectFileMenuItem("Close document");
  });

  it("keeps a file in one window, closes a window on its own, and quits window by window", async () => {
    const diagnostics = await getDiagnosticsSummary();
    const processId = Number(diagnostics.runId.slice(diagnostics.runId.lastIndexOf("-") + 1));
    const { callouts, citations, dialogResponsePath, folder } = await getDesktopE2ERunContext();
    const calloutsName = path.basename(callouts.path);
    const citationsName = path.basename(citations.path);
    const mainWindow = await browser.getWindowHandle();

    expect(await hostingAddress()).toBeNull();
    await selectFileMenuItem("Preferences");
    const preferences = $(OPEN_DIALOG);
    await preferences.$("button=Files").click();
    await writeFile(dialogResponsePath, JSON.stringify(folder.path));
    await preferences.$("button=Choose folder").scrollIntoView();
    await preferences.$("button=Choose folder").click();
    const allowWrite = $("label=Allow creating and editing");
    await allowWrite.scrollIntoView();
    await allowWrite.click();
    await preferences.$("button=Start hosting").scrollIntoView();
    await preferences.$("button=Start hosting").click();
    await expect(preferences.$("button=Stop hosting")).toExist();
    const address = await hostingAddress();
    expect(address).toMatch(/^https:\/\/127\.0\.0\.1:\d+\//u);
    const client = preferences.$(
      'section[aria-label="Connected folder access"] input[maxlength="128"]',
    );
    await expect(client).toExist();
    await client.scrollIntoView();
    await client.setValue("Reading browser");
    await preferences.$("button=Grant access").scrollIntoView();
    await preferences.$("button=Grant access").click();
    await expect(preferences.$("button=Hide credential")).toExist();
    await preferences.$("button=Hide credential").scrollIntoView();
    await preferences.$("button=Hide credential").click();
    await expect($("aria/Revoke access for Reading browser")).toExist();

    const connect = preferences.$("button=Connect to another host");
    await connect.scrollIntoView();
    await connect.click();
    await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 2);
    const connected = (await browser.getWindowHandles()).find((handle) => handle !== mainWindow)!;
    await browser.switchToWindow(connected);
    const labels = await browser.tauri.execute(
      async ({ core }) => await core.invoke<string[]>("plugin:window|get_all_windows"),
    );
    const windowLabel = labels.find((label) => label.startsWith("connected-"));
    if (!windowLabel) throw new Error("Missing connected window");
    // Direct evaluation targets the main WebView even after WebDriver switches windows.
    // Fill the form in the connected WebView to keep the credential out of driver logs.
    const connectDesktop = async (write: boolean) => {
      await $('input[type="url"]').setValue(address!);
      await $('input[name="certificate"]').waitForDisplayed();
      await browser.tauri.execute(
        async ({ core }, writable: boolean) => {
          const summary = await core.invoke<{
            host: string;
            roots: { id: string }[];
            certificate: string;
          }>("hosting_access");
          const grant = await core.invoke<{ credential: string }>("grant_hosting_access", {
            request: {
              host: summary.host,
              root: summary.roots[0].id,
              name: "Desktop test",
              client: "desktop",
              permissions: { read: true, write: writable, moveEntries: false, delete: false },
            },
          });
          document.querySelector<HTMLInputElement>("input[name=certificate]")!.value =
            summary.certificate;
          document.querySelector<HTMLInputElement>("input[name=token]")!.value = grant.credential;
        },
        withExecuteOptions({ windowLabel }),
        write,
      );
      await $("button=Connect").click();
      await expect($("button=Disconnect")).toBeDisplayed();
      await $(`aria/${folder.initialFileName}`).click();
      await expect($(".ProseMirror")).toHaveText(expect.stringContaining(folder.initialMarker));
    };
    await connectDesktop(false);
    await expect($("button=Save")).not.toExist();
    await $("button=Disconnect").click();
    await connectDesktop(true);
    const writing = $(".web-page .ProseMirror[contenteditable=true]");
    await writing.click();
    await writing.addValue("Connected edit");
    await expect(writing).toHaveText(expect.stringContaining("Connected edit"));
    await $("button=Save").click();
    await browser.waitUntil(async () =>
      (await readFile(folder.initialFilePath, "utf8")).includes("Connected edit"),
    );
    await expect($("button=Save")).not.toBeEnabled();
    await browser.tauri.execute(
      ({ core }, label: string) => core.invoke("plugin:window|close", { label }),
      windowLabel,
    );
    await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 1);
    await browser.switchToWindow(mainWindow);
    expect(await hostingAddress()).toBe(address);
    await browser.keys(Key.Escape);
    await expect(preferences).not.toExist();

    for (const filePath of [callouts.path, citations.path]) {
      await openRecentPath(filePath);
      await findDocumentTab(path.basename(filePath));
    }
    await dismissToasts();
    await appendToActiveEditor("Main window edit");

    const secondWindow = await openNewWindow();
    expect(await hostingAddress()).toBe(address);
    await selectFileMenuItem("Preferences");
    const secondPreferences = $(OPEN_DIALOG);
    await secondPreferences.$("button=Files").click();
    const revoke = $("aria/Revoke access for Reading browser");
    await expect(revoke).toExist();
    await revoke.scrollIntoView();
    await expect(secondPreferences.$("button=Hide credential")).not.toExist();
    await revoke.click();
    await expect(revoke).not.toExist();
    await browser.keys(Key.Escape);
    await expect(secondPreferences).not.toExist();
    expect(await countDocumentTabs()).toBe(0);
    await $("aria/New document").click();
    await appendToActiveEditor("Second window edit");

    // The file is already open in the first window, which shows it instead.
    await openRecentPath(callouts.path);
    await browser.switchToWindow(mainWindow);
    await expect(await findDocumentTab(calloutsName)).toHaveAttribute("aria-selected", "true");
    expect(await countDocumentTabs()).toBe(2);
    await browser.switchToWindow(secondWindow);
    expect(await countDocumentTabs()).toBe(1);

    // Closing a window asks only about its own unsaved documents and leaves the others running.
    await $("aria/Close window").click();
    const closePrompt = $(OPEN_DIALOG);
    await expect(closePrompt).toBeDisplayed();
    // One document named, not two: the first window's unsaved tab is not part of this close.
    await expect(closePrompt).toHaveText(expect.stringContaining("Untitled has unsaved changes."));
    await $("aria/Discard changes").click();
    await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 1, {
      timeoutMsg: "The second window did not close.",
    });
    expect(isProcessRunning(processId)).toBe(true);

    // Quit closes the clean window it was chosen in, then asks the first window, where Cancel
    // stops it.
    await browser.switchToWindow(mainWindow);
    await openNewWindow();
    await selectFileMenuItem("Quit");
    await browser.switchToWindow(mainWindow);
    const quitPrompt = $(OPEN_DIALOG);
    await expect(quitPrompt).toBeDisplayed();
    await expect(quitPrompt).toHaveText(
      expect.stringContaining(`${citationsName} has unsaved changes.`),
    );
    expect(await browser.getWindowHandles()).toEqual([mainWindow]);
    await browser.keys(Key.Escape);
    await expect(quitPrompt).not.toExist();
    expect(await hostingAddress()).toBe(address);
    expect(await countDocumentTabs()).toBe(2);
    expect(isProcessRunning(processId)).toBe(true);

    await selectFileMenuItem("Quit");
    await expect($(OPEN_DIALOG)).toBeDisplayed();
    await $("aria/Discard changes").click();

    await waitForProcessExit(processId);
  });
});
