// Shared pieces for the playground cutover's real-browser scenarios: a fresh context per
// scenario, the editor-readiness and command helpers, raw IndexedDB seeding, stored-record
// digests, and a minimal zip writer for the old-Pong import fixture. Playwright and the
// built site are the only tools; nothing here mocks the engine's bridge.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { AxeBuilder } from "@axe-core/playwright";
import { paceFramesToGpu } from "./webgpu-browser.mjs";

export const BOOT_TIMEOUT_MS = 180_000;
export const ANSWER_TIMEOUT_MS = 30_000;
export const SOURCE_SLUG = "pong";
export const TARGET_SLUG = "pong-classic";
export const FRESH_SLUG = "tong";
export const DATABASE_NAME = "beinsiculous.playground";
export const LARGE_ASSET_PATH = "assets/sprites/large-source.bin";

/** A context whose pages never meet the first-achievement profile dialog. */
export async function freshContext(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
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

export async function open(context, origin, path, initScript, initArg) {
  const page = await context.newPage();
  if (initScript) await page.addInitScript(initScript, initArg);
  await page.goto(`${origin}${path}`);
  return page;
}

/**
 * Active-project controls are up (Save enabled); for scenarios that deliberately hold the
 * picker scan pending.
 */
export async function editorReady(page, timeout = BOOT_TIMEOUT_MS) {
  await page.waitForFunction(() => document.getElementById("save-button")?.disabled === false, null, {
    timeout,
    polling: 250,
  });
}

/** The editor is up: the engine dispatched `playground-ready` and the picker settled.
 * Polls on a timer rather than animation frames: a page behind another one gets no
 * frames, and its boot is not less finished for it. */
export async function ready(page, timeout = BOOT_TIMEOUT_MS) {
  await page.waitForFunction(
    () =>
      document.getElementById("save-button")?.disabled === false &&
      document.getElementById("project-select")?.disabled === false &&
      (document.getElementById("game-loading")?.textContent ?? "") === "",
    null,
    {
      timeout,
      polling: 250,
    }
  );
}

export async function bootStatus(page, pattern) {
  await page.waitForFunction(
    (source) => new RegExp(source).test(document.getElementById("game-loading")?.textContent ?? ""),
    pattern.source,
    { timeout: BOOT_TIMEOUT_MS, polling: 250 }
  );
  return page.evaluate(() => document.getElementById("game-loading").textContent);
}

/** One command-API line, parsed from its response envelope. */
export async function command(page, line) {
  const dock = page.locator("#dock");
  if ((await dock.getAttribute("open")) === null) await dock.locator("summary").click();
  const input = dock.locator("#command-input");
  const responses = dock.locator("#command-output .response-line");
  const next = await responses.count();
  await input.fill(line);
  await input.press("Enter");
  const response = await responses.nth(next).textContent({ timeout: ANSWER_TIMEOUT_MS });
  const answer = JSON.parse(response);
  if (!answer.ok) throw new Error(`${line} returned ${response}`);
  return answer.data;
}

/** Call one wasm-bindgen export on the page's live module (the ESM cache returns it). */
export function callBridge(page, name, ...args) {
  return page.evaluate(
    async ({ name, args }) => {
      const source = document.querySelector(".playground-embed")?.getAttribute("data-wasm-src");
      if (!source) throw new Error("no playground embed on the page");
      const wasm = await import(source);
      return await wasm[name](...args);
    },
    { name, args }
  );
}

/** Call one export and time it with the page's own clock, in milliseconds. */
export function timedBridge(page, name, ...args) {
  return page.evaluate(
    async ({ name, args }) => {
      const source = document.querySelector(".playground-embed")?.getAttribute("data-wasm-src");
      if (!source) throw new Error("no playground embed on the page");
      const wasm = await import(source);
      const started = performance.now();
      const result = await wasm[name](...args);
      return { milliseconds: performance.now() - started, result };
    },
    { name, args }
  );
}

export async function writeRawRecords(page, { files = [], projects = [] }) {
  await page.evaluate(
    async ({ databaseName, files, projects }) => {
      const database = await new Promise((done, fail) => {
        const request = indexedDB.open(databaseName, 1);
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
        transaction.onabort = () => fail(transaction.error);
      });
      database.close();
    },
    { databaseName: DATABASE_NAME, files, projects }
  );
}

export async function readRawRecords(page) {
  return page.evaluate(async (databaseName) => {
    const database = await new Promise((done, fail) => {
      const request = indexedDB.open(databaseName, 1);
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    const all = (store) =>
      new Promise((done, fail) => {
        const request = database.transaction(store).objectStore(store).getAll();
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
    const records = { files: await all("files"), projects: await all("projects") };
    database.close();
    return records;
  }, DATABASE_NAME);
}

/** One stored manifest record by slug, or null. Never reads a project's file records. */
export function storedManifest(page, slug) {
  return page.evaluate(
    async ({ databaseName, slug }) => {
      const database = await new Promise((done, fail) => {
        const request = indexedDB.open(databaseName, 1);
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
      const record = await new Promise((done, fail) => {
        const request = database.transaction("projects").objectStore("projects").get(slug);
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
      database.close();
      return record ?? null;
    },
    { databaseName: DATABASE_NAME, slug }
  );
}

/**
 * Seed a saved old-Pong source: its stored manifest plus one edited script. The edited
 * paddle carries a marker the Classic and every recovery copy must show.
 */
export async function seedSource(page, { marker = "source edit", revision = 1 } = {}) {
  await writeRawRecords(page, {
    projects: [sourceManifest()],
    files: [
      {
        project: SOURCE_SLUG,
        path: "assets/scripts/paddle.rhai",
        bytes: utf8(`// ${marker}\n`),
        revision,
        bundle_version: "v8",
        deleted: false,
      },
    ],
  });
}

/** Bump the source's edited paddle, so its stamp differs from everything consumed.
 * Returns the new revision. */
export async function changeSource(page, revision, marker) {
  await writeRawRecords(page, {
    files: [
      {
        project: SOURCE_SLUG,
        path: "assets/scripts/paddle.rhai",
        bytes: utf8(`// ${marker}\n`),
        revision,
        bundle_version: "v8",
        deleted: false,
      },
    ],
  });
}

/** Put one ~`sizeBytes` asset in the source and answer its digest. The bytes are a
 * repeating pattern so a copy that truncates or re-encodes them cannot match. */
export async function seedLargeSource(page, sizeBytes) {
  return page.evaluate(
    async ({ project, path, sizeBytes }) => {
      let hex;
      {
        const typed = new Uint8Array(sizeBytes);
        for (let index = 0; index < sizeBytes; index += 1) typed[index] = index & 0xff;
        const digest = await crypto.subtle.digest("SHA-256", typed);
        hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      }
      // The built v9 bundle's serde_wasm_bindgen Vec<u8> deserializer expects a JS Array.
      const bytes = new Array(sizeBytes);
      for (let index = 0; index < sizeBytes; index += 1) bytes[index] = index & 0xff;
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
        const transaction = database.transaction("files", "readwrite");
        transaction.objectStore("files").put({
          project,
          path,
          bytes,
          revision: 1,
          bundle_version: "v8",
          deleted: false,
        });
        transaction.oncomplete = done;
        transaction.onerror = () => fail(transaction.error);
        transaction.onabort = () => fail(transaction.error);
      });
      database.close();
      return { length: sizeBytes, digest: hex };
    },
    { project: SOURCE_SLUG, path: LARGE_ASSET_PATH, sizeBytes }
  );
}

/** A stored record's length and SHA-256, read from IndexedDB. */
export function storedFileDigest(page, project, path) {
  return page.evaluate(
    async ({ databaseName, project, path }) => {
      const database = await new Promise((done, fail) => {
        const request = indexedDB.open(databaseName, 1);
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
      const record = await new Promise((done, fail) => {
        const request = database.transaction("files").objectStore("files").get([project, path]);
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
      database.close();
      if (!record) return null;
      const bytes = record.bytes instanceof Uint8Array ? record.bytes : Uint8Array.from(record.bytes);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      return { length: bytes.length, digest: hex };
    },
    { databaseName: DATABASE_NAME, project, path }
  );
}

export function sourceManifest(overrides = {}) {
  return {
    slug: SOURCE_SLUG,
    title: "Pong",
    bundle_version: "v8",
    content_hash: "",
    origin: "saved",
    self_contained: false,
    entry_scene: null,
    compatibility: null,
    ...overrides,
  };
}

export function utf8(text) {
  return Array.from(new TextEncoder().encode(text));
}

/** Focus the canvas and press F5, then wait until the editor says the game is playing. */
export async function startPlay(page) {
  await page.locator("#game-canvas").click();
  await page.keyboard.press("F5");
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const scene = await command(page, "scene");
    if (scene.play_state === "playing") return;
    await page.waitForTimeout(250);
  }
  throw new Error("the editor did not enter Play");
}

/** A named entity's Transform2D position as `[x, y]`. */
export async function entityPosition(page, name) {
  const described = await command(page, `describe "${name}"`);
  const transform = described.components?.Transform2D;
  if (!transform) throw new Error(`${name} has no Transform2D: ${JSON.stringify(described.components)}`);
  return transform.position;
}

/** Every file under a directory, as [relativePath, Buffer], sorted. */
export function readTree(directory, relativePath = "") {
  const entries = [];
  for (const name of readdirSync(join(directory, relativePath)).sort()) {
    const path = join(relativePath, name);
    if (statSync(join(directory, path)).isDirectory()) entries.push(...readTree(directory, path));
    else entries.push([path.split("\\").join("/"), readFileSync(join(directory, path))]);
  }
  return entries;
}

/**
 * An old-Pong project archive: the bundle's complete pong project plus a `project.ron`
 * whose slug is `pong`, and a marker in its paddle script. Built from the real bundled
 * files, so the importer's scene/script/sheet validation passes as it does for them.
 */
export function oldPongArchive(projectDirectory, { marker = "old archive edit" } = {}) {
  const entries = readTree(join(projectDirectory, "assets")).map(([path, bytes]) => [`assets/${path}`, bytes]);
  const paddle = entries.find(([path]) => path === "assets/scripts/paddle.rhai");
  paddle[1] = Buffer.concat([Buffer.from(`// ${marker}\n`), paddle[1]]);
  entries.push([
    "project.ron",
    Buffer.from(
      '(slug: "pong", title: "Pong", bundle_version: "v8", content_hash: "", origin: saved)',
      "utf8"
    ),
  ]);
  return zipEntries(entries);
}

/** One project's stored files from a `readRawRecords` result. */
export function recordsFor(records, project) {
  return records.files.filter((record) => record.project === project);
}

export function manifestFor(records, slug) {
  return records.projects.find((project) => project.slug === slug);
}

export function textOf(record) {
  return Buffer.from(record.bytes).toString("utf8");
}

/** Open `path` in the Scripts panel and append a comment line, saved unless told not to. */
export async function editScript(page, path, line, { save = true } = {}) {
  await page.evaluate(
    ({ path, line, save }) => {
      const select = document.getElementById("script-select");
      if (select.value !== path) {
        select.value = path;
        select.dispatchEvent(new Event("change"));
      }
      const source = document.getElementById("script-source");
      source.value = `${source.value}\n// ${line}\n`;
      source.dispatchEvent(new Event("input"));
      if (save) document.getElementById("script-save").click();
    },
    { path, line, save }
  );
}

export async function saveStatus(page, expected) {
  await page.waitForFunction((text) => document.getElementById("save-status")?.textContent === text, expected, {
    timeout: ANSWER_TIMEOUT_MS,
    polling: 250,
  });
}

/** Wait until the page is on `?project=<slug>` and its editor is ready. */
export async function waitForProject(page, slug, timeout = BOOT_TIMEOUT_MS) {
  try {
    await page.waitForURL((url) => url.searchParams.get("project") === slug, { timeout });
  } catch (error) {
    const state = await page.evaluate(() => ({
      url: location.href,
      status: document.getElementById("game-loading")?.textContent,
      banner: document.getElementById("playground-banner")?.textContent,
    }));
    throw new Error(`did not reach ?project=${slug}: ${JSON.stringify(state)}`, { cause: error });
  }
  await ready(page);
}

/** The built-in axe rules for WCAG 2.0/2.2 A and AA, as the site's a11y gate runs them. */
export async function assertAxeClean(page, label) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  assert.equal(
    results.violations.length,
    0,
    `${label}: ${results.violations.map((violation) => violation.id).join(", ")}`
  );
}

/** No horizontal page scroll at a phone's width with text at 200%, then the viewport back. */
export async function assertNoSidewaysScroll(page, label) {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth
  );
  assert.equal(sideways, false, `${label}: the page scrolls sideways at 390 px with 200% text`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "";
  });
}

/**
 * An init script that can make read-only store reads never answer, so a picker scan or an
 * archive-destination selection stays pending exactly as a hung IndexedDB read would. With
 * `{ freezeScanOnReady: true }` it arms itself as `playground-ready` fires — before the
 * page's own ready listener starts the picker scan — and leaves writes untouched. A test
 * that wants to arm it later sets `window.__freezeStoreReads = true`.
 */
export function freezeStoreReadCompletions({ freezeScanOnReady = false } = {}) {
  window.__freezeStoreReads = false;
  window.__freezeStoreWrites = false;
  window.__freezeProjectScan = false;
  if (freezeScanOnReady) {
    window.addEventListener("playground-ready", () => {
      window.__freezeProjectScan = true;
    });
  }
  const originalTransaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...args) {
    const transaction = originalTransaction.apply(this, args);
    const mode = args[1];
    const frozen = window.__freezeStoreWrites
      ? mode === "readwrite"
      : (window.__freezeStoreReads || window.__freezeProjectScan) && (!mode || mode === "readonly");
    if (!frozen) return transaction;
    // The engine's transaction future is woken only by these events; dropping the
    // handlers leaves its read or write pending rather than returning an error it would
    // handle.
    for (const type of ["oncomplete", "onerror", "onabort"]) {
      Object.defineProperty(transaction, type, { configurable: true, get: () => null, set: () => {} });
    }
    return transaction;
  };
}

/**
 * Hold readonly store completion callbacks from `playground-ready` until
 * `window.__releaseProjectScan()` is called, so a test can deterministically resolve the
 * picker scan mid-transition. With `{ armOnReady: false }` nothing is held until the test sets
 * `window.__deferProjectScan = true`, which holds whichever store read comes next.
 */
export function deferProjectScanOnReady({ armOnReady = true } = {}) {
  window.__deferProjectScan = false;
  window.__deferredScans = [];
  window.__releaseProjectScan = () => {
    window.__deferProjectScan = false;
    for (const release of window.__deferredScans.splice(0)) {
      release();
    }
  };
  if (armOnReady) {
    window.addEventListener("playground-ready", () => {
      window.__deferProjectScan = true;
    });
  }
  const descriptor = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, "oncomplete");
  const originalTransaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...args) {
    const transaction = originalTransaction.apply(this, args);
    const mode = args[1];
    if (!window.__deferProjectScan || (mode && mode !== "readonly")) {
      return transaction;
    }
    let userHandler = null;
    Object.defineProperty(transaction, "oncomplete", {
      configurable: true,
      get: () => userHandler,
      set: (handler) => {
        userHandler = handler;
        const wrapped = handler
          ? function (event) {
              if (!window.__deferProjectScan) {
                return handler.call(this, event);
              }
              window.__deferredScans.push(() => handler.call(this, event));
            }
          : null;
        descriptor?.set?.call(transaction, wrapped);
      },
    });
    return transaction;
  };
}

/** A minimal deterministic ZIP (deflate entries), enough for the importer's reader. */
export function zipEntries(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const compressed = deflateRawSync(data);
    const checksum = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, compressed);

    const centre = Buffer.alloc(46);
    centre.writeUInt32LE(0x02014b50, 0);
    centre.writeUInt16LE(20, 4);
    centre.writeUInt16LE(20, 6);
    centre.writeUInt16LE(8, 10);
    centre.writeUInt32LE(checksum, 16);
    centre.writeUInt32LE(compressed.length, 20);
    centre.writeUInt32LE(data.length, 24);
    centre.writeUInt16LE(nameBytes.length, 28);
    centre.writeUInt32LE(offset, 42);
    central.push(centre, nameBytes);

    offset += local.length + nameBytes.length + compressed.length;
  }
  const centralBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBytes, end]);
}
