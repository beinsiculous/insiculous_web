// Party Room gate: the built site behind the real Worker (`wrangler dev`), with real guests.
//
//   api       POST /api/room and GET /api/room/:code, answered by workerd, not by a mock
//   play      Tong hosts a room; a guest joins over WebRTC, another over the WebSocket relay; each
//             moves player 2's tong and only player 2's, and each receives a cue. The direct guest
//             gets the live picture and sound above a pad that stays in view; the relay guest is
//             told there is none
//   phone     a phone hosts with its controls on screen; its guest gets the picture without them,
//             upright and turned, under a pad whose cross answers a sliding thumb
//   identity  a guest nobody knows is asked who they are before taking a seat; letters and a color the
//             host has are settled on the phone and on the host's list, directly and over the relay;
//             a seat held too long is let go
//   pads      the connected /join/ controller in every layout at 390, 320 and 160 px: axe, no
//             sideways scroll, no control overlapping another, and no word split across lines
//
// Usage: npm run build, then `npm run party-room`. PARTY_ROOM_SHOTS=<dir> keeps a picture of each pad.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { AxeBuilder } from "@axe-core/playwright";
import { HOLD_MILLISECONDS } from "../src/lib/party-room/guest-roster.js";
import { createHostRoomSession } from "../src/lib/party-room/host-session.js";
import { ROOM_CUE_EVENT, ROOM_PROTOCOL_VERSION } from "../src/lib/party-room/protocol.js";
import { watchFrames } from "./lib/frame-watch.mjs";
import { within } from "./lib/within.mjs";
import { seedProfile } from "./lib/seed-profile.mjs";
import { watchTong } from "./lib/tong-watch.mjs";
import { launchWebGpuChromium, observeWebGpuSubmissions, waitForWebGpuFrames } from "./lib/webgpu-browser.mjs";
import { startWranglerDev } from "./lib/wrangler-dev.mjs";

const WAIT_MILLISECONDS = 20_000;
const BOOT_TIMEOUT_MILLISECONDS = 60_000;
/** Rows of the 600-row frame: a held button carries a tong this far, and an idle one only fidgets. */
const MOVED_ROWS = 30;
const FIDGET_ROWS = 10;
/** How far apart a tong's grips stand when it aims up and when it aims down: they sit just behind its middle. */
const AIMED_ROWS = 8;
const AIM_TURN_MILLISECONDS = 600;
const FRAME_MILLISECONDS = 10_000;
/** A healthy run takes well under a minute. Past this a check has hung, and must fail and clean up. */
const CHECK_MILLISECONDS = 180_000;
const PAD_WIDTHS = [390, 320, 160];
/** What a browser's own bars leave of a phone, upright and on its side; a small phone at twice the zoom; a tablet; a laptop. */
const LIVE_VIEW_SIZES = [[390, 664], [360, 640], [320, 568], [844, 340], [160, 664], [1024, 768], [1280, 720]];
/** One of each shape the page takes: under the picture, beside it, and stacked. */
const LIVE_VIEW_AXE_WIDTHS = [390, 844, 160];
/** Every controller layout, with the longest labels the games give it. */
const CONTROLLERS = [
  { layout: "vertical-paddle", actions: [["move-left", "Bite"], ["move-right", "Open"], ["action-1", "Serve"]] },
  { layout: "horizontal-paddle", actions: [["move-up", "Bite"], ["move-down", "Open"], ["action-1", "Launch"]] },
  { layout: "dpad-action", actions: [["action-1", "Start"]] },
  { layout: "dpad-action", game: "bratdog", actions: [["action-1", "Start"]] },
  { layout: "move-aim-action", analogAim: true, actions: [["action-1", "Grip"]] },
  { layout: "rotate-thrust-fire", actions: [["move-up", "Thrust"], ["action-1", "Fire"]] },
  { layout: "buttons-4", actions: [] },
];

/**
 * Installed before a page loads: counts the play messages it sends over each transport. The badge
 * says which one a peer means to use, and a failed channel falls back to the relay under it.
 */
function countPlayMessages() {
  window.playMessages = { channel: 0, relay: 0 };
  window.openChannels = 0;
  const createDataChannel = window.RTCPeerConnection?.prototype.createDataChannel;
  if (createDataChannel) {
    RTCPeerConnection.prototype.createDataChannel = function (...parameters) {
      const channel = createDataChannel.apply(this, parameters);
      channel.addEventListener("open", () => { window.openChannels += 1; });
      return channel;
    };
  }
  const channelSend = window.RTCDataChannel?.prototype.send;
  if (channelSend) {
    RTCDataChannel.prototype.send = function (data) {
      channelSend.call(this, data);
      window.playMessages.channel += 1;
    };
  }
  const socketSend = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    if (typeof data === "string" && JSON.parse(data).t === "relay") window.playMessages.relay += 1;
    socketSend.call(this, data);
  };
}

