// TURN passes: who gets one, who does not, and that a room works the same without any.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { PeerChannel, TURN_ICE_TIMEOUT_MS, DEFAULT_ICE_TIMEOUT_MS } from '../src/lib/party-room/peer-channel.js';
import {
  createHostControlEnvelope,
  createHostInitEnvelope,
  createIceServersEnvelope,
  validateEnvelopeObject,
} from '../src/lib/party-room/protocol.js';
import { PartyRoomCore, TURN_OUTCOME_HEADER } from '../worker/party-room-core.js';
import { createTurnPasses } from '../worker/turn-passes.js';

const ALLOW = { limit: async () => ({ success: true }) };
const SECRETS = { TURN_KEY_ID: 'key-id', TURN_KEY_API_TOKEN: 'key-token', TURN_PASS_LIMITER: ALLOW };
const CLOUDFLARE_REPLY = { iceServers: [
  { urls: ['stun:stun.cloudflare.com:3478'] },
  { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:80?transport=tcp', 'turns:turn.cloudflare.com:443?transport=tcp'],
    username: 'user/one', credential: 'secret' },
] };

function recordingFetch(reply) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, ...init }); return reply(); };
  return { calls, fetchImpl };
}

test('a pass is asked for with the key, expires, and carries only the two addresses worth trying', async () => {
  const { calls, fetchImpl } = recordingFetch(() => Response.json(CLOUDFLARE_REPLY, { status: 201 }));
  const passes = createTurnPasses(SECRETS, fetchImpl);
  assert.deepEqual((await passes.issue()).pass, {
    urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'],
    username: 'user/one',
    credential: 'secret',
  });
  assert.equal(calls[0].url, 'https://rtc.live.cloudflare.com/v1/turn/keys/key-id/credentials/generate-ice-servers');
  assert.equal(calls[0].headers.authorization, 'Bearer key-token');
  assert.ok(JSON.parse(calls[0].body).ttl <= 172_800, 'Cloudflare refuses more than 48 hours');

  await passes.revoke('user/one');
  assert.equal(calls[1].url, 'https://rtc.live.cloudflare.com/v1/turn/keys/key-id/credentials/user%2Fone/revoke');
});

test('no secret, no limiter, a spent limit and a failing Cloudflare all mean no pass and no error', async () => {
  const good = () => Response.json(CLOUDFLARE_REPLY, { status: 201 });
  for (const [env, reply, asked, outcome] of [
    [{}, good, 0, 'missing-key-id-key-token-limiter'],
    [{ ...SECRETS, TURN_PASS_LIMITER: undefined }, good, 0, 'missing-limiter'],
    [{ ...SECRETS, TURN_PASS_LIMITER: { limit: async () => ({ success: false }) } }, good, 0, 'rate-limited'],
    [SECRETS, () => new Response('no', { status: 401 }), 1, 'cloudflare-401'],
    [SECRETS, () => Response.json({}), 1, 'failed-answer'],
    [SECRETS, () => { throw new Error('unreachable'); }, 1, 'failed-request'],
  ]) {
    const { calls, fetchImpl } = recordingFetch(reply);
    assert.deepEqual(await createTurnPasses(env, fetchImpl).issue(), { pass: null, outcome });
    assert.equal(calls.length, asked);
  }
});

function createRoom(turnPasses) {
  const sockets = new Map();
  const core = new PartyRoomCore({
    waitUntil: () => {},
    acceptWebSocket: (socket, [tag]) => sockets.set(socket, tag),
    getWebSockets: (tag) => [...sockets.keys()].filter((socket) => !tag || sockets.get(socket) === tag),
  }, {
    turnPasses,
    createWebSocketPair() {
      const socket = {
        readyState: 1, sent: [], attachment: null,
        serializeAttachment(value) { this.attachment = structuredClone(value); },
        deserializeAttachment() { return structuredClone(this.attachment); },
        send(text) { this.sent.push(JSON.parse(text)); },
        close() { this.readyState = 3; },
      };
      return { 0: socket, 1: socket };
    },
    createUpgradeResponse: (socket, headers) => ({ status: 101, socket, headers }),
  });
  const join = (role) => core.handleFetch(new Request(`https://room.internal/ws?role=${role}&code=ABCDE`, { headers: { upgrade: 'websocket' } }));
  const say = (socket, envelope) => core.handleMessage(socket, JSON.stringify(envelope));
  return { core, join, say };
}

function countingPasses() {
  const revoked = [];
  let issued = 0;
  return {
    revoked,
    issue: async () => { issued += 1; return { pass: { urls: ['turn:relay.example'], username: `user-${issued}`, credential: `secret-${issued}` }, outcome: 'issued' }; },
    revoke: async (username) => { if (username) revoked.push(username); },
  };
}

