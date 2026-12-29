#!/usr/bin/env node
// "Never an Insiculous database", as a check: the slab is read, chiselled and made into keeps with the
// network cut, and the page makes no request of any kind while it does.
//
// The built site is loaded once, then the browser context goes offline and every request it attempts
// is recorded. The whole loop runs inside that: upload an invented slab, save the Champion's keep,
// download a Knight's keep, load that downloaded file back, and open the pages that draw the saved
// keep. Then a Champion changes a cell of the slab on an options page, saves it, makes the saved slab
// the profile's and downloads it, and the downloaded file is read back as a slab. Last, a keep goes
// out and comes back: a knight changes two tasks of their keep, makes the saved keep the profile's and downloads it, the Champion
// replaces that knight's keep with the file, approves one change and leaves the other, copies the
// one not taken, and the slab downloaded after holds the one and not the other. Then the fort lays
// its slab out another way, the people on `Operations` and the days on `Health`, and the pages
// draw it by what each tab holds. Before that a task is checked off and the moss that holds the check is
// downloaded from the Profile page, deleted and loaded back. A page is fetched
// online, as any page is, and may fetch nothing but its own files; once it holds the household's
// file, it may request nothing at all.
//
// The slab is built in memory by tests/slab_fixture.mjs. No spreadsheet is committed here.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { serveDist } from "./lib/serve-dist.mjs";
import { readSlab } from "../src/lib/slab/read-slab.js";
import { buildSlabFile, inventedTabs, inventedTabsMoved } from "../tests/slab_fixture.mjs";

const DIST = resolve(import.meta.dirname, "..", "dist");
const SPREADSHEET_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}

const { server, port } = await serveDist(DIST);
const origin = `http://localhost:${port}`;
const browser = await chromium.launch();
const context = await browser.newContext({ acceptDownloads: true });
const page = await context.newPage();

// Two kinds of request are failures.
//
// With a household's file in the page's hands and the network cut, any request at all: a blob: or data:
// address is the browser talking to itself and reaches no network, everything else is recorded.
//
// At every other moment, anything that is not the page fetching its own files: a request to another
// origin, a request that is not a GET, or a socket. A page that draws a saved keep reads it while it
// loads, so its loading is watched too; the site is static, and fetching its own pages, scripts,
// styles and images by GET is all a load may do.
let handlingAHouseholdFile = false;
const forbiddenRequests = [];
page.on("request", (request) => {
  const address = request.url();
  if (!/^(https?|wss?):/i.test(address)) return;
  if (handlingAHouseholdFile) forbiddenRequests.push(`while handling a household's file: ${request.method()} ${address}`);
  else if (!address.startsWith(`${origin}/`) || request.method() !== "GET") forbiddenRequests.push(`while loading a page: ${request.method()} ${address}`);
});
page.on("websocket", (socket) => forbiddenRequests.push(`a socket: ${socket.url()}`));
// Every question the browser asks is answered yes, but where a step says otherwise for a while.
const answerYes = (dialog) => dialog.accept();
let answerTheBrowser = answerYes;
page.on("dialog", (dialog) => answerTheBrowser(dialog));

async function offline(work) {
  await context.setOffline(true);
  handlingAHouseholdFile = true;
  try {
    return await work();
  } finally {
    handlingAHouseholdFile = false;
    await context.setOffline(false);
  }
}

const status = page.locator("#fileStatus");