async function checkApi(origin) {
  const wrongMethod = await fetch(`${origin}/api/room`);
  assert.equal(wrongMethod.status, 405, "GET /api/room reaches the Worker and is refused");
  const crossOrigin = await fetch(`${origin}/api/room`, { method: "POST", headers: { origin: "https://elsewhere.example" } });
  assert.equal(crossOrigin.status, 403, "another site cannot create a room");

  const created = await fetch(`${origin}/api/room`, { method: "POST" });
  assert.equal(created.status, 201);
  const { roomCode } = await created.json();
  assert.match(roomCode, /^[A-HJ-NP-Z2-9]{4,6}$/);
  assert.equal((await fetch(`${origin}/api/room/${roomCode}`)).status, 404, "a code with no host is no room");

  const session = createHostRoomSession({ origin, game: "tong", maxSeats: 2, PeerConnectionCtor: null });
  const { roomCode: hosted } = await session.open();
  const info = await (await fetch(`${origin}/api/room/${hosted}`)).json();
  assert.deepEqual(
    { joinable: info.joinable, roomCode: info.roomCode, availableSeats: info.availableSeats, game: info.game },
    { joinable: true, roomCode: hosted, availableSeats: 1, game: "tong" }
  );
  session.endRoom();
  console.log("party-room-check: OK api");
}

/** Tong in a two-player match, waiting for the serve, with its room open. */
async function hostTong(browser, origin, errors) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  await context.addInitScript(observeWebGpuSubmissions);
  await context.addInitScript(watchFrames);
  await context.addInitScript(watchTong);
  await context.addInitScript(countPlayMessages);
  // Beats ripple the table and glow; a still table leaves the tongs as the only thing that moves.
  await context.addInitScript(() => localStorage.setItem("beinsiculous.games.settings",
    JSON.stringify({ version: 1, bloom_enabled: false, screen_shake: "off" })));
  const page = await context.newPage();
  watchErrors(page, "host", errors);
  await page.goto(`${origin}/games/tong/`);
  await waitForWebGpuFrames(page, 2, BOOT_TIMEOUT_MILLISECONDS);
  await page.click("#party-room-open");
  await page.locator("#party-room-panel").waitFor({ timeout: WAIT_MILLISECONDS });
  const roomCode = (await page.locator("#party-room-code").textContent()).trim();

  await page.locator("#game-canvas").focus();
  const tap = async (key) => {
    const drawn = await page.evaluate(() => window.renderSubmissions);
    await page.keyboard.down(key);
    await waitForWebGpuFrames(page, drawn + 3, WAIT_MILLISECONDS);
    await page.keyboard.up(key);
    await waitForWebGpuFrames(page, drawn + 6, WAIT_MILLISECONDS);
  };
  // A key skips each startup card, and Escape does nothing on the title under them.
  for (let card = 0; card < 4; card += 1) { await tap("Escape"); await delay(250); }
  await tap("ArrowDown"); // Two Player
  await tap("Enter");
  await tap("Enter"); // chaos mode: Normal
  // The first match asks both players who they are. Enter takes what is filled in.
  const creator = page.getByRole("dialog");
  for (let step = 0; step < 30 && await creator.count() > 0; step += 1) await tap("Enter");
  assert.equal(await creator.count(), 0, "the creator ends in a match");
  await readTongs(page, "local");
  return { page, roomCode, tap };
}

/** Where both tongs stand in the next frame, null for one that cannot be seen. */
function glimpseTongs(page, playerTwo) {
  return within(FRAME_MILLISECONDS, "Tong's next frame", page.evaluate((seat) => window.tongRows(seat), playerTwo));
}

/** Where both tongs stand. A tong that cannot be seen fails here, never passes as one that moved. */
async function readTongs(page, playerTwo) {
  const rows = await glimpseTongs(page, playerTwo);
  assert.ok(rows.left !== null && rows.right !== null, `both tongs stand in view with ${playerTwo} P2 (rows ${rows.left} and ${rows.right})`);
  return rows;
}

/**
 * Where both tongs stand once both can be seen. A tong turning to a new aim swings its grips out of the columns they
 * are read in, and how long that lasts depends on the runner, so the turn is waited out. One that never comes back fails.
 */
async function readTongsOnceInView(page, playerTwo) {
  for (const deadline = Date.now() + WAIT_MILLISECONDS; Date.now() < deadline;) {
    const rows = await glimpseTongs(page, playerTwo);
    if (rows.left !== null && rows.right !== null) return rows;
    await delay(20);
  }
  return readTongs(page, playerTwo);
}

const LOOKS = { tong: { base: "candy", accessory: null }, bratdog: { base: "smoked", accessory: null } };
const GUEST = { code: "GG", color: "sky", looks: LOOKS };

