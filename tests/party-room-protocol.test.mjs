// Unit tests for the shared party-room wire protocol and engine parity constants.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_REMOTE_INPUT_TIMEOUT_MS,
  MAX_PAYLOAD_BYTES,
  MAX_WIRE_AIM_RELEASES,
  REMOTE_ACTION,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_CUE_EVENT,
  ROOM_PROTOCOL_VERSION,
  createHeartbeatEnvelope,
  createHostControlEnvelope,
  createHostInitEnvelope,
  createInputEnvelope,
  generateRoomCode,
  normalizeRoomCode,
  parseChannelEnvelope,
  parseEnvelope,
  sanitizeActionMask,
  sanitizeAxis,
  sanitizeControllerDescriptor,
  validateEnvelopeObject,
} from '../src/lib/party-room/protocol.js';

test('REMOTE_ACTION bitmask and constants stay pinned to the insiculous_2d Rust contract', () => {
  assert.equal(ROOM_PROTOCOL_VERSION, 1);
  assert.equal(ROOM_CUE_EVENT, 'insiculous-room-cue');
  assert.equal(DEFAULT_REMOTE_INPUT_TIMEOUT_MS, 500);
  assert.equal(REMOTE_ACTION.MOVE_UP, 1 << 0);
  assert.equal(REMOTE_ACTION.MOVE_DOWN, 1 << 1);
  assert.equal(REMOTE_ACTION.MOVE_LEFT, 1 << 2);
  assert.equal(REMOTE_ACTION.MOVE_RIGHT, 1 << 3);
  assert.equal(REMOTE_ACTION.ACTION_1, 1 << 4);
  assert.equal(REMOTE_ACTION.ACTION_2, 1 << 5);
  assert.equal(REMOTE_ACTION.ACTION_3, 1 << 6);
  assert.equal(REMOTE_ACTION.ACTION_4, 1 << 7);
  assert.equal(REMOTE_ACTION.MENU, 1 << 8);
  assert.equal(REMOTE_ACTION.CANCEL, 1 << 9);
  assert.equal(REMOTE_ACTION.SELECT, 1 << 10);
  assert.equal(REMOTE_ACTION.AIM_LEFT, 1 << 11);
  assert.equal(REMOTE_ACTION.AIM_RIGHT, 1 << 12);
  assert.equal(REMOTE_ACTION.AIM_DOWN, 1 << 13);
  assert.equal(REMOTE_ACTION.AIM_UP, 1 << 14);
  assert.equal(REMOTE_ACTION.AIM_HOLD, 1 << 15);
  assert.equal(REMOTE_ACTION.KNOWN_MASK, (1 << 16) - 1);
});

test('room code alphabet has 32 unambiguous symbols and excludes 0, O, 1, and I', () => {
  assert.equal(ROOM_CODE_ALPHABET.length, 32);
  for (const ambiguous of ['0', 'O', '1', 'I']) {
    assert.equal(ROOM_CODE_ALPHABET.includes(ambiguous), false, `alphabet must exclude ${ambiguous}`);
  }

  const generated = generateRoomCode((bytes) => {
    bytes.set([0, 31, 32, 63, 7]);
  });
  assert.equal(generated.length, ROOM_CODE_LENGTH);
  assert.equal(generated, `${ROOM_CODE_ALPHABET[0]}${ROOM_CODE_ALPHABET[31]}${ROOM_CODE_ALPHABET[0]}${ROOM_CODE_ALPHABET[31]}${ROOM_CODE_ALPHABET[7]}`);
});

test('normalizeRoomCode strips spacing/hyphens and rejects ambiguous or wrong-length codes', () => {
  assert.equal(normalizeRoomCode(' ab-cd2 '), 'ABCD2');
  assert.equal(normalizeRoomCode('k9m4'), 'K9M4');
  assert.equal(normalizeRoomCode('ABCDEF'), 'ABCDEF');
  assert.equal(normalizeRoomCode('ABC'), null);
  assert.equal(normalizeRoomCode('ABCDEFG'), null);
  assert.equal(normalizeRoomCode('AB0DE'), null);
  assert.equal(normalizeRoomCode('ABODE'), null);
  assert.equal(normalizeRoomCode('AB1DE'), null);
  assert.equal(normalizeRoomCode('ABIDE'), null);
  assert.equal(normalizeRoomCode(null), null);
});

test('sanitizeAxis and sanitizeActionMask clamp untrusted input cleanly', () => {
  assert.equal(sanitizeAxis(2.5), 1);
  assert.equal(sanitizeAxis(-3.2), -1);
  assert.equal(sanitizeAxis(Number.NaN), 0);
  assert.equal(sanitizeAxis(Number.POSITIVE_INFINITY), 0);
  assert.equal(Object.is(sanitizeAxis(-0), 0), true);
  assert.equal(sanitizeActionMask(REMOTE_ACTION.ACTION_1 | (1 << 20)), REMOTE_ACTION.ACTION_1);
  assert.equal(sanitizeActionMask(-5), 0);
  assert.equal(sanitizeActionMask(1.5), 0);
});