try {

await page.goto(`${origin}/fortknight/keep/`, { waitUntil: "networkidle" });

let downloadedKeepText = "";
await offline(async () => {
  await page.setInputFiles("#fileInput", { name: "FortKnight.xlsx", mimeType: SPREADSHEET_TYPE, buffer: Buffer.from(buildSlabFile(inventedTabs())) });
  // No profile is saved yet, so the page asks for the name of one before it reads the file.
  await page.fill("#nameDialogInput", "Vale Fort");
  await page.getByRole("button", { name: "Create profile" }).click();
  await page.waitForFunction(() => document.getElementById("fileStatus").textContent.startsWith("Read the slab."), null, { timeout: 15000 });
  check((await status.textContent()) === "Read the slab. 3 keeps can be made from it. It is saved on profile vale-fort.", `unexpected status after the slab: ${await status.textContent()}`);
  // The saved slab is drawn as its fort, which heads the page, and the keeps are not listed a second time.
  await page.waitForFunction(() => document.querySelectorAll("#savedFiles li").length === 3, null, { timeout: 5000 }).catch(() => {});
  check((await page.locator("#savedFiles li").count()) === 3, "the fort should list three files: the Champion's keep and two keeps");
  check((await page.locator("h1").textContent()) === "Fort: FortKnight", `the page should be headed with the fort's name, not ${await page.locator("h1").textContent()}`);
  check(await page.locator("#keepsPanel").isHidden(), "a slab saved on the profile should not list its keeps apart from the fort");
  const fortText = await page.locator("#savedFiles").textContent();
  check(fortText.includes("Royals — 1") && fortText.includes("Guests — 1"), "the fort should count its royal and its guest");

  await page.getByRole("button", { name: "Set as profile’s keep: RV" }).click();
  await page.waitForFunction(() => document.getElementById("savedActionStatus").textContent.startsWith("Profile vale-fort now holds RV’s keep."), null, { timeout: 5000 });
  // The sentence is said before the fort is drawn again under it.
  await page.waitForFunction(() => document.getElementById("savedFiles").textContent.includes("RV, this profile’s keep"), null, { timeout: 5000 }).catch(() => {});
  check((await page.locator("#savedFiles").textContent()).includes("RV, this profile’s keep"), "the Champion's keep's row should say it is the profile's");
  // The Champion's keep has two buttons, and each knight's keep three.
  await page.waitForFunction(() => document.querySelectorAll("#savedFiles button").length === 8, null, { timeout: 5000 }).catch(() => {});
  check((await page.locator("#savedFiles button").count()) === 8, "the fort should carry the Champion's keep's two buttons and three for each of the two keeps");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download: JV", exact: true }).click(),
  ]);
  check(download.suggestedFilename() === "JV_FortKnight.json", `unexpected download name: ${download.suggestedFilename()}`);
  downloadedKeepText = readFileSync(await download.path(), "utf8");
  check(JSON.parse(downloadedKeepText).meta.person === "JV", "the downloaded file should be JV's keep");

  await page.setInputFiles("#fileInput", { name: "keep.json", mimeType: "application/json", buffer: Buffer.from(downloadedKeepText) });
  await page.waitForFunction(() => document.getElementById("fileStatus").textContent.startsWith("Read JV"), null, { timeout: 5000 });
  await page.getByRole("button", { name: "Save JV’s keep to this profile" }).click();
  await page.waitForFunction(() => document.getElementById("fileStatus").textContent.startsWith("Saved JV"), null, { timeout: 5000 });
  // The sentence is said at once and the list under it is drawn a moment later, from the keeps the slab makes.
  await page.waitForFunction(() => document.getElementById("savedFiles").textContent.includes("JV, this profile’s keep"), null, { timeout: 5000 });

  await page.setInputFiles("#fileInput", { name: "notes.json", mimeType: "application/json", buffer: Buffer.from('{"meta": {"format": "keep"}}') });
  await page.waitForFunction(() => document.getElementById("fileStatus").textContent.includes("before Fort Knight was rebuilt"), null, { timeout: 5000 });
  // The input is emptied once the list has been drawn again after the refusal.
  await page.waitForFunction(() => document.getElementById("fileInput").value === "", null, { timeout: 5000 });
  check((await page.locator("#savedFiles").textContent()).includes("JV, this profile’s keep"), "a refused file must leave the saved keep alone");
});

// The pages that draw the saved keep. Each is loaded, and then watched with the network cut while it
// stands drawn: a page that fetched anything after reading the keep would be caught here.
for (const [route, expectation] of [
  ["/fortknight/", async () => (await page.locator(".fortnight-cell").count()) === 14 && (await page.locator('#fortnight [id^="tab-"]').count()) === 2],
  ["/fortknight/days/3/", async () => (await page.locator("#fortnight table").count()) === 1 && (await page.locator(".fortnight-cell").count()) === 14],
  ["/fortknight/fixknit/", async () => (await page.locator('#stoneBody [id^="tab-"]').count()) === 1],
  ["/fortknight/funknee/", async () => /does not carry the Fun Knee stone/.test(await page.locator("#stoneStatus").textContent())],
  // The profile page makes the saved slab's keeps again to list them: the slab, the changes saved to it and those saved to the keep, then the fort's file and its two keeps, and the one line that counts its royal and its guest.
  ["/profile/", async () => page.waitForFunction(() => document.querySelectorAll("#keepRows li").length === 3 && document.querySelectorAll("#profileKeeps li").length === 3 && ["Royals — 1", "Guests — 1"].every((count) => document.querySelector("#profileKeeps").textContent.includes(count)), null, { timeout: 5000 }).then(() => true, () => false)],
]) {
  await page.goto(`${origin}${route}`, { waitUntil: "networkidle" });
  await offline(async () => {
    check(await expectation(), `${route} did not draw the saved keep as expected`);
    await page.waitForTimeout(250);
  });
}

