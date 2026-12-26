#!/usr/bin/env node
// "Never an Insiculous database", as a check: the slab is read, chiselled and made into keeps with the
// network cut, and the page makes no request of any kind while it does.
//
// The built site is loaded once, then the browser context goes offline and every request it attempts
// is recorded. The whole loop runs inside that: upload an invented slab, save the Champion's keep,
// download a Knight's keep, load that downloaded file back, and open the pages that draw the saved
// keep. A page is fetched online, as any page is, and may fetch nothing but its own files; once it
// holds the household's file, it may request nothing at all.
//
// The slab is built in memory by tests/slab_fixture.mjs. No spreadsheet is committed here.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { serveDist } from "./lib/serve-dist.mjs";
import { buildSlabFile, inventedTabs } from "../tests/slab_fixture.mjs";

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
page.on("dialog", (dialog) => dialog.accept());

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
  check((await page.locator("#keepsList li").count()) === 5, "the list should name five people: three keeps made and two not made yet");

  await page.getByRole("button", { name: "Save Rowan Vale’s keep to this profile" }).click();
  await page.waitForFunction(() => document.getElementById("fileStatus").textContent.startsWith("Saved "), null, { timeout: 5000 });
  check(/holds Rowan Vale’s keep/.test(await page.locator("#savedStatus").textContent()), "the saved line should name the Champion's keep");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download Juniper Vale’s keep" }).click(),
  ]);
  check(download.suggestedFilename() === "fort-knight-keep-knight-juniper-vale.json", `unexpected download name: ${download.suggestedFilename()}`);
  downloadedKeepText = readFileSync(await download.path(), "utf8");
  check(JSON.parse(downloadedKeepText).meta.person === "Juniper Vale", "the downloaded file should be Juniper Vale's keep");

  await page.setInputFiles("#fileInput", { name: "keep.json", mimeType: "application/json", buffer: Buffer.from(downloadedKeepText) });
  await page.waitForFunction(() => document.getElementById("fileStatus").textContent.startsWith("Read Juniper"), null, { timeout: 5000 });
  await page.getByRole("button", { name: "Save Juniper Vale’s keep to this profile" }).click();
  await page.waitForFunction(() => document.getElementById("fileStatus").textContent.startsWith("Saved Juniper"), null, { timeout: 5000 });

  await page.setInputFiles("#fileInput", { name: "notes.json", mimeType: "application/json", buffer: Buffer.from('{"meta": {"format": "keep"}}') });
  await page.waitForFunction(() => document.getElementById("fileStatus").textContent.includes("before Fort Knight was rebuilt"), null, { timeout: 5000 });
  check(/holds Juniper Vale’s keep/.test(await page.locator("#savedStatus").textContent()), "a refused file must leave the saved keep alone");
});

// The pages that draw the saved keep. Each is loaded, and then watched with the network cut while it
// stands drawn: a page that fetched anything after reading the keep would be caught here.
for (const [route, expectation] of [
  ["/fortknight/", async () => (await page.locator(".fortnight-cell").count()) === 14 && (await page.locator('#fortnight [id^="tab-"]').count()) === 3],
  ["/fortknight/days/3/", async () => (await page.locator("#fortnight table").count()) === 1 && (await page.locator(".fortnight-cell").count()) === 14],
  ["/fortknight/fixknit/", async () => (await page.locator('#stoneBody [id^="tab-"]').count()) === 1],
  ["/fortknight/funknee/", async () => /does not carry the Fun Knee stone/.test(await page.locator("#stoneStatus").textContent())],
  // The profile page makes the saved slab's keeps again to list them: the slab, the profile's keep and the two others.
  ["/profile/", async () => page.waitForFunction(() => document.querySelectorAll("#keepRows li").length === 4, null, { timeout: 5000 }).then(() => true, () => false)],
]) {
  await page.goto(`${origin}${route}`, { waitUntil: "networkidle" });
  await offline(async () => {
    check(await expectation(), `${route} did not draw the saved keep as expected`);
    await page.waitForTimeout(250);
  });
}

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
console.log("offline check: a slab became keeps, a keep was saved, downloaded and loaded back, and the fortnight was drawn, with no request made");
