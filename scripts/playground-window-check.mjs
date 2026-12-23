// Exercise window moves and failure paths against the built playground with real WebGPU,
// Web Locks and IndexedDB. Each scenario gets a fresh browser context.
// WINDOW_ONLY filters scenario names for direct local runs. The verification gate runs all cases.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { serveDist } from "./lib/serve-dist.mjs";
import { launchWebGpuChromium, observeWebGpuSubmissions, paceFramesToGpu, waitForWebGpuFrames } from "./lib/webgpu-browser.mjs";

const DIST = resolve(import.meta.dirname, "..", "dist");
const BOOT_TIMEOUT_MS = 180_000;
const ANSWER_TIMEOUT_MS = 30_000;
const GAME_POPUP_TIMEOUT_MS = 120_000;
const PROJECT = "game-template";
const PROJECT_URL = `/playground/?project=${PROJECT}`;
const GAME_EDITOR_URL = "/playground/tong/";
const SCRIPT = "assets/scripts/coin.rhai";
const only = process.argv.includes("--all") ? undefined : process.env.WINDOW_ONLY;

const { server, port } = await serveDist(DIST);
const origin = `http://localhost:${port}`;
const browser = await launchWebGpuChromium();

async function exportProject(page) {
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: ANSWER_TIMEOUT_MS }),
    page.locator("#export-button").click(),
  ]);
  return {
    name: download.suggestedFilename(),
    mimeType: "application/zip",
    buffer: await readFile(await download.path()),
  };
}

/** A context whose pages never meet the first-achievement profile dialog. */
async function freshContext() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(observeWebGpuSubmissions);
  await context.addInitScript(paceFramesToGpu);
  await context.addInitScript(() => {
    try {
      localStorage.setItem("beinsiculous.achievements.profile-prompt", "dismissed");
    } catch {
      // A page without storage has no dialog to dismiss either.
    }
  });
  return context;
}

async function open(context, path, initScript) {
  const page = await context.newPage();
  if (initScript) await page.addInitScript(initScript);
  await page.goto(`${origin}${path}`);
  return page;
}

/** The editor is up: the engine dispatched `playground-ready`, which enables Save. */
async function ready(page) {
  await page.waitForFunction(() => document.getElementById("save-button")?.disabled === false, null, {
    timeout: BOOT_TIMEOUT_MS,
  });
}

async function ownerCard(page) {
  await page.waitForFunction(() => document.getElementById("owner-card")?.hidden === false, null, {
    timeout: ANSWER_TIMEOUT_MS,
  });
  return page.evaluate(() => document.getElementById("owner-card").textContent.replace(/\s+/g, " "));
}

/** The boot status's text as written — its CSS upper-cases what `innerText` would read. */
async function bootStatus(page, pattern) {
  await page.waitForFunction(
    (source) => new RegExp(source).test(document.getElementById("game-loading")?.textContent ?? ""),
    pattern.source,
    { timeout: BOOT_TIMEOUT_MS }
  );
  return page.evaluate(() => document.getElementById("game-loading").textContent);
}

/** Open `path` in the Scripts panel, append a comment line, and save it unless told not to. */
async function editScript(page, path, line, { save = true } = {}) {
  await page.evaluate(
    ({ path, line, save }) => {
      const select = document.getElementById("script-select");
      if (select.value !== path) {
        select.value = path;
        select.dispatchEvent(new Event("change"));
      }
      const source = document.getElementById("script-source");
      source.value = `${source.value}\n// ${line}\n`;
      if (save) document.getElementById("script-save").click();
    },
    { path, line, save }
  );
}

async function saveStatus(page, expected) {
  await page.waitForFunction((text) => document.getElementById("save-status")?.textContent === text, expected, {
    timeout: ANSWER_TIMEOUT_MS,
  });
}

async function command(page, line) {
  const dock = page.locator("#dock");
  if (await dock.getAttribute("open") === null) await dock.locator("summary").click();
  const input = dock.locator("#command-input");
  const responses = dock.locator("#command-output .response-line");
  const next = await responses.count();
  await input.fill(line);
  await input.press("Enter");
  const response = await responses.nth(next).textContent({ timeout: ANSWER_TIMEOUT_MS });
  const answer = JSON.parse(response);
  assert.equal(answer.ok, true, `${line} returned ${response}`);
  return answer.data;
}

