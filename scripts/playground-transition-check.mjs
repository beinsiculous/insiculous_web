// Second-pass browser coverage for the playground's project transitions: recovery's dirty
// confirmation and in-flight input freeze, a picker scan that never answers, and the shared
// control guard every switch/reset/export/import/recovery runs through. Real wasm and
// IndexedDB throughout; the storage-boundary freezes below are test harnesses, never mocks.
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serveDist } from "./lib/serve-dist.mjs";
import { launchWebGpuChromium } from "./lib/webgpu-browser.mjs";
import {
  ANSWER_TIMEOUT_MS,
  FRESH_SLUG,
  SOURCE_SLUG,
  TARGET_SLUG,
  callBridge,
  changeSource,
  deferProjectScanOnReady,
  editScript,
  editorReady,
  freezeStoreReadCompletions,
  freshContext,
  oldPongArchive,
  open,
  ready,
  saveStatus,
  seedSource,
  startPlay,
  storedManifest,
  waitForProject,
} from "./lib/playground-scenarios.mjs";

const DIST = resolve(import.meta.dirname, "..", "dist");
const BUNDLED_PROJECTS = join(DIST, "playground", "v10", "assets", "projects");
const { server, port } = await serveDist(DIST);
const origin = `http://localhost:${port}`;
const browser = await launchWebGpuChromium();
const only = process.env.TRANSITION_ONLY;

/** No frame is delivered once `window.__freezeEditorFrames` is set, so the editor can never answer
 * a snapshot. `playground-ready` sets it, before the editor's first frame, unless told not to. */
function freezeEditorFrames({ freezeOnReady = true } = {}) {
  window.__freezeEditorFrames = false;
  const pendingFrames = [];
  if (freezeOnReady) {
    window.addEventListener("playground-ready", () => {
      window.__freezeEditorFrames = true;
    });
  }
  const requestFrame = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => {
    if (!window.__freezeEditorFrames) return requestFrame(callback);
    pendingFrames.push(callback);
    return 0;
  };
  window.__resumeEditorFrames = () => {
    window.__freezeEditorFrames = false;
    for (const callback of pendingFrames.splice(0)) {
      requestFrame(callback);
    }
  };
}

/** Hold a save in flight forever, so any drain the transition runs cannot finish. */
async function holdASaveInFlight(page, path) {
  await page.evaluate(() => {
    window.__freezeStoreWrites = true;
  });
  await editScript(page, path, "a save that never lands");
}

function controlStates(page) {
  return page.evaluate(() => {
    const control = (id) => document.getElementById(id);
    return {
      projectSelect: control("project-select")?.disabled,
      reset: control("reset-button")?.disabled,
      exportButton: control("export-button")?.disabled,
      importInput: control("import-input")?.disabled,
      recover: control("recover-button")?.disabled,
    };
  });
}

async function assertAllControlsDisabled(page, label) {
  assert.deepEqual(
    await controlStates(page),
    { projectSelect: true, reset: true, exportButton: true, importInput: true, recover: true },
    `${label} leaves every shared transition control disabled`
  );
}

async function openClassicWithNewerSource(context, marker) {
  const seed = await open(context, origin, "/playground/parked/");
  await seedSource(seed);
  const migrated = await open(context, origin, `/playground/?project=${SOURCE_SLUG}`);
  await waitForProject(migrated, TARGET_SLUG);
  await migrated.close();
  await changeSource(seed, 2, marker);
  return seed;
}

