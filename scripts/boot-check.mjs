// Verify /playground/ boots headless with SwiftShader WebGPU and answers bridge exports.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { serveDist } from "./lib/serve-dist.mjs";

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

  await page.goto(`${origin}/playground/`);
  await page.waitForFunction(() => window.__playgroundReady === true, null, { timeout: BOOT_TIMEOUT_MS });

  const state = await page.evaluate(async () => {
    const src = document.querySelector(".playground-embed")?.getAttribute("data-wasm-src");
    if (!src) throw new Error("missing .playground-embed[data-wasm-src]");
    const wasm = await import(src);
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

  assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join("; ")}`);
  assert.equal(state.status, "", `expected cleared status line, got ${JSON.stringify(state.status)}`);
  assert.equal(state.compatibilityHidden, true, "expected compatibility panel to stay hidden");
  assert.equal(state.saveDisabled, false, "expected save button to enable on playground-ready");
  console.log("boot-check: OK — /playground/ booted and bridge guard round-tripped");
} finally {
  await browser?.close();
  server.close();
}
