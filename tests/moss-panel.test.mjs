// The Moss panel of the Profile page: what it counts, the name of the file, and what Load, Reset
// fortnight and Delete do. The household is invented.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { mossFileName } from "../src/lib/download.js";
import { planFortnight } from "../src/lib/keeps/fortnight-plan.js";
import { keepHolders, makeKeep } from "../src/lib/keeps/make-keep.js";
import { changeMoss, mossKey, storedMoss, storedMossText } from "../src/lib/moss/moss-store.js";
import { emptyMoss, withCheck, withTemporary } from "../src/lib/moss/moss.js";
import { createProfile, loadSettings, saveSettings } from "../src/lib/shared/user-settings.js";
import { chisel } from "../src/lib/slab/chisel.js";
import { readSlab } from "../src/lib/slab/read-slab.js";
import { openFakePage } from "./fake_element.mjs";
import { buildSlabFile, inventedTabs, rowsOf } from "./slab_fixture.mjs";

// The build writes the site's base path into paths.js, and Node has none to give it. The drawing code
// imports that file, so it is loaded after the hook that stands in for the build.
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    return url.endsWith("/src/lib/paths.js") ? { ...loaded, source: String(loaded.source).replaceAll("import.meta.env.BASE_URL", '"/"') } : loaded;
  },
});
const { countsDrawn, mossPanel } = await import("../src/lib/moss/moss-panel.js");
const { UNREADABLE } = await import("../src/lib/moss/moss-view.js");

const PROFILE = "juniper";

class FakeStorage {
  constructor() { this.items = new Map(); }
  get length() { return this.items.size; }
  key(index) { return [...this.items.keys()][index] ?? null; }
  getItem(key) { return this.items.get(key) ?? null; }
  setItem(key, value) { this.items.set(key, String(value)); }
  removeItem(key) { this.items.delete(key); }
}

async function championKeepOf(tabs) {
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  const stones = chisel(slab);
  return makeKeep(stones, keepHolders(stones)[0]);
}
const champion = await championKeepOf(inventedTabs());
/** The same fort once the first task's words are changed. */
const reworded = await (async () => {
  const tabs = inventedTabs();
  const [headers, first] = rowsOf(tabs, "Tasks");
  first[headers.indexOf("Description")] = "Something else altogether";
  return championKeepOf(tabs);
})();

/** Two tasks and an event checked off, a temporary task done, and a temporary event of a later year. */
const plan = planFortnight(champion);
const checks = [["Tasks", 0], ["Tasks", 1], ["Events", 0]].reduce((moss, [tab, index]) => withCheck(moss, tab, plan.markedRows(tab), index, true), { ...emptyMoss(), fortnightStart: plan.currentStart });
const MOSS = [
  { kind: "task", date: plan.currentStart, description: "Post the parcel", done: true },
  { kind: "event", date: "2099-01-01", description: "Eye test" },
].reduce((moss, item) => withTemporary(moss, item).moss, checks);

const settled = () => new Promise((resolve) => { setTimeout(resolve, 5); });

/** The panel about a device's one profile, which holds `mossText`. */
function openPanel(mossText, { keep = champion, profileId = PROFILE } = {}) {
  globalThis.localStorage = new FakeStorage();
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
  const settings = loadSettings();
  createProfile(settings, "Juniper");
  saveSettings(settings);
  if (mossText !== null) localStorage.setItem(mossKey(profileId), mossText);
  openFakePage();
  const [heading, container, status] = ["h2", "div", "p"].map((tag) => document.createElement(tag));
  document.body.append(heading, container, status);
  const panel = mossPanel({ heading, container, status });
  panel.show({ profileId, keep, drawnKeep: keep });
  const nodes = () => container.descendants();
  return {
    panel, heading, container, status,
    line: () => container.children[0].textContent,
    loadInput: nodes().find((node) => node.id === "loadMossInput"),
    button: (name) => nodes().find((node) => node.tagName === "BUTTON" && node.textContent === name),
    /** The words of every button and label a person can see. */
    offered: () => nodes().filter((node) => ["BUTTON", "LABEL"].includes(node.tagName) && node.closest("[hidden]") === null).map((node) => node.textContent),
  };
}
const openDialog = () => document.body.descendants().find((node) => node.tagName === "DIALOG");
const inDialog = (name) => openDialog().descendants().find((node) => node.tagName === "BUTTON" && node.textContent === name);

async function load(page, text, name = "RV_FortKnight_moss.json") {
  page.loadInput.focus();
  page.loadInput.files = [{ name, text: async () => text }];
  page.loadInput.dispatch("change");
  await settled();
}

test("with a keep the panel counts what the pages draw, and leaves out a check whose row is gone", () => {
  assert.deepEqual(countsDrawn(champion, MOSS), { checked: 4, temporary: 2 });
  assert.deepEqual(countsDrawn(reworded, MOSS), { checked: 3, temporary: 2 });
  assert.equal(openPanel(JSON.stringify(MOSS)).line(), "4 checked · 2 temporary");
  const page = openPanel(JSON.stringify(MOSS), { keep: reworded });
  assert.equal(page.line(), "3 checked · 2 temporary");
  assert.deepEqual(page.offered(), ["Download", "Load a moss file", "Reset fortnight", "Delete"]);
});

test("without a keep it counts what is stored and says so, and offers no reset", () => {
  const page = openPanel(JSON.stringify(MOSS), { keep: null });
  assert.match(page.line(), /^4 checked · 2 temporary\. This counts what is stored/);
  assert.deepEqual(page.offered(), ["Download", "Load a moss file", "Delete"]);
});