/** Open the join page as `player`, or as a browser that has never been here when it is null. */
async function openGuest(browser, origin, roomCode, { direct, player = GUEST, viewport = { width: 390, height: 844 } }, errors) {
  const context = await browser.newContext({ viewport, hasTouch: true });
  await context.addInitScript(countPlayMessages);
  await context.addInitScript(() => {
    window.vibrations = [];
    navigator.vibrate = (pattern) => { window.vibrations.push(pattern); return true; };
  });
  if (!direct) await context.addInitScript(() => { delete window.RTCPeerConnection; });
  if (player) await context.addInitScript(seedProfile, player);
  const page = await context.newPage();
  watchErrors(page, "guest", errors);
  await page.goto(`${origin}/join/?room=${roomCode}`);
  return { context, page };
}

async function joinRoom(browser, origin, roomCode, options, errors) {
  const guest = await openGuest(browser, origin, roomCode, options, errors);
  await guest.page.locator("#controller-panel").waitFor({ timeout: WAIT_MILLISECONDS });
  return guest;
}

function watchErrors(page, name, errors) {
  page.on("pageerror", (error) => errors.push(`${name}: ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error") errors.push(`${name}: ${message.text()}`); });
}

/** The picture and the whole pad share the screen. Only the narrowest one, at twice the zoom, may scroll. */
async function checkLiveSizes(page, layout) {
  for (const [width, height] of LIVE_VIEW_SIZES) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.getElementById("game-view").scrollIntoView({ block: "start" }));
    const faults = await page.evaluate(layoutFaults);
    if (LIVE_VIEW_AXE_WIDTHS.includes(width)) {
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
      for (const violation of violations) faults.push(`[${violation.id}] ${violation.help}`);
    }
    const covered = await page.evaluate(() => document.querySelector("header").getBoundingClientRect().bottom
      - document.getElementById("game-view").getBoundingClientRect().top);
    if (covered > 0) faults.push(`the site header covers ${Math.round(covered)} px of the picture`);
    if (width > PAD_WIDTHS.at(-1)) {
      // Upright, the rest of the toolbar may wrap out of sight; Menu / Pause may not.
      const needed = ["#game-view", "#controller-pad", width > height ? ".controller-toolbar" : "#controller-menu"];
      for (const selector of needed) {
        const bottom = await page.locator(selector).evaluate((part) => part.getBoundingClientRect().bottom);
        if (bottom > height) faults.push(`${selector} ends ${Math.round(bottom - height)} px below the screen`);
      }
    }
    if (process.env.PARTY_ROOM_SHOTS) await page.screenshot({ path: join(process.env.PARTY_ROOM_SHOTS, `live-${layout}-${width}.png`) });
    assert.deepEqual(faults, [], `${layout} under the live view at ${width}x${height}`);
  }
}

/**
 * The picture and sound arrive, and the page around them still works. What the picture shows is not
 * checked: the software Vulkan driver never composites the canvas, so every frame of it is blank.
 */
async function checkLiveView(page) {
  await page.locator("#game-view").waitFor({ timeout: WAIT_MILLISECONDS });
  await page.waitForFunction(() => {
    const video = document.getElementById("game-view-video");
    const tracks = video.srcObject.getTracks();
    return video.videoWidth === 800 && video.videoHeight === 600 && !video.paused
      && video.getVideoPlaybackQuality().totalVideoFrames >= 10
      && tracks.length === 2 && tracks.every((track) => !track.muted);
  }, null, { timeout: WAIT_MILLISECONDS });

  await checkLiveSizes(page, "tong");
  await page.setViewportSize({ width: 390, height: 844 });

  const muted = () => page.locator("#game-view-video").evaluate((video) => video.muted);
  assert.equal(await muted(), true, "the sound waits to be asked for");
  await page.click("#controller-sound");
  assert.equal(await muted(), false, "Sound turns it on");
  assert.equal(await page.evaluate(() => document.activeElement.id), "controller-pad", "the game's keys are heard after a click");
  await page.click("#controller-picture");
  await page.locator("#game-view").waitFor({ state: "hidden", timeout: WAIT_MILLISECONDS });
  await page.click("#controller-picture");
  await page.locator("#game-view").waitFor({ timeout: WAIT_MILLISECONDS });
}

/** Hold a real direct guest's picture across a visit to the wardrobe during a match. */
async function checkPrivateEdit(host, guest) {
  await host.page.locator("#game-canvas").focus();
  for (const key of ["Escape", "ArrowDown", "Enter"]) await host.tap(key);
  const dialog = host.page.getByRole("dialog");
  await dialog.waitFor({ state: "attached", timeout: WAIT_MILLISECONDS });
  await guest.locator("#game-view-note", { hasText: "Profile" }).waitFor({ timeout: WAIT_MILLISECONDS });
  const before = await guest.locator("#game-view-video").evaluate((video) => ({
    opacity: getComputedStyle(video).opacity,
    frames: video.getVideoPlaybackQuality().totalVideoFrames,
  }));
  assert.equal(before.opacity, "0", "the guest cannot see private controls");
  await host.tap("Escape");
  await dialog.waitFor({ state: "detached", timeout: WAIT_MILLISECONDS });
  await host.tap("Escape");
  await guest.waitForFunction((previous) => {
    const video = document.getElementById("game-view-video");
    return document.getElementById("game-view-note").hidden && getComputedStyle(video).opacity === "1"
      && video.getVideoPlaybackQuality().totalVideoFrames > previous;
  }, before.frames, { timeout: WAIT_MILLISECONDS });
  await readTongs(host.page, "remote");
  console.log("party-room-check: OK a direct guest gets a fresh picture after Profile");
}

async function checkGuestPlays(browser, origin, host, { direct, action }, errors) {
  const transport = direct ? "Connected" : "Relay";
  const { context, page } = await joinRoom(browser, origin, host.roomCode, { direct }, errors);
  try {
    await page.locator("#controller-transport", { hasText: transport }).waitFor({ timeout: WAIT_MILLISECONDS });
    await host.page.locator("#party-room-seats", { hasText: transport }).waitFor({ timeout: WAIT_MILLISECONDS });

    // Direct shows once the first of the two channels opens; the cue travels by the other.
    if (direct) await host.page.waitForFunction(() => window.openChannels === 2, null, { timeout: WAIT_MILLISECONDS });
    if (direct) await checkLiveView(page);
    else {
      await page.locator("#game-view-note").waitFor({ timeout: WAIT_MILLISECONDS });
      assert.equal(await page.locator("#game-view").isVisible(), false, "Relay: no empty picture");
    }

    const sent = () => Promise.all([page, host.page].map((peer) => peer.evaluate(() => ({ ...window.playMessages }))));
    const sentBefore = await sent();
    const before = await readTongs(host.page, "remote");
    const dragStick = async (role, deltaY) => {
      const box = await page.locator(`#controller-pad .pad-stick[data-stick="${role}"]`).boundingBox();
      assert.ok(box, `${role} stick is rendered`);
      const centerX = box.x + box.width / 2;
      const centerY = box.y + box.height / 2;
      await page.mouse.move(centerX, centerY);
      await page.mouse.down();
      await page.mouse.move(centerX, centerY + deltaY, { steps: 3 });
    };
    const direction = action === "move-up" ? -1 : 1;
    await dragStick("move", direction * 45);
    const moved = (rows) => (rows.right - before.right) * direction >= MOVED_ROWS;
    let after = before;
    for (const deadline = Date.now() + WAIT_MILLISECONDS; Date.now() < deadline && !moved(after);) {
      await delay(20);
      after = await readTongs(host.page, "remote");
    }
    await page.mouse.up();
    assert.ok(moved(after),
      `${transport}: ${action} moves player 2's tong (row ${before.right} to ${after.right})`);
    assert.ok(Math.abs(after.left - before.left) < FIDGET_ROWS, `${transport}: player 1's tong stays (row ${before.left} to ${after.left})`);

    // Aim turns the tong about its middle, so its grips stand below it aiming up and above it aiming down. The aim stays
    // when its stick is let go, which is what leaves a thumb free for the jaws.
    const aimed = async (deltaY, isTurned, waitMilliseconds) => {
      // Halfway round, the grips swing out of the columns they are read in, so a tong out of sight is still turning.
      const hasTurned = async () => {
        const { right } = await glimpseTongs(host.page, "remote");
        return right !== null && isTurned(right);
      };
      await dragStick("aim", deltaY);
      const started = Date.now();
      const deadline = started + waitMilliseconds;
      while (!(await hasTurned()) && Date.now() < deadline) await delay(20);
      const elapsed = Date.now() - started;
      await page.mouse.up();
      await delay(AIM_TURN_MILLISECONDS);
      const row = (await readTongsOnceInView(host.page, "remote")).right;
      console.log(`${transport} aim drag ${deltaY}px, observed for ${elapsed}ms, release row ${row}`);
      return row;
    };
    // The tong may already aim down, which nothing would show, so this first turn is only given time. Should it come
    // late, the lowest row seen while aiming up still takes it in.
    let lowest = await aimed(45, () => false, AIM_TURN_MILLISECONDS);
    const up = await aimed(-45, (row) => {
      lowest = Math.min(lowest, row);
      return row - lowest >= AIMED_ROWS;
    }, WAIT_MILLISECONDS);
    const down = await aimed(45, (row) => up - row >= AIMED_ROWS, WAIT_MILLISECONDS);
    assert.ok(up - down >= AIMED_ROWS, `${transport}: aim turns player 2's tong (grips at row ${up} aiming up, ${down} aiming down)`);

    await host.page.evaluate((name) => window.dispatchEvent(new CustomEvent(name, {
      detail: { v: 1, t: "cue", seat: 1, cue: "haptic", pattern: "score" },
    })), ROOM_CUE_EVENT);
    await page.waitForFunction(() => window.vibrations.length > 0, null, { timeout: WAIT_MILLISECONDS });

    const [carrier, idle] = direct ? ["channel", "relay"] : ["relay", "channel"];
    (await sent()).forEach((counts, peer) => {
      const name = ["guest", "host"][peer];
      assert.ok(counts[carrier] > sentBefore[peer][carrier], `${transport}: the ${name}'s messages went by ${carrier}`);
      assert.equal(counts[idle], sentBefore[peer][idle], `${transport}: none of the ${name}'s went by ${idle}`);
    });

    if (direct) await checkPrivateEdit(host, page);
    await page.click("#controller-leave");
    await host.page.locator("#party-room-seats", { hasText: "Waiting for friends" }).waitFor({ timeout: WAIT_MILLISECONDS });
    await readTongs(host.page, "local");
    console.log(`party-room-check: OK ${transport} guest moved player 2 (${action}, row ${Math.round(before.right)} to ${Math.round(after.right)}) and felt a cue`);
  } finally {
    // Closing the page also lets go of a button a failed check left held.
    await context.close();
  }
}

