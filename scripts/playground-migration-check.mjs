// Real-browser cutover coverage for the Tong playground re-pin: fresh Tong playing, old-Pong
// migration, concurrent boots, changed-source recovery, reset suppression, old-archive import,
// failure independence and current-only saves, and the ~40 MiB source measurement. Every
// scenario gets a fresh browser context except the tabs that deliberately share one. The real
// v9 wasm and IndexedDB run throughout; nothing mocks the engine's bridge.
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serveDist } from "./lib/serve-dist.mjs";
import { launchWebGpuChromium } from "./lib/webgpu-browser.mjs";
import {
  ANSWER_TIMEOUT_MS,
  BOOT_TIMEOUT_MS,
  FRESH_SLUG,
  LARGE_ASSET_PATH,
  SOURCE_SLUG,
  TARGET_SLUG,
  assertAxeClean,
  assertNoSidewaysScroll,
  callBridge,
  changeSource,
  command,
  editScript,
  entityPosition,
  freshContext,
  manifestFor,
  oldPongArchive,
  open,
  readRawRecords,
  ready,
  recordsFor,
  saveStatus,
  seedLargeSource,
  seedSource,
  sourceManifest,
  startPlay,
  storedFileDigest,
  textOf,
  timedBridge,
  utf8,
  waitForProject,
  writeRawRecords,
} from "./lib/playground-scenarios.mjs";

const DIST = resolve(import.meta.dirname, "..", "dist");
const BUNDLE_V9_PROJECTS = join(DIST, "playground", "v9", "assets", "projects");
const LARGE_SOURCE_BYTES = 40 * 1024 * 1024;

const { server, port } = await serveDist(DIST);
const origin = `http://localhost:${port}`;
const browser = await launchWebGpuChromium();
const measurements = {};
// MIGRATION_ONLY filters scenario names for a direct local run; the gate runs all cases.
const only = process.env.MIGRATION_ONLY;