// A Champion changes the slab. The profile holds a Knight's keep by now, so the Champion's keep is
// set back first; only a Champion's profile edits a slab.
await page.goto(`${origin}/profile/`, { waitUntil: "networkidle" });
await offline(async () => {
  await page.getByRole("button", { name: "Set as profile’s keep: RV" }).click();
  await page.waitForFunction(() => /holds RV’s keep/.test(document.getElementById("keepStatus").textContent), null, { timeout: 5000 });
});

await page.goto(`${origin}/fortknight/options/`, { waitUntil: "networkidle" });
await offline(async () => {
  await page.waitForSelector("#optionsForm:not([hidden])", { timeout: 5000 });
  const tasks = page.locator("#optionsBody > section", { has: page.locator("h2", { hasText: /^Tasks$/ }) });
  await tasks.locator("summary").first().click();
  await tasks.locator("details[open]").getByLabel("Description", { exact: true }).fill("Beat the mats");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForFunction(() => document.getElementById("optionsSaveStatus").textContent.startsWith("Saved in this browser. 1 change is"), null, { timeout: 15000 });
  await page.waitForTimeout(250);
});

// The days take turns between the two names of their rhythm column, so the column is changed whole,
// with one button, and saved as fourteen cells.
await page.goto(`${origin}/fortknight/fixknit/options/`, { waitUntil: "networkidle" });
await offline(async () => {
  await page.waitForSelector("#optionsForm:not([hidden])", { timeout: 5000 });
  const swap = page.getByRole("button", { name: "Swap MEAL and TASK" });
  await swap.click();
  check((await swap.getAttribute("aria-pressed")) === "true", "the swap button should say it is pressed");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForFunction(() => document.getElementById("optionsSaveStatus").textContent.startsWith("Saved in this browser. 15 changes are"), null, { timeout: 15000 });
  await page.waitForTimeout(250);
});

// Leaving that page with a change saved gets the browser's own question, which the dialog handler
// above answers.
await page.goto(`${origin}/profile/`, { waitUntil: "networkidle" });
await offline(async () => {
  await page.getByRole("button", { name: "Make the saved slab the profile’s slab" }).click();
  await page.waitForFunction(() => document.getElementById("savedSlabStatus").textContent.startsWith("The saved slab is now the slab of profile vale-fort. The profile’s keep was made again from it."), null, { timeout: 15000 });
  // The panel is drawn again once the slab's keeps have been made again.
  const isDarkened = await page.waitForFunction(() => [...document.querySelectorAll("#keepRows button")].some((button) => button.textContent.startsWith("Make the saved slab") && button.disabled), null, { timeout: 5000 }).then(() => true, () => false);
  check(isDarkened, "with the saved slab made the profile's, its button should be darkened");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download: the slab" }).click(),
  ]);
  check(download.suggestedFilename() === "FortKnight.xlsx", `unexpected slab download name: ${download.suggestedFilename()}`);
  const slab = await readSlab(new Uint8Array(readFileSync(await download.path())));
  check(slab.ok, `the downloaded slab does not read: ${slab.reason}`);
  check(slab.ok && slab.tabs.Tasks[0].Description === "Beat the mats", "the downloaded slab should carry the cell changed on the site");
  check(slab.ok && slab.tabs.Operations.slice(0, 2).map((row) => row["/MEAL/TASK/"]).join() === "MEAL,TASK", "the downloaded slab should carry the days' two names swapped");
});

await page.goto(`${origin}/fortknight/days/1/`, { waitUntil: "networkidle" });
await offline(async () => {
  check((await page.locator("#fortnight").textContent()).includes("Beat the mats"), "day 1 should show the fort made again from the changed slab");
  check((await page.locator(".fortnight-card-marks").textContent()).includes("MEAL Prep"), "day 1's card should say the swapped kind of day with its day type");
  await page.waitForTimeout(250);
});