async function checkPlay(browser, origin) {
  const errors = [];
  const host = await hostTong(browser, origin, errors);
  try {
    // Down first: the top of the table is behind the score's own tongs, where a tong cannot be read.
    await checkGuestPlays(browser, origin, host, { direct: true, action: "move-down" }, errors);
    await checkGuestPlays(browser, origin, host, { direct: false, action: "move-up" }, errors);
    assert.deepEqual(errors, [], "no page or console errors");
  } finally {
    await host.page.context().close();
  }
}

/** A phone's canvas holds its own controls too, which are no use to a guest and take half the picture's room. */
async function checkPhoneHost(browser, origin) {
  const errors = [];
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });
  await context.addInitScript(observeWebGpuSubmissions);
  const host = await context.newPage();
  watchErrors(host, "phone host", errors);
  await host.goto(`${origin}/games/bratdog/`);
  await waitForWebGpuFrames(host, 2, BOOT_TIMEOUT_MILLISECONDS);
  await host.locator("#party-room-open").click();
  await host.locator("#party-room-panel").waitFor({ timeout: WAIT_MILLISECONDS });
  const roomCode = (await host.locator("#party-room-code").textContent()).trim();
  const guest = await joinRoom(browser, origin, roomCode, { direct: true }, errors);
  try {
    await guest.page.locator("#game-view").waitFor({ timeout: WAIT_MILLISECONDS });
    for (const [width, height] of [[390, 844], [844, 390]]) {
      await host.setViewportSize({ width, height });
      await host.waitForFunction((upright) => {
        const canvas = document.getElementById("game-canvas");
        return Math.abs(canvas.width / canvas.height - 4 / 3) > 0.1 && (canvas.height > canvas.width) === upright;
      }, height > width, { timeout: WAIT_MILLISECONDS });
      await guest.page.waitForFunction(() => {
        const { videoWidth, videoHeight } = document.getElementById("game-view-video");
        return videoWidth >= 700 && videoWidth <= 800 && Math.abs(videoWidth / videoHeight - 4 / 3) < 0.02;
      }, null, { timeout: WAIT_MILLISECONDS });
    }
    await checkLiveSizes(guest.page, "phone-host");
    await guest.page.setViewportSize({ width: 390, height: 844 });
    await swipeCorner(guest.page, "#game-view-video");
    await guest.page.locator("#controller-sticks").tap();
    const pressed = () => heldDirections(guest.page);
    const [up, right] = await Promise.all(["move-up", "move-right"].map((action) => guest.page.locator(`#controller-pad [data-action="${action}"]`).boundingBox()));
    await guest.page.mouse.move(up.x + up.width / 2, up.y + up.height / 2);
    await guest.page.mouse.down();
    assert.deepEqual(await pressed(), ["move-up"], "a thumb on Up holds it");
    await guest.page.mouse.move(right.x + right.width / 2, right.y + right.height / 2, { steps: 5 });
    assert.deepEqual(await pressed(), ["move-right"], "sliding to Right holds that alone");
    await guest.page.mouse.up();
    assert.deepEqual(await pressed(), [], "lifting lets go");
    assert.deepEqual(errors, [], "no page or console errors with a phone hosting");
    console.log("party-room-check: OK a phone host's guest gets the picture alone, and a cross to slide on");
  } finally {
    await guest.context.close();
    await context.close();
  }
}