async function saveScene(page) {
  await saveStatus(page, "Unsaved changes");
  const scene = await command(page, "save");
  assert.ok(scene.saved, "the engine saved the edited scene");
  await saveStatus(page, "Saved in this browser");
}

async function openPopup(page, selector, timeout = ANSWER_TIMEOUT_MS) {
  try {
    const [popup] = await Promise.all([
      page.waitForEvent("popup", { timeout }),
      page.locator(selector).click({ timeout }),
    ]);
    return popup;
  } catch (error) {
    throw new Error(`Could not open a popup from ${page.url()} using ${selector}\n${error.message}`, { cause: error });
  }
}

async function openGameEditorWindow(page, selector) {
  // Chromium can delay the popup event while other software-rendered editors are running.
  const popup = await openPopup(page, selector, GAME_POPUP_TIMEOUT_MS);
  await popup.waitForURL(`**${GAME_EDITOR_URL}window/`, { waitUntil: "commit", timeout: GAME_POPUP_TIMEOUT_MS });
  await popup.bringToFront();
  return popup;
}

async function movedToWindow(page, popup) {
  await Promise.all([
    page.waitForURL((url) => url.pathname === "/playground/parked/" && url.searchParams.get("project") === PROJECT),
    popup.waitForURL((url) => url.pathname === "/playground/window/" && url.searchParams.get("project") === PROJECT),
  ]);
  await ready(popup);
  assert.equal(await page.locator("#parked-moved").isVisible(), true);
  assert.equal(new URL(popup.url()).searchParams.has("move"), false, "the destination acquired the project lock");
}

function blockFirstPopup() {
  const open = window.open.bind(window);
  window.open = () => {
    window.open = open;
    return null;
  };
}

function hideSourceOnPopup() {
  let hidden = false;
  const open = window.open.bind(window);
  const frame = window.requestAnimationFrame.bind(window);
  const visibility = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState").get;
  const wasHidden = Object.getOwnPropertyDescriptor(Document.prototype, "hidden").get;
  Object.defineProperties(document, {
    visibilityState: { get: () => hidden ? "hidden" : visibility.call(document) },
    hidden: { get: () => hidden || wasHidden.call(document) },
  });
  // Headless Chromium keeps the source visible. Withhold its ordinary animation callbacks
  // at the real popup click so only the engine's background pump can answer the move.
  window.requestAnimationFrame = (callback) => frame((time) => {
    if (!hidden) callback(time);
  });
  window.open = (...parameters) => {
    const popup = open(...parameters);
    if (popup) {
      hidden = true;
      document.dispatchEvent(new Event("visibilitychange"));
      console.info(`editor window check: source visibility is ${document.visibilityState}`);
    }
    return popup;
  };
}

async function canvasKeepsRendering(page) {
  const minimumSubmissions = await page.evaluate(() => window.renderSubmissions + 3);
  try {
    await waitForWebGpuFrames(page, minimumSubmissions, BOOT_TIMEOUT_MS);
  } catch (error) {
    const status = await page.locator("#game-loading").textContent({ timeout: 1000 }).catch(() => null);
    const reason = await page.locator("#compatibility-reason").textContent({ timeout: 1000 }).catch(() => null);
    const diagnostics = [error.message, status, reason].filter(Boolean).join("\n");
    throw new Error(`Rendering check failed for ${page.url()}\n${diagnostics}`, { cause: error });
  }
}

