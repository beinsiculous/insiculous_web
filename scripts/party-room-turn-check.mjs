// Party Room relay check, against a deployed site: the live picture reaches a guest when no direct
// connection is possible. Both browsers may use only Cloudflare's TURN service, first over UDP and
// then over TLS on port 443, which is what a strict office firewall leaves open.
//
// Not part of `npm run verify`: it needs a site holding the TURN secrets, and it spends a few
// megabytes of their quota.
//
// Usage: npm run party-room:turn [-- https://beinsiculous.com]      (staging when left out)
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { request as requestHttp } from "node:http";
import { request as requestHttps } from "node:https";
import { TURN_OUTCOME_HEADER } from "../worker/party-room-core.js";
import { seedProfile } from "./lib/seed-profile.mjs";
import { launchWebGpuChromium } from "./lib/webgpu-browser.mjs";

const WAIT_MILLISECONDS = 30_000;
const FRAMES = 30;
const ROUTES = [["UDP", "turn:"], ["TLS on 443", "turns:"]];

/** Installed before a page loads: connections go through TURN servers of one scheme or not at all. */
function allowOnlyRelay(scheme) {
  window.peerConnections = [];
  window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(configuration) {
      const iceServers = configuration.iceServers
        .map((server) => ({ ...server, urls: [server.urls].flat().filter((url) => url.startsWith(scheme)) }))
        .filter((server) => server.urls.length > 0);
      super({ ...configuration, iceServers, iceTransportPolicy: "relay" });
      this.turnServerCount = iceServers.length;
      window.peerConnections.push(this);
    }
  };
}

/** Joins the room as a bare guest for the Worker's reason, which a browser cannot read. */
function readPassOutcome(origin, roomCode) {
  const url = new URL(`/api/room/${roomCode}/ws?role=guest`, origin);
  const request = url.protocol === "https:" ? requestHttps : requestHttp;
  return new Promise((resolve, reject) => {
    const joining = request(url, { timeout: WAIT_MILLISECONDS, headers: {
      connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13",
      "sec-websocket-key": randomBytes(16).toString("base64"),
    } });
    joining.on("upgrade", (response, socket) => { socket.destroy(); resolve(response.headers[TURN_OUTCOME_HEADER] ?? "not stated"); });
    joining.on("response", (response) => { response.resume(); resolve(`the room answered ${response.statusCode}`); });
    joining.on("timeout", () => joining.destroy(new Error("the room did not answer")));
    joining.on("error", reject);
    joining.end();
  });
}

async function openPage(browser, scheme, url, code) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  await context.addInitScript(allowOnlyRelay, scheme);
  // Two browsers with letters each, so nobody is asked for any.
  await context.addInitScript(seedProfile, { code, color: "sky", looks: { tong: { base: "candy", accessory: null } } });
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

async function checkRoute(browser, origin, name, scheme) {
  const host = await openPage(browser, scheme, `${origin}/games/tong/`, "HO");
  await host.click("#party-room-open");
  await host.locator("#party-room-panel").waitFor({ timeout: WAIT_MILLISECONDS });
  const roomCode = (await host.locator("#party-room-code").textContent()).trim();

  const guest = await openPage(browser, scheme, `${origin}/join/?room=${roomCode}`, "GG");
  await guest.waitForFunction(() => window.peerConnections.length > 0, null, { timeout: WAIT_MILLISECONDS });
  if (!await guest.evaluate(() => window.peerConnections[0].turnServerCount)) {
    // The guest gives its seat back first: Tong's room has one.
    await guest.context().close();
    await host.waitForFunction(() => document.querySelectorAll("#party-room-seats .party-seat-transport").length === 0, null, { timeout: WAIT_MILLISECONDS });
    const outcome = await readPassOutcome(origin, roomCode);
    assert.fail(`${origin} issued no TURN pass: ${outcome === "issued" ? "a second try got one, so the failure was passing" : outcome}`);
  }
  await guest.waitForFunction((frames) => document.getElementById("game-view-video").getVideoPlaybackQuality().totalVideoFrames >= frames,
    FRAMES, { timeout: WAIT_MILLISECONDS }).catch(() => assert.fail(`no live picture over ${name}`));

  const candidateType = await guest.evaluate(async () => {
    const stats = await window.peerConnections[0].getStats();
    const transport = [...stats.values()].find((entry) => entry.type === "transport");
    return stats.get(stats.get(transport.selectedCandidatePairId).localCandidateId).candidateType;
  });
  assert.equal(candidateType, "relay");
  console.log(`party-room-turn-check: OK live picture over ${name}`);
  await host.context().close();
  await guest.context().close();
}

const origin = new URL(process.argv[2] ?? "https://dev.beinsiculous.com").origin;
const browser = await launchWebGpuChromium();
try {
  for (const [name, scheme] of ROUTES) await checkRoute(browser, origin, name, scheme);
} finally {
  await browser.close();
}