/** Everyone who joins is told apart, and whoever cannot be is kept waiting. */
async function checkIdentity(browser, origin) {
  const errors = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  await context.addInitScript(observeWebGpuSubmissions);
  await context.addInitScript(seedProfile, { code: "HO", color: "green", looks: LOOKS });
  const host = await context.newPage();
  watchErrors(host, "identity host", errors);
  const guests = [];
  const open = async (options) => {
    guests.push(await openGuest(browser, origin, roomCode, options, errors));
    return guests.at(-1).page;
  };
  const sees = (page, selector, text) => page.locator(selector, { hasText: text }).waitFor({ timeout: WAIT_MILLISECONDS });
  const shoot = async (page, name) => {
    if (process.env.PARTY_ROOM_SHOTS) await page.screenshot({ path: join(process.env.PARTY_ROOM_SHOTS, `identity-${name}.png`), fullPage: true });
  };
  let roomCode;
  try {
    await host.goto(`${origin}/games/bratdog/`);
    await waitForWebGpuFrames(host, 2, BOOT_TIMEOUT_MILLISECONDS);
    await host.click("#party-room-open");
    await host.locator("#party-room-panel").waitFor({ timeout: WAIT_MILLISECONDS });
    roomCode = (await host.locator("#party-room-code").textContent()).trim();
    await sees(host, "#party-room-seats", "HO — Host");

    // This one never answers. Its minute runs beside everything below.
    const idle = await open({ direct: false, player: { ...GUEST, code: "ho" } });
    await sees(idle, "#player-message", "already HO");
    await sees(host, "#party-room-status", "Two players have the letters HO");
    await sees(host, "#party-room-seats", "Picking new ones");
    await shoot(host, "host-told");
    await shoot(idle, "taken");

    const newcomer = await open({ direct: true, player: null });
    await sees(newcomer, "#player-message", "how your friends will see you");
    await sees(host, "#party-room-seats-heading", "(2 of 8)");
    for (const [width, textPixels] of [[390, 16], [160, 16], [320, 32]]) {
      await newcomer.setViewportSize({ width, height: 844 });
      await newcomer.evaluate((pixels) => { document.documentElement.style.fontSize = `${pixels}px`; }, textPixels);
      const faults = await newcomer.evaluate(layoutFaults);
      const { violations } = await new AxeBuilder({ page: newcomer }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
      for (const violation of violations) faults.push(`[${violation.id}] ${violation.help}`);
      assert.deepEqual(faults, [], `the question at ${width} px, text at ${textPixels} px`);
      await shoot(newcomer, `question-${width}-${textPixels}`);
    }
    const letters = await newcomer.locator("#player-code").inputValue();
    await newcomer.locator("#player-form button[type=submit]").click();
    await sees(newcomer, "#seat-label", letters);
    await sees(newcomer, "#seat-note", "Someone has your color, so you are");
    await sees(host, "#party-room-seats", letters);
    const saved = await newcomer.evaluate(() => Object.values(JSON.parse(localStorage.getItem("fortknight.user-settings")).weightsProfiles)[0].player);
    assert.deepEqual([saved.code, saved.color, typeof saved.looks.bratdog.base], [letters, "green", "string"], "what they chose is saved, and the color they were given is not");

    for (const direct of [true, false]) {
      const twin = await open({ direct, player: { ...GUEST, code: "HO" } });
      await sees(twin, "#player-message", "already HO");
      await twin.locator("#player-code").fill("ho");
      await twin.locator("#player-form button[type=submit]").click();
      await sees(twin, "#player-problem", "Pick others");
      const code = direct ? "D1" : "R1";
      await twin.locator("#player-code").fill(code);
      await twin.locator("#player-form button[type=submit]").click();
      await sees(twin, "#seat-label", code);
      await swipeCorner(twin, ".pad-swipe");
      await shoot(twin, direct ? "direct-swipe" : "relay-swipe");
      await sees(host, "#party-room-seats", code);
    }
    await shoot(host, "host-list");
    await idle.locator("#join-error", { hasText: "Your seat was let go" }).waitFor({ timeout: HOLD_MILLISECONDS + WAIT_MILLISECONDS });
    await sees(host, "#party-room-seats-heading", "(4 of 8)");
    assert.deepEqual(errors, [], "no page or console errors");
    console.log("party-room-check: OK guests say who they are, and nobody shares letters or a color");
  } finally {
    for (const guest of guests) await guest.context.close();
    await context.close();
  }
}

/** What a sighted thumb would hit or read wrong: controls off the page or over one another, words split. */
function layoutFaults() {
  const faults = [];
  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth) faults.push(`scrolls sideways by ${root.scrollWidth - root.clientWidth} px`);
  const controls = [...document.querySelectorAll("#controller-panel button:not(.pad-stick-assist), #controller-pad .pad-stick")]
    .filter((element) => element.offsetParent !== null)
    .map((element) => ({
      name: element.dataset?.stick ? `${element.dataset.stick} stick` : element.textContent.trim(),
      box: element.getBoundingClientRect(),
    }));
  controls.forEach(({ name, box }, index) => {
    if (box.left < 0 || box.right > root.clientWidth) faults.push(`'${name}' leaves the page`);
    for (const other of controls.slice(index + 1)) {
      const across = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
      const down = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
      if (across > 0.5 && down > 0.5) faults.push(`'${name}' overlaps '${other.name}'`);
    }
  });
  for (const cross of document.querySelectorAll("#controller-pad .pad-directions-dpad")) {
    const [up, down, left, right] = ["up", "down", "left", "right"].map((side) => cross.querySelector(`.pad-dir-${side}`).getBoundingClientRect());
    if (!(left.right <= up.left + 0.5 && up.right <= right.left + 0.5 && up.bottom <= left.top + 0.5 && left.bottom <= down.top + 0.5)) {
      faults.push("the directions are not a cross");
    }
  }
  for (const button of document.querySelectorAll("#controller-pad button")) {
    const texts = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      for (const word of texts.currentNode.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(texts.currentNode, word.index);
        range.setEnd(texts.currentNode, word.index + word[0].length);
        const lines = new Set([...range.getClientRects()].map((box) => Math.round(box.top)));
        if (lines.size > 1) faults.push(`'${word[0]}' is split across ${lines.size} lines`);
      }
    }
  }
  return faults;
}