/** Write raw records into the playground's IndexedDB from a page that runs no engine. */
async function writeRawRecords(page, { files = [], projects = [] }) {
  await page.evaluate(
    async ({ files, projects }) => {
      const database = await new Promise((done, fail) => {
        const request = indexedDB.open("beinsiculous.playground", 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore("files", { keyPath: ["project", "path"] });
          request.result.createObjectStore("projects", { keyPath: "slug" });
        };
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
      await new Promise((done, fail) => {
        const transaction = database.transaction(["files", "projects"], "readwrite");
        for (const file of files) transaction.objectStore("files").put(file);
        for (const project of projects) transaction.objectStore("projects").put(project);
        transaction.oncomplete = done;
        transaction.onerror = () => fail(transaction.error);
      });
      database.close();
    },
    { files, projects }
  );
}

async function readRawRecords(page) {
  return page.evaluate(async () => {
    const database = await new Promise((done, fail) => {
      const request = indexedDB.open("beinsiculous.playground", 1);
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    const all = (store) =>
      new Promise((done) => {
        const request = database.transaction(store).objectStore(store).getAll();
        request.onsuccess = () => done(request.result);
      });
    const records = { files: await all("files"), projects: await all("projects") };
    database.close();
    return JSON.stringify(records);
  });
}

const bytesOf = (text) => Array.from(new TextEncoder().encode(text));

const results = [];
async function scenario(name, body) {
  if (only && !name.includes(only)) return;
  const context = await freshContext();
  const started = Date.now();
  try {
    await body(context);
    results.push(true);
    console.log(`run: passed  ${name}  (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  } catch (error) {
    results.push(false);
    console.error(`run: failed  ${name}\n${error.message}`);
  } finally {
    await context.close();
  }
}

try {
  await scenario("a second tab on the same project meets the owner card", async (context) => {
    const first = await open(context, PROJECT_URL);
    await ready(first);
    const second = await open(context, PROJECT_URL);
    assert.match(await ownerCard(second), /“game-template” is open in another tab or window/);
    assert.equal(await second.locator(".playground-embed .stage").isHidden(), true, "the engine never started");
  });

  await scenario("/playground/ and /playground/?project=<first slug> meet the same lock", async (context) => {
    const bare = await open(context, "/playground/");
    await ready(bare);
    assert.ok(bare.url().includes("?project=examples"), `the slug is written before the boot: ${bare.url()}`);
    const named = await open(context, "/playground/?project=examples");
    assert.match(await ownerCard(named), /“examples”/);
  });

  await scenario("the way back: Bring the editor back here with the window open meets the owner card after its retries, and Try again starts once it is closed", async (context) => {
    const editorWindow = await open(context, `/playground/window/?project=${PROJECT}&move=1`);
    await ready(editorWindow);
    assert.ok(!editorWindow.url().includes("move=1"), `move is stripped at playground-ready: ${editorWindow.url()}`);
    assert.equal(await editorWindow.locator("#window-button").count(), 0, "the window has no Open in a window");
    assert.match(await editorWindow.locator(".bar-controls").innerText(), /To move the editor back: close this window/);
    const parked = await open(context, `/playground/parked/?project=${PROJECT}`);
    assert.match(await parked.locator("#parked-moved").innerText(), /open in its own window/);
    const started = Date.now();
    await parked.click("#parked-return");
    assert.match(await ownerCard(parked), /“game-template” is open in another tab or window/);
    assert.ok(Date.now() - started >= 4_000, "the move boot asked for its 5 s first");
    await editorWindow.close();
    await parked.click("#owner-card-retry");
    await ready(parked);
  });

  await scenario("a page whose engine fell back to the memory store has the button disabled, and a move boot there stops", async (context) => {
    await context.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", { get: () => undefined });
    });
    const page = await open(context, "/playground/?project=examples");
    await ready(page);
    assert.equal(await page.locator("#window-button").isDisabled(), true);
    assert.match(await page.locator("#window-note").innerText(), /not keeping your edits/);
    const destination = await open(context, `${PROJECT_URL}&move=1`);
    assert.match(await bootStatus(destination, /Startup failed/), /This window could not open your saved project/);
  });

  await scenario("an unsaved script refuses the move before any window opens", async (context) => {
    const page = await open(context, PROJECT_URL);
    await ready(page);
    await editScript(page, SCRIPT, "not saved", { save: false });
    await page.click("#window-button");
    await page.waitForFunction(
      () => document.getElementById("window-note")?.textContent === "Save first — the window opens the saved project",
      null,
      { timeout: ANSWER_TIMEOUT_MS }
    );
    assert.equal(context.pages().length, 1, "no window was opened");
  });

  await scenario("a saved scene moves to the window and returns with the window's edit", async (context) => {
    const source = await open(context, PROJECT_URL);
    await ready(source);
    await command(source, "create empty WindowGateBefore");
    await saveScene(source);
    const popup = await openPopup(source, "#window-button");
    await movedToWindow(source, popup);
    assert.equal((await command(popup, "describe WindowGateBefore")).name, "WindowGateBefore");
    await command(popup, "rename WindowGateBefore WindowGateAfter");
    await saveScene(popup);
    await popup.close();
    await source.locator("#parked-return").click();
    await source.waitForURL((url) => url.pathname === "/playground/" && url.searchParams.get("project") === PROJECT);
    await ready(source);
    assert.equal(new URL(source.url()).searchParams.has("move"), false, "the returned editor acquired the lock");
    assert.equal((await command(source, "describe WindowGateAfter")).name, "WindowGateAfter");
  });

  await scenario("the move completes when the source loses its animation frames at popup open", async (context) => {
    const source = await open(context, PROJECT_URL, hideSourceOnPopup);
    await ready(source);
    const [, popup] = await Promise.all([
      source.waitForEvent("console", {
        predicate: (message) => message.text() === "editor window check: source visibility is hidden",
        timeout: ANSWER_TIMEOUT_MS,
      }),
      openPopup(source, "#window-button"),
    ]);
    await movedToWindow(source, popup);
  });

  await scenario("an open command batch with an edit refuses the move", async (context) => {
    const source = await open(context, PROJECT_URL);
    await ready(source);
    await command(source, "batch begin window-gate");
    await command(source, "create empty UnfinishedWindowGate");
    await saveStatus(source, "Unsaved changes");
    await source.locator("#window-button").click();
    await source.waitForFunction(
      () => document.getElementById("window-note")?.textContent === "Save first — the window opens the saved project",
      null,
      { timeout: ANSWER_TIMEOUT_MS },
    );
    assert.equal(context.pages().length, 1, "the dirty batch opened no window");
    assert.equal(new URL(source.url()).pathname, "/playground/");
    await command(source, "batch abort");
    await saveStatus(source, "Saved in this browser");
    const popup = await openPopup(source, "#window-button");
    await movedToWindow(source, popup);
  });

  await scenario("both editors report a blocked popup and open a window on retry", async (context) => {
    const source = await open(context, PROJECT_URL, blockFirstPopup);
    await ready(source);
    await source.locator("#window-button").click();
    assert.equal(await source.locator("#window-blocked").isVisible(), true);
    assert.equal(context.pages().length, 1);
    assert.equal(new URL(source.url()).pathname, "/playground/");
    const popup = await openPopup(source, "#window-retry");
    await movedToWindow(source, popup);
    await popup.close();
    await source.close();

    const gameEditor = await open(context, GAME_EDITOR_URL, blockFirstPopup);
    await canvasKeepsRendering(gameEditor);
    await gameEditor.locator("#game-window-button").click();
    assert.equal(await gameEditor.locator("#game-window-blocked").isVisible(), true);
    assert.equal(context.pages().length, 1);
    const gamePopup = await openGameEditorWindow(gameEditor, "#game-window-retry");
    await canvasKeepsRendering(gamePopup);
    assert.equal(await gameEditor.locator("#game-window-blocked").isHidden(), true);
    assert.equal(new URL(gameEditor.url()).pathname, GAME_EDITOR_URL);
  });

  await scenario("a game's editor opens separate windows and leaves the source running", async (context) => {
    const source = await open(context, GAME_EDITOR_URL);
    await canvasKeepsRendering(source);
    const first = await openGameEditorWindow(source, "#game-window-button");
    await canvasKeepsRendering(first);
    assert.equal(await first.locator("#game-window-button").count(), 0);
    await source.bringToFront();

    // Hold the new bundle download while the two windows coexist. Booting three
    // software-rendered editors at once can stall the runner's GPU process.
    const entrypoint = await source.locator("[data-wasm-src]").getAttribute("data-wasm-src");
    assert.ok(entrypoint, "the source has a game editor bundle");
    const resumeBoot = Promise.withResolvers();
    await context.route(new URL(entrypoint, origin).href, async (route) => {
      await resumeBoot.promise;
      await route.continue();
    }, { times: 1 });
    let second;
    try {
      second = await openGameEditorWindow(source, "#game-window-button");
      assert.notEqual(first, second);
      assert.equal(first.isClosed(), false, "the second click left the first editor window open");
      assert.equal(context.pages().length, 3);
      assert.equal(new URL(source.url()).pathname, GAME_EDITOR_URL);
      await first.close();
    } finally {
      resumeBoot.resolve();
    }
    await canvasKeepsRendering(second);
    await canvasKeepsRendering(source);
    await source.bringToFront();
    await canvasKeepsRendering(source);
  });

  await scenario("fence: an archive naming a project open in another tab is refused", async (context) => {
    const holder = await open(context, PROJECT_URL);
    await ready(holder);
    const importer = await open(context, "/playground/?project=examples");
    await ready(importer);
    await importer.setInputFiles("#import-input", await exportProject(holder));
    await importer.waitForFunction(
      () => /“game-template” is open in another tab or window — close it before importing over it/.test(
        document.getElementById("playground-banner")?.textContent ?? ""
      ),
      null,
      { timeout: ANSWER_TIMEOUT_MS }
    );
    assert.ok(importer.url().includes("?project=examples"), "the importing page stayed");
  });

  // Bad records stop boot before the browser reaches the sweep. The engine's native
  // a_failed_sweep_stops_the_boot test injects a failure inside the sweep itself.
  await scenario("store: a file record with malformed metadata and intact bytes stops the boot and is byte-identical afterwards", async (context) => {
    const seed = await open(context, "/playground/parked/");
    await writeRawRecords(seed, {
      projects: [{ slug: PROJECT, title: "Game Template", bundle_version: "v7", content_hash: "", origin: "saved" }],
      files: [{
        project: PROJECT,
        path: "assets/scenes/main.scene.ron",
        bytes: bytesOf("the visitor's own scene"),
        revision: "one",
        bundle_version: "v7",
        deleted: false,
      }],
    });
    const before = await readRawRecords(seed);
    const page = await open(context, PROJECT_URL);
    assert.match(await bootStatus(page, /Startup failed/), /could not be read/);
    assert.equal(await readRawRecords(seed), before);
  });

  await scenario("store: an imported-only project whose own manifest is undecodable stops the boot with its URL unchanged and its files intact", async (context) => {
    const seed = await open(context, "/playground/parked/");
    await writeRawRecords(seed, {
      projects: [{ slug: "mine", title: 5, bundle_version: "v7", content_hash: "", origin: "imported" }],
      files: [{
        project: "mine",
        path: "assets/scenes/main.scene.ron",
        bytes: bytesOf("SceneData(name: \"mine\")"),
        revision: 1,
        bundle_version: "v7",
        deleted: false,
      }],
    });
    const before = await readRawRecords(seed);
    const page = await open(context, "/playground/?project=mine");
    assert.match(await bootStatus(page, /Startup failed/), /may be "mine"/);
    assert.ok(page.url().includes("?project=mine"), `never redirected: ${page.url()}`);
    assert.equal(await readRawRecords(seed), before);
    const other = await open(context, PROJECT_URL);
    await ready(other);
    assert.equal(await readRawRecords(seed), before, "another project opens, and no sweep ran");
  });

  await scenario("store: a page holding a project at revision 1 gets StaleRevision after another page imports over it", async (context) => {
    const holder = await open(context, PROJECT_URL);
    await ready(holder);
    const archive = await exportProject(holder);
    await editScript(holder, SCRIPT, "saved at revision 1");
    await saveStatus(holder, "Saved in this browser");
    // A page from the release before the lock: it asks for none, so nothing fences its import.
    const older = await context.newPage();
    await older.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "locks", { get: () => undefined });
    });
    await older.goto(`${origin}/playground/?project=examples`);
    await ready(older);
    await older.setInputFiles("#import-input", archive);
    await older.waitForURL((url) => url.href.includes(`?project=${PROJECT}`), { timeout: ANSWER_TIMEOUT_MS });
    await editScript(holder, SCRIPT, "saved over the import");
    await saveStatus(holder, `Save failed — conflicted: ${SCRIPT}`);
  });
} finally {
  await browser.close();
  server.close();
}

assert.ok(results.length > 0, `No editor window scenarios match ${JSON.stringify(only)}`);
const passed = results.filter(Boolean).length;
console.log(`editor window browser test: ${passed} of ${results.length} passed`);
process.exitCode = passed === results.length ? 0 : 1;