test('parseEnvelope validates Stage 1 and Stage 2 envelopes and rejects malformed or oversized frames', () => {
  const inputRaw = JSON.stringify(createInputEnvelope({
    seat: 1,
    actionMask: REMOTE_ACTION.MOVE_UP | (1 << 25),
    moveX: 2.0,
    moveY: -0.5,
    sequence: 4,
  }));
  const parsedInput = parseChannelEnvelope(inputRaw);
  assert.equal(parsedInput.ok, true);
  assert.deepEqual(parsedInput.message, {
    v: 1,
    t: 'input',
    seat: 1,
    mask: REMOTE_ACTION.MOVE_UP,
    moveX: 1,
    moveY: -0.5,
    aimX: 0,
    aimY: 0,
    seq: 4,
  });

  const aimReleaseRaw = JSON.stringify(createInputEnvelope({
    seat: 1,
    actionMask: REMOTE_ACTION.AIM_HOLD,
    moveX: 0.25,
    moveY: -0.25,
    aimX: 2.5,
    aimY: Number.NaN,
    aimReleaseSeq: 3,
    releaseAimX: -0.6,
    releaseAimY: 0.8,
    sequence: 9,
  }));
  const parsedAim = parseChannelEnvelope(aimReleaseRaw);
  assert.equal(parsedAim.ok, true);
  assert.deepEqual(parsedAim.message, {
    v: 1,
    t: 'input',
    seat: 1,
    mask: REMOTE_ACTION.AIM_HOLD,
    moveX: 0.25,
    moveY: -0.25,
    aimX: 1,
    aimY: 0,
    aimReleaseSeq: 3,
    releaseAimX: -0.6,
    releaseAimY: 0.8,
    seq: 9,
  });

  const timedAimRaw = JSON.stringify(createInputEnvelope({
    seat: 1,
    actionMask: 0,
    aimReleaseSeq: 4,
    releaseAimX: 0,
    releaseAimY: 1,
    sentAtMs: 123456,
    releaseAgeMs: 42,
    sequence: 10,
  }));
  const parsedTimedAim = parseChannelEnvelope(timedAimRaw);
  assert.equal(parsedTimedAim.ok, true);
  assert.deepEqual(parsedTimedAim.message, {
    v: 1,
    t: 'input',
    seat: 1,
    mask: 0,
    moveX: 0,
    moveY: 0,
    aimX: 0,
    aimY: 0,
    sentAtMs: 123456,
    aimReleaseSeq: 4,
    releaseAimX: 0,
    releaseAimY: 1,
    releaseAgeMs: 42,
    seq: 10,
  });

  const badTimingRaw = JSON.stringify({
    v: 1,
    t: 'input',
    seat: 1,
    mask: 0,
    sentAtMs: -5,
    aimReleaseSeq: 1,
    releaseAimX: 1,
    releaseAimY: 0,
    releaseAgeMs: 1.5,
    seq: 11,
  });
  const parsedBadTiming = parseChannelEnvelope(badTimingRaw);
  assert.equal(parsedBadTiming.ok, true);
  assert.equal('sentAtMs' in parsedBadTiming.message, false);
  assert.equal('releaseAgeMs' in parsedBadTiming.message, false);

  const historyRaw = JSON.stringify(createInputEnvelope({
    seat: 1,
    actionMask: REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD,
    aimHoldSeq: 7,
    aimReleases: [
      { seq: 5, holdSeq: 6, aimX: 1, aimY: 0, mask: REMOTE_ACTION.AIM_HOLD | REMOTE_ACTION.ACTION_1, ageMs: 10 },
      { seq: 1, aimX: 0, aimY: 1, mask: 0, ageMs: 50 },
      { seq: 3, aimX: -1, aimY: 0, mask: 0, ageMs: 30 },
      { seq: 2, aimX: 0, aimY: -1, mask: 0, ageMs: 40 },
      { seq: 4, aimX: 0.5, aimY: 0.5, mask: 0, ageMs: 20 },
      { seq: 3, holdSeq: 4, aimX: -0.5, aimY: 0, mask: 0, ageMs: 25 },
      { seq: -1, aimX: 1, aimY: 1, mask: 0, ageMs: 5 },
    ],
    sequence: 12,
  }));
  const parsedHistory = parseChannelEnvelope(historyRaw);
  assert.equal(parsedHistory.ok, true);
  assert.equal(parsedHistory.message.aimHoldSeq, 7);
  assert.deepEqual(parsedHistory.message.aimReleases, [
    { seq: 2, aimX: 0, aimY: -1, mask: 0, ageMs: 40 },
    { seq: 3, holdSeq: 4, aimX: -0.5, aimY: 0, mask: 0, ageMs: 25 },
    { seq: 4, aimX: 0.5, aimY: 0.5, mask: 0, ageMs: 20 },
    { seq: 5, holdSeq: 6, aimX: 1, aimY: 0, mask: REMOTE_ACTION.ACTION_1, ageMs: 10 },
  ]);

  const probeHeartbeat = parseChannelEnvelope(JSON.stringify(createHeartbeatEnvelope(4200, { probeId: 3 })));
  assert.equal(probeHeartbeat.ok, true);
  assert.deepEqual(probeHeartbeat.message, { v: 1, t: 'heartbeat', timestamp: 4200, probeId: 3 });

  const replyHeartbeat = parseChannelEnvelope(JSON.stringify(createHeartbeatEnvelope(4500, { replyTo: 3 })));
  assert.equal(replyHeartbeat.ok, true);
  assert.deepEqual(replyHeartbeat.message, { v: 1, t: 'heartbeat', timestamp: 4500, replyTo: 3 });

  const badHeartbeat = parseChannelEnvelope(JSON.stringify({ v: 1, t: 'heartbeat', timestamp: 500, probeId: -1, replyTo: 1.5 }));
  assert.equal(badHeartbeat.ok, true);
  assert.deepEqual(badHeartbeat.message, { v: 1, t: 'heartbeat', timestamp: 500 });

  const hapticCue = parseChannelEnvelope(JSON.stringify({
    v: 1,
    t: 'cue',
    seat: 2,
    cue: 'haptic',
    pattern: 'hit',
  }));
  assert.equal(hapticCue.ok, true);
  assert.equal(hapticCue.message.pattern, 'hit');

  const identityCue = parseChannelEnvelope(JSON.stringify({
    v: 1,
    t: 'cue',
    seat: 1,
    cue: 'identity',
    label: 'Player 2 — Right Paddle',
    color_hex: '#F5C451',
  }));
  assert.equal(identityCue.ok, true);
  assert.equal(identityCue.message.color_hex, '#F5C451');

  const badCue = parseChannelEnvelope(JSON.stringify({
    v: 1,
    t: 'cue',
    seat: 1,
    cue: 'identity',
    label: 'Player 2',
    color_hex: 'yellow',
  }));
  assert.equal(badCue.ok, false);

  const stageTwoFrame = parseChannelEnvelope(JSON.stringify({
    v: 1,
    t: 'frame',
    seq: 12,
    snapshot: { entities: [] },
  }));
  assert.equal(stageTwoFrame.ok, true);

  const stageTwoPrivate = parseChannelEnvelope(JSON.stringify({
    v: 1,
    t: 'private',
    seat: 3,
    data: { role: 'spy' },
  }));
  assert.equal(stageTwoPrivate.ok, true);

  const hostInit = parseEnvelope(JSON.stringify(createHostInitEnvelope({
    maxSeats: 99,
    hostPlaysLocally: false,
    game: 'Tong',
    controller: { layout: 'vertical-paddle', title: 'Tong', actions: [{ action: 'action-1', label: 'Serve' }] },
  })));
  assert.equal(hostInit.ok, true);
  assert.equal(hostInit.message.maxSeats, 8);
  assert.equal(hostInit.message.hostPlaysLocally, false);
  assert.equal(hostInit.message.game, 'tong');

  const kickControl = parseEnvelope(JSON.stringify(createHostControlEnvelope('kick', 2)));
  assert.equal(kickControl.ok, true);
  assert.equal(kickControl.message.seat, 2);

  assert.equal(parseChannelEnvelope(JSON.stringify(createHostControlEnvelope('lock'))).ok, false);
  assert.equal(parseEnvelope(JSON.stringify({ v: 2, t: 'heartbeat' })).ok, false);
  assert.equal(parseEnvelope('not-json').ok, false);
  assert.equal(parseEnvelope('x'.repeat(MAX_PAYLOAD_BYTES + 1)).ok, false);
});