async function swipeCorner(page, selector) {
  const surface = page.locator(selector);
  await surface.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await surface.boundingBox();
  const start = { x: x + width / 2, y: y + height / 2, id: 1 };
  const up = { ...start, y: start.y - 35 };
  const session = await page.context().newCDPSession(page);
  const touch = (type, touchPoints) => session.send("Input.dispatchTouchEvent", { type, touchPoints });
  const held = () => page.locator(".pad-swipe [data-pressed=true]").evaluateAll(buttons => buttons.map(button => button.dataset.action));
  try {
    await touch("touchStart", [start]);
    await touch("touchMove", [up]);
    await page.waitForSelector(".pad-swipe [data-action=move-up][data-pressed=true]", { state: "attached", timeout: WAIT_MILLISECONDS });
    assert.deepEqual(await held(), ["move-up"]);
    await touch("touchMove", [{ ...up, x: up.x - 35 }]);
    await page.waitForSelector(".pad-swipe [data-action=move-left][data-pressed=true]", { state: "attached", timeout: WAIT_MILLISECONDS });
    assert.deepEqual(await held(), ["move-left"]);
    if (selector === "#game-view-video" && process.env.PARTY_ROOM_SHOTS) {
      await page.screenshot({ path: join(process.env.PARTY_ROOM_SHOTS, "bratdog-video-turn.png") });
    }
    await touch("touchCancel", []);
    await page.waitForSelector(".pad-swipe [data-pressed=true]", { state: "detached", timeout: WAIT_MILLISECONDS });
    assert.deepEqual(await held(), []);
  } finally {
    await session.detach();
  }
}