test("a profile with no moss says so, and one not saved yet takes none", () => {
  const page = openPanel(null);
  assert.match(page.line(), /^Profile juniper has no moss/);
  assert.deepEqual(page.offered(), ["Load a moss file", "Reset fortnight"]);
  assert.deepEqual(openPanel(null, { keep: null, profileId: "rowan" }).offered(), []);
});

test("a moss that cannot be read is said in the pages’ own sentence, with three ways out", () => {
  const page = openPanel("damp");
  assert.equal(page.line(), UNREADABLE);
  assert.deepEqual(page.offered(), ["Download", "Load a moss file", "Delete"]);
});

test("the panel follows a change made on the page and in another tab, and loses no focus to one", async () => {
  const page = openPanel(JSON.stringify(MOSS));
  page.button("Reset fortnight").focus();
  await changeMoss(PROFILE, (moss) => withTemporary(moss, { kind: "task", date: plan.currentStart, description: "Return the ladder" }).moss);
  assert.equal(page.line(), "4 checked · 3 temporary");
  assert.equal(document.activeElement, page.button("Reset fortnight"));
  page.button("Delete").focus();
  localStorage.removeItem(mossKey(PROFILE));
  window.dispatch("storage", { key: mossKey(PROFILE) });
  assert.match(page.line(), /has no moss/);
  assert.equal(document.activeElement, page.heading, "the button that had it is gone");
});

test("a moss file is named by the keep, or by the profile that holds none", () => {
  assert.equal(mossFileName(champion, PROFILE), "RV_FortKnight_moss.json");
  assert.equal(mossFileName(null, PROFILE), "juniper_moss.json");
});

test("Download hands over the stored text as it is, readable or not", async (context) => {
  const blobs = [];
  context.mock.method(URL, "createObjectURL", (blob) => { blobs.push(blob); return "blob:here"; });
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const page = openPanel("damp, and  spaced");
  page.button("Download").click();
  assert.equal(await blobs[0].text(), "damp, and  spaced");
  assert.equal(page.status.textContent, "The moss was downloaded as RV_FortKnight_moss.json.");
});

test("Load refuses what is not a moss and leaves the profile’s as it was", async () => {
  const page = openPanel(JSON.stringify(MOSS));
  await load(page, '{"meta":{"format":"fort-knight-keep"}}');
  assert.equal(openDialog(), undefined);
  assert.match(page.status.textContent, /not a Fort Knight moss.* was left as it was\.$/);
  assert.equal(storedMossText(PROFILE), JSON.stringify(MOSS));
});

test("Load replaces the moss once the person agrees, even one that cannot be read", async () => {
  for (const before of [JSON.stringify(MOSS), "damp"]) {
    const page = openPanel(before);
    await load(page, JSON.stringify(checks));
    assert.match(openDialog().textContent, /holds 3 checked · 0 temporary\. It replaces the moss of profile juniper, and nothing is merged\./);
    assert.equal(document.activeElement, inDialog("Cancel"));
    inDialog("Cancel").click();
    await settled();
    assert.equal(storedMossText(PROFILE), before);
    await load(page, JSON.stringify(checks));
    inDialog("Replace").click();
    await settled();
    assert.deepEqual(storedMoss(PROFILE).moss, checks);
    assert.equal(page.line(), "3 checked · 0 temporary");
    assert.equal(page.status.textContent, "The moss of profile juniper is now the one from RV_FortKnight_moss.json.");
    assert.equal(document.activeElement, page.loadInput);
  }
});

test("Delete asks first, and leaves the focus on the panel’s heading", async () => {
  const page = openPanel(JSON.stringify(MOSS));
  page.button("Delete").click();
  assert.equal(document.activeElement, inDialog("Cancel"));
  inDialog("Cancel").click();
  await settled();
  assert.equal(storedMossText(PROFILE), JSON.stringify(MOSS));
  assert.equal(document.activeElement, page.button("Delete"));
  page.button("Delete").click();
  inDialog("Delete").click();
  await settled();
  assert.equal(storedMossText(PROFILE), null);
  assert.equal(page.status.textContent, "The moss of profile juniper was deleted.");
  assert.equal(document.activeElement, page.heading);
});

test("Delete and Replace leave a moss that another tab changed while their pop-up waited", async () => {
  const changedElsewhere = JSON.stringify(checks);
  const page = openPanel(JSON.stringify(MOSS));
  page.button("Delete").click();
  localStorage.setItem(mossKey(PROFILE), changedElsewhere);
  inDialog("Delete").click();
  await settled();
  assert.match(openDialog().textContent, /has changed since this question was asked, so nothing was done/);
  assert.equal(storedMossText(PROFILE), changedElsewhere);
  inDialog("Cancel").click();
  await settled();

  await load(page, JSON.stringify(emptyMoss()));
  localStorage.setItem(mossKey(PROFILE), JSON.stringify(MOSS));
  inDialog("Replace").click();
  await settled();
  assert.match(openDialog().textContent, /has changed since this question was asked, so nothing was done/);
  assert.equal(storedMossText(PROFILE), JSON.stringify(MOSS));
});

test("Reset fortnight is the fortnight’s own", async () => {
  const page = openPanel(JSON.stringify(MOSS));
  page.button("Reset fortnight").click();
  assert.match(openDialog().textContent, /Reset takes off 4 checks and erases 1 temporary task or event\./);
  inDialog("Reset").click();
  await settled();
  assert.equal(page.line(), "0 checked · 1 temporary");
  assert.match(page.status.textContent, /^The fortnight was reset/);
  assert.equal(document.activeElement, page.button("Reset fortnight"));
});