test('sanitizeControllerDescriptor bounds layout, title, and action entries', () => {
  const actions = Array.from({ length: 12 }, (_, index) => ({
    action: `action-${index}`,
    label: `Action Button Label Number ${index} Extra Text`,
  }));
  const sanitized = sanitizeControllerDescriptor({
    layout: 'INVALID LAYOUT!',
    title: 'A'.repeat(100),
    actions,
  });
  assert.equal(sanitized.layout, 'dpad-action');
  assert.equal(sanitized.title.length, 48);
  assert.equal(sanitized.actions.length, 8);
  assert.equal(sanitized.actions[0].label.length, 24);
});

test('holdGroupSeq round-trips only when ACTION_1 or AIM_HOLD is set', () => {
  const held = createInputEnvelope({
    seat: 1,
    actionMask: REMOTE_ACTION.ACTION_1,
    holdGroupSeq: 4,
    sequence: 1,
  });
  assert.equal(held.holdGroupSeq, 4);
  const parsedHeld = parseChannelEnvelope(JSON.stringify(held));
  assert.equal(parsedHeld.ok, true);
  assert.equal(parsedHeld.message.holdGroupSeq, 4);

  const relayHeld = parseEnvelope(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: held,
  }));
  assert.equal(relayHeld.ok, true);
  assert.equal(relayHeld.message.payload.holdGroupSeq, 4);

  const idle = createInputEnvelope({
    seat: 1,
    actionMask: REMOTE_ACTION.MOVE_LEFT,
    holdGroupSeq: 4,
    sequence: 2,
  });
  assert.equal(Object.hasOwn(idle, 'holdGroupSeq'), false);
  const parsedIdle = parseChannelEnvelope(JSON.stringify({ ...idle, holdGroupSeq: 4 }));
  assert.equal(parsedIdle.ok, true);
  assert.equal(Object.hasOwn(parsedIdle.message, 'holdGroupSeq'), false);
});