function heldDirections(page) {
  return page.locator("#controller-pad .pad-directions [data-pressed='true']").evaluateAll((buttons) => buttons.map((button) => button.dataset.action));
}

/**
 * A finger, unlike a mouse, starts out held by whatever small part it lands on: an arrow, a name.
 * From there it must still slide to every direction of its group, and let go when it lifts.
 */
async function checkFingerSlides(page, layout) {
  const finger = await page.context().newCDPSession(page);
  const middle = async (part) => {
    const { x, y, width, height } = await part.boundingBox();
    return { x: x + width / 2, y: y + height / 2 };
  };
  const touch = (type, ...touchPoints) => finger.send("Input.dispatchTouchEvent", { type, touchPoints });
  // A finger's move reaches the page with its next frame, after the command that sent it.
  const holdsOnly = async (expected, message) => {
    let held = await heldDirections(page);
    for (const deadline = Date.now() + 1000; Date.now() < deadline && held.join() !== expected.join();) {
      await delay(10);
      held = await heldDirections(page);
    }
    assert.deepEqual(held, expected, message);
  };
  for (const group of await page.locator("#controller-pad .pad-directions").all()) {
    await group.scrollIntoViewIfNeeded();
    const buttons = await group.locator("button").all();
    for (const start of await group.locator(".pad-heading, .pad-symbol").all()) {
      await touch("touchStart", await middle(start));
      for (const button of buttons) {
        const action = await button.getAttribute("data-action");
        await touch("touchMove", await middle(button));
        await holdsOnly([action], `${layout}: a finger slides to ${action}`);
      }
      await touch("touchEnd");
      await holdsOnly([], `${layout}: a finger lifts and lets go`);
    }
  }
}