const passesSeenBy = (socket) => socket.sent.filter((message) => message.t === 'ice-servers')
  .map((message) => [message.peerId, message.iceServers[0].username]);

test('a pass goes to its guest and the host alone, before the state that starts the connection, and dies with the guest', async () => {
  const passes = countingPasses();
  const { core, join, say } = createRoom(passes);
  const { socket: host } = await join('host');
  say(host, createHostInitEnvelope({ maxSeats: 3 }));
  const { socket: first } = await join('guest');
  const { socket: second } = await join('guest');

  assert.deepEqual(passesSeenBy(first), [['host', 'user-1']]);
  assert.deepEqual(passesSeenBy(second), [['host', 'user-2']]);
  assert.deepEqual(passesSeenBy(host), [[first.attachment.peerId, 'user-1'], [second.attachment.peerId, 'user-2']]);
  assert.equal(first.sent[0].t, 'ice-servers');
  const naming = host.sent.findIndex((message) => message.seats?.some((seat) => seat.peerId === first.attachment.peerId));
  assert.ok(host.sent.findIndex((message) => message.t === 'ice-servers') < naming);

  // A kicked guest may never finish closing, and the pass must not wait for it.
  say(host, createHostControlEnvelope('kick', first.attachment.seat));
  assert.deepEqual(passes.revoked, ['user-1']);
  core.handleClose(first);
  assert.deepEqual(passes.revoked, ['user-1'], 'and is not revoked twice');
  core.handleClose(second);
  assert.deepEqual(passes.revoked, ['user-1', 'user-2'], 'a guest who leaves gives theirs up too');
});

test('a guest joining is told why there is a pass or none', async () => {
  for (const [passes, outcome] of [
    [countingPasses(), 'issued'],
    [createTurnPasses({ TURN_PASS_LIMITER: ALLOW }), 'missing-key-id-key-token'],
  ]) {
    const { join, say } = createRoom(passes);
    const { socket: host } = await join('host');
    say(host, createHostInitEnvelope({ maxSeats: 2 }));
    assert.equal((await join('guest')).headers[TURN_OUTCOME_HEADER], outcome);
  }
});

test('a room that ends, or loses its host, revokes every pass at once', async () => {
  for (const end of [({ say, host }) => say(host, createHostControlEnvelope('end')), ({ core, host }) => core.handleClose(host)]) {
    const passes = countingPasses();
    const room = createRoom(passes);
    const { socket: host } = await room.join('host');
    room.say(host, createHostInitEnvelope({ maxSeats: 3 }));
    await room.join('guest');
    await room.join('guest');
    end({ ...room, host });
    assert.deepEqual(passes.revoked, ['user-1', 'user-2']);
  }
});

test('guests who arrive together never share a seat, and one left standing has the pass revoked', async () => {
  const passes = countingPasses();
  const { join, say } = createRoom(passes);
  const { socket: host } = await join('host');
  say(host, createHostInitEnvelope({ maxSeats: 2 }));
  const statuses = (await Promise.all([join('guest'), join('guest')])).map((response) => response.status);
  assert.deepEqual(statuses.sort(), [101, 409]);
  assert.equal(passes.revoked.length, 1);

  assert.equal((await join('guest')).status, 409);
  assert.equal(passes.revoked.length, 1, 'a room already full asks for no pass');
});

test('a browser takes TURN servers from the room and nothing else, and waits longer with them', () => {
  const turn = { urls: ['turns:relay.example:443'], username: 'user', credential: 'secret' };
  assert.deepEqual(validateEnvelopeObject(createIceServersEnvelope('host', [turn])).message.iceServers, [turn]);
  for (const bad of [{ ...turn, urls: ['https://elsewhere.example'] }, { ...turn, credential: undefined }, { ...turn, urls: [] }]) {
    assert.equal(validateEnvelopeObject(createIceServersEnvelope('host', [bad])).ok, false);
  }
  const channel = (turnServers) => new PeerChannel({ role: 'guest', PeerConnectionCtor: class {}, turnServers });
  assert.deepEqual(channel([turn]).iceServers.at(-1), turn);
  assert.equal(channel([turn]).iceTimeoutMs, TURN_ICE_TIMEOUT_MS);
  assert.equal(channel(undefined).iceTimeoutMs, DEFAULT_ICE_TIMEOUT_MS);
});

test('staging and production both limit how many passes they issue', () => {
  const config = readFileSync(resolve(import.meta.dirname, '..', 'wrangler.toml'), 'utf8');
  for (const table of ['[[ratelimits]]', '[[env.dev.ratelimits]]']) assert.ok(config.includes(table), table);
});