// A keep goes out and comes back. The knight's keep is put on the profile, changed on an options
// page and downloaded, as the knight would on their own device.
await page.goto(`${origin}/profile/`, { waitUntil: "networkidle" });
await offline(async () => {
  await page.getByRole("button", { name: "Set as profile’s keep: JV" }).click();
  await page.waitForFunction(() => /holds JV’s keep/.test(document.getElementById("keepStatus").textContent), null, { timeout: 5000 });
});

await page.goto(`${origin}/fortknight/options/`, { waitUntil: "networkidle" });
await offline(async () => {
  await page.waitForSelector("#optionsForm:not([hidden])", { timeout: 5000 });
  const tasks = page.locator("#optionsBody > section", { has: page.locator("h2", { hasText: /^Tasks$/ }) });
  const rows = tasks.locator("details.row-editor-row");
  await rows.nth(0).locator("summary").click();
  await rows.nth(0).getByLabel("Description", { exact: true }).fill("Pack the swimming bag");
  await rows.nth(1).locator("summary").click();
  await rows.nth(1).getByLabel("Description", { exact: true }).fill("Walk Biscuit");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForFunction(() => document.getElementById("optionsSaveStatus").textContent.startsWith("Saved in this browser. 2 changes are not yet in the profile’s keep."), null, { timeout: 15000 });
  await page.waitForTimeout(250);
});

let returnedKeepText = "";
await page.goto(`${origin}/profile/`, { waitUntil: "networkidle" });
await offline(async () => {
  // What was saved is in the saved keep, and a downloaded keep carries it only once that is the profile's.
  const [early] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download: JV", exact: true }).click(),
  ]);
  check(!readFileSync(await early.path(), "utf8").includes("Pack the swimming bag"), "a keep downloaded before the saved keep is made the profile's should not carry the saved changes");
  await page.getByRole("button", { name: "Commit saved changes to my profile" }).click();
  await page.waitForFunction(() => document.getElementById("savedSlabStatus").textContent.startsWith("The saved keep is now the keep of profile vale-fort."), null, { timeout: 5000 });
  // The panel is drawn again from what is stored now, and its Download button with it.
  const isDarkened = await page.waitForFunction(() => [...document.querySelectorAll("#keepRows button")].some((button) => button.textContent.startsWith("Commit saved changes") && button.disabled), null, { timeout: 5000 }).then(() => true, () => false);
  check(isDarkened, "with the saved keep made the profile's, its button should be darkened");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download: JV", exact: true }).click(),
  ]);
  check(download.suggestedFilename() === "JV_FortKnight.json", `unexpected name for the changed keep: ${download.suggestedFilename()}`);
  returnedKeepText = readFileSync(await download.path(), "utf8");
  check(returnedKeepText.includes("Pack the swimming bag"), "the keep downloaded after should carry the changes");
  // Back on the Champion's device: the fort is the profile's file again.
  await page.getByRole("button", { name: "Set as profile’s keep: RV" }).click();
  await page.waitForFunction(() => /holds RV’s keep/.test(document.getElementById("keepStatus").textContent), null, { timeout: 5000 });

  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Upload: JV", exact: true }).click(),
  ]);
  await chooser.setFiles({ name: "JV_FortKnight.json", mimeType: "application/json", buffer: Buffer.from(returnedKeepText) });
  const asking = page.locator("dialog.changes-dialog[open]");
  await asking.waitFor({ timeout: 15000 });
  check((await asking.locator("input[type=checkbox]").count()) === 2, "the pop-up should offer the keep's two changes, each with a tick box");
  check((await asking.locator("input[type=checkbox]:checked").count()) === 0, "no change of a keep is ticked before the Champion ticks it");
  await asking.getByLabel(/Pack the swimming bag/).check();
  await asking.getByRole("button", { name: /^Accept JV’s changes to / }).click();
  await page.waitForFunction(() => document.getElementById("savedSlabStatus").textContent.startsWith("1 change from JV’s keep is now in the slab of profile vale-fort. The profile’s keep was made again from it."), null, { timeout: 15000 });

  // The change that was left is listed, and copied. The browser's clipboard is stood in for, first
  // by one that takes the text and then by one that refuses, since a headless browser's own answer
  // is not the same from one machine to the next.
  const notTaken = page.locator("dialog.changes-dialog[open]");
  await notTaken.locator(".changes-dialog-lines li").first().waitFor({ timeout: 5000 });
  const line = "Tasks, row 7: Description changed from “Brush Biscuit” to “Walk Biscuit”. Not taken: You left it.";
  check((await notTaken.locator(".changes-dialog-lines li").allTextContents()).join("|") === line, "the pop-up after should list the one change that was left, with its reason");
  await page.evaluate(() => {
    window.copiedByTheGate = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { window.copiedByTheGate.push(text); } } });
  });
  await notTaken.getByRole("button", { name: "Copy rejected changes" }).click();
  await page.waitForFunction(() => document.querySelector("dialog.changes-dialog[open] .changes-dialog-status").textContent === "Copied the line.", null, { timeout: 5000 });
  check((await page.evaluate(() => window.copiedByTheGate.join("|"))) === line, "the copied text should hold the change that was not taken and its reason");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("refused"); } } });
  });
  await notTaken.getByRole("button", { name: "Copy rejected changes" }).click();
  await page.waitForFunction(() => document.querySelector("dialog.changes-dialog[open] .changes-dialog-status").textContent.startsWith("This browser would not copy them."), null, { timeout: 5000 });
  check((await page.evaluate(() => String(getSelection()))).includes("Walk Biscuit"), "with the clipboard refused, the lines should be selected where they stand");
  await notTaken.getByRole("button", { name: "Close" }).click();

  const [slabDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download: the slab" }).click(),
  ]);
  const slab = await readSlab(new Uint8Array(readFileSync(await slabDownload.path())));
  check(slab.ok, `the slab downloaded after a keep was taken in does not read: ${slab.reason}`);
  const tasks = slab.ok ? slab.tabs.Tasks.map((row) => row.Description) : [];
  check(tasks.includes("Pack the swimming bag"), "the slab should carry the knight's change that was approved");
  check(tasks.includes("Brush Biscuit") && !tasks.includes("Walk Biscuit"), "the slab should not carry the knight's change that was left");
  check(tasks.includes("Beat the mats"), "the slab should still carry the cell the Champion changed before");
});