async function checkPad(browser, origin, { layout, game = layout, analogAim = false, actions }) {
  const session = createHostRoomSession({
    origin,
    game,
    maxSeats: 2,
    controller: { layout, analogAim, title: layout, actions: actions.map(([action, label]) => ({ action, label })) },
    PeerConnectionCtor: null,
    onGuestIdentity: (_peerId, { seq, code, color }) => session.sendToSeat(1, {
      v: ROOM_PROTOCOL_VERSION, t: "identity-reply", seq, revision: 1, result: "accepted", code, color,
    }),
  });
  const { roomCode } = await session.open();
  const errors = [];
  const { context, page } = await joinRoom(browser, origin, roomCode, { direct: false }, errors);
  try {
    // Unanswered, the page says so a few seconds later, and the pad moves under the mouse.
    await page.locator("#seat-label", { hasText: GUEST.code }).waitFor({ timeout: WAIT_MILLISECONDS });
    assert.equal(await page.locator("#controller-pad").getAttribute("data-layout"), layout, "the pad is this layout's");
    const checkSizesForCurrentMode = async (modeName) => {
      for (const [width, textPixels] of [...PAD_WIDTHS.map((each) => [each, 16]), [320, 32]]) {
        await page.setViewportSize({ width, height: 844 });
        await page.evaluate((pixels) => { document.documentElement.style.fontSize = `${pixels}px`; }, textPixels);
        const faults = await page.evaluate(layoutFaults);
        const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
        for (const violation of violations) {
          faults.push(`[${violation.id}] ${violation.help}: ${violation.nodes.map((node) => node.target.join(" ")).join("; ")}`);
        }
        if (process.env.PARTY_ROOM_SHOTS) {
          await page.screenshot({ path: join(process.env.PARTY_ROOM_SHOTS, `${game}-${modeName}-${width}-${textPixels}.png`), fullPage: true });
        }
        assert.deepEqual(faults, [], `${layout} (${modeName}) at ${width} px, text at ${textPixels} px`);
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    };
    if (layout === "move-aim-action" || game === "bratdog") {
      await checkSizesForCurrentMode(game === "bratdog" ? "swipes" : "sticks");
      await page.click("#controller-sticks");
      assert.equal(await page.locator("#controller-pad").getAttribute("data-style"), "dpads");
    }
    await checkSizesForCurrentMode("dpads");
    for (const [width, textPixels] of [...PAD_WIDTHS.map((each) => [each, 16]), [320, 32]]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate((pixels) => { document.documentElement.style.fontSize = `${pixels}px`; }, textPixels);
      for (const button of await page.locator("#controller-pad .pad-directions button").all()) {
        await button.scrollIntoViewIfNeeded();
        const { x, y, width: across, height: down } = await button.boundingBox();
        await page.mouse.move(x + across / 2, y + down / 2);
        await page.mouse.down();
        for (const [right, below] of [[0.08, 0.08], [0.92, 0.08], [0.92, 0.92], [0.08, 0.92]]) {
          await page.mouse.move(x + across * right, y + down * below);
          assert.deepEqual(await heldDirections(page), [await button.getAttribute("data-action")],
            `${layout} at ${width} px: a thumb anywhere on a button holds that button alone`);
        }
        await page.mouse.up();
      }
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    for (const heading of await page.locator("#controller-pad .pad-heading").all()) {
      await heading.scrollIntoViewIfNeeded();
      // The name itself lets a press through to the group behind it.
      await heading.hover({ force: true });
      await page.mouse.down();
      await page.mouse.move(0, 0, { steps: 4 });
      await page.mouse.up();
      await heading.hover({ position: { x: 1, y: 1 }, force: true });
      assert.deepEqual(await heldDirections(page), [], `${layout}: a press on a pad's name lets go wherever it ends`);
    }
    await checkFingerSlides(page, layout);
    // This session sends no media; the tallest picture any game draws stands in for it.
    await page.evaluate(async () => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 720, height: 768 });
      canvas.getContext("2d").fillRect(0, 0, 720, 768);
      const video = document.getElementById("game-view-video");
      video.srcObject = canvas.captureStream();
      document.getElementById("game-view").hidden = false;
      document.getElementById("game-view-note").hidden = true;
      document.getElementById("controller-panel").dataset.picture = "on";
      for (const id of ["controller-sound", "controller-picture"]) document.getElementById(id).hidden = false;
      if (video.videoWidth === 0) await new Promise((resolve) => video.addEventListener("resize", resolve, { once: true }));
    });
    await checkLiveSizes(page, layout);
    assert.deepEqual(errors, [], `${layout}: no page or console errors`);
    console.log(`party-room-check: OK ${layout} pad at ${PAD_WIDTHS.join(", ")} px`);
  } finally {
    await context.close();
    session.endRoom();
  }
}

if (process.env.PARTY_ROOM_SHOTS) mkdirSync(process.env.PARTY_ROOM_SHOTS, { recursive: true });
const { origin, stop } = await startWranglerDev();
// Wrangler runs in its own process group, so an interrupted gate has to take it down itself.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await stop();
    process.exit(1);
  });
}
let browser;
try {
  browser = await launchWebGpuChromium();
  // Software rendering on CI shares the CPU with the layout audits. Starting all
  // the rooms together can starve the first two frames and the next pointer move.
  const checks = [
    ["identity", () => checkIdentity(browser, origin)],
    ["play", () => checkPlay(browser, origin)],
    ["phone host", () => checkPhoneHost(browser, origin)],
    ["api", () => checkApi(origin)],
    ...CONTROLLERS.map((controller) => [controller.game ?? controller.layout, () => checkPad(browser, origin, controller)]),
  ];
  async function runChecks() {
    while (checks.length) {
      const [name, check] = checks.shift();
      try {
        await within(CHECK_MILLISECONDS, name, check());
      } catch (error) {
        console.error(`party-room-check: FAILED ${name}: ${error.stack ?? error}`);
        process.exitCode = 1;
      }
    }
  }
  await Promise.all([runChecks(), runChecks()]);
} finally {
  await browser?.close();
  await stop();
}
