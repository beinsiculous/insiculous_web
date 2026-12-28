// Party modes gate: each game's party mode with a full room, on the built site behind the real Worker.
//
//   lobby     everyone who is in shows as a badge before the match starts, in the color they chose
//   seats     each seat is steered in turn, or all at once, and its own badge moves the way it was told
//   winner    the match plays on until the phones are told how it ended
//   names     every phone is told its player's own letters, and the winner's
//
// The guests are the site's own guest sessions, run here over the relay, so eight players cost one
// browser page. A badge is found in the frame by its player's color. Every player has letters, a
// color and an outfit. Phones do not send theirs yet, so the check tells the game for them.
//
// Usage: npm run build, then `npm run party-modes [-- tong bratdog chicken-coop]`.
// PARTY_MODES_SHOTS=<dir> keeps pictures of the lobby, the match, its pause menu and the result.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createGuestRoomSession } from "../src/lib/party-room/guest-session.js";
import { REMOTE_ACTION } from "../src/lib/party-room/protocol.js";
import { parseLook, PLAYER_COLORS } from "../src/lib/shared/player-code.js";
import { watchFrames } from "./lib/frame-watch.mjs";
import { within } from "./lib/within.mjs";
import { launchWebGpuChromium, observeWebGpuSubmissions, waitForWebGpuFrames } from "./lib/webgpu-browser.mjs";
import { startWranglerDev } from "./lib/wrangler-dev.mjs";

const WAIT_MILLISECONDS = 20_000;
const BOOT_TIMEOUT_MILLISECONDS = 60_000;
/** A match under the software driver runs slower than life; past this it is taken to be stuck. */
const MATCH_MILLISECONDS = 420_000;
/** A steered badge travels at least this far, and one nobody steers less than half of it. */
const MOVED_PIXELS = 24;
/** Long enough for a hop pressed on a phone to show in the picture. */
const HOP_MILLISECONDS = 1500;
/** The fewest pixels of a player's color that make a badge rather than a spark. */
const BADGE_PIXELS = 40;
const RESULT = /wins?$|You win!|Shared win|Draw$|wins? /;
/** Where an 800x600 game shows who is in the lobby. */
const LOBBY = { left: 0, right: 800, top: 400, bottom: 600 };

const [UP, DOWN, LEFT, RIGHT] = [[0, -1], [0, 1], [-1, 0], [1, 0]];
const HOST_KEYS = new Map([[UP, "KeyW"], [DOWN, "KeyS"], [LEFT, "KeyA"], [RIGHT, "KeyD"]]);
const DIRECTION_BITS = new Map([
  [UP, REMOTE_ACTION.MOVE_UP], [DOWN, REMOTE_ACTION.MOVE_DOWN], [LEFT, REMOTE_ACTION.MOVE_LEFT], [RIGHT, REMOTE_ACTION.MOVE_RIGHT],
]);

/** Seat by seat: nobody has the color their seat starts with, so a badge in the right color is a chosen one. */
const PLAYERS = ["HO", "G2", "ABC", "WWW", "'5", "G6", "Z", "G8"].map((code, seat) => ({ code, color: PLAYER_COLORS[(seat + 3) % PLAYER_COLORS.length] }));