await page.goto(`${origin}/fortknight/days/2/`, { waitUntil: "networkidle" });
await offline(async () => {
  check((await page.locator("#fortnight").textContent()).includes("Pack the swimming bag"), "day 2 should show the fort made again with the knight's change in it");
  await page.waitForTimeout(250);
});

// A task is checked off, and is still checked when the page is loaded again; then the tasks are reset
// through the pop-up that asks first.
await page.goto(`${origin}/fortknight/days/2/`, { waitUntil: "networkidle" });
const lentils = page.getByRole("checkbox", { name: /^Cook the lentil base/ });
await offline(async () => {
  await lentils.check();
  await page.waitForFunction(() => document.getElementById("dayStatus").textContent.startsWith("Checked off: Cook the lentil base"), null, { timeout: 5000 });
  await page.waitForTimeout(250);
});
await page.reload({ waitUntil: "networkidle" });
await offline(async () => {
  await lentils.waitFor({ timeout: 5000 });
  check(await lentils.isChecked(), "a task checked off should still be checked when the page is loaded again");
  await page.getByRole("button", { name: "Reset tasks" }).click();
  const asking = page.locator("dialog.changes-dialog[open]");
  check((await asking.locator("li").allTextContents()).some((line) => line.startsWith("Pack the swimming bag")), "the reset pop-up should list a task that was not checked off");
  check(!(await asking.textContent()).includes("Cook the lentil base"), "the reset pop-up should not list the task that was");
  await asking.getByRole("button", { name: "Reset", exact: true }).click();
  await page.waitForFunction(() => document.getElementById("dayStatus").textContent.startsWith("The tasks were reset"), null, { timeout: 5000 });
  check(!(await lentils.isChecked()), "a reset should uncheck the task");
  await page.waitForTimeout(250);
});
await page.reload({ waitUntil: "networkidle" });
await offline(async () => {
  await lentils.waitFor({ timeout: 5000 });
  check(!(await lentils.isChecked()), "a reset should still hold when the page is loaded again");
});