async function waitForOwnerCard(page) {
  await page.waitForFunction(() => document.getElementById("owner-card")?.hidden === false, null, {
    timeout: ANSWER_TIMEOUT_MS,
    polling: 250,
  });
  return page.evaluate(() => document.getElementById("owner-card").textContent.replace(/\s+/g, " "));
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
  await scenario("fresh Tong opens and plays the real Rhai match", async (context) => {
    const page = await open(context, origin, `/playground/?project=${FRESH_SLUG}`);
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await ready(page);

    const entries = await callBridge(page, "playground_refresh_project_list");
    assert.ok(entries.some((entry) => entry.manifest.slug === FRESH_SLUG), "fresh Tong is a picker row");
    assert.ok(!entries.some((entry) => entry.manifest.slug === TARGET_SLUG), "no source saves means no Classic row");
    assert.ok(!entries.some((entry) => entry.manifest.slug === SOURCE_SLUG), "the bundled source baseline stays hidden");

    await startPlay(page);
    const before = await entityPosition(page, "Left Tong");
    // The command line took the focus; the game hears keys only with the canvas focused.
    await page.locator("#game-canvas").click();
    await page.keyboard.down("w");
    await page.waitForTimeout(750);
    await page.keyboard.up("w");
    const after = await entityPosition(page, "Left Tong");
    assert.ok(after[1] > before[1] + 1, `Left Tong moved up through its Rhai rules: ${before} -> ${after}`);
    assert.deepEqual(await callBridge(page, "playground_script_errors"), [], "no script errors");
    assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join("; ")}`);
  });

  await scenario("the picker labels only the migrate-on-open target", async (context) => {
    const seed = await open(context, origin, "/playground/parked/");
    await seedSource(seed);
    const page = await open(context, origin, `/playground/?project=${FRESH_SLUG}`);
    await ready(page);

    const entries = await callBridge(page, "playground_refresh_project_list");
    const freshRow = entries.find((entry) => entry.manifest.slug === FRESH_SLUG);
    assert.equal(freshRow.migration.needs_migration, true, "the fresh row shares the relationship status");
    assert.equal(freshRow.migration.target, TARGET_SLUG);

    const options = await page.locator("#project-select-data option").evaluateAll((elements) =>
      elements.map((element) => ({ value: element.value, text: element.textContent }))
    );
    const freshOption = options.find((option) => option.value === FRESH_SLUG);
    const targetOption = options.find((option) => option.value === TARGET_SLUG);
    assert.ok(freshOption, "fresh Tong is a picker row");
    assert.ok(targetOption, "the migrate-on-open target is a picker row");
    assert.equal(freshOption.text, "Tong", "fresh Tong keeps its own name");
    assert.equal(
      targetOption.text,
      "Pong Classic — migrate your saved Pong",
      "only the target row advertises the migration"
    );
  });

  await scenario("saved old-Pong edits become a complete self-contained Classic while Tong stays independent", async (context) => {
    const seed = await open(context, origin, "/playground/parked/");
    await seedSource(seed);
    const before = await readRawRecords(seed);

    const page = await open(context, origin, `/playground/?project=${SOURCE_SLUG}`);
    await waitForProject(page, TARGET_SLUG);

    const after = await readRawRecords(seed);
    const classic = manifestFor(after, TARGET_SLUG);
    assert.ok(classic, "the Classic was created");
    assert.equal(classic.self_contained, true, "the Classic is self-contained");
    assert.equal(classic.entry_scene, "assets/scenes/pong.scene.ron", "the explicit old entry scene travels");
    const classicFiles = recordsFor(after, TARGET_SLUG);
    assert.ok(classicFiles.some((record) => record.path === "assets/scenes/pong.scene.ron"), "the complete baseline is present");
    const paddle = classicFiles.find((record) => record.path === "assets/scripts/paddle.rhai");
    assert.match(textOf(paddle), /source edit/, "the saved edit became the Classic's");

    assert.deepEqual(recordsFor(after, SOURCE_SLUG), recordsFor(before, SOURCE_SLUG), "source bytes and revisions are unchanged");
    assert.deepEqual(manifestFor(after, SOURCE_SLUG), manifestFor(before, SOURCE_SLUG), "the source manifest is unchanged");
    assert.ok(!manifestFor(after, FRESH_SLUG), "Tong keeps no stored state through a migration");

    await page.close();
    const tong = await open(context, origin, `/playground/?project=${FRESH_SLUG}`);
    await ready(tong);
  });

  await scenario("a live source owner defers the other boot, and the canonical redirect keeps unrelated parameters", async (context) => {
    const seed = await open(context, origin, "/playground/parked/");
    await seedSource(seed);

    const owner = await context.newPage();
    const gate = Promise.withResolvers();
    const requested = Promise.withResolvers();
    await owner.route("**/playground/v9/game.js*", async (route) => {
      requested.resolve();
      await gate.promise;
      await route.continue();
    });
    await owner.goto(`${origin}/playground/?project=${SOURCE_SLUG}&lang=fr`);
    // The glue is asked for only after the boot lock is held, so the owner owns the source now.
    await requested.promise;

    const loser = await open(context, origin, `/playground/?project=${SOURCE_SLUG}`);
    assert.match(await waitForOwnerCard(loser), /“pong” is open in another tab or window/);
    assert.equal(await loser.locator(".playground-embed .stage").isHidden(), true, "the loser never started");

    gate.resolve();
    await waitForProject(owner, TARGET_SLUG);
    const ownerUrl = new URL(owner.url());
    assert.equal(ownerUrl.searchParams.get("lang"), "fr", "the canonical redirect keeps unrelated parameters");
    assert.equal(ownerUrl.searchParams.get("project"), TARGET_SLUG);

    // Work written between the loser's deferral and its retry is never overwritten.
    await changeSource(seed, 2, "work written while deferred");
    // The owner keeps the Classic's lock until it goes; closing it is the visitor's move.
    await owner.close();
    await loser.click("#owner-card-retry");
    await waitForProject(loser, TARGET_SLUG);
    const records = await readRawRecords(seed);
    assert.match(textOf(recordsFor(records, TARGET_SLUG).find((record) => record.path === "assets/scripts/paddle.rhai")), /source edit/);
    assert.doesNotMatch(
      textOf(recordsFor(records, TARGET_SLUG).find((record) => record.path === "assets/scripts/paddle.rhai")),
      /work written while deferred/,
      "the losing migrator never overwrote the winner's Classic"
    );
    assert.match(
      textOf(recordsFor(records, SOURCE_SLUG).find((record) => record.path === "assets/scripts/paddle.rhai")),
      /work written while deferred/,
      "the intervening source work survives"
    );
  });

  await scenario("a changed source leaves Classic untouched and the real picker recovers the first free copy", async (context) => {
    const seed = await open(context, origin, "/playground/parked/");
    await seedSource(seed);
    const migrated = await open(context, origin, `/playground/?project=${SOURCE_SLUG}`);
    await waitForProject(migrated, TARGET_SLUG);
    // The migration page holds the Classic's lock; close it before opening the Classic again.
    await migrated.close();

    await changeSource(seed, 2, "later edit");
    const classicBefore = await readRawRecords(seed);

    const page = await open(context, origin, `/playground/?project=${TARGET_SLUG}`);
    await ready(page);
    const entries = await callBridge(page, "playground_refresh_project_list");
    const classicRow = entries.find((entry) => entry.manifest.slug === TARGET_SLUG);
    assert.equal(classicRow.migration.recovery_available, true, "the picker offers recovery from the returned fields");
    assert.equal(await page.locator("#recover-button").isVisible(), true, "the recovery control is shown");
    assert.match(await page.locator("#recover-button").innerText(), /Newer old Pong data — recover as a copy/);
    assert.equal(
      await page.getByRole("button", { name: "Newer old Pong data — recover as a copy" }).count(),
      1,
      "the visible recovery button has its accessible name"
    );
    assert.equal(await page.locator("#migration-note").getAttribute("role"), "status");
    await assertAxeClean(page, "changed-source recovery state");
    await assertNoSidewaysScroll(page, "changed-source recovery state");

    await page.locator("#recover-button").click();
    await waitForProject(page, "pong-recovered");
    const after = await readRawRecords(page);
    const copy = manifestFor(after, "pong-recovered");
    assert.equal(copy.self_contained, true, "the copy is a normal complete project");
    assert.match(textOf(recordsFor(after, "pong-recovered").find((record) => record.path === "assets/scripts/paddle.rhai")), /later edit/);

    assert.deepEqual(
      recordsFor(after, TARGET_SLUG),
      recordsFor(classicBefore, TARGET_SLUG),
      "Classic's files are untouched by a recovery"
    );
    assert.deepEqual(
      manifestFor(after, TARGET_SLUG).compatibility.consumed,
      manifestFor(classicBefore, TARGET_SLUG).compatibility.consumed,
      "Classic's consumed stamp is untouched"
    );
    assert.notDeepEqual(manifestFor(after, TARGET_SLUG).compatibility.recovered, null, "the notice clears with the recovered stamp");

    // A later source change creates the next free copy, never over the first.
    await changeSource(seed, 3, "third edit");
    const again = await open(context, origin, `/playground/?project=${TARGET_SLUG}`);
    await ready(again);
    await again.locator("#recover-button").click();
    await waitForProject(again, "pong-recovered-2");
    const third = await readRawRecords(again);
    assert.match(textOf(recordsFor(third, "pong-recovered-2").find((record) => record.path === "assets/scripts/paddle.rhai")), /third edit/);
    assert.match(textOf(recordsFor(third, "pong-recovered").find((record) => record.path === "assets/scripts/paddle.rhai")), /later edit/);

    // Deleting a non-Classic stored-only copy navigates directly to a surviving bundled project.
    assert.equal(await again.locator("#reset-button").isVisible(), true);
    assert.equal(await again.locator("#reset-button").innerText(), "Delete project");
    const deleteCopyDialog = again.waitForEvent("dialog");
    const deleteCopyClick = again.locator("#reset-button").click();
    const copyDialog = await deleteCopyDialog;
    assert.match(copyDialog.message(), /Permanently delete/);
    assert.match(copyDialog.message(), /no bundled copy/);
    await copyDialog.accept();
    await deleteCopyClick;
    await again.waitForURL(
      (url) => ["examples", "tong", "game-template"].includes(url.searchParams.get("project") ?? ""),
      { timeout: BOOT_TIMEOUT_MS }
    );
    await ready(again);
    const afterCopyDelete = await readRawRecords(seed);
    assert.ok(!manifestFor(afterCopyDelete, "pong-recovered-2"), "deleted recovery copy is gone");
    assert.ok(manifestFor(afterCopyDelete, "pong-recovered"), "sibling recovery copy remains");
  });

  await scenario("resetting Classic preserves the source, suppresses auto-migration and still allows explicit recovery", async (context) => {
    const seed = await open(context, origin, "/playground/parked/");
    await seedSource(seed);
    const migrated = await open(context, origin, `/playground/?project=${SOURCE_SLUG}`);
    await waitForProject(migrated, TARGET_SLUG);
    await migrated.close();
    const before = await readRawRecords(seed);

    const page = await open(context, origin, `/playground/?project=${TARGET_SLUG}`);
    await ready(page);
    assert.equal(await page.locator("#reset-button").innerText(), "Delete project");
    const deleteDialog = page.waitForEvent("dialog");
    const deleteClick = page.locator("#reset-button").click();
    const dialog = await deleteDialog;
    assert.match(dialog.message(), /Delete/);
    assert.match(dialog.message(), /saved Pong/);
    await dialog.accept();
    await deleteClick;
    await waitForProject(page, FRESH_SLUG);

    const afterReset = await readRawRecords(seed);
    assert.deepEqual(recordsFor(afterReset, SOURCE_SLUG), recordsFor(before, SOURCE_SLUG), "reset keeps the source bytes and revisions");
    assert.deepEqual(manifestFor(afterReset, SOURCE_SLUG), manifestFor(before, SOURCE_SLUG), "reset keeps the source manifest");
    const suppressed = manifestFor(afterReset, TARGET_SLUG);
    assert.equal(suppressed.compatibility.suppressed, true, "reset writes the suppression marker");
    assert.equal(recordsFor(afterReset, TARGET_SLUG).length, 0, "reset empties the Classic's files");
    // The reset took the page to Tong and that document holds Tong's lock.
    await page.close();

    const sourceUrl = await open(context, origin, `/playground/?project=${SOURCE_SLUG}`);
    await waitForProject(sourceUrl, FRESH_SLUG);
    assert.equal(
      manifestFor(await readRawRecords(seed), TARGET_SLUG).compatibility.suppressed,
      true,
      "a later old-source boot does not auto-migrate"
    );

    await changeSource(seed, 2, "after reset");
    await sourceUrl.reload();
    await ready(sourceUrl);
    assert.equal(await sourceUrl.locator("#recover-button").isVisible(), true, "a later source write still offers explicit recovery");
    await sourceUrl.locator("#recover-button").click();
    await waitForProject(sourceUrl, "pong-recovered");
    assert.match(
      textOf(recordsFor(await readRawRecords(seed), "pong-recovered").find((record) => record.path === "assets/scripts/paddle.rhai")),
      /after reset/
    );

    // A later write to the Classic's own paths (a stale tab's save) leaves the marker in
    // place: put upserts a manifest only when the store has none.
    await writeRawRecords(seed, {
      files: [
        {
          project: TARGET_SLUG,
          path: "assets/scripts/stale.rhai",
          bytes: utf8("// a stale tab's save\n"),
          revision: 1,
          bundle_version: "v9",
          deleted: false,
        },
      ],
    });
    assert.equal(
      manifestFor(await readRawRecords(seed), TARGET_SLUG).compatibility.suppressed,
      true,
      "subsequent saves preserve the suppression metadata"
    );
  });

  await scenario("an old archive imports to the first free Classic slug and fences its exact destination", async (context) => {
    const archivePath = join(mkdtempSync(join(tmpdir(), "old-pong-")), "pong.zip");
    writeFileSync(archivePath, oldPongArchive(join(BUNDLE_V9_PROJECTS, SOURCE_SLUG)));

    const tong = await open(context, origin, `/playground/?project=${FRESH_SLUG}`);
    await ready(tong);

    const holder = await open(context, origin, "/playground/parked/");
    await holder.evaluate(() => {
      window.__held = false;
      navigator.locks.request("beinsiculous.playground:pong-classic", { ifAvailable: true }, (lock) => {
        window.__held = Boolean(lock);
        return new Promise(() => {});
      });
    });
    await holder.waitForFunction(() => window.__held === true, null, { timeout: ANSWER_TIMEOUT_MS, polling: 100 });

    await tong.setInputFiles("#import-input", archivePath);
    await tong.waitForFunction(
      () =>
        /“pong-classic” is open in another tab or window — close it before importing over it/.test(
          document.getElementById("playground-banner")?.textContent ?? ""
        ),
      null,
      { timeout: ANSWER_TIMEOUT_MS, polling: 250 }
    );
    assert.ok(tong.url().includes(`?project=${FRESH_SLUG}`), "the refused import stayed on Tong");
    await holder.close();
    // A closed page's lock is let go some time after close() returns.
    await tong.waitForFunction(
      async () => !(await navigator.locks.query()).held.some((lock) => lock.name === "beinsiculous.playground:pong-classic"),
      null,
      { timeout: ANSWER_TIMEOUT_MS, polling: 100 }
    );

    await tong.setInputFiles("#import-input", archivePath);
    await waitForProject(tong, TARGET_SLUG);
    await tong.setInputFiles("#import-input", archivePath);
    await waitForProject(tong, "pong-recovered");
    await tong.setInputFiles("#import-input", archivePath);
    await waitForProject(tong, "pong-recovered-2");

    const records = await readRawRecords(tong);
    assert.ok(!manifestFor(records, FRESH_SLUG), "fresh Tong is never overwritten by an old archive");
    assert.match(textOf(recordsFor(records, TARGET_SLUG).find((record) => record.path === "assets/scripts/paddle.rhai")), /old archive edit/);
  });

  await scenario("corrupt and quota-failing sources leave fresh Tong and unrelated projects usable", async (context) => {
    const seed = await open(context, origin, "/playground/parked/");
    await writeRawRecords(seed, {
      projects: [sourceManifest()],
      files: [
        {
          project: SOURCE_SLUG,
          path: "assets/scripts/paddle.rhai",
          bytes: utf8("// corrupt record\n"),
          revision: "one",
          bundle_version: "v8",
          deleted: false,
        },
      ],
    });

    const tong = await open(context, origin, `/playground/?project=${FRESH_SLUG}`);
    await ready(tong);
    const entries = await callBridge(tong, "playground_refresh_project_list");
    const freshRow = entries.find((entry) => entry.manifest.slug === FRESH_SLUG);
    assert.match(freshRow.migration.unavailable_reason ?? "", /could not be read/);
    assert.match(await tong.locator("#migration-note").innerText(), /could not be read/);
    assert.equal(await tong.locator("#migration-note").getAttribute("role"), "status");
    assert.equal(
      await tong.getByRole("status").filter({ hasText: "could not be read" }).count(),
      1,
      "the unavailable reason is an exposed status region"
    );
    await assertAxeClean(tong, "corrupt-source migration state");
    await assertNoSidewaysScroll(tong, "corrupt-source migration state");
    assert.equal(await tong.locator("#recover-button").isHidden(), true, "no recovery is offered over a corrupt source");
    await startPlay(tong);
    assert.deepEqual(await callBridge(tong, "playground_script_errors"), [], "fresh Tong still plays");
    // The redirected old URL will land on Tong, so this page must let go of Tong's lock.
    await tong.close();

    const oldUrl = await open(context, origin, `/playground/?project=${SOURCE_SLUG}`);
    await waitForProject(oldUrl, FRESH_SLUG);
    assert.ok(!manifestFor(await readRawRecords(seed), TARGET_SLUG), "a corrupt source never auto-migrates");
    await oldUrl.close();

    // A readable source whose migration write meets a quota refusal: the boot still lands
    // on fresh Tong, and no partial Classic is left behind.
    await writeRawRecords(seed, {
      files: [
        {
          project: SOURCE_SLUG,
          path: "assets/scripts/paddle.rhai",
          bytes: utf8("// readable source\n"),
          revision: 1,
          bundle_version: "v8",
          deleted: false,
        },
      ],
    });

    // Quota failure at the browser storage boundary: writes to the store fail, reads do not.
    const quota = await context.newPage();
    await quota.addInitScript(() => {
      const originalPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "files" || this.name === "projects") {
          throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        }
        return originalPut.apply(this, args);
      };
    });
    await quota.goto(`${origin}/playground/?project=${SOURCE_SLUG}`);
    await waitForProject(quota, FRESH_SLUG);
    await startPlay(quota);
    assert.deepEqual(await callBridge(quota, "playground_script_errors"), [], "fresh Tong still plays when the store refuses writes");
    assert.ok(!manifestFor(await readRawRecords(seed), TARGET_SLUG), "a quota-failing migration writes no Classic");

    const unrelated = await open(context, origin, "/playground/?project=game-template");
    await ready(unrelated);
  });

  await scenario("later Classic, Tong and recovery saves write only their current slugs", async (context) => {
    const seed = await open(context, origin, "/playground/parked/");
    await seedSource(seed);
    const migrated = await open(context, origin, `/playground/?project=${SOURCE_SLUG}`);
    await waitForProject(migrated, TARGET_SLUG);
    await migrated.close();
    await changeSource(seed, 2, "second source state");
    const sourceBefore = recordsFor(await readRawRecords(seed), SOURCE_SLUG);
    const classicBefore = recordsFor(await readRawRecords(seed), TARGET_SLUG);

    const tong = await open(context, origin, `/playground/?project=${FRESH_SLUG}`);
    await ready(tong);
    await editScript(tong, "assets/scripts/tong.rhai", "saved in Tong");
    await saveStatus(tong, "Saved in this browser");

    const classic = await open(context, origin, `/playground/?project=${TARGET_SLUG}`);
    await ready(classic);
    await classic.locator("#recover-button").click();
    await waitForProject(classic, "pong-recovered");
    await editScript(classic, "assets/scripts/paddle.rhai", "saved in recovery");
    await saveStatus(classic, "Saved in this browser");

    // Back to the Classic on the same page; the recovery copy's lock is released by the
    // navigation, and its save already landed in its own slug.
    await classic.goto(`${origin}/playground/?project=${TARGET_SLUG}`);
    await ready(classic);
    await editScript(classic, "assets/scripts/paddle.rhai", "saved in Classic");
    await saveStatus(classic, "Saved in this browser");

    const records = await readRawRecords(seed);
    assert.deepEqual(recordsFor(records, SOURCE_SLUG), sourceBefore, "no save reaches the old source");
    assert.match(textOf(recordsFor(records, FRESH_SLUG).find((record) => record.path === "assets/scripts/tong.rhai")), /saved in Tong/);
    assert.match(textOf(recordsFor(records, TARGET_SLUG).find((record) => record.path === "assets/scripts/paddle.rhai")), /saved in Classic/);
    assert.match(textOf(recordsFor(records, "pong-recovered").find((record) => record.path === "assets/scripts/paddle.rhai")), /saved in recovery/);
    assert.doesNotMatch(textOf(recordsFor(records, TARGET_SLUG).find((record) => record.path === "assets/scripts/paddle.rhai")), /saved in recovery/);
    assert.deepEqual(recordsFor(records, TARGET_SLUG).map((record) => record.path).sort(), classicBefore.map((record) => record.path).sort());
  });

  await scenario("a ~40 MiB source asset is measured through the real picker and recovery", async (context) => {
    const seed = await open(context, origin, "/playground/parked/");
    await writeRawRecords(seed, { projects: [sourceManifest()] });
    const seeded = await seedLargeSource(seed, LARGE_SOURCE_BYTES);

    const page = await open(context, origin, `/playground/?project=${FRESH_SLUG}`);
    await ready(page);

    const refresh = await timedBridge(page, "playground_refresh_project_list");
    const entries = refresh.result;
    const freshRow = entries.find((entry) => entry.manifest.slug === FRESH_SLUG);
    assert.equal(freshRow.migration.needs_migration, true, "the large source's state is read");

    const recover = await timedBridge(page, "playground_recover_source", TARGET_SLUG);
    const slug = recover.result;
    assert.ok(slug.startsWith("pong-recovered"), `the recovery named its copy: ${slug}`);
    await page.goto(`${origin}/playground/?project=${slug}`);
    await ready(page, BOOT_TIMEOUT_MS);

    const copyAsset = await storedFileDigest(page, slug, LARGE_ASSET_PATH);
    const sourceAsset = await storedFileDigest(page, SOURCE_SLUG, LARGE_ASSET_PATH);
    assert.deepEqual(copyAsset, seeded, "the complete large asset arrived byte for byte, with no archive-limit refusal");
    assert.deepEqual(sourceAsset, seeded, "the source's large asset is untouched");

    measurements.refreshMilliseconds = Math.round(refresh.milliseconds);
    measurements.recoveryMilliseconds = Math.round(recover.milliseconds);
    measurements.largeAssetBytes = seeded.length;
    console.log(
      `large source: ${seeded.length} bytes; refresh ${measurements.refreshMilliseconds} ms; recover-as-copy ${measurements.recoveryMilliseconds} ms`
    );
  });
} finally {
  await browser.close();
  server.close();
}

assert.ok(results.length > 0, "no cutover scenarios ran");
const passed = results.filter(Boolean).length;
console.log(`playground cutover browser test: ${passed} of ${results.length} passed`);
if (measurements.refreshMilliseconds !== undefined) {
  console.log(
    `measurements: refresh=${measurements.refreshMilliseconds}ms recovery=${measurements.recoveryMilliseconds}ms bytes=${measurements.largeAssetBytes}`
  );
}
process.exitCode = passed === results.length ? 0 : 1;
