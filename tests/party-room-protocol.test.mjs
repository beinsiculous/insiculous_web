// Unit tests for the shared party-room wire protocol and engine parity constants.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_REMOTE_INPUT_TIMEOUT_MS,
  MAX_PAYLOAD_BYTES,
  REMOTE_ACTION,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_CUE_EVENT,
  ROOM_PROTOCOL_VERSION,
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
  assert.equal(REMOTE_ACTION.KNOWN_MASK, (1 << 15) - 1);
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
    seq: 4,
  });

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