const MODES = {
  tong: {
    players: 4,
    looks: [
      { base: "ice", accessory: "bell" }, { base: "candy", accessory: "berry" },
      { base: "ice", accessory: "sweatbands" }, { base: "candy", accessory: "sweatbands" },
    ],
    titleRow: 2,
    /** The screen between the title and the lobby has a row for each: free-for-all, then teams. */
    formats: ["free-for-all", "teams"],
    /** The part of the frame that holds the court and the badges behind its tongs. */
    court: { left: 92, right: 708, top: 0, bottom: 600 },
    steers: [UP, DOWN, RIGHT, LEFT],
    /** Round the court, each a side behind the last, gripping and letting go. */
    play: async ({ guests, shots }) => {
      const circle = [LEFT, UP, RIGHT, DOWN];
      for (const [index, guest] of guests.entries()) {
        guest.steer(circle[(Math.floor(shots / 3) + index) % circle.length], shots % 3 === 0 ? 0 : REMOTE_ACTION.ACTION_1);
      }
    },
  },
  bratdog: {
    players: 8,
    looks: [
      { base: "smoked", body: "chili" }, { base: "grill", body: "corn", neck: "spikes" }, { base: "grill", body: "blanket", head: "pig" },
      { base: "smoked", neck: "bow" }, { base: "smoked", body: "blanket" }, { base: "grill", neck: "bow", head: "pig" },
      { base: "grill" }, { base: "smoked", body: "corn", neck: "bow", head: "pig" },
    ],
    titleRow: 2,
    court: { left: 16, right: 784, top: 44, bottom: 556 },
    // The even seats start on the left and the odd on the right, one above another.
    steers: [UP, DOWN, UP, DOWN, UP, DOWN, UP, DOWN],
    /** Dogs never stand still, so they turn one from each side at a time, the outermost first:
     *  whoever turns later crosses rows the others have already run out of. */
    turnOrder: [[6, 7], [2, 3], [0, 1], [4, 5]],
    /** Run in circles, each seat giving up later than the one before, so one is left. */
    play: async ({ guests, shots }) => {
      for (const [index, guest] of guests.entries()) {
        if (shots > 4 * index + 4) continue;
        const circle = index % 2 === 0 ? [LEFT, UP, RIGHT, DOWN] : [RIGHT, DOWN, LEFT, UP];
        guest.steer(circle[shots % circle.length]);
      }
    },
  },
  "chicken-coop": {
    players: 8,
    looks: [
      { base: "barred", head: "mohawk" }, { base: "speckle", head: "straw", body: "overalls" }, { base: "barred", head: "chef", body: "apron" },
      { base: "speckle", head: "bowler", body: "suit", neck: "tie" }, { base: "speckle", head: "shell" }, { base: "barred", neck: "chain" },
      { base: "speckle" }, { base: "barred", body: "vest", neck: "bandana" },
    ],
    titleRow: 2,
    court: { left: 0, right: 720, top: 72, bottom: 700 },
    lobby: { left: 0, right: 720, top: 590, bottom: 768 },
    // Along the start row, where nothing can hit them; player 7 starts at its right end.
    steers: [RIGHT, RIGHT, RIGHT, RIGHT, RIGHT, RIGHT, LEFT, RIGHT],
    /** One press is one hop, so each seat hops once and back, to leave the next one's cell free. */
    hops: true,
    /** Everyone hops for the baskets at a pace of their own, so the rounds have an order. */
    play: async ({ guests, shots }) => {
      for (const [index, guest] of guests.entries()) {
        const beat = (shots + index) % (4 + index);
        if (beat === 0) guest.steer(shots % 11 === 0 ? LEFT : UP);
        if (beat === 1) guest.steer(null);
      }
    },
  },
};

function countBadges() {
  /** The middle and size of every player's color inside `court`. */
  window.seatBadges = async (colors, court) => {
    const { data, bytesPerRow, blueFirst } = await window.nextGameFrame();
    const found = colors.map(() => ({ xs: [], ys: [] }));
    for (let y = court.top; y < court.bottom; y += 1) {
      for (let x = court.left; x < court.right; x += 1) {
        const offset = y * bytesPerRow + x * 4;
        const [red, green, blue] = blueFirst
          ? [data[offset + 2], data[offset + 1], data[offset]]
          : [data[offset], data[offset + 1], data[offset + 2]];
        const seat = colors.findIndex(([r, g, b]) => Math.abs(red - r) < 5 && Math.abs(green - g) < 5 && Math.abs(blue - b) < 5);
        if (seat >= 0) { found[seat].xs.push(x); found[seat].ys.push(y); }
      }
    }
    const middle = (values) => values.sort((one, other) => one - other)[values.length >> 1];
    return found.map(({ xs, ys }) => ({ pixels: xs.length, x: middle(xs) ?? null, y: middle(ys) ?? null }));
  };
}