// A temporary task is typed in, checked off and erased, all with the network cut.
await offline(async () => {
  await page.getByRole("button", { name: "Add a temporary task" }).click();
  const form = page.locator("dialog.changes-dialog[open]");
  await form.getByLabel("Description", { exact: true }).fill("Post the parcel");
  await form.getByLabel("Subject", { exact: true }).fill("Errands");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForFunction(() => document.getElementById("dayStatus").textContent.startsWith("Added the temporary task Post the parcel (Errands)"), null, { timeout: 5000 });
  const parcel = page.getByRole("checkbox", { name: "Post the parcel temporary" });
  await parcel.check();
  await page.waitForFunction(() => document.getElementById("dayStatus").textContent === "Checked off: Post the parcel", null, { timeout: 5000 });
  check(await parcel.isChecked(), "a temporary task should be checked off");
  await page.getByRole("button", { name: /^Erase the temporary task Post the parcel/ }).click();
  await page.locator("dialog.changes-dialog[open]").getByRole("button", { name: "Erase", exact: true }).click();
  await page.waitForFunction(() => document.getElementById("dayStatus").textContent.startsWith("Erased the temporary task Post the parcel"), null, { timeout: 5000 });
  check((await parcel.count()) === 0, "an erased temporary task should be gone from its day");
  await page.waitForTimeout(250);
});

// The moss goes out as a file, is deleted, and comes back from the file.
await offline(async () => {
  await lentils.check();
  await page.waitForFunction(() => document.getElementById("dayStatus").textContent.startsWith("Checked off: Cook the lentil base"), null, { timeout: 5000 });
});
await page.goto(`${origin}/profile/`, { waitUntil: "networkidle" });
await offline(async () => {
  const waitForTheLine = (words) => page.waitForFunction((expected) => document.getElementById("mossHolds")?.textContent.includes(expected), words, { timeout: 15000 });
  await waitForTheLine("1 checked · 0 temporary");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download: the moss" }).click(),
  ]);
  check(download.suggestedFilename() === "RV_FortKnight_moss.json", `unexpected moss download name: ${download.suggestedFilename()}`);
  const mossText = readFileSync(await download.path(), "utf8");
  check(mossText.includes("Cook the lentil base"), "the downloaded moss should hold the check of the task");
  await page.getByRole("button", { name: "Delete: the moss" }).click();
  await page.locator("dialog.changes-dialog[open]").getByRole("button", { name: "Delete", exact: true }).click();
  await waitForTheLine("has no moss");
  await page.setInputFiles("#loadMossInput", { name: "RV_FortKnight_moss.json", mimeType: "application/json", buffer: Buffer.from(mossText) });
  await page.locator("dialog.changes-dialog[open]").getByRole("button", { name: "Replace", exact: true }).click();
  await waitForTheLine("1 checked · 0 temporary");
  await page.waitForTimeout(250);
});
await page.goto(`${origin}/fortknight/days/2/`, { waitUntil: "networkidle" });
await offline(async () => {
  await lentils.waitFor({ timeout: 5000 });
  check(await lentils.isChecked(), "a moss loaded back should have its task checked off");
});

