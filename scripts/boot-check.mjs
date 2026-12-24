// Verify the standalone playground bridge, every game and editor bundle, and MIDI Evil's page on
// the built site.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { serveDist } from "./lib/serve-dist.mjs";
import { verifyGameBundles } from "./lib/game-bundle-boot.mjs";
import { verifyMidiEvilPage } from "./lib/midi-evil-boot.mjs";

const DIST = resolve(import.meta.dirname, "..", "dist");
const BOOT_TIMEOUT_MS = 60_000;

const { server, port } = await serveDist(DIST);
const origin = `http://localhost:${port}`;
let browser;

try {
  browser = await chromium.launch({
    channel: "chromium",
    headless: true,
    args: ["--enable-unsafe-webgpu", "--use-vulkan=swiftshader", "--enable-features=Vulkan", "--ignore-gpu-blocklist"],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(() => {
    window.__playgroundReady = false;
    window.addEventListener("playground-ready", () => {
      window.__playgroundReady = true;
    });
    try {
      localStorage.setItem("beinsiculous.achievements.profile-prompt", "dismissed");
    } catch {
      // Blocked storage has no prompt flag to suppress.
    }
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const waitForCheck = async (description, check) => {
    try {
      await page.waitForFunction(check);
    } catch (error) {
      const state = await page.evaluate(() => ({
        editorStatus: document.getElementById("editor-status")?.textContent,
        feedback: document.getElementById("copy-editor-status-feedback")?.textContent,
        copyDisabled: document.getElementById("copy-editor-status")?.disabled,
        compatibilityHidden: document.getElementById("compatibility-panel")?.hidden,
        loading: document.getElementById("game-loading")?.textContent,
      }));
      throw new Error(`${description}: ${JSON.stringify(state)}; page errors: ${pageErrors.join("; ")}`, { cause: error });
    }
  };

  await page.route("**/playground/v10/game.js", (route) => route.abort());
  await page.goto(`${origin}/playground/`);
  await page.waitForFunction(() => document.getElementById("compatibility-panel")?.hidden === false);
  assert.equal(await page.locator(".editor-status-controls").isHidden(), true, "compatibility failure hides the status controls");
  await page.unroute("**/playground/v10/game.js");
  await page.locator("#compatibility-retry").click();
  await waitForCheck("Playground did not become ready after retry", () => window.__playgroundReady === true);
  assert.equal(await page.locator(".editor-status-controls").isVisible(), true, "a successful retry restores the status controls");
  // Save enables immediately on playground-ready, while #game-loading holds "Reading projects…"
  // until the async picker scan settles and enables #project-select.
  await waitForCheck("Save did not enable after playground-ready", () => document.getElementById("save-button")?.disabled === false);
  await waitForCheck(
    "Project list scan did not finish",
    () => document.getElementById("project-select")?.disabled === false && (document.getElementById("game-loading")?.textContent ?? "") === ""
  );

  const state = await page.evaluate(async () => {
    const src = document.querySelector(".playground-embed")?.getAttribute("data-wasm-src");
    if (!src) throw new Error("missing .playground-embed[data-wasm-src]");
    const wasm = await import(`${src}?retry=1`);
    if (typeof wasm.playground_set_file_mutation_guard !== "function") {
      throw new Error("missing playground_set_file_mutation_guard export");
    }
    wasm.playground_set_file_mutation_guard(() => "");
    return {
      status: document.getElementById("game-loading")?.textContent ?? "",
      compatibilityHidden: document.getElementById("compatibility-panel")?.hidden ?? false,
      saveDisabled: document.getElementById("save-button")?.disabled ?? true,
    };
  });

  assert.equal(state.status, "", `expected cleared status line, got ${JSON.stringify(state.status)}`);
  assert.equal(state.compatibilityHidden, true, "expected compatibility panel to stay hidden");
  assert.equal(state.saveDisabled, false, "expected save button to stay enabled after playground-ready");
  await waitForCheck("Copy did not become ready", () => document.getElementById("copy-editor-status")?.disabled === false);
  const initialStatus = await page.evaluate(async () => {
    const src = document.querySelector(".playground-embed")?.getAttribute("data-wasm-src");
    const wasm = await import(`${src}?retry=1`);
    return JSON.parse(wasm.playground_status_text()).current.text;
  });
  await page.waitForTimeout(3500);
  assert.equal(await page.locator("#editor-status").textContent(), "", "ordinary status does not duplicate the page's announcements");
  assert.equal(await page.locator("#copy-editor-status").isEnabled(), true, "the last nonempty status stays copyable after it expires");

  const statusAtCopy = await page.evaluate(async () => {
    const src = document.querySelector(".playground-embed")?.getAttribute("data-wasm-src");
    const wasm = await import(`${src}?retry=1`);
    return JSON.parse(wasm.playground_status_text()).current.text;
  });
  const expectedStatus = statusAtCopy || initialStatus;
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await page.locator("#copy-editor-status").click();
  await waitForCheck("Clipboard confirmation did not arrive", () =>
    document.getElementById("copy-editor-status-feedback")?.textContent === "Status copied"
  );
  const copiedText = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(copiedText, expectedStatus, "Copy carries the bridge's full shown status after it expires");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "copy-editor-status", "Copy keeps keyboard focus");
  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const reflow = await page.evaluate(() => {
    const row = document.querySelector(".editor-status-controls");
    const button = document.getElementById("copy-editor-status");
    const feedback = document.getElementById("copy-editor-status-feedback");
    return {
      overflows: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      viewport: document.documentElement.clientWidth,
      page: document.documentElement.scrollWidth,
      row: row?.getBoundingClientRect().toJSON(),
      button: button?.getBoundingClientRect().toJSON(),
      feedback: feedback?.getBoundingClientRect().toJSON(),
      statusFits: [row, button, feedback].every((element) => {
        const bounds = element?.getBoundingClientRect();
        return bounds && bounds.left >= 0 && bounds.right <= document.documentElement.clientWidth;
      }),
    };
  });
  assert.equal(reflow.statusFits, true, `visible clipboard feedback reflows at 390px with 200% text: ${JSON.stringify(reflow)}`);
  assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join("; ")}`);
  console.log("boot-check: OK — boot, bridge guard, status live region and clipboard round-tripped");
  await browser.close();
  browser = undefined;
  await verifyGameBundles(origin);
  await verifyMidiEvilPage(origin);
} finally {
  await browser?.close();
  server.close();
}