const results = [];
async function scenario(name, body) {
  if (only && !name.includes(only)) return;
  const context = await freshContext(browser);
  const started = Date.now();
  try {
    await body(context);
    results.push(true);
    console.log(`run: passed  ${name}  (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  } catch (error) {
    results.push(false);
    console.error(`run: failed  ${name}\n${error.stack ?? error.message}`);
  } finally {
    await context.close();
  }
}

try {
  await scenario("recovery confirms dirty work, freezes input while it copies, and navigates after the commit", async (context) => {
    await openClassicWithNewerSource(context, "newer source state");
    const page = await open(context, origin, `/playground/?project=${TARGET_SLUG}`, deferProjectScanOnReady, {
      armOnReady: false,
    });
    await ready(page);
    assert.equal(await page.locator("#recover-button").isVisible(), true);

    // A queued Command-panel mutation on a clean project settles through the barrier before
    // recovery checks dirty state, so it cannot skip the discard prompt.
    const dock = page.locator("#dock");
    if ((await dock.getAttribute("open")) === null) await dock.locator("summary").click();
    await page.locator("#command-input").fill("create empty QueuedEdit");
    await page.locator("#command-input").press("Enter");
    const queuedDialog = page.waitForEvent("dialog");
    const queuedRecover = page.locator("#recover-button").click();
    const queuedConfirm = await queuedDialog;
    assert.match(queuedConfirm.message(), /unsaved changes/i);
    await queuedConfirm.dismiss();
    await queuedRecover;
    assert.equal(new URL(page.url()).searchParams.get("project"), TARGET_SLUG);
    assert.equal(await storedManifest(page, "pong-recovered"), null);

    await editScript(page, "assets/scripts/paddle.rhai", "unsaved in the textarea", { save: false });
    const dirtyValue = await page.locator("#script-source").inputValue();
    assert.match(dirtyValue, /unsaved in the textarea/);
    // Focus the live Winit canvas before recovery so the freeze must cover the replaced canvas.
    await page.locator("#game-canvas").focus();
    assert.equal(
      await page.evaluate(() => document.activeElement?.id),
      "game-canvas",
      "live canvas accepts focus before recovery"
    );

    // Cancelling makes no engine call and keeps the page, its text and its project.
    const cancelDialog = page.waitForEvent("dialog");
    const cancelledClick = page.locator("#recover-button").click();
    const cancelled = await cancelDialog;
    assert.match(cancelled.message(), /unsaved changes/i);
    await cancelled.dismiss();
    await cancelledClick;
    assert.equal(new URL(page.url()).searchParams.get("project"), TARGET_SLUG);
    assert.equal(await page.locator("#script-source").inputValue(), dirtyValue, "cancel loses no text");
    assert.equal(await storedManifest(page, "pong-recovered"), null, "cancel creates no copy");
    assert.equal(await page.locator("#recover-button").isVisible(), true);

    // Recovery refuses while an asset import is in flight, then runs once it finishes.
    const soundPath = join(mkdtempSync(join(tmpdir(), "recovery-lock-")), "ping.wav");
    writeFileSync(soundPath, Buffer.from("not-a-valid-wav"));
    await page.evaluate(() => {
      const originalArrayBuffer = File.prototype.arrayBuffer;
      window.__holdFileRead = true;
      window.__releaseFileRead = () => {};
      File.prototype.arrayBuffer = function (...args) {
        if (!window.__holdFileRead) return originalArrayBuffer.apply(this, args);
        return new Promise((resolve) => {
          window.__releaseFileRead = () => {
            window.__holdFileRead = false;
            resolve(originalArrayBuffer.apply(this, args));
          };
        });
      };
    });
    await page.setInputFiles("#import-file-input", soundPath);
    await page.waitForFunction(() => document.getElementById("import-file-input")?.disabled === true, null, {
      polling: 20,
      timeout: 5_000,
    });
    await page.locator("#recover-button").click();
    assert.match(await page.locator("#playground-banner").innerText(), /Wait for the current operation to finish/);
    assert.equal(new URL(page.url()).searchParams.get("project"), TARGET_SLUG);
    assert.equal(await storedManifest(page, "pong-recovered"), null);
    await page.evaluate(() => window.__releaseFileRead());
    await page.waitForFunction(() => document.getElementById("import-file-input")?.disabled === false, null, {
      polling: 20,
      timeout: ANSWER_TIMEOUT_MS,
    });

    // Accepting discards the acknowledged text through the normal copy and navigation — with
    // the stable stage and dock inert, and Save and asset import disabled. The copy's first store
    // read is held until the freeze has been observed: a finished copy navigates away at once,
    // and how long a copy takes is the machine's business.
    await page.evaluate(() => {
      window.__deferProjectScan = true;
    });
    const acceptDialog = page.waitForEvent("dialog");
    const acceptedClick = page.locator("#recover-button").click();
    const accepted = await acceptDialog;
    assert.match(accepted.message(), /unsaved changes/i);
    await accepted.accept();
    await acceptedClick;
    await page.waitForFunction(
      () =>
        document.querySelector(".playground-embed .stage")?.inert === true &&
        document.getElementById("dock")?.inert === true,
      null,
      { polling: 20, timeout: 10_000 }
    );
    assert.equal(await page.locator("#import-file-input").isDisabled(), true, "asset import is disabled during recovery");
    assert.equal(await page.locator("#save-button").isDisabled(), true, "Save is disabled during recovery");
    assert.equal(await page.locator("#play-button").isDisabled(), true, "Play is disabled during recovery");
    await page.waitForFunction(
      () => /Recovering the latest old Pong data/.test(document.getElementById("migration-note")?.textContent ?? ""),
      null,
      { polling: 20, timeout: 10_000 }
    );
    await page.evaluate(() => document.getElementById("game-canvas")?.focus());
    assert.notEqual(
      await page.evaluate(() => document.activeElement?.id),
      "game-canvas",
      "live canvas cannot be focused while stage is inert during recovery"
    );
    await page.keyboard.type("this must not land");
    assert.equal(await page.locator("#script-source").inputValue(), dirtyValue, "input is frozen while the copy is made");
    assert.ok(await page.evaluate(() => window.__deferredScans.length > 0), "the copy was still being made");
    await page.evaluate(() => window.__releaseProjectScan());

    await waitForProject(page, "pong-recovered", 120_000);
    const copiedPaddle = await callBridge(page, "playground_read_file", "assets/scripts/paddle.rhai");
    assert.match(copiedPaddle, /newer source state/);
  });

  await scenario("a picker scan that never answers leaves Export and the active project usable", async (context) => {
    const seed = await open(context, origin, "/playground/parked/");
    await seedSource(seed);

    const page = await open(context, origin, `/playground/?project=${FRESH_SLUG}`, freezeStoreReadCompletions, {
      freezeScanOnReady: true,
    });
    await editorReady(page);
    // The engine clears the line once as its renderer starts, and the page then puts it back. The
    // scan never answers here, so the line it comes back to is the one it keeps.
    await page.waitForFunction(() => document.getElementById("game-loading").textContent.trim() === "Reading projects…",
      null, { timeout: ANSWER_TIMEOUT_MS });
    assert.equal(await page.locator("#project-select").isDisabled(), true, "the picker waits for the scan");
    assert.equal(await page.locator("#project-select-data option").count(), 0, "no placeholder rows are shown");
    assert.equal(await page.locator("#project-select").inputValue(), "", "pending scan does not select a Rust game");
    assert.equal(
      (await page.locator("#project-select option:checked").textContent()).trim(),
      "Reading projects…"
    );
    assert.equal(await page.locator("#recover-button").isDisabled(), true);
    assert.equal(await page.locator("#reset-button").isDisabled(), true);
    assert.equal(await page.locator("#export-button").isEnabled(), true, "Export does not wait for the scan");
    assert.equal(await page.locator("#import-input").isEnabled(), true, "Import does not wait for the scan");

    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: ANSWER_TIMEOUT_MS }),
      page.locator("#export-button").click(),
    ]);
    assert.equal(download.suggestedFilename(), "tong.zip", "Export rescues the active project");
    await editScript(page, "assets/scripts/tong.rhai", "saved while the scan is pending");
    await saveStatus(page, "Saved in this browser");

    const popupPromise = page.waitForEvent("popup", { timeout: ANSWER_TIMEOUT_MS });
    await page.locator("#play-button").click();
    const popup = await popupPromise;
    await popup.waitForFunction(() => (document.getElementById("preview-project")?.textContent ?? "").trim() !== "", null, {
      polling: 250,
      timeout: 120_000,
    });
    assert.equal((await popup.locator("#preview-project").textContent()).trim(), FRESH_SLUG, "the URL slug names the preview");
    await popup.close();
    await page.close();

    // A failed transition after the pending scan restores only what the scan proved.
    const second = await open(context, origin, `/playground/?project=${FRESH_SLUG}`, freezeStoreReadCompletions, {
      freezeScanOnReady: true,
    });
    await editorReady(second);
    await startPlay(second);
    await second.locator("#export-button").click();
    await second.waitForFunction(
      () => (document.getElementById("playground-banner")?.textContent ?? "").length > 0,
      null,
      { polling: 50, timeout: 20_000 }
    );
    await second.waitForFunction(() => document.getElementById("export-button")?.disabled === false, null, {
      polling: 20,
      timeout: 20_000,
    });
    assert.equal(await second.locator("#project-select").isDisabled(), true, "a failed export leaves the picker disabled");
    assert.equal(await second.locator("#recover-button").isDisabled(), true);
    assert.equal(await second.locator("#reset-button").isDisabled(), true);
  });

  await scenario("every transition guards the same controls and restores only what the scan proved", async (context) => {
    // Export holds the shared controls until its snapshot settles.
    const exportPage = await open(context, origin, `/playground/?project=${FRESH_SLUG}`, freezeEditorFrames, {
      freezeOnReady: false,
    });
    await ready(exportPage);
    await exportPage.evaluate(() => {
      window.__freezeEditorFrames = true;
    });
    // The freeze stops future frames; one already queued must pass before Export asks for one.
    await exportPage.waitForTimeout(150);
    // A page whose frames are frozen never satisfies Playwright's stability check, so the
    // click is dispatched in the page; the disabled state is what this step proves.
    await exportPage.evaluate(() => document.getElementById("export-button").click());
    await exportPage.waitForFunction(() => document.getElementById("export-button")?.disabled === true, null, {
      polling: 20,
      timeout: 5_000,
    });
    await assertAllControlsDisabled(exportPage, "Export");
    await exportPage.close();

    // Switch disables them synchronously, then waits on the in-flight save its drain owes.
    const switchPage = await open(context, origin, `/playground/?project=${FRESH_SLUG}`, freezeStoreReadCompletions);
    await ready(switchPage);
    await holdASaveInFlight(switchPage, "assets/scripts/tong.rhai");
    switchPage.once("dialog", (dialog) => dialog.accept());
    await switchPage.selectOption("#project-select", "examples");
    await assertAllControlsDisabled(switchPage, "Switch");
    await switchPage.close();

    // Import holds them until its awaited archive-destination read answers.
    const archivePath = join(mkdtempSync(join(tmpdir(), "old-pong-")), "pong.zip");
    writeFileSync(archivePath, oldPongArchive(join(BUNDLED_PROJECTS, SOURCE_SLUG)));
    const importPage = await open(context, origin, `/playground/?project=${FRESH_SLUG}`, freezeStoreReadCompletions);
    await ready(importPage);
    await importPage.evaluate(() => {
      window.__freezeStoreReads = true;
    });
    await importPage.setInputFiles("#import-input", archivePath);
    await importPage.waitForFunction(() => document.getElementById("import-input")?.disabled === true, null, {
      polling: 20,
      timeout: 5_000,
    });
    await assertAllControlsDisabled(importPage, "Import");
    await importPage.close();

    // Reset disables them the same way, then waits on the in-flight save its drain owes.
    await openClassicWithNewerSource(context, "reset guard source");
    const resetPage = await open(context, origin, `/playground/?project=${TARGET_SLUG}`, freezeStoreReadCompletions);
    await ready(resetPage);
    assert.equal(await resetPage.locator("#reset-button").innerText(), "Delete project");
    await holdASaveInFlight(resetPage, "assets/scripts/paddle.rhai");
    const resetDialog = resetPage.waitForEvent("dialog");
    const resetClick = resetPage.locator("#reset-button").click();
    const dialog = await resetDialog;
    assert.match(dialog.message(), /unsaved changes/i);
    assert.match(dialog.message(), /delete/i);
    await dialog.accept();
    await resetClick;
    await assertAllControlsDisabled(resetPage, "Reset");
    await resetPage.close();
  });

  await scenario("a late project scan resolving during Export keeps every transition control disabled until Export finishes", async (context) => {
    const page = await context.newPage();
    await page.addInitScript(deferProjectScanOnReady);
    await page.addInitScript(freezeEditorFrames);
    await page.goto(`${origin}/playground/?project=${FRESH_SLUG}`);
    await editorReady(page);
    await page.waitForFunction(() => window.__deferredScans.length > 0, null, {
      polling: 20,
      timeout: ANSWER_TIMEOUT_MS,
    });
    await page.waitForTimeout(150);

    await page.evaluate(() => document.getElementById("export-button").click());
    await page.waitForFunction(() => document.getElementById("export-button")?.disabled === true, null, {
      polling: 20,
      timeout: 5_000,
    });
    await assertAllControlsDisabled(page, "Export before late scan settles");

    await page.evaluate(() => window.__releaseProjectScan());
    await page.waitForFunction(() => document.querySelectorAll("#project-select-data option").length > 0, null, {
      polling: 20,
      timeout: ANSWER_TIMEOUT_MS,
    });
    await assertAllControlsDisabled(page, "Late scan resolving during Export");

    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: ANSWER_TIMEOUT_MS }),
      page.evaluate(() => window.__resumeEditorFrames()),
    ]);
    assert.equal(download.suggestedFilename(), `${FRESH_SLUG}.zip`);
    await page.waitForFunction(() => document.getElementById("export-button")?.disabled === false, null, {
      polling: 20,
      timeout: ANSWER_TIMEOUT_MS,
    });
    assert.equal(await page.locator("#project-select").isEnabled(), true, "picker enables once Export finishes");
    assert.equal(await page.locator("#import-input").isEnabled(), true);
  });
} finally {
  await browser.close();
  server.close();
}

assert.ok(results.length > 0, `no transition scenarios match ${JSON.stringify(only)}`);
const passed = results.filter(Boolean).length;
console.log(`playground transition browser test: ${passed} of ${results.length} passed`);
process.exitCode = passed === results.length ? 0 : 1;