async function openHost(browser, origin, slug, errors) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  await context.addInitScript(observeWebGpuSubmissions);
  await context.addInitScript(watchFrames);
  await context.addInitScript(countBadges);
  await context.addInitScript(() => localStorage.setItem("beinsiculous.games.settings",
    JSON.stringify({ version: 1, bloom_enabled: false, screen_shake: "off" })));
  // The host's profile has all a game asks for, so no creator opens. No picture may show its name:
  // nothing here reads text, so look at the pictures PARTY_MODES_SHOTS keeps.
  await context.addInitScript(([slugPlayed, { code, color }, look]) => localStorage.setItem("fortknight.user-settings", JSON.stringify({
    schemaVersion: 3, activeWeightsId: "Bramble",
    weightsProfiles: { Bramble: { id: "Bramble", questionnaire: { answers: {} }, player: { code, color: color.id, looks: { [slugPlayed]: look } } } },
  })), [slug, PLAYERS[0], parseLook(MODES[slug].looks[0])]);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto(`${origin}/games/${slug}/`);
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
  return { page, roomCode, tap };
}

/** One guest's phone: what it is told, and a thumb. */
async function joinGuest(origin, roomCode) {
  const guest = { labels: [], haptics: [] };
  const session = createGuestRoomSession({
    origin,
    roomCode,
    PeerConnectionCtor: null,
    onCue: (cue) => (cue.cue === "identity" ? guest.labels.push(cue.label) : guest.haptics.push(cue.pattern)),
  });
  await within(WAIT_MILLISECONDS, "joining the room", session.connect(roomCode));
  guest.steer = (direction, actionMask = 0) => session.setInputState({
    actionMask: actionMask | (direction ? DIRECTION_BITS.get(direction) : 0), moveX: 0, moveY: 0,
  });
  guest.leave = () => session.disconnect();
  return guest;
}

const playerColors = PLAYERS.map(({ color }) => [1, 3, 5].map((start) => parseInt(color.hex.slice(start, start + 2), 16)));

/** Tell the game who its guests are, through the module its page has already started. */
async function introduceGuests(page, looks) {
  const guests = looks.map((look, seat) => ({ seat, code: PLAYERS[seat].code, color: PLAYERS[seat].color.id, look: JSON.stringify(parseLook(look)) })).slice(1);
  await page.evaluate(async (everyone) => {
    const source = performance.getEntriesByType("resource").map(({ name }) => name).find((name) => name.endsWith("/game.js"));
    const game = await import(source);
    for (const { seat, code, color, look } of everyone) game.set_guest_identity(seat, code, color, look);
  }, guests);
}

