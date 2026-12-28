// Unit tests for the ephemeral RAM-only PartyRoom Durable Object and Worker router.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_PEER_CONNECTIONS_PER_ROOM,
  REMOTE_ACTION,
  createHostControlEnvelope,
  createHostInitEnvelope,
  createInputEnvelope,
  createRelayEnvelope,
  createSignalEnvelope,
  utf8ByteLength,
} from '../src/lib/party-room/protocol.js';
import { PartyRoomCore, handleWorkerFetch } from '../worker/party-room-core.js';

const ROOT = resolve(import.meta.dirname, '..');

class FakeServerSocket {
  constructor() {
    this.attachment = null;
    this.sent = [];
    this.readyState = 1;
    this.closed = false;
    this.closeCode = null;
    this.closeReason = null;
    this.onCloseHook = null;
  }

  serializeAttachment(value) {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment() {
    return this.attachment === null ? null : structuredClone(this.attachment);
  }

  send(rawText) {
    if (this.closed) throw new Error('Socket is closed');
    this.sent.push(JSON.parse(rawText));
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.closeCode = code;
    this.closeReason = reason;
    this.onCloseHook?.();
  }
}

function createFakeRoomHarness() {
  const activeSockets = new Set();
  const socketTags = new Map();
  let storageTouched = false;

  const poisonedStorage = new Proxy({}, {
    get(_target, property) {
      storageTouched = true;
      throw new Error(`Zero-storage invariant violated: accessed ctx.storage.${String(property)}`);
    },
  });

  const context = {
    storage: poisonedStorage,
    acceptWebSocket(socket, tags = []) {
      activeSockets.add(socket);
      socketTags.set(socket, new Set(tags));
      socket.onCloseHook = () => {
        activeSockets.delete(socket);
        socketTags.delete(socket);
      };
    },
    getWebSockets(tag) {
      const list = [];
      for (const socket of activeSockets) {
        if (!tag || socketTags.get(socket)?.has(tag)) {
          list.push(socket);
        }
      }
      return list;
    },
  };

  let sequence = 1;
  const core = new PartyRoomCore(context, {
    createWebSocketPair() {
      const serverSocket = new FakeServerSocket();
      return { 0: { serverSocket }, 1: serverSocket };
    },
    createUpgradeResponse(clientSocket) {
      return { status: 101, webSocket: clientSocket };
    },
    getRandomBytes(buffer) {
      for (let index = 0; index < buffer.length; index += 1) {
        buffer[index] = (sequence + index) & 255;
      }
      sequence += 1;
    },
  });

  function sendAs(socket, envelope) {
    core.handleMessage(socket, typeof envelope === 'string' ? envelope : JSON.stringify(envelope));
  }

  async function connect(role, code = 'ABCDE') {
    const response = await core.handleFetch(
      new Request(`https://party-room.internal/ws?role=${role}&code=${code}`, {
        headers: { upgrade: 'websocket' },
      })
    );
    return {
      response,
      socket: response.webSocket?.serverSocket ?? null,
    };
  }

  return {
    core,
    context,
    activeSockets,
    wasStorageTouched: () => storageTouched,
    sendAs,
    connect,
  };
}

function createFakeEnv(options = {}) {
  const rooms = new Map();

  function getOrCreateRoom(name) {
    if (!rooms.has(name)) {
      rooms.set(name, createFakeRoomHarness());
    }
    return rooms.get(name);
  }

  return {
    rooms,
    env: {
      ASSETS: {
        async fetch(request) {
          return new Response(`asset:${new URL(request.url).pathname}`, { status: 200 });
        },
      },
      PARTY_ROOM: {
        idFromName(name) {
          return name;
        },
        get(id) {
          const harness = getOrCreateRoom(id);
          return {
            fetch(request) {
              return harness.core.handleFetch(request);
            },
          };
        },
      },
    },
    getOrCreateRoom,
    ...options,
  };
}

test('worker source never touches durable storage or logs user traffic', () => {
  for (const relativePath of ['worker/index.js', 'worker/party-room-core.js', 'worker/turn-passes.js']) {
    const source = readFileSync(join(ROOT, relativePath), 'utf8');
    // Strip comment lines before checking identifiers so policy comments do not trip the check.
    const codeOnly = source.replace(/\/\/.*$/gm, '');
    assert.equal(/\bstorage\b/.test(codeOnly), false, `${relativePath} must never reference storage`);
    assert.equal(/\bconsole\.(log|info|debug|warn|error)\b/.test(codeOnly), false, `${relativePath} must not log payloads or IPs`);
  }
});

test('worker routes static paths to ASSETS, creates unique room codes, and enforces origin/method guards', async () => {
  const { env, getOrCreateRoom } = createFakeEnv();

  const staticResponse = await handleWorkerFetch(new Request('https://beinsiculous.com/games/tong/'), env);
  assert.equal(staticResponse.status, 200);
  assert.equal(await staticResponse.text(), 'asset:/games/tong/');

  const wrongMethod = await handleWorkerFetch(new Request('https://beinsiculous.com/api/room', { method: 'GET' }), env);
  assert.equal(wrongMethod.status, 405);

  const crossOrigin = await handleWorkerFetch(new Request('https://beinsiculous.com/api/room', {
    method: 'POST',
    headers: { origin: 'https://evil.example' },
  }), env);
  assert.equal(crossOrigin.status, 403);

  // Pre-occupy the first deterministic room code to verify collision retry.
  const firstCodeBytes = [0, 0, 0, 0, 0];
  const secondCodeBytes = [1, 1, 1, 1, 1];
  let attempt = 0;
  const occupied = getOrCreateRoom('AAAAA');
  await occupied.connect('host', 'AAAAA');

  const createResponse = await handleWorkerFetch(new Request('https://beinsiculous.com/api/room', {
    method: 'POST',
    headers: { origin: 'https://beinsiculous.com' },
  }), env, {
    getRandomBytes(buffer) {
      buffer.set(attempt === 0 ? firstCodeBytes : secondCodeBytes);
      attempt += 1;
    },
  });

  assert.equal(createResponse.status, 201);
  assert.equal(createResponse.headers.get('cache-control'), 'no-store');
  const created = await createResponse.json();
  assert.equal(created.roomCode, 'BBBBB');
});

test('room lifecycle assigns seats, reclaims disconnected seats, supports lock/kick, and tears down when host leaves', async () => {
  const harness = createFakeRoomHarness();

  // Uninitialized room reports 404 on status and guest join.
  const preStatus = await harness.core.handleFetch(new Request('https://party-room.internal/status'));
  assert.equal(preStatus.status, 404);

  const { response: hostResp, socket: hostSocket } = await harness.connect('host', 'K9M4P');
  assert.equal(hostResp.status, 101);

  // Second host cannot hijack the active room.
  const secondHost = await harness.connect('host', 'K9M4P');
  assert.equal(secondHost.response.status, 409);

  // Guest cannot join before host sends host-init.
  const earlyGuest = await harness.connect('guest', 'K9M4P');
  assert.equal(earlyGuest.response.status, 404);

  harness.sendAs(hostSocket, createHostInitEnvelope({
    maxSeats: 3,
    hostPlaysLocally: true,
    game: 'tong',
    controller: { layout: 'vertical-paddle', title: 'Tong', actions: [{ action: 'action-1', label: 'Serve' }] },
  }));

  const initialHostState = hostSocket.sent.at(-1);
  assert.equal(initialHostState.t, 'room-state');
  assert.equal(initialHostState.roomCode, 'K9M4P');
  assert.equal(initialHostState.maxSeats, 3);
  assert.deepEqual(initialHostState.seats, []);

  // Duplicate host-init is rejected.
  harness.sendAs(hostSocket, createHostInitEnvelope({ maxSeats: 8 }));
  assert.equal(hostSocket.sent.at(-1).t, 'error');
  assert.equal(hostSocket.sent.at(-1).code, 'already-initialized');

  const openStatus = await harness.core.handleFetch(new Request('https://party-room.internal/status'));
  assert.equal(openStatus.status, 200);
  const openStatusBody = await openStatus.json();
  assert.equal(openStatusBody.availableSeats, 2);

  // Two guests join seats 1 and 2; third guest is rejected as room-full (409).
  const guestOne = await harness.connect('guest', 'K9M4P');
  const guestTwo = await harness.connect('guest', 'K9M4P');
  const guestThree = await harness.connect('guest', 'K9M4P');
  assert.equal(guestOne.response.status, 101);
  assert.equal(guestTwo.response.status, 101);
  assert.equal(guestThree.response.status, 409);
  assert.equal(guestOne.socket.sent.at(-1).seat, 1);
  assert.equal(guestTwo.socket.sent.at(-1).seat, 2);

  const fullStatus = await harness.core.handleFetch(new Request('https://party-room.internal/status'));
  assert.equal(fullStatus.status, 409);

  // Guest cannot issue host-control commands.
  harness.sendAs(guestOne.socket, createHostControlEnvelope('lock'));
  assert.equal(guestOne.socket.sent.at(-1).t, 'error');
  assert.equal(guestOne.socket.sent.at(-1).code, 'forbidden');

  // Host kicks seat 1 -> kicked guest gets room-closed('kicked') and seat 1 becomes free.
  harness.sendAs(hostSocket, createHostControlEnvelope('kick', 1));
  assert.equal(guestOne.socket.sent.at(-1).t, 'room-closed');
  assert.equal(guestOne.socket.sent.at(-1).reason, 'kicked');
  assert.equal(guestOne.socket.closed, true);
  assert.equal(guestOne.socket.closeCode, 4003);
  assert.deepEqual(hostSocket.sent.at(-1).seats.map((entry) => entry.seat), [2]);

  // Host locks the room -> status returns 423 and new guest is rejected with 423.
  harness.sendAs(hostSocket, createHostControlEnvelope('lock'));
  assert.equal(hostSocket.sent.at(-1).locked, true);
  assert.equal((await harness.core.handleFetch(new Request('https://party-room.internal/status'))).status, 423);
  assert.equal((await harness.connect('guest', 'K9M4P')).response.status, 423);

  // Unlocking lets a new guest reclaim seat 1.
  harness.sendAs(hostSocket, createHostControlEnvelope('unlock'));
  const replacementGuest = await harness.connect('guest', 'K9M4P');
  assert.equal(replacementGuest.response.status, 101);
  assert.equal(replacementGuest.socket.sent.at(-1).seat, 1);

  // Unexpected host disconnect closes all remaining guests with reason 'host-left'.
  harness.core.handleClose(hostSocket);
  hostSocket.close(1006, 'dropped');
  assert.equal(guestTwo.socket.sent.at(-1).t, 'room-closed');
  assert.equal(guestTwo.socket.sent.at(-1).reason, 'host-left');
  assert.equal(guestTwo.socket.closed, true);
  assert.equal(replacementGuest.socket.closed, true);
  assert.equal(harness.activeSockets.size, 0);
  assert.equal(harness.wasStorageTouched(), false);
});

test('hostPlaysLocally=false opens seat 0 for phone controllers and host end tears down cleanly', async () => {
  const harness = createFakeRoomHarness();
  const { socket: hostSocket } = await harness.connect('host', 'TVRM2');
  harness.sendAs(hostSocket, createHostInitEnvelope({
    maxSeats: 2,
    hostPlaysLocally: false,
    game: 'tong',
  }));

  const firstGuest = await harness.connect('guest', 'TVRM2');
  const secondGuest = await harness.connect('guest', 'TVRM2');
  assert.equal(firstGuest.socket.sent.at(-1).seat, 0);
  assert.equal(secondGuest.socket.sent.at(-1).seat, 1);

  harness.sendAs(hostSocket, createHostControlEnvelope('end'));
  assert.equal(firstGuest.socket.sent.at(-1).reason, 'host-ended');
  assert.equal(secondGuest.socket.sent.at(-1).reason, 'host-ended');
  assert.equal(hostSocket.closed, true);
  assert.equal(harness.activeSockets.size, 0);
});

test('relay and signal routing enforce star topology and authoritative seat stamping', async () => {
  const harness = createFakeRoomHarness();
  const { socket: hostSocket } = await harness.connect('host', 'STAR4');
  harness.sendAs(hostSocket, createHostInitEnvelope({ maxSeats: 4, hostPlaysLocally: true }));

  const guestOne = await harness.connect('guest', 'STAR4');
  const guestTwo = await harness.connect('guest', 'STAR4');
  const guestOnePeerId = guestOne.socket.sent.at(-1).peerId;
  const guestTwoPeerId = guestTwo.socket.sent.at(-1).peerId;

  // Guest 1 attempts to spoof seat 2 in a relayed input packet; DO stamps seat 1.
  harness.sendAs(guestOne.socket, createRelayEnvelope({
    targetPeerId: guestTwoPeerId,
    payload: createInputEnvelope({
      seat: 2,
      actionMask: REMOTE_ACTION.ACTION_1,
      moveY: 1,
      sequence: 1,
    }),
  }));

  const relayedToHost = hostSocket.sent.at(-1);
  assert.equal(relayedToHost.t, 'relay');
  assert.equal(relayedToHost.fromPeerId, guestOnePeerId);
  assert.equal(relayedToHost.fromSeat, 1);
  assert.equal(relayedToHost.payload.seat, 1);

  // Guest cannot relay a cue to the host.
  harness.sendAs(guestOne.socket, createRelayEnvelope({
    targetPeerId: 'host',
    payload: { v: 1, t: 'cue', seat: 1, cue: 'haptic', pattern: 'hit' },
  }));
  assert.equal(guestOne.socket.sent.at(-1).t, 'error');
  assert.equal(guestOne.socket.sent.at(-1).code, 'forbidden');

  // Host cannot relay a cue addressed to seat 2 onto seat 1's socket.
  harness.sendAs(hostSocket, createRelayEnvelope({
    targetPeerId: guestOnePeerId,
    payload: { v: 1, t: 'cue', seat: 2, cue: 'haptic', pattern: 'score' },
  }));
  assert.equal(hostSocket.sent.at(-1).t, 'error');
  assert.equal(hostSocket.sent.at(-1).code, 'seat-mismatch');

  // Host relays a properly addressed cue to seat 2.
  harness.sendAs(hostSocket, createRelayEnvelope({
    targetPeerId: guestTwoPeerId,
    payload: { v: 1, t: 'cue', seat: 2, cue: 'haptic', pattern: 'score' },
  }));
  assert.equal(guestTwo.socket.sent.at(-1).t, 'relay');
  assert.equal(guestTwo.socket.sent.at(-1).payload.pattern, 'score');

  // Signals travel host <-> guest only.
  harness.sendAs(hostSocket, createSignalEnvelope({
    targetPeerId: guestOnePeerId,
    signalType: 'offer',
    payload: { type: 'offer', sdp: 'v=0' },
  }));
  assert.equal(guestOne.socket.sent.at(-1).t, 'signal');
  assert.equal(guestOne.socket.sent.at(-1).fromPeerId, 'host');
});

test('connection cap and attachment byte budget protect room RAM', async () => {
  const harness = createFakeRoomHarness();
  const { socket: hostSocket } = await harness.connect('host', 'CAP99');
  harness.sendAs(hostSocket, createHostInitEnvelope({
    maxSeats: 8,
    hostPlaysLocally: false,
    game: 'long-game-slug',
    controller: {
      layout: 'dpad-action',
      title: 'T'.repeat(200),
      actions: Array.from({ length: 10 }, (_, index) => ({
        action: `action-${index}`,
        label: 'L'.repeat(100),
      })),
    },
  }));
  assert.ok(utf8ByteLength(JSON.stringify(hostSocket.deserializeAttachment())) <= MAX_ATTACHMENT_BYTES);

  // Fill activeSockets up to MAX_PEER_CONNECTIONS_PER_ROOM to verify 503 guard.
  while (harness.activeSockets.size < MAX_PEER_CONNECTIONS_PER_ROOM) {
    const filler = new FakeServerSocket();
    filler.serializeAttachment({ role: 'guest', peerId: `filler_${harness.activeSockets.size}`, seat: 7 });
    harness.context.acceptWebSocket(filler, ['filler']);
  }
  const overCap = await harness.connect('guest', 'CAP99');
  assert.equal(overCap.response.status, 503);
});

test('lingering CLOSING guest sockets do not block immediate seat reuse or connection cap', async () => {
  const harness = createFakeRoomHarness();
  const { socket: hostSocket } = await harness.connect('host', 'REUSE');
  harness.sendAs(hostSocket, createHostInitEnvelope({ maxSeats: 2, hostPlaysLocally: true }));

  const firstGuest = await harness.connect('guest', 'REUSE');
  assert.equal(firstGuest.response.status, 101);
  assert.equal(firstGuest.socket.sent.at(-1).seat, 1);

  // Simulate Cloudflare's Hibernation API keeping a closing socket listed at readyState=2 until close ACK.
  firstGuest.socket.onCloseHook = () => {
    firstGuest.socket.readyState = 2;
  };
  harness.sendAs(hostSocket, createHostControlEnvelope('kick', 1));
  assert.equal(harness.activeSockets.has(firstGuest.socket), true);
  assert.equal(firstGuest.socket.readyState, 2);

  const statusAfterKick = await harness.core.handleFetch(new Request('https://party-room.internal/status'));
  assert.equal(statusAfterKick.status, 200);

  const replacement = await harness.connect('guest', 'REUSE');
  assert.equal(replacement.response.status, 101);
  assert.equal(replacement.socket.sent.at(-1).seat, 1);

  // A kick meant for whoever left does not reach whoever has the seat now.
  harness.sendAs(hostSocket, createHostControlEnvelope('kick', 1, 'gone'));
  assert.equal(replacement.socket.closed, false);
  harness.sendAs(hostSocket, createHostControlEnvelope('kick', 1, replacement.socket.sent.at(-1).peerId));
  assert.equal(replacement.socket.closed, true);
});

test('malformed percent-encoding in the room-code path returns 400 instead of throwing URIError', async () => {
  const { env } = createFakeEnv();
  const badPathResponse = await handleWorkerFetch(new Request('https://beinsiculous.com/api/room/%E0%A4%A'), env);
  assert.equal(badPathResponse.status, 400);
  const body = await badPathResponse.json();
  assert.equal(body.code, 'invalid-room-code');
});