test('aimReleases round-trips valid atSeq and groupSeq and strips invalid or non-positive values', () => {
  const raw = JSON.stringify(createInputEnvelope({
    seat: 1,
    actionMask: 0,
    aimReleases: [
      { seq: 1, atSeq: 5, groupSeq: 3, aimX: 0, aimY: 1, mask: 0, ageMs: 10 },
      { seq: 2, atSeq: 0, groupSeq: 0, aimX: 1, aimY: 0, mask: 0, ageMs: 10 },
      { seq: 3, atSeq: -2, groupSeq: -1, aimX: -1, aimY: 0, mask: 0, ageMs: 10 },
      { seq: 4, atSeq: 1.5, groupSeq: 2.5, aimX: 0, aimY: -1, mask: 0, ageMs: 10 },
    ],
    sequence: 6,
  }));
  const parsed = parseChannelEnvelope(raw);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.message.aimReleases, [
    { seq: 1, atSeq: 5, groupSeq: 3, aimX: 0, aimY: 1, mask: 0, ageMs: 10 },
    { seq: 2, aimX: 1, aimY: 0, mask: 0, ageMs: 10 },
    { seq: 3, aimX: -1, aimY: 0, mask: 0, ageMs: 10 },
    { seq: 4, aimX: 0, aimY: -1, mask: 0, ageMs: 10 },
  ]);
});

test('oversized aimReleases arrays are rejected before sorting and centered flags round-trip', () => {
  assert.equal(MAX_WIRE_AIM_RELEASES, 16);
  const oversized = Array.from({ length: 100_000 }, (_, index) => ({
    seq: index + 1,
    aimX: 0,
    aimY: 1,
    mask: 0,
    ageMs: 0,
  }));
  const rejected = validateEnvelopeObject({
    v: ROOM_PROTOCOL_VERSION,
    t: 'input',
    seat: 1,
    mask: 0,
    moveX: 0,
    moveY: 0,
    aimX: 0,
    aimY: 0,
    seq: 1,
    aimReleases: oversized,
  });
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /aimReleases/);

  const justOverLimit = parseChannelEnvelope(JSON.stringify({
    v: ROOM_PROTOCOL_VERSION,
    t: 'input',
    seat: 1,
    mask: 0,
    moveX: 0,
    moveY: 0,
    aimX: 0,
    aimY: 0,
    seq: 2,
    aimReleases: oversized.slice(0, MAX_WIRE_AIM_RELEASES + 1),
  }));
  assert.equal(justOverLimit.ok, false);

  const sanitizedOversized = createInputEnvelope({
    seat: 1,
    actionMask: 0,
    aimReleases: oversized,
    sequence: 3,
  });
  assert.equal('aimReleases' in sanitizedOversized, false);

  const centered = parseChannelEnvelope(JSON.stringify(createInputEnvelope({
    seat: 1,
    actionMask: REMOTE_ACTION.AIM_UP,
    aimReleaseSeq: 9,
    releaseAimX: 1,
    releaseAimY: 0,
    releaseCentered: true,
    aimReleases: [{
      seq: 9,
      holdSeq: 4,
      aimX: 1,
      aimY: 0,
      centered: true,
      mask: REMOTE_ACTION.AIM_UP,
      ageMs: 12,
    }],
    sequence: 10,
  })));
  assert.equal(centered.ok, true);
  assert.equal(centered.message.releaseCentered, true);
  assert.equal(centered.message.aimReleases[0].centered, true);
});