async function checkMode(browser, origin, slug, formatRow = null) {
  const mode = MODES[slug];
  const shotName = formatRow === null ? slug : `${slug}-${mode.formats[formatRow]}`;
  const errors = [];
  const host = await openHost(browser, origin, slug, errors);
  const guests = [];
  const shoot = async (name) => {
    if (!process.env.PARTY_MODES_SHOTS) return;
    const picture = await within(WAIT_MILLISECONDS, `${slug}'s next picture`, host.page.evaluate(() => window.nextGameFramePicture()));
    writeFileSync(join(process.env.PARTY_MODES_SHOTS, `${shotName}-${name}.png`), Buffer.from(picture.split(",")[1], "base64"));
  };
  const badges = (court) => within(WAIT_MILLISECONDS, `${slug}'s next frame`, host.page.evaluate(
    ([colors, area]) => window.seatBadges(colors, area), [playerColors.slice(0, mode.players), court]));
  const steer = (seat, direction) => {
    if (seat > 0) return guests[seat - 1].steer(direction);
    return direction ? host.page.keyboard.down(HOST_KEYS.get(direction)) : Promise.all([...HOST_KEYS.values()].map((key) => host.page.keyboard.up(key)));
  };
  try {
    for (let card = 0; card < 4; card += 1) { await host.tap("Escape"); await delay(250); }
    for (let row = 0; row < mode.titleRow; row += 1) await host.tap("ArrowDown");
    await host.tap("Enter");
    if (formatRow !== null) {
      for (let row = 0; row < formatRow; row += 1) await host.tap("ArrowDown");
      await shoot("format");
      await host.tap("Enter");
    }
    // One by one, so seat and guest go in step.
    for (let seat = 1; seat < mode.players; seat += 1) guests.push(await joinGuest(origin, host.roomCode));
    await host.page.locator("#party-room-seats-heading", { hasText: `(${mode.players} of ${mode.players})` }).waitFor({ timeout: WAIT_MILLISECONDS });
    await introduceGuests(host.page, mode.looks);
    await delay(500);
    const inLobby = await badges(mode.lobby ?? LOBBY);
    await shoot("lobby");
    inLobby.forEach(({ pixels }, seat) => assert.ok(pixels >= BADGE_PIXELS, `${slug}: the lobby shows player ${seat + 1} (${pixels} px)`));

    await host.tap("Enter");
    await delay(300);
    await shoot("opening");
    await (mode.turnOrder ? checkTurning : checkSteering)(mode, slug, badges, steer);
    await shoot("match");
    await host.tap("Escape");
    await shoot("pause");
    await host.tap("Escape");
    console.log(`party-modes-check: OK ${shotName}: ${mode.players} seats each move their own player`);

    const started = Date.now();
    const told = () => guests.map((guest) => guest.labels.at(-1) ?? "");
    for (let shots = 0; !told().every((label) => RESULT.test(label)); shots += 1) {
      assert.ok(Date.now() - started < MATCH_MILLISECONDS, `${slug}: the match ends (phones say ${told().join(" | ")})`);
      if (shots % 40 === 20) await shoot(`play-${Math.floor(shots / 40)}`);
      await mode.play?.({ guests, shots });
      await delay(250);
    }
    await delay(1500);
    await shoot("result");
    for (const [index, { labels }] of guests.entries()) {
      const { code } = PLAYERS[index + 1];
      assert.ok(labels.every((label) => label.startsWith(`${code} — `)), `${slug}: ${code}'s phone calls them that (${labels.join(" | ")})`);
    }
    const haptics = guests.map((guest) => [...new Set(guest.haptics)].join("+") || "none");
    console.log(`party-modes-check: OK ${shotName}: ended after ${Math.round((Date.now() - started) / 1000)} s: ${told().join(" | ")} (buzzes: ${haptics.join(", ")})`);
    assert.deepEqual(errors, [], `${slug}: no page or console errors`);
  } catch (error) {
    await shoot("failed").catch(() => {});
    throw error;
  } finally {
    for (const guest of guests) guest.leave();
    await host.page.context().close();
  }
}