// The profile's file carries the moss or not as its tick box says, an import says what becomes of the
// moss here before anything is replaced, and a moss that cannot be read is left out and said.
await page.goto(`${origin}/profile/`, { waitUntil: "networkidle" });
await offline(async () => {
  await page.waitForFunction(() => document.getElementById("mossHolds")?.textContent.includes("1 checked"), null, { timeout: 15000 });
  // The profile's file and its tick boxes wait behind Edit profile.
  await page.locator("#editProfileButton").click();
  const downloadTheProfile = async () => {
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#downloadProfileButton").click()]);
    return JSON.parse(readFileSync(await download.path(), "utf8"));
  };
  const withTheMoss = await downloadTheProfile();
  check(withTheMoss.meta.version === 3 && withTheMoss.moss?.checked?.Tasks?.length === 1, "a profile's file should carry its moss with the check in it");
  await page.locator("#withMossInput").uncheck();
  check(!Object.hasOwn(await downloadTheProfile(), "moss"), "a profile's file downloaded with the moss box off should have no moss part");

  // Each question is read and answered no: what an import does is the unit tests', what it asks is the page's.
  const questions = [];
  answerTheBrowser = (dialog) => { questions.push(dialog.message()); return dialog.dismiss(); };
  const importTheFile = async () => {
    const asked = questions.length;
    await page.setInputFiles("#importProfileInput", { name: "profile.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ ...withTheMoss, moss: null })) });
    await page.waitForFunction(() => !document.getElementById("importProfileInput").disabled && document.getElementById("importProfileInput").value === "", null, { timeout: 5000 }).catch(() => {});
    return questions[asked] ?? "";
  };
  check((await importTheFile()).includes("Its moss here stays as it is."), "an import with the moss box off should say the moss here stays");
  await page.locator("#withMossInput").check();
  check((await importTheFile()).includes("The file has no moss, so the one here is removed."), "an import of a file with no moss should say the one here is removed");
  answerTheBrowser = answerYes;
  check((await page.locator("#mossHolds").textContent()).includes("1 checked"), "an import answered no should leave the moss as it was");

  const mossKeyAndText = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((candidate) => candidate.startsWith("beinsiculous.fort-knight-moss."));
    const text = localStorage.getItem(key);
    localStorage.setItem(key, "{ not a moss");
    return [key, text];
  });
  const withoutIt = await downloadTheProfile();
  check(!Object.hasOwn(withoutIt, "moss"), "a moss that cannot be read should be left out of the profile's file");
  check((await page.locator("#downloadProfileStatus").textContent()).includes("Its moss is not in the file, because the one saved here cannot be read."), "the page should say why the moss is not in the file");
  await page.evaluate(([key, text]) => localStorage.setItem(key, text), mossKeyAndText);
  await page.waitForTimeout(250);
});

// The fort lays its slab out another way. The new slab replaces the profile's and the Champion's keep is made
// again from it; a page that found a tab by its name would now draw the people for the days.
await page.goto(`${origin}/fortknight/keep/`, { waitUntil: "networkidle" });
await offline(async () => {
  await page.setInputFiles("#fileInput", { name: "FortKnight.xlsx", mimeType: SPREADSHEET_TYPE, buffer: Buffer.from(buildSlabFile(inventedTabsMoved())) });
  await page.waitForFunction(() => document.getElementById("fileStatus").textContent.startsWith("Read the slab."), null, { timeout: 15000 });
  // The profile's keep was made from the slab before, so the new slab's is offered beside it.
  await page.getByRole("button", { name: "Set as profile’s keep: RV, as the slab has it now" }).click();
  await page.waitForFunction(() => document.getElementById("savedActionStatus").textContent.startsWith("Profile vale-fort now holds RV’s keep."), null, { timeout: 5000 });
});
for (const [route, selector, words] of [
  ["/fortknight/days/3/", "#fortnight", ["Tuesday", "7:30 AM inspection: Study", "Library story hour"]],
  ["/fortknight/funknee/", "#stoneBody", ["Health", "All 14 days"]],
  ["/fortknight/fixknit/", "#stoneBody", ["Operations", "All fort knights"]],
  ["/fortknight/funknee/options/", "#optionsBody", ["Health is always its fourteen days"]],
]) {
  await page.goto(`${origin}${route}`, { waitUntil: "networkidle" });
  // An options page reads the slab before it shows its form, after the network has gone quiet.
  if (route.endsWith("/options/")) await page.waitForSelector("#optionsForm:not([hidden])", { timeout: 5000 });
  await offline(async () => {
    const drawn = await page.locator(selector).textContent();
    for (const word of words) check(drawn.includes(word), `${route} with the tabs moved should say “${word}”`);
    await page.waitForTimeout(250);
  });
}
await offline(async () => {
  check((await page.getByRole("button", { name: /^Add a row to/ }).count()) === 0, "the days take no new row on whichever tab holds them");
});

check(forbiddenRequests.length === 0, `requests were made that a page holding a household's plan must not make:\n  ${forbiddenRequests.join("\n  ")}`);
} finally {
  await browser.close();
  server.close();
}

if (failures.length) {
  console.error(`offline check: ${failures.length} failure(s)`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log("offline check: a slab became keeps, a keep was saved, downloaded and loaded back, the fortnight was drawn, a cell of the slab was changed, saved, made the profile's and downloaded, a knight's keep was changed, sent back and taken in one change at a time, a task was checked off and reset, a temporary task was added, checked off and erased, a moss was downloaded, deleted and loaded back, a profile's file was downloaded with its moss and without, and a slab laid out another way was drawn by what its tabs hold, with no request made");
