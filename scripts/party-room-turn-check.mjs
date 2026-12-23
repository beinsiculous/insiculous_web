// Party Room relay check, against a deployed site: the live picture reaches a guest when no direct
// connection is possible. Both browsers may use only Cloudflare's TURN service, first over UDP and
// then over TLS on port 443, which is what a strict office firewall leaves open.
//
// Not part of `npm run verify`: it needs a site holding the TURN secrets, and it spends a few
// megabytes of their quota.
//
// Usage: npm run party-room:turn [-- https://beinsiculous.com]      (staging when left out)
import assert from "node:assert/strict";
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

async function openPage(browser, scheme, url) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  await context.addInitScript(allowOnlyRelay, scheme);
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

async function checkRoute(browser, origin, name, scheme) {
  const host = await openPage(browser, scheme, `${origin}/games/tong/`);
  await host.click("#party-room-open");
  await host.locator("#party-room-panel").waitFor({ timeout: WAIT_MILLISECONDS });
  const roomCode = (await host.locator("#party-room-code").textContent()).trim();

  const guest = await openPage(browser, scheme, `${origin}/join/?room=${roomCode}`);
  await guest.waitForFunction(() => window.peerConnections.length > 0, null, { timeout: WAIT_MILLISECONDS });
  assert.ok(await guest.evaluate(() => window.peerConnections[0].turnServerCount),
    `${origin} issued no TURN pass: are TURN_KEY_ID and TURN_KEY_API_TOKEN set there?`);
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