async function checkSteering(mode, slug, badges, steer) {
  const travelled = (before, after, seat) => {
    const [x, y] = mode.steers[seat];
    assert.ok(before[seat].pixels >= BADGE_PIXELS && after[seat].pixels >= BADGE_PIXELS, `${slug}: player ${seat + 1}'s badge is on the court`);
    return (after[seat].x - before[seat].x) * x + (after[seat].y - before[seat].y) * y;
  };
  for (let seat = 0; seat < mode.players; seat += 1) {
    const before = await badges(mode.court);
    let after = before;
    const deadline = Date.now() + WAIT_MILLISECONDS;
    while (Date.now() < deadline && travelled(before, after, seat) < MOVED_PIXELS) {
      await steer(seat, mode.steers[seat]);
      // A hop pressed before the race is on is lost, so it is pressed again, but not so soon that
      // one still on its way counts twice.
      for (const retry = Date.now() + HOP_MILLISECONDS; travelled(before, after, seat) < MOVED_PIXELS && Date.now() < (mode.hops ? retry : deadline);) {
        after = await badges(mode.court);
      }
      await steer(seat, null);
    }
    assert.ok(travelled(before, after, seat) >= MOVED_PIXELS, `${slug}: player ${seat + 1} moves when steered (${JSON.stringify([before[seat], after[seat]])})`);
    for (let other = 0; other < mode.players; other += 1) {
      if (other !== seat) assert.ok(Math.abs(travelled(before, after, other)) < MOVED_PIXELS / 2, `${slug}: player ${other + 1} stays while ${seat + 1} moves`);
    }
    if (mode.hops) {
      await delay(200);
      await steer(seat, mode.steers[seat] === LEFT ? RIGHT : LEFT);
      await delay(HOP_MILLISECONDS / 3);
      await steer(seat, null);
      await delay(200);
    }
  }
}

/** Turn players who all run sideways, a few at a time: they turn as told, and nobody else does yet. */
async function checkTurning(mode, slug, badges, steer) {
  const start = await badges(mode.court);
  // A badge that is not there has no place, and arithmetic would read that as the frame's edge.
  const isSeen = ({ pixels }) => pixels >= BADGE_PIXELS;
  start.forEach((badge, seat) => assert.ok(isSeen(badge), `${slug}: player ${seat + 1} is on the board (${badge.pixels} px)`));
  const until = async (what, isDone) => {
    for (const deadline = Date.now() + WAIT_MILLISECONDS; ;) {
      const now = await badges(mode.court);
      if (isDone(now)) return now;
      assert.ok(Date.now() < deadline, `${slug}: ${what} (${JSON.stringify(now)}, from ${JSON.stringify(start)})`);
    }
  };
  await until("everyone is off", (now) => now.every((badge, seat) => isSeen(badge) && Math.abs(badge.x - start[seat].x) >= MOVED_PIXELS));
  const waiting = new Set(start.keys());
  for (const seats of mode.turnOrder) {
    for (const seat of seats) { waiting.delete(seat); await steer(seat, mode.steers[seat]); }
    // Kept once seen: a dog that reaches the counter goes out and takes its badge along.
    const turned = new Set();
    await until(`players ${seats.map((seat) => seat + 1).join(" and ")} turn as told`, (now) => {
      for (const seat of waiting) {
        assert.ok(isSeen(now[seat]) && Math.abs(now[seat].y - start[seat].y) < MOVED_PIXELS / 2,
          `${slug}: player ${seat + 1} runs straight on until steered (${JSON.stringify([start[seat], now[seat]])})`);
      }
      for (const seat of seats) if (isSeen(now[seat]) && (now[seat].y - start[seat].y) * mode.steers[seat][1] >= MOVED_PIXELS) turned.add(seat);
      return turned.size === seats.length;
    });
  }
  for (let seat = 0; seat < mode.players; seat += 1) await steer(seat, null);
}

if (process.env.PARTY_MODES_SHOTS) mkdirSync(process.env.PARTY_MODES_SHOTS, { recursive: true });
const chosen = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(MODES);
const unknown = chosen.filter((slug) => !(slug in MODES));
assert.deepEqual(unknown, [], `no party mode for ${unknown.join(", ")}; there are ${Object.keys(MODES).join(", ")}`);
const server = await startWranglerDev();
// Wrangler runs in its own process group, so an interrupted gate has to take it down itself.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await server.stop();
    process.exit(1);
  });
}
let browser = null;
try {
  browser = await launchWebGpuChromium();
  for (const slug of chosen) {
    const formats = MODES[slug].formats;
    for (const row of formats ? formats.keys() : [null]) await checkMode(browser, server.origin, slug, row);
  }
} finally {
  await browser?.close();
  await server.stop();
}
process.exit(0);
