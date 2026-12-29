// Unit tests for the party-room SVG QR encoder, controller layout presets,
// multi-source input combiner, and invite URL builder.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import {
  directionBitsAt,
  turnSlideBits,
  actionNameToBit,
  createInputCombiner,
  defaultSeatIdentity,
  describeRoomCloseReason,
  hapticPatternMs,
  keyboardCodeToBit,
  legacyMaskFromAxes,
  resolveControllerLayout,
  transportModeLabel,
} from '../src/lib/party-room/controller-layouts.js';
import { buildInviteUrl, mountHostPartyRoom } from '../src/lib/party-room/host-controller.js';
import { mountJoinController } from '../src/lib/party-room/join-controller.js';
import { REMOTE_ACTION } from '../src/lib/party-room/protocol.js';
import { sampleSwipe } from '../src/lib/party-room/swipe.js';
import { FakeElement } from './fake_element.mjs';
import {
  STICK_DEAD_ZONE,
  STICK_PUCK_FRACTION,
  STICK_RING_FRACTION,
  bindFloatingStickElement,
  evaluateFloatingStick,
} from '../src/lib/party-room/touch-stick.js';
import {
  computeFormatBitsLevelL,
  computeReedSolomonRemainder,
  encodeQrMatrix,
  renderQrSvg,
} from '../src/lib/party-room/qr-svg.js';

test('QR format bits match ISO/IEC 18004 Level-L reference values', () => {
  // Known ISO/IEC 18004 Table C.1 format strings for ECC Level L, masks 0..7.
  const expectedLevelL = [
    0x77c4, 0x72f3, 0x7daa, 0x789d,
    0x662f, 0x6318, 0x6c41, 0x6976,
  ];
  for (let mask = 0; mask < 8; mask += 1) {
    assert.equal(computeFormatBitsLevelL(mask), expectedLevelL[mask], `mask ${mask}`);
  }
});

test('QR encoder produces valid Versions 1–5 matrices with zero Reed-Solomon syndrome and correct finder/timing patterns', () => {
  const cases = [
    { text: 'https://a.co/K9', expectedVersion: 1, expectedSize: 21 },
    { text: 'https://beinsiculous.com/join/?r=1', expectedVersion: 3, expectedSize: 29 },
    { text: 'https://beinsiculous.com/join/?room=K9M4P', expectedVersion: 3, expectedSize: 29 },
    { text: 'https://dev.beinsiculous.com/join/?room=K9M4P&preview=1234567890', expectedVersion: 4, expectedSize: 33 },
    { text: `https://beinsiculous.com/join/?room=K9M4P&pad=${'A'.repeat(50)}`, expectedVersion: 5, expectedSize: 37 },
  ];

  for (const { text, expectedVersion, expectedSize } of cases) {
    const encoded = encodeQrMatrix(text);
    assert.equal(encoded.version, expectedVersion, `version for ${text.length} bytes`);
    assert.equal(encoded.size, expectedSize);

    // Algebraic Reed-Solomon check: remainder over [data, ec] must be all zeroes.
    const full = new Uint8Array(encoded.dataCodewords.length + encoded.ecCodewords.length);
    full.set(encoded.dataCodewords, 0);
    full.set(encoded.ecCodewords, encoded.dataCodewords.length);
    const syndrome = computeReedSolomonRemainder(full, encoded.ecCodewords.length);
    assert.deepEqual([...syndrome], new Array(encoded.ecCodewords.length).fill(0));

    // Top-left, top-right, and bottom-left finder corners and fixed dark module.
    assert.equal(encoded.modules[0][0], 1);
    assert.equal(encoded.modules[3][3], 1);
    assert.equal(encoded.modules[1][1], 0);
    assert.equal(encoded.modules[0][encoded.size - 1], 1);
    assert.equal(encoded.modules[encoded.size - 1][0], 1);
    assert.equal(encoded.modules[4 * encoded.version + 9][8], 1);

    // Timing patterns alternate dark/light along row 6 and column 6.
    for (let index = 8; index < encoded.size - 8; index += 1) {
      assert.equal(encoded.modules[6][index], index % 2 === 0 ? 1 : 0);
      assert.equal(encoded.modules[index][6], index % 2 === 0 ? 1 : 0);
    }
  }
});

test('renderQrSvg emits a self-contained SVG with quiet zone and escapes attributes', () => {
  const inviteUrl = buildInviteUrl('https://beinsiculous.com', 'K9M4P');
  assert.equal(inviteUrl, 'https://beinsiculous.com/join/?room=K9M4P');

  const svg = renderQrSvg(inviteUrl, { label: 'Join "K9M4P" <now> & play' });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 37 37" role="img"/);
  assert.match(svg, /aria-label="Join &quot;K9M4P&quot; &lt;now&gt; &amp; play"/);
  assert.match(svg, /<rect width="37" height="37" fill="#ffffff"\/>/);
  assert.match(svg, /<path d="M\d+,\d+h1v1h-1z/);

  assert.throws(() => encodeQrMatrix(''), /non-empty/);
  assert.throws(() => encodeQrMatrix('x'.repeat(107)), /Version 5-L/);
});

test('controller layouts resolve all four presets and custom action declarations', () => {
  const paddle = resolveControllerLayout({
    layout: 'vertical-paddle',
    actions: [
      { action: 'move-left', label: 'Bite' },
      { action: 'move-right', label: 'Open' },
    ],
  });
  assert.equal(paddle.directionalMode, 'vertical');
  assert.equal(paddle.directions.length, 2);
  assert.deepEqual(paddle.actions.map((entry) => entry.bit), [
    REMOTE_ACTION.MOVE_LEFT,
    REMOTE_ACTION.MOVE_RIGHT,
  ]);

  const horizontal = resolveControllerLayout({
    layout: 'horizontal-paddle',
    actions: [{ action: 'action-1', label: 'Fire' }],
  });
  assert.equal(horizontal.directionalMode, 'horizontal');
  assert.deepEqual(horizontal.directions.map((entry) => entry.bit), [
    REMOTE_ACTION.MOVE_LEFT,
    REMOTE_ACTION.MOVE_RIGHT,
  ]);
  assert.deepEqual(horizontal.actions.map((entry) => entry.label), ['Fire']);

  const ship = resolveControllerLayout({ layout: 'rotate-thrust-fire' });
  assert.equal(ship.directionalMode, 'horizontal');
  assert.deepEqual(ship.actions.map((entry) => entry.label), ['Thrust', 'Fire']);

  const quiz = resolveControllerLayout({ layout: 'buttons-4' });
  assert.equal(quiz.directionalMode, 'none');
  assert.equal(quiz.actions.length, 4);

  const fallback = resolveControllerLayout(null);
  assert.equal(fallback.layout, 'dpad-action');
  assert.equal(fallback.directionalMode, 'dpad');
  assert.equal(fallback.directions.length, 4);
});

test('a pad with aim sends it apart from movement, by button and by key', () => {
  const tong = resolveControllerLayout({ layout: 'move-aim-action', actions: [{ action: 'action-1', label: 'Grip' }] });
  assert.deepEqual(tong.directions.map((entry) => entry.label), ['Move up', 'Move left', 'Move right', 'Move down']);
  assert.deepEqual(tong.aims.map((entry) => entry.bit), [
    REMOTE_ACTION.AIM_UP,
    REMOTE_ACTION.AIM_LEFT,
    REMOTE_ACTION.AIM_RIGHT,
    REMOTE_ACTION.AIM_DOWN,
  ]);
  assert.deepEqual(tong.actions.map((entry) => entry.label), ['Grip']);
  assert.equal(keyboardCodeToBit('ArrowUp', 'move-aim-action'), REMOTE_ACTION.AIM_UP);
  assert.equal(keyboardCodeToBit('KeyW', 'move-aim-action'), REMOTE_ACTION.MOVE_UP);
  assert.equal(keyboardCodeToBit('ArrowUp', 'dpad-action'), REMOTE_ACTION.MOVE_UP);
});

test('multi-source input combiner keeps pointers and keys independent and clears cleanly', () => {
  const combiner = createInputCombiner();
  assert.equal(combiner.currentMask(), 0);

  // Two simultaneous touch fingers plus a keyboard press.
  assert.equal(combiner.pressPointer(1, REMOTE_ACTION.MOVE_UP), REMOTE_ACTION.MOVE_UP);
  assert.equal(
    combiner.pressPointer(2, REMOTE_ACTION.ACTION_1),
    REMOTE_ACTION.MOVE_UP | REMOTE_ACTION.ACTION_1
  );
  assert.equal(
    combiner.pressKey('KeyD', REMOTE_ACTION.MOVE_RIGHT),
    REMOTE_ACTION.MOVE_UP | REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.MOVE_RIGHT
  );

  // Releasing finger 1 keeps finger 2 and KeyD active.
  assert.equal(
    combiner.releasePointer(1),
    REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.MOVE_RIGHT
  );
  assert.equal(combiner.releaseKey('KeyD'), REMOTE_ACTION.ACTION_1);
  assert.equal(combiner.pressButtonKey(REMOTE_ACTION.MENU), REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.MENU);
  assert.equal(combiner.clearAll(), 0);
  assert.equal(combiner.currentMask(), 0);
});

test('action, keyboard, seat palette, haptic, and status helpers cover all defaults', () => {
  assert.equal(actionNameToBit('action-2'), REMOTE_ACTION.ACTION_2);
  assert.equal(actionNameToBit('unknown'), 0);
  assert.equal(keyboardCodeToBit('ArrowUp'), REMOTE_ACTION.MOVE_UP);
  assert.equal(keyboardCodeToBit('Space'), REMOTE_ACTION.ACTION_1);
  assert.equal(keyboardCodeToBit('Tab'), 0);

  for (let seat = 0; seat < 8; seat += 1) {
    const identity = defaultSeatIdentity(seat);
    assert.equal(identity.label, `Player ${seat + 1}`);
    assert.match(identity.colorHex, /^#[0-9A-Fa-f]{6}$/);
  }

  assert.deepEqual(hapticPatternMs('hit'), [25]);
  assert.deepEqual(hapticPatternMs('score'), [40, 35, 65]);
  assert.deepEqual(hapticPatternMs('unknown'), [30]);
  assert.equal(transportModeLabel('webrtc'), 'Connected');
  assert.equal(transportModeLabel('relay'), 'Relay');
  assert.match(describeRoomCloseReason('kicked'), /removed/i);
  assert.match(describeRoomCloseReason('host-ended'), /ended/i);
});

function createFakeHostRoot(config) {
  const root = new FakeElement('section', 'party-room-host');
  root.dataset.partyRoomConfig = JSON.stringify(config);
  const elements = {
    openButton: new FakeElement('button', 'party-room-open'),
    panel: new FakeElement('div', 'party-room-panel'),
    statusLine: new FakeElement('p', 'party-room-status'),
    errorLine: new FakeElement('p', 'party-room-error'),
    codeValue: new FakeElement('p', 'party-room-code'),
    inviteLink: new FakeElement('a', 'party-room-link'),
    copyButton: new FakeElement('button', 'party-room-copy'),
    qrContainer: new FakeElement('div', 'party-room-qr'),
    seatsHeading: new FakeElement('h3', 'party-room-seats-heading'),
    seatsList: new FakeElement('ul', 'party-room-seats'),
    lockButton: new FakeElement('button', 'party-room-lock'),
    endButton: new FakeElement('button', 'party-room-end'),
  };
  elements.panel.hidden = true;
  elements.errorLine.hidden = true;
  root.append(...Object.values(elements));
  return { root, elements };
}

test('mountHostPartyRoom handles long preview origins, cleans up on post-open errors, and tracks bridge readiness', async () => {
  const config = {
    game: 'tong',
    title: 'Tong',
    maxPlayers: 2,
    hostPlaysLocally: true,
    layout: 'vertical-paddle',
    actions: [{ action: 'move-left', label: 'Bite' }],
  };

  // Long origin (>106 bytes invite URL) hides QR gracefully while keeping the room open.
  const fakeDocument = {
    createElement(tag) {
      return new FakeElement(tag);
    },
  };
  const longOrigin = `https://${'preview-branch-'.repeat(7)}insiculous.workers.dev`;
  const { root, elements } = createFakeHostRoot(config);
  let endCalls = 0;
  const hostUi = mountHostPartyRoom(root, {
    origin: longOrigin,
    eventTarget: new FakeElement('window'),
    documentTarget: fakeDocument,
    createHostRoomSession() {
      return {
        async open() {
          return {
            roomCode: 'K9M4P',
            locked: false,
            maxSeats: 2,
            hostPlaysLocally: true,
            seats: [{ seat: 1, peerId: 'peer_1', transport: 'relay' }],
          };
        },
        endRoom() {
          endCalls += 1;
        },
        getState() {
          return null;
        },
      };
    },
  });

  // Booting state -> opens with waiting-for-game message, then announces connected once bridge arrives.
  await hostUi.startRoom();
  assert.equal(elements.panel.hidden, false);
  assert.equal(elements.qrContainer.hidden, true);
  assert.match(elements.statusLine.textContent, /finish loading/i);

  hostUi.notifyGameBooted({ set_remote_player_input() {}, clear_remote_player() {} });
  assert.match(elements.statusLine.textContent, /controller input connected/i);

  // If a bundle later boots without set_remote_player_input, room closes with an alert.
  hostUi.notifyGameBooted({});
  assert.equal(endCalls, 1);
  assert.equal(elements.panel.hidden, true);
  assert.equal(elements.errorLine.hidden, false);
  assert.match(elements.errorLine.textContent, /does not support/i);

  // Refuses opening a new room while unsupported.
  await hostUi.startRoom();
  assert.equal(elements.panel.hidden, true);

  // Post-open exception in startRoom must end the opened session instead of leaking a zombie room.
  const { root: crashRoot, elements: crashElements } = createFakeHostRoot(config);
  let zombieEnded = 0;
  Object.defineProperty(crashElements.codeValue, 'textContent', {
    set() {
      throw new Error('DOM failure after open');
    },
    get() {
      return '';
    },
  });
  const crashUi = mountHostPartyRoom(crashRoot, {
    origin: 'https://beinsiculous.com',
    initialBootState: 'ready',
    getWasmBridge: () => ({ set_remote_player_input() {} }),
    eventTarget: new FakeElement('window'),
    documentTarget: fakeDocument,
    createHostRoomSession() {
      return {
        async open() {
          return { roomCode: 'ZMB99', locked: false, maxSeats: 2, hostPlaysLocally: true, seats: [] };
        },
        endRoom() {
          zombieEnded += 1;
        },
      };
    },
  });
  await crashUi.startRoom();
  assert.equal(zombieEnded, 1);
  assert.equal(crashElements.panel.hidden, true);
});

test('mountHostPartyRoom tells the game who holds each seat, whatever they press', async () => {
  const { root } = createFakeHostRoot({ game: 'tong', title: 'Tong', maxPlayers: 4, hostPlaysLocally: true, layout: 'move-aim-action', actions: [] });
  let current;
  let session = null;
  const hostUi = mountHostPartyRoom(root, {
    origin: 'https://beinsiculous.com',
    eventTarget: new FakeElement('window'),
    documentTarget: { createElement: (tag) => new FakeElement(tag) },
    createHostRoomSession(options) {
      session = options;
      return {
        open: async () => ({ roomCode: 'K9M4P', locked: false, maxSeats: 4, hostPlaysLocally: true, seats: [] }),
        getState: () => current,
        sendToSeat() {},
        endRoom() {},
      };
    },
  });
  await hostUi.startRoom();
  const state = (...seats) => ({
    locked: false, maxSeats: 4, hostPlaysLocally: true, seats: seats.map(([seat, peerId]) => ({ seat, peerId, transport: 'relay' })),
  });
  const reported = [];
  const sit = (...seats) => {
    session.onRoomState(state(...seats));
    for (const [, peerId] of seats) session.onGuestIdentity(peerId, { seq: 0, code: peerId.toUpperCase(), color: null, look: null });
  };
  current = state([1, 'a']);
  sit([1, 'a']);
  hostUi.notifyGameBooted({ set_remote_player_input() {}, set_remote_seats: (seatMask) => reported.push(seatMask) });
  assert.deepEqual([...new Set(reported)], [0b10], 'a guest who joined before the game loaded is told of when it has');

  reported.length = 0;
  sit([1, 'a'], [3, 'b']);
  // The session clears a leaver's seat, then sends one state that already names who took it.
  session.onSeatCleared(1);
  sit([1, 'c'], [3, 'b']);
  const changes = reported.filter((mask, index) => mask !== reported[index - 1]);
  assert.deepEqual(changes, [0b10, 0b1010, 0b1000, 0b1010], 'the newcomer is seen to arrive');
  session.onClosed('host-ended');
  hostUi.destroy();
});

test('mountJoinController clears Space held across focus shift, pulses synthesized clicks, and suppresses alert on mid-join cancel', async () => {
  const root = new FakeElement('div', 'join-root');
  const joinPanel = new FakeElement('section', 'join-panel');
  const joinForm = new FakeElement('form', 'join-form');
  const codeInput = new FakeElement('input', 'room-code-input');
  const submitButton = new FakeElement('button', 'join-submit');
  const joinStatus = new FakeElement('p', 'join-status');
  const joinError = new FakeElement('p', 'join-error');
  joinError.hidden = true;
  const controllerPanel = new FakeElement('section', 'controller-panel');
  controllerPanel.hidden = true;
  const seatBanner = new FakeElement('div', 'seat-banner');
  const seatLabel = new FakeElement('p', 'seat-label');
  const gameTitle = new FakeElement('p', 'controller-game-title');
  const transportBadge = new FakeElement('span', 'controller-transport');
  const menuButton = new FakeElement('button', 'controller-menu');
  const hapticsButton = new FakeElement('button', 'controller-haptics');
  const leaveButton = new FakeElement('button', 'controller-leave');
  const controllerPad = new FakeElement('div', 'controller-pad');
  const keyboardHint = new FakeElement('p', 'controller-keyboard-hint');

  root.append(
    joinPanel, joinForm, codeInput, submitButton, joinStatus, joinError,
    controllerPanel, seatBanner, seatLabel, gameTitle, transportBadge,
    menuButton, hapticsButton, leaveButton, controllerPad, keyboardHint
  );

  const windowTarget = new FakeElement('window');
  const documentTarget = {
    hidden: false,
    addEventListener() {},
    removeEventListener() {},
    createElement(tag) {
      return new FakeElement(tag);
    },
  };

  const sentMasks = [];
  const scheduled = [];
  let timerId = 1;
  const setTimer = (callback, delayMs) => {
    const id = timerId++;
    scheduled.push({ id, callback, delayMs, cleared: false });
    return id;
  };
  const clearTimer = (id) => {
    const entry = scheduled.find((item) => item.id === id);
    if (entry) entry.cleared = true;
  };

  const joinUi = mountJoinController(root, {
    origin: 'https://beinsiculous.com',
    search: '',
    storage: null,
    windowTarget,
    documentTarget,
    vibrate: null,
    clickPulseMs: 120,
    setTimer,
    clearTimer,
    createGuestRoomSession() {
      return {
        async connect() {
          return {
            roomCode: 'K9M4P',
            seat: 1,
            game: 'tong',
            transport: 'webrtc',
            controller: { layout: 'vertical-paddle', title: 'Tong', actions: [{ action: 'move-left', label: 'Bite' }] },
          };
        },
        setInputState({ actionMask }) {
          sentMasks.push(actionMask);
        },
        releaseAllInputs() {
          sentMasks.push(0);
        },
        disconnect() {},
      };
    },
  });

  await joinUi.joinRoom('K9M4P');
  const upButton = controllerPad.children[0].children[0];
  assert.equal(upButton.dataset.action, 'move-up');

  // Hold Space on controllerPad, move focus to Up button, release Space -> must return to 0.
  windowTarget.dispatch('keydown', { code: 'Space', target: controllerPad });
  const buttonKeyUp = upButton.dispatch('keyup', { code: 'Space', target: upButton });
  assert.equal(buttonKeyUp.propagationStopped, false);
  windowTarget.dispatch('keyup', { code: 'Space', target: upButton });
  assert.equal(sentMasks[0], REMOTE_ACTION.ACTION_1);
  assert.equal(sentMasks.at(-1), 0);

  // Bare synthesized click (screen reader / switch control) pulses MOVE_UP then releases after 120ms.
  sentMasks.length = 0;
  upButton.dispatch('click');
  assert.deepEqual(sentMasks, [REMOTE_ACTION.MOVE_UP]);
  const pulseTimer = scheduled.findLast((item) => !item.cleared && item.delayMs === 120);
  assert.ok(pulseTimer);
  pulseTimer.callback();
  assert.deepEqual(sentMasks, [REMOTE_ACTION.MOVE_UP, 0]);

  // Normal pointerdown + pointerup + trailing click must not double-pulse.
  sentMasks.length = 0;
  upButton.dispatch('pointerdown', { pointerId: 7 });
  upButton.dispatch('pointerup', { pointerId: 7 });
  upButton.dispatch('click');
  assert.deepEqual(sentMasks, [REMOTE_ACTION.MOVE_UP, 0]);

  // Nor may a long hold, whose click comes after the press has been forgotten.
  sentMasks.length = 0;
  upButton.dispatch('pointerdown', { pointerId: 8 });
  scheduled.findLast((item) => !item.cleared && item.delayMs === 400).callback();
  upButton.dispatch('pointerup', { pointerId: 8 });
  upButton.dispatch('click');
  assert.deepEqual(sentMasks, [REMOTE_ACTION.MOVE_UP, 0]);

  // A thumb slides from Up to Down without being lifted, and lifting it lets go.
  sentMasks.length = 0;
  const directions = controllerPad.children[0];
  const [upBox, downBox] = [{ left: 0, top: 0, width: 200, height: 90 }, { left: 0, top: 110, width: 200, height: 90 }];
  directions.children[0].getBoundingClientRect = () => upBox;
  directions.children[1].getBoundingClientRect = () => downBox;
  directions.dispatch('pointermove', { pointerId: 9, clientX: 100, clientY: 20 });
  assert.deepEqual(sentMasks, [], 'a pointer that never pressed holds nothing');
  directions.dispatch('pointerdown', { pointerId: 9, clientX: 100, clientY: 20 });
  directions.dispatch('pointermove', { pointerId: 9, clientX: 100, clientY: 180 });
  directions.dispatch('pointerup', { pointerId: 9 });
  assert.deepEqual(sentMasks, [REMOTE_ACTION.MOVE_UP, REMOTE_ACTION.MOVE_DOWN, 0]);

  // Leaving the page lets go for good: the same mouse coming back over the pad steers nothing.
  directions.dispatch('pointerdown', { pointerId: 1, clientX: 100, clientY: 20 });
  windowTarget.dispatch('blur');
  sentMasks.length = 0;
  directions.dispatch('pointermove', { pointerId: 1, clientX: 100, clientY: 180 });
  assert.deepEqual(sentMasks, []);

  // A phone that takes a touch for itself reports no lift. The next finger holds only its own
  // control, and once no finger is left nothing is held.
  const finger = (pointerId, clientY) => {
    windowTarget.dispatch('pointerdown', { pointerId, pointerType: 'touch' });
    directions.dispatch('pointerdown', { pointerId, clientX: 100, clientY });
  };
  finger(21, 20);
  windowTarget.dispatch('touchstart', { type: 'touchstart', touches: [{}] });
  assert.equal(sentMasks.at(-1), REMOTE_ACTION.MOVE_UP);
  finger(22, 180);
  windowTarget.dispatch('touchstart', { type: 'touchstart', touches: [{}, {}] });
  assert.equal(sentMasks.at(-1), REMOTE_ACTION.MOVE_UP | REMOTE_ACTION.MOVE_DOWN, 'two fingers hold two controls');
  windowTarget.dispatch('touchend', { type: 'touchend', touches: [{}] });
  assert.equal(sentMasks.at(-1), REMOTE_ACTION.MOVE_UP | REMOTE_ACTION.MOVE_DOWN, 'one finger is still down');
  finger(23, 180);
  windowTarget.dispatch('touchstart', { type: 'touchstart', touches: [{}] });
  assert.equal(sentMasks.at(-1), REMOTE_ACTION.MOVE_DOWN, 'the lost Up is let go');
  windowTarget.dispatch('touchcancel', { type: 'touchcancel', touches: [] });
  assert.equal(sentMasks.at(-1), 0, 'no finger, nothing held');
  directions.dispatch('pointerdown', { pointerId: 1, clientX: 100, clientY: 20 });
  finger(24, 180);
  windowTarget.dispatch('touchstart', { type: 'touchstart', touches: [{}] });
  windowTarget.dispatch('touchend', { type: 'touchend', touches: [] });
  assert.equal(sentMasks.at(-1), REMOTE_ACTION.MOVE_UP, 'a mouse still holds what it pressed');
  directions.dispatch('pointerup', { pointerId: 1 });

  joinUi.destroy();

  // Mid-join disconnect ('session-closed') must not surface an alert in #join-error.
  joinError.hidden = true;
  joinError.textContent = '';
  const cancelUi = mountJoinController(root, {
    origin: 'https://beinsiculous.com',
    search: '',
    storage: null,
    windowTarget: new FakeElement('window'),
    documentTarget,
    vibrate: null,
    createGuestRoomSession(sessionOptions) {
      return {
        connect() {
          sessionOptions.onClosed('guest-left');
          const error = new Error('Guest room session was disconnected before joining.');
          error.code = 'session-closed';
          return Promise.reject(error);
        },
        disconnect() {},
      };
    },
  });
  await cancelUi.joinRoom('K9M4P');
  assert.equal(joinError.hidden, true);
  assert.equal(joinError.textContent, '');
});

function roomHarness({ pending, brokenRelease = false } = {}) {
  const { root, elements } = createFakeHostRoot({
    game: 'toast-busters', title: 'Toast Busters', maxPlayers: 2, hostPlaysLocally: true,
  });
  const sessions = [];
  const occupied = [];
  const input = [];
  const messages = [];
  let picture;
  const boot = {
    set_remote_player_input(...values) { input.push(values); },
    set_room_guests(...seats) { occupied.push(seats); },
  };
  const host = mountHostPartyRoom(root, {
    createGameBroadcast(options) {
      picture = options;
      return {
        start() {},
        stop() {
          if (brokenRelease) options.onPictureError('Reload the game if player names stay hidden.');
        },
      };
    },
    eventTarget: new FakeElement('window'),
    documentTarget: { createElement: (tag) => new FakeElement(tag) },
    createHostRoomSession(events) {
      const room = {
        roomCode: 'K9M4P', locked: false, maxSeats: 2, hostPlaysLocally: true,
        seats: [{ seat: 1, peerId: 'peer_1', transport: 'relay' }],
      };
      const session = {
        events,
        async open() { return sessions.length === 1 && pending ? pending : room; },
        getState() { return room; },
        sendToSeat(...args) { messages.push(args); },
        endRoom() {
          for (const { seat } of room.seats) events.onSeatCleared(seat);
          events.onClosed('host-ended');
        },
        seat(...numbers) {
          room.seats = numbers.map((seat) => ({ seat, peerId: String(seat), transport: 'webrtc' }));
          events.onRoomState(room);
          for (const seat of numbers) events.onGuestIdentity(String(seat), { seq: 0, code: `G${seat}`, color: null, look: null });
        },
      };
      sessions.push(session);
      return session;
    },
  });
  return { host, elements, sessions, boot, occupied, input, messages, get picture() { return picture; } };
}

test('only an accepted guest can cancel the grip in their seat', async () => {
  const { host, sessions, boot, messages } = roomHarness();
  const cancellations = [];
  boot.cancel_remote_grip = (seat) => cancellations.push(seat);
  boot.local_players = () => JSON.stringify([{ seat: 0, label: 'HO', color: null }]);
  host.notifyGameBooted(boot);
  await host.startRoom();
  const { events } = sessions[0];
  events.onInputInterrupted(1);
  events.onGuestIdentity('peer_1', { seq: 0, code: 'HO', color: null, look: null });
  assert.match(JSON.stringify(messages), /code-taken/);
  events.onInputInterrupted(1);
  assert.deepEqual(cancellations, []);
  events.onGuestIdentity('peer_1', { seq: 1, code: 'GG', color: null, look: null });
  events.onInputInterrupted(1);
  assert.deepEqual(cancellations, [1]);
  host.destroy();
});

test('an idle guest keeps their assigned seat through boot, transport changes and input silence', async () => {
  const { host, elements, sessions, boot, occupied, input } = roomHarness();
  await host.startRoom();
  assert.deepEqual(occupied, []);
  const [first] = sessions;
  first.seat(1);
  host.notifyGameBooted(boot);
  assert.deepEqual(occupied.at(-1), [false, true]);
  first.events.onRemoteInput(1, 0, 0, 0);
  assert.deepEqual(input, [[1, 0, 0, 0]]);
  assert.deepEqual(occupied.at(-1), [false, true]);
  first.seat();
  assert.deepEqual(occupied.at(-1), [false, false]);
  first.seat(0, 1);
  assert.deepEqual(occupied.at(-1), [true, true]);
  elements.endButton.dispatch('click');
  assert.deepEqual(occupied.at(-1), [false, false]);
  await host.startRoom();
  sessions[1].seat(1);
  first.seat(0);
  assert.deepEqual(occupied.at(-1), [false, true]);
  first.events.onRemoteInput(0, 1, 0, 0);
  assert.deepEqual(input, [[1, 0, 0, 0]]);
  host.destroy();
  assert.deepEqual(occupied.at(-1), [false, false]);
  assert.equal(elements.panel.hidden, true);
});

test('a failed game boot clears membership and late room messages cannot reclaim a seat', async () => {
  const { host, elements, sessions, boot, occupied } = roomHarness();
  host.notifyGameBooted(boot);
  await host.startRoom();
  assert.deepEqual(occupied.at(-1), [false, false], 'a guest who has not said who they are');
  sessions[0].seat(1);
  assert.deepEqual(occupied.at(-1), [false, true]);
  host.notifyGameBootFailed();
  sessions[0].seat(1);
  assert.deepEqual(occupied.at(-1), [false, false]);
  assert.equal(elements.panel.hidden, true);
});

for (const result of ['reject', 'resolve']) {
  test(`a cancelled room cannot change the next room when its open promise settles by ${result}`, async () => {
    const deferred = Promise.withResolvers();
    const { host, elements, sessions, boot, occupied } = roomHarness({ pending: deferred.promise });
    host.notifyGameBooted(boot);
    const first = host.startRoom();
    sessions[0].endRoom();
    await host.startRoom();
    sessions[1].seat(0);
    if (result === 'resolve') deferred.resolve(sessions[0].getState());
    else deferred.reject(new Error('cancelled'));
    await first;
    assert.deepEqual(occupied.at(-1), [true, false]);
    assert.equal(elements.panel.hidden, false);
    assert.equal(elements.errorLine.hidden, true);
    host.destroy();
  });
}

test('a failed optional seat export cannot break room cleanup', async () => {
  const { host, elements, boot } = roomHarness();
  host.notifyGameBooted(boot);
  await host.startRoom();
  boot.set_room_guests = () => { throw new Error('terminated instance'); };
  host.destroy();
  assert.equal(elements.panel.hidden, true);
  assert.equal(elements.openButton.disabled, false);
});

test('a room refuses an occupied seat if a supported game cannot reserve it', async () => {
  const { host, elements, boot } = roomHarness();
  boot.set_room_guests = () => { throw new Error('unavailable'); };
  host.notifyGameBooted(boot);
  await host.startRoom();
  assert.equal(elements.panel.hidden, true);
  assert.equal(elements.openButton.disabled, false);
  assert.equal(elements.errorLine.hidden, false);
  assert.match(elements.errorLine.textContent, /guest seat/);
});

test('older bundles without the optional seat export still receive direct controller input', async () => {
  const { host, elements, boot, sessions, input } = roomHarness();
  delete boot.set_room_guests;
  host.notifyGameBooted(boot);
  await host.startRoom();
  sessions[0].seat(1);
  sessions[0].events.onRemoteInput(1, 1, 0, 0);
  assert.deepEqual(input, [[1, 1, 0, 0]]);
  assert.equal(elements.panel.hidden, false);
  host.destroy();
  assert.equal(elements.panel.hidden, true);
});

test('late direct guests get the current picture state and a former room cannot send an update', async () => {
  const context = roomHarness();
  const { host, sessions, boot, messages } = context;
  host.notifyGameBooted(boot);
  await host.startRoom();
  const first = context.picture;
  first.onPictureHeld(true);
  assert.deepEqual(messages, []);
  sessions[0].seat(1);
  sessions[0].events.onTransportChange(1, 'webrtc');
  first.onPictureHeld(false);
  const pictureMessages = (list) => list.filter((entry) => entry[1].data?.pictureHeld !== undefined);
  const firstPictures = pictureMessages(messages);
  for (const [index, held] of [true, false].entries()) {
    assert.deepEqual(firstPictures[index], [
      1, { v: 1, t: 'private', seat: 1, data: { pictureHeld: held, pictureRevision: index + 1 } }, { reliable: true },
    ]);
  }
  assert.deepEqual(messages.filter((entry) => entry[1].data?.analogAim !== undefined), []);
  const beforeSecond = messages.length;
  sessions[0].endRoom();
  await host.startRoom();
  sessions[1].seat(0);
  first.onPictureHeld(true);
  assert.equal(pictureMessages(messages.slice(beforeSecond)).length, 0);
  sessions[1].events.onTransportChange(0, 'webrtc');
  assert.deepEqual(pictureMessages(messages.slice(beforeSecond))[0][1].data, { pictureHeld: false, pictureRevision: 1 });
  assert.throws(() => context.picture.getPictureListener(), /Missing picture permissions/);
  host.destroy();
});

test('a game with party seats is not filmed until it can hold its picture', async () => {
  const context = roomHarness();
  const listener = () => {};
  context.host.notifyGameBooted({ set_remote_player_input() {}, set_remote_seats() {} });
  await context.host.startRoom();
  assert.throws(() => context.picture.getPictureListener(), /Missing picture permissions/);
  context.host.notifyGameBooted({ set_remote_player_input() {}, set_remote_seats() {}, set_room_picture_listener: listener });
  assert.equal(context.picture.getPictureListener(), listener);
  context.host.destroy();
});

test('recovering and leaving clear picture errors without clearing separate room errors', async () => {
  const context = roomHarness();
  const { host, sessions, boot, elements } = context;
  host.notifyGameBooted(boot);
  await host.startRoom();
  const first = context.picture;
  first.onPictureError('No picture');
  assert.equal(elements.errorLine.textContent, 'No picture');
  first.onPictureHeld(true);
  assert.equal(elements.errorLine.hidden, true);
  first.onPictureError('Lost track');
  sessions[0].events.onError(new Error('Connection failed'));
  first.onPictureHeld(false);
  assert.equal(elements.errorLine.textContent, 'Connection failed');
  first.onPictureError('No picture');
  sessions[0].endRoom();
  first.onPictureError('Late failure');
  assert.equal(elements.errorLine.hidden, true);
});

test('a delayed picture message cannot cover a newer frame or reveal a held one', async () => {
  const root = new FakeElement('div', 'join-root');
  for (const id of [
    'join-panel', 'join-form', 'room-code-input', 'join-submit', 'join-status', 'join-error',
    'controller-panel', 'seat-banner', 'seat-label', 'controller-game-title', 'controller-transport',
    'controller-menu', 'controller-haptics', 'controller-leave', 'controller-pad', 'controller-keyboard-hint',
    'game-view', 'game-view-video', 'game-view-note', 'controller-sound', 'controller-picture',
  ]) root.append(new FakeElement('div', id));
  const video = root.querySelector('#game-view-video');
  const sessions = [];
  const guest = mountJoinController(root, {
    origin: 'https://beinsiculous.com',
    storage: null,
    windowTarget: new FakeElement('window'),
    documentTarget: Object.assign(new FakeElement('document'), { createElement: tag => new FakeElement(tag) }),
    search: '',
    createGuestRoomSession(events) {
      sessions.push(events);
      return {
        async connect() {
          return { roomCode: 'K9M4P', seat: 1, game: 'tong', transport: 'webrtc', controller: { title: 'Tong' } };
        },
        setInputState() {},
        releaseAllInputs() {},
        disconnect() {},
      };
    },
  });
  await guest.joinRoom('K9M4P');
  const picture = (session, revision, held) => session.onPrivate({
    data: { pictureHeld: held, pictureRevision: revision },
  });
  picture(sessions[0], 2, false);
  picture(sessions[0], 1, true);
  assert.equal(video.style.opacity, '');
  picture(sessions[0], 4, true);
  picture(sessions[0], 3, false);
  picture(sessions[0], 4, false);
  picture(sessions[0], Infinity, false);
  assert.equal(video.style.opacity, '0');
  sessions[0].onClosed('host-ended');
  await guest.joinRoom('K9M4P');
  picture(sessions[1], 1, true);
  picture(sessions[0], 5, false);
  assert.equal(video.style.opacity, '0');
  sessions[1].onClosed('host-ended');
  guest.destroy();
});

test('a thumb on a cross holds the direction it is over, and two of them only where the game reads diagonals', () => {
  const { directions } = resolveControllerLayout({ layout: 'dpad-action' });
  const size = { width: 150, height: 150 };
  const { MOVE_UP, MOVE_LEFT, MOVE_RIGHT } = REMOTE_ACTION;
  const held = (x, y, pad = { mode: 'dpad' }) => directionBitsAt(directions, pad, { x, y }, size);
  assert.equal(held(0, 5), 0, 'resting on the middle means nothing yet');
  assert.equal(held(60, 10), MOVE_RIGHT);
  assert.equal(held(-40, -50), MOVE_UP);
  assert.equal(held(-40, -50, { mode: 'dpad', diagonals: true }), MOVE_UP | MOVE_LEFT);
  assert.equal(held(-20, 70, { mode: 'horizontal' }), MOVE_LEFT);
  assert.equal(held(70, -20, { mode: 'vertical' }), MOVE_UP);
});

test('dual export failure during teardown closes the room', async () => {
  const { host, sessions, boot, elements } = roomHarness();
  host.notifyGameBooted(boot);
  await host.startRoom();
  boot.clear_remote_player = boot.set_room_guests = () => { throw new Error('Terminated game'); };
  sessions[0].seat(1);
  assert.equal(elements.panel.hidden, true);
  assert.equal(elements.openButton.disabled, false);
  assert.match(elements.errorLine.textContent, /guest seat/);
});

test('room teardown reports an unsuccessful listener release', async () => {
  const { host, boot, elements } = roomHarness({ brokenRelease: true });
  host.notifyGameBooted(boot);
  await host.startRoom();
  elements.endButton.dispatch('click');
  assert.equal(elements.errorLine.hidden, false);
  assert.match(elements.errorLine.textContent, /Reload the game/);
});

test('floating stick matches shared touch-stick-v1 fixtures and FNV-1a-64 digest', () => {
  const fixtureDir = new URL('./fixtures/touch-stick-v1/', import.meta.url);
  const dirEntries = readdirSync(fixtureDir, { withFileTypes: true });
  for (const entry of dirEntries) {
    assert.ok(
      entry.isFile() && entry.name.endsWith('.json'),
      `unexpected entry in touch-stick-v1 fixture directory: ${entry.name}`
    );
  }
  const fileNames = dirEntries.map((entry) => entry.name).sort();
  assert.ok(fileNames.includes('gestures.json'));
  let digest = 14695981039346656037n;
  for (const name of fileNames) {
    const raw = readFileSync(new URL(name, fixtureDir));
    for (const byte of Buffer.concat([Buffer.from(`${name}\0`), raw, Buffer.from([0xff])])) {
      digest ^= BigInt(byte);
      digest = (digest * 1099511628211n) & ((1n << 64n) - 1n);
    }
  }
  assert.equal(digest.toString(16).padStart(16, '0'), 'e3f3862085fcd23a');

  const fixture = JSON.parse(readFileSync(new URL('gestures.json', fixtureDir), 'utf8'));
  const close = (actual, expected, label) => {
    assert.ok(Math.abs(actual - expected) <= 1e-5, `${label}: ${actual} vs ${expected}`);
  };
  close(STICK_DEAD_ZONE, fixture.constants.dead_zone, 'dead_zone');
  close(STICK_RING_FRACTION, fixture.constants.ring_fraction, 'ring_fraction');
  close(STICK_PUCK_FRACTION, fixture.constants.puck_fraction, 'puck_fraction');

  for (const testCase of fixture.cases) {
    let origin = null;
    for (const [stepIndex, step] of testCase.steps.entries()) {
      const sample = evaluateFloatingStick(testCase.bounds, origin, step.touch, testCase.aim);
      origin = sample.logicalOrigin;
      const label = `${testCase.name} step ${stepIndex}`;
      close(sample.axes[0], step.expect.axes[0], `${label} axes[0]`);
      close(sample.axes[1], step.expect.axes[1], `${label} axes[1]`);
      assert.equal(sample.deflected, step.expect.deflected, `${label} deflected`);
      close(sample.visualAnchor.x, step.expect.visual_anchor[0], `${label} anchor.x`);
      close(sample.visualAnchor.y, step.expect.visual_anchor[1], `${label} anchor.y`);
      close(sample.visualPuck.x, step.expect.visual_puck[0], `${label} puck.x`);
      close(sample.visualPuck.y, step.expect.visual_puck[1], `${label} puck.y`);
    }
  }
});

test('legacyMaskFromAxes maps AIM_HOLD and 8-way aim for older game bundles', () => {
  assert.equal(legacyMaskFromAxes(REMOTE_ACTION.AIM_HOLD, 0.8, 0.6), REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_RIGHT | REMOTE_ACTION.AIM_UP);
  assert.equal(legacyMaskFromAxes(REMOTE_ACTION.MOVE_LEFT, 0, -1), REMOTE_ACTION.MOVE_LEFT | REMOTE_ACTION.AIM_DOWN);
  assert.equal(legacyMaskFromAxes(0, 0, 0), 0);
});

test('floating stick binder enforces single owner and releases on mouse up outside element', () => {
  const windowTarget = new FakeElement('window');
  const stick = new FakeElement('div', 'stick');
  stick.getBoundingClientRect = () => ({ left: 0, top: 0, width: 132, height: 132 });
  stick.append(Object.assign(new FakeElement('span'), { className: 'pad-stick-well' }));
  stick.append(Object.assign(new FakeElement('span'), { className: 'pad-stick-puck' }));
  const events = [];
  const binder = bindFloatingStickElement(stick, {
    windowTarget,
    onChange: (id, x, y, engaged) => events.push({ kind: 'change', id, x, y, engaged }),
    onRelease: (id) => events.push({ kind: 'release', id }),
  });

  stick.dispatch('pointerdown', { pointerId: 1, pointerType: 'mouse', clientX: 66, clientY: 66, preventDefault() {} });
  // Second pointer must be ignored.
  stick.dispatch('pointerdown', { pointerId: 2, pointerType: 'mouse', clientX: 20, clientY: 20, preventDefault() {} });
  stick.dispatch('pointermove', { pointerId: 2, pointerType: 'mouse', clientX: 120, clientY: 66, buttons: 1 });
  assert.equal(events.length, 1);

  // Release outside box hits windowTarget capture listener.
  windowTarget.dispatch('pointerup', { pointerId: 1, pointerType: 'mouse', clientX: 200, clientY: 66 });
  assert.equal(events.at(-2).kind, 'change');
  assert.equal(events.at(-2).x, 1);
  assert.equal(events.at(-1).kind, 'release');
  assert.equal(events.at(-1).id, 1);
  binder.destroy();

  // Move stick clears dataset.active when dragged back to origin without lifting.
  // Use 85px (+19px, past dead zone but within travelRadius ~27px) so the floating origin stays at 66.
  const moveStick = new FakeElement('div', 'move-stick');
  moveStick.getBoundingClientRect = () => ({ left: 0, top: 0, width: 132, height: 132 });
  const moveBinder = bindFloatingStickElement(moveStick, { windowTarget, latchEngagement: false });
  moveStick.dispatch('pointerdown', { pointerId: 3, pointerType: 'mouse', clientX: 66, clientY: 66, preventDefault() {} });
  moveStick.dispatch('pointermove', { pointerId: 3, pointerType: 'mouse', clientX: 85, clientY: 66, buttons: 1 });
  assert.equal(moveStick.dataset.active, 'true');
  moveStick.dispatch('pointermove', { pointerId: 3, pointerType: 'mouse', clientX: 66, clientY: 66, buttons: 1 });
  assert.equal(moveStick.dataset.active, 'false');
  moveBinder.destroy();

  // Aim stick keeps dataset.active latched across return to origin.
  const aimStick = new FakeElement('div', 'aim-stick');
  aimStick.getBoundingClientRect = () => ({ left: 0, top: 0, width: 132, height: 132 });
  const aimBinder = bindFloatingStickElement(aimStick, { windowTarget, latchEngagement: true });
  aimStick.dispatch('pointerdown', { pointerId: 4, pointerType: 'mouse', clientX: 66, clientY: 66, preventDefault() {} });
  aimStick.dispatch('pointermove', { pointerId: 4, pointerType: 'mouse', clientX: 85, clientY: 66, buttons: 1 });
  assert.equal(aimStick.dataset.active, 'true');
  aimStick.dispatch('pointermove', { pointerId: 4, pointerType: 'mouse', clientX: 66, clientY: 66, buttons: 1 });
  assert.equal(aimStick.dataset.active, 'true');
  aimBinder.destroy();
});

async function makeGestureHarness(analogAim, game = 'tong') {
  const root = new FakeElement('div', 'join-root');
  for (const id of [
    'join-panel', 'join-form', 'room-code-input', 'join-submit', 'join-status', 'join-error',
    'controller-panel', 'seat-banner', 'seat-label', 'controller-game-title', 'controller-transport',
    'controller-menu', 'controller-sticks', 'controller-haptics', 'controller-leave', 'controller-pad', 'controller-keyboard-hint',
    'game-view', 'game-view-video', 'game-view-note', 'controller-sound', 'controller-picture',
  ]) root.append(new FakeElement('div', id));
  const windowTarget = new FakeElement('window');
  const published = [];
  const controller = game === 'bratdog' ? {
    layout: 'dpad-action', title: 'Bratdog', actions: [{ action: 'action-1', label: 'Start' }],
  } : {
    layout: 'move-aim-action',
    title: 'Tong',
    actions: [{ action: 'action-1', label: 'Grip' }],
    ...(analogAim ? { analogAim: true } : {}),
  };
  const memoryStorage = new Map();
  const guest = mountJoinController(root, {
    origin: 'https://beinsiculous.com',
    storage: {
      getItem: (key) => memoryStorage.get(key) ?? null,
      setItem: (key, value) => memoryStorage.set(key, value),
    },
    windowTarget,
    documentTarget: Object.assign(new FakeElement('document'), { createElement: (tag) => new FakeElement(tag) }),
    search: '',
    createGuestRoomSession() {
      return {
        async connect() {
          return { roomCode: 'K9M4P', seat: 1, game, transport: 'webrtc', controller };
        },
        setInputState(state) { published.push(state); },
        releaseAllInputs() { published.push({ actionMask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 }); },
        disconnect() {},
      };
    },
  });
  await guest.joinRoom('K9M4P');
  return { root, windowTarget, published, guest };
}

test('join controller enables twin sticks only with analogAim, keeps stick axes across Grip, reconciles lost thumbs, and resets on toggle', async () => {
  // Pre-deploy host omitting analogAim stays on D-pads with toggle hidden.
  const oldHost = await makeGestureHarness(false);
  assert.equal(oldHost.root.querySelector('#controller-pad').dataset.style, 'dpads');
  assert.equal(oldHost.root.querySelector('#controller-sticks').hidden, true);
  oldHost.guest.destroy();

  // Modern host gets Twin Sticks by default.
  const modern = await makeGestureHarness(true);
  const pad = modern.root.querySelector('#controller-pad');
  const toggle = modern.root.querySelector('#controller-sticks');
  assert.equal(pad.dataset.style, 'sticks');
  assert.equal(toggle.hidden, false);

  const [moveStick, aimStick] = pad.children.slice(0, 2);
  moveStick.getBoundingClientRect = () => ({ left: 0, top: 0, width: 132, height: 132 });
  aimStick.getBoundingClientRect = () => ({ left: 200, top: 0, width: 132, height: 132 });
  const gripButton = pad.children[2].children[0];

  modern.windowTarget.dispatch('pointerdown', { pointerId: 11, pointerType: 'touch', clientX: 66, clientY: 66 });
  moveStick.dispatch('pointerdown', { pointerId: 11, pointerType: 'touch', clientX: 66, clientY: 66, preventDefault() {} });
  modern.windowTarget.dispatch('touchstart', {
    touches: [{ identifier: 101, clientX: 66, clientY: 66 }],
    changedTouches: [{ identifier: 101, clientX: 66, clientY: 66 }],
  });
  moveStick.dispatch('pointermove', { pointerId: 11, pointerType: 'touch', clientX: 120, clientY: 66 });

  modern.windowTarget.dispatch('pointerdown', { pointerId: 12, pointerType: 'touch', clientX: 266, clientY: 66 });
  aimStick.dispatch('pointerdown', { pointerId: 12, pointerType: 'touch', clientX: 266, clientY: 66, preventDefault() {} });
  modern.windowTarget.dispatch('touchstart', {
    touches: [{ identifier: 101, clientX: 120, clientY: 66 }, { identifier: 102, clientX: 266, clientY: 66 }],
    changedTouches: [{ identifier: 102, clientX: 266, clientY: 66 }],
  });
  aimStick.dispatch('pointermove', { pointerId: 12, pointerType: 'touch', clientX: 266, clientY: 10 });

  // Pressing Grip must preserve both held stick axes.
  gripButton.dispatch('pointerdown', { pointerId: 13, preventDefault() {} });
  const withGrip = modern.published.at(-1);
  assert.ok(withGrip.moveX > 0.9, 'Grip must not erase move stick');
  assert.ok(withGrip.aimY > 0.9, 'Grip must not erase aim stick');
  assert.equal(withGrip.actionMask & (REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD), REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD);

  // Losing only touch 102 releases aim stick while preserving move stick 101.
  modern.windowTarget.dispatch('touchend', { touches: [{ identifier: 101, clientX: 120, clientY: 66 }] });
  const afterLostAim = modern.published.at(-1);
  assert.ok(afterLostAim.moveX > 0.9, 'remaining move thumb stays active');
  assert.equal(afterLostAim.aimY, 0, 'lost aim thumb releases');
  assert.equal(afterLostAim.actionMask & REMOTE_ACTION.AIM_HOLD, 0);

  modern.windowTarget.dispatch('touchcancel', { touches: [] });
  gripButton.dispatch('pointerup', { pointerId: 13 });
  const start = (element, pointerId, clientX, other = []) => {
    const point = { pointerId, pointerType: 'touch', clientX, clientY: 66, preventDefault() {} };
    modern.windowTarget.dispatch('pointerdown', point);
    element.dispatch('pointerdown', point);
    const touch = { identifier: pointerId, clientX, clientY: 66 };
    modern.windowTarget.dispatch('touchstart', { touches: [...other, touch], changedTouches: [touch] });
    return touch;
  };
  const grip = start(gripButton, 51, 150);
  start(moveStick, 52, 66, [grip]);
  moveStick.dispatch('pointermove', { pointerId: 52, clientX: 120, clientY: 66 });
  const count = modern.published.length;
  modern.windowTarget.dispatch('touchcancel', { touches: [] });
  assert.equal(modern.published.length, count + 1);
  assert.equal(modern.published.at(-1).interrupted, true);
  for (const type of ['touchend', 'touchcancel']) {
    const aimed = start(aimStick, 53, 266);
    aimStick.dispatch('pointermove', { pointerId: 53, clientX: 266, clientY: 10 });
    assert.ok(modern.published.at(-1).actionMask & REMOTE_ACTION.AIM_HOLD);
    modern.windowTarget.dispatch(type, { type, touches: [], changedTouches: [aimed] });
    assert.equal(Boolean(modern.published.at(-1).interrupted), type === 'touchcancel');
  }
  const lostGrip = start(gripButton, 54, 150);
  const liftedAim = start(aimStick, 55, 266, [lostGrip]);
  aimStick.dispatch('pointermove', { pointerId: 55, clientX: 266, clientY: 10 });
  modern.windowTarget.dispatch('touchend', { type: 'touchend', touches: [], changedTouches: [liftedAim] });
  assert.equal(modern.published.at(-1).actionMask, 0);
  assert.equal(Boolean(modern.published.at(-1).interrupted), false);
  gripButton.dispatch('keydown', { code: 'Space', preventDefault() {} });
  gripButton.dispatch('blur', {});
  assert.equal(modern.published.at(-1).interrupted, true);

  // Toggling to D-pads clears held state and switches DOM.
  toggle.dispatch('click', { detail: 1 });
  assert.deepEqual(modern.published.at(-1), { actionMask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 });
  assert.equal(pad.dataset.style, 'dpads');
  modern.guest.destroy();
});

test('twin sticks expose accessible keyboard and click-operable directional buttons inside each stick', async () => {
  const root = new FakeElement('div', 'join-root');
  for (const id of [
    'join-panel', 'join-form', 'room-code-input', 'join-submit', 'join-status', 'join-error',
    'controller-panel', 'seat-banner', 'seat-label', 'controller-game-title', 'controller-transport',
    'controller-menu', 'controller-sticks', 'controller-haptics', 'controller-leave', 'controller-pad', 'controller-keyboard-hint',
    'game-view', 'game-view-video', 'game-view-note', 'controller-sound', 'controller-picture',
  ]) root.append(new FakeElement('div', id));
  const published = [];
  const timers = [];
  const memoryStorage = new Map();
  const windowTarget = new FakeElement('window');
  const guest = mountJoinController(root, {
    origin: 'https://beinsiculous.com',
    storage: {
      getItem: (key) => memoryStorage.get(key) ?? null,
      setItem: (key, value) => memoryStorage.set(key, value),
    },
    windowTarget,
    documentTarget: Object.assign(new FakeElement('document'), { createElement: (tag) => new FakeElement(tag) }),
    search: '',
    setTimer(callback, delayMs) {
      const entry = { callback, delayMs, cleared: false };
      timers.push(entry);
      return entry;
    },
    clearTimer(entry) {
      if (entry) entry.cleared = true;
    },
    createGuestRoomSession() {
      return {
        async connect() {
          return {
            roomCode: 'K9M4P',
            seat: 1,
            game: 'tong',
            transport: 'webrtc',
            controller: {
              layout: 'move-aim-action',
              analogAim: true,
              title: 'Tong',
              actions: [{ action: 'action-1', label: 'Grip' }],
            },
          };
        },
        setInputState(state) { published.push(state); },
        releaseAllInputs() { published.push({ actionMask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 }); },
        disconnect() {},
      };
    },
  });

  await guest.joinRoom('K9M4P');
  const [moveStick, aimStick] = root.querySelector('#controller-pad').children.slice(0, 2);
  const moveButtons = moveStick.children.filter((child) => child.className === 'pad-stick-assist');
  const aimButtons = aimStick.children.filter((child) => child.className === 'pad-stick-assist');
  assert.deepEqual(moveButtons.map((button) => button.textContent), ['Move up', 'Move left', 'Move right', 'Move down']);
  assert.deepEqual(aimButtons.map((button) => button.textContent), ['Aim up', 'Aim left', 'Aim right', 'Aim down']);

  // Keyboard hold and release on Move up and Aim up.
  const moveUp = moveButtons[0];
  const aimUp = aimButtons[0];
  moveUp.dispatch('keydown', { code: 'Space', repeat: false, preventDefault() {}, stopPropagation() {} });
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.MOVE_UP, REMOTE_ACTION.MOVE_UP);
  moveUp.dispatch('keyup', { code: 'Space', preventDefault() {}, stopPropagation() {} });
  assert.equal(published.at(-1).actionMask, 0);

  aimUp.dispatch('keydown', { code: 'Enter', repeat: false, preventDefault() {}, stopPropagation() {} });
  assert.equal(published.at(-1).aimY, 1);
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.AIM_HOLD, 0, 'aiming by button never grips');
  aimUp.dispatch('keyup', { code: 'Enter', preventDefault() {}, stopPropagation() {} });
  assert.equal(published.at(-1).aimY, 0);
  assert.equal(published.at(-1).actionMask, 0);

  // Bare click pulse (screen reader / switch activation) drives aim, never the grip, then releases.
  timers.length = 0;
  const aimDown = aimButtons[3];
  aimDown.dispatch('click', { stopPropagation() {} });
  assert.equal(published.at(-1).aimY, -1);
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.AIM_HOLD, 0, 'aiming by button never grips');
  const pulse = timers.find((entry) => entry.delayMs === 120 && !entry.cleared);
  assert.ok(pulse, 'aim assist click schedules release pulse');
  pulse.callback();
  assert.equal(published.at(-1).aimY, 0);
  assert.equal(published.at(-1).actionMask, 0);

  // Pointer release outside an aim-assist button still releases the axes.
  aimUp.dispatch('pointerdown', { pointerId: 77, pointerType: 'mouse', preventDefault() {}, stopPropagation() {} });
  assert.equal(published.at(-1).aimY, 1);
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.AIM_HOLD, 0, 'aiming by button never grips');
  windowTarget.dispatch('pointerup', { pointerId: 77, pointerType: 'mouse' });
  assert.equal(published.at(-1).aimY, 0);
  assert.equal(published.at(-1).actionMask, 0);
  assert.equal(aimUp.dataset.pressed, 'false');

  // Window blur while an aim-assist button is held clears its pressed state and aria-pressed.
  aimUp.dispatch('keydown', { code: 'Enter', repeat: false, preventDefault() {}, stopPropagation() {} });
  assert.equal(aimUp.dataset.pressed, 'true');
  windowTarget.dispatch('blur');
  assert.equal(aimUp.dataset.pressed, 'false');
  assert.equal(aimUp.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(published.at(-1), { actionMask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 });

  // Clearing while a click pulse is pending cancels the timer and resets visuals.
  timers.length = 0;
  aimDown.dispatch('click', { stopPropagation() {} });
  assert.equal(aimDown.dataset.pressed, 'true');
  root.querySelector('#controller-sticks').dispatch('click', { detail: 1 });
  assert.equal(aimDown.dataset.pressed, 'false');
  assert.deepEqual(published.at(-1), { actionMask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 });
  guest.destroy();
});

test('join controller still mounts, joins, and toggles when globalThis.localStorage throws SecurityError', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new DOMException('Blocked by privacy policy', 'SecurityError');
    },
  });
  try {
    const root = new FakeElement('div', 'join-root');
    for (const id of [
      'join-panel', 'join-form', 'room-code-input', 'join-submit', 'join-status', 'join-error',
      'controller-panel', 'seat-banner', 'seat-label', 'controller-game-title', 'controller-transport',
      'controller-menu', 'controller-sticks', 'controller-haptics', 'controller-leave', 'controller-pad', 'controller-keyboard-hint',
      'game-view', 'game-view-video', 'game-view-note', 'controller-sound', 'controller-picture',
    ]) root.append(new FakeElement('div', id));
    const guest = mountJoinController(root, {
      origin: 'https://beinsiculous.com',
      windowTarget: new FakeElement('window'),
      documentTarget: Object.assign(new FakeElement('document'), { createElement: (tag) => new FakeElement(tag) }),
      search: '',
      createGuestRoomSession() {
        return {
          async connect() {
            return {
              roomCode: 'K9M4P',
              seat: 1,
              game: 'tong',
              transport: 'webrtc',
              controller: {
                layout: 'move-aim-action',
                title: 'Tong',
                analogAim: true,
                actions: [{ action: 'action-1', label: 'Grip' }],
              },
            };
          },
          setInputState() {},
          releaseAllInputs() {},
          disconnect() {},
        };
      },
    });
    assert.ok(guest, 'mountJoinController must survive blocked localStorage');
    await guest.joinRoom('K9M4P');
    const pad = root.querySelector('#controller-pad');
    const toggle = root.querySelector('#controller-sticks');
    assert.equal(pad.dataset.style, 'sticks');
    toggle.dispatch('click', { detail: 1 });
    assert.equal(pad.dataset.style, 'dpads');
    guest.destroy();
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});

test('non-twin-stick host omits analogAim and guest preserves held controls on analogAim false', async () => {
  const { root: hostRoot } = createFakeHostRoot({
    game: 'food-pyramid',
    title: 'Food Pyramid',
    layout: 'dpad-action',
    maxPlayers: 2,
    hostPlaysLocally: true,
  });
  let createdController = null;
  const hostUi = mountHostPartyRoom(hostRoot, {
    eventTarget: new FakeElement('window'),
    documentTarget: { createElement: (tag) => new FakeElement(tag) },
    createHostRoomSession(options) {
      createdController = options.controller;
      return {
        open: async () => ({ roomCode: 'K9M4P', locked: false, maxSeats: 2, hostPlaysLocally: true, seats: [] }),
        getState: () => ({ locked: false, maxSeats: 2, hostPlaysLocally: true, seats: [] }),
        endRoom() {},
      };
    },
  });
  await hostUi.startRoom();
  assert.equal(createdController.analogAim, false);
  hostUi.destroy();

  const root = new FakeElement('div', 'join-root');
  for (const id of [
    'join-panel', 'join-form', 'room-code-input', 'join-submit', 'join-status', 'join-error',
    'controller-panel', 'seat-banner', 'seat-label', 'controller-game-title', 'controller-transport',
    'controller-menu', 'controller-sticks', 'controller-haptics', 'controller-leave', 'controller-pad', 'controller-keyboard-hint',
    'game-view', 'game-view-video', 'game-view-note', 'controller-sound', 'controller-picture',
  ]) root.append(new FakeElement('div', id));
  const published = [];
  let sessionEvents = null;
  const guest = mountJoinController(root, {
    origin: 'https://beinsiculous.com',
    storage: null,
    windowTarget: new FakeElement('window'),
    documentTarget: Object.assign(new FakeElement('document'), { createElement: (tag) => new FakeElement(tag) }),
    search: '',
    createGuestRoomSession(events) {
      sessionEvents = events;
      return {
        async connect() {
          return {
            roomCode: 'K9M4P',
            seat: 1,
            game: 'food-pyramid',
            transport: 'webrtc',
            controller: {
              layout: 'dpad-action',
              title: 'Food Pyramid',
              analogAim: true,
              actions: [{ action: 'action-1', label: 'Eat' }],
            },
          };
        },
        setInputState(state) { published.push(state); },
        releaseAllInputs() { published.push({ actionMask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 }); },
        disconnect() {},
      };
    },
  });
  await guest.joinRoom('K9M4P');
  const pad = root.querySelector('#controller-pad');
  const originalGroup = pad.children[0];
  const upButton = originalGroup.children[0];
  upButton.dispatch('pointerdown', { pointerId: 1, preventDefault() {} });
  const heldBefore = published.at(-1);
  assert.notEqual(heldBefore.actionMask, 0);

  sessionEvents.onPrivate({ data: { analogAim: false } });
  assert.equal(pad.children[0], originalGroup, 'non-twin-stick DOM must not rebuild');
  assert.deepEqual(published.at(-1), heldBefore, 'held button must remain active');
  guest.destroy();
});

test('host sends analogAim false immediately on seat admission after a legacy bundle boots', async () => {
  const { root: hostRoot } = createFakeHostRoot({
    game: 'tong',
    title: 'Tong',
    layout: 'move-aim-action',
    maxPlayers: 2,
    hostPlaysLocally: true,
    actions: [{ action: 'action-1', label: 'Grip' }],
  });
  let sessionOptions = null;
  const sent = [];
  const hostUi = mountHostPartyRoom(hostRoot, {
    initialBootState: 'booting',
    eventTarget: new FakeElement('window'),
    documentTarget: { createElement: (tag) => new FakeElement(tag) },
    createHostRoomSession(options) {
      sessionOptions = options;
      return {
        open: async () => ({ roomCode: 'K9M4P', locked: false, maxSeats: 2, hostPlaysLocally: true, seats: [] }),
        getState: () => ({ locked: false, maxSeats: 2, hostPlaysLocally: true, seats: [] }),
        sendToSeat: (seat, envelope) => sent.push({ seat, envelope }),
        endRoom: () => options.onClosed('host-ended'),
      };
    },
  });
  await hostUi.startRoom();
  assert.equal(sessionOptions.controller.analogAim, true);
  // Legacy bundle without set_remote_player_axes finishes booting while room is empty.
  hostUi.notifyGameBooted({ set_remote_player_input() {} });
  assert.equal(sent.length, 0);
  // Guest joins before any transport change fires.
  sessionOptions.onRoomState({
    locked: false,
    maxSeats: 2,
    hostPlaysLocally: true,
    seats: [{ seat: 1, peerId: 'guest_late', transport: 'connecting' }],
  });
  assert.deepEqual(sent, [
    { seat: 1, envelope: { v: 1, t: 'private', seat: 1, data: { analogAim: false } } },
  ]);
  hostUi.destroy();
});

test('join controller blur and hidden visibility cancel pending swipes without flushing neutral first', async () => {
  const makeGuest = async () => {
    const root = new FakeElement('div', 'join-root');
    for (const id of [
      'join-panel', 'join-form', 'room-code-input', 'join-submit', 'join-status', 'join-error',
      'controller-panel', 'seat-banner', 'seat-label', 'controller-game-title', 'controller-transport',
      'controller-menu', 'controller-sticks', 'controller-haptics', 'controller-leave', 'controller-pad', 'controller-keyboard-hint',
      'game-view', 'game-view-video', 'game-view-note', 'controller-sound', 'controller-picture',
    ]) root.append(new FakeElement('div', id));
    const windowTarget = new FakeElement('window');
    const documentTarget = Object.assign(new FakeElement('document'), {
      hidden: false,
      createElement: (tag) => new FakeElement(tag),
    });
    const calls = [];
    const guest = mountJoinController(root, {
      origin: 'https://beinsiculous.com',
      storage: null,
      windowTarget,
      documentTarget,
      search: '',
      createGuestRoomSession() {
        return {
          async connect() {
            return {
              roomCode: 'K9M4P',
              seat: 1,
              game: 'tong',
              transport: 'webrtc',
              controller: {
                layout: 'move-aim-action',
                title: 'Tong',
                analogAim: true,
                actions: [{ action: 'action-1', label: 'Grip' }],
              },
            };
          },
          setInputState(state) { calls.push({ kind: 'set', state }); },
          releaseAllInputs() { calls.push({ kind: 'releaseAll' }); },
          disconnect() {},
        };
      },
    });
    await guest.joinRoom('K9M4P');
    const moveStick = root.querySelector('#controller-pad').children[0];
    moveStick.getBoundingClientRect = () => ({ left: 0, top: 0, width: 132, height: 132 });
    return { windowTarget, documentTarget, calls, moveStick, guest };
  };

  for (const trigger of ['blur', 'visibilitychange']) {
    const scenario = await makeGuest();
    scenario.moveStick.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 66, clientY: 66, preventDefault() {} });
    scenario.moveStick.dispatch('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 120, clientY: 66 });
    const countBefore = scenario.calls.length;
    if (trigger === 'blur') {
      scenario.windowTarget.dispatch('blur', {});
    } else {
      scenario.documentTarget.hidden = true;
      scenario.documentTarget.dispatch('visibilitychange', {});
    }
    assert.deepEqual(
      scenario.calls.slice(countBefore),
      [{ kind: 'releaseAll' }],
      `${trigger} must call releaseAllInputs without publishing a neutral release flush first`
    );
    scenario.guest.destroy();
  }
});

test('onPrivate analogAim=false arriving before connect resolves is not overwritten by initialState', async () => {
  const root = new FakeElement('div', 'join-root');
  for (const id of [
    'join-panel', 'join-form', 'room-code-input', 'join-submit', 'join-status', 'join-error',
    'controller-panel', 'seat-banner', 'seat-label', 'controller-game-title', 'controller-transport',
    'controller-menu', 'controller-sticks', 'controller-haptics', 'controller-leave', 'controller-pad', 'controller-keyboard-hint',
    'game-view', 'game-view-video', 'game-view-note', 'controller-sound', 'controller-picture',
  ]) root.append(new FakeElement('div', id));
  const guest = mountJoinController(root, {
    origin: 'https://beinsiculous.com',
    storage: null,
    windowTarget: new FakeElement('window'),
    documentTarget: Object.assign(new FakeElement('document'), { createElement: (tag) => new FakeElement(tag) }),
    search: '',
    createGuestRoomSession(events) {
      return {
        async connect() {
          events.onPrivate({ data: { analogAim: false } });
          return {
            roomCode: 'K9M4P',
            seat: 1,
            game: 'tong',
            transport: 'webrtc',
            controller: {
              layout: 'move-aim-action',
              title: 'Tong',
              analogAim: true,
              actions: [{ action: 'action-1', label: 'Grip' }],
            },
          };
        },
        setInputState() {},
        releaseAllInputs() {},
        disconnect() {},
      };
    },
  });
  await guest.joinRoom('K9M4P');
  const pad = root.querySelector('#controller-pad');
  const sticksButton = root.querySelector('#controller-sticks');
  assert.equal(pad.dataset.style, 'dpads', 'pre-resolve private analogAim=false must win');
  assert.equal(sticksButton.hidden, true);
  guest.destroy();
});

test('unmatched touch pointerdown and pointercancel do not poison two-thumb pairing', async () => {
  const root = new FakeElement('div', 'join-root');
  for (const id of [
    'join-panel', 'join-form', 'room-code-input', 'join-submit', 'join-status', 'join-error',
    'controller-panel', 'seat-banner', 'seat-label', 'controller-game-title', 'controller-transport',
    'controller-menu', 'controller-sticks', 'controller-haptics', 'controller-leave', 'controller-pad', 'controller-keyboard-hint',
    'game-view', 'game-view-video', 'game-view-note', 'controller-sound', 'controller-picture',
  ]) root.append(new FakeElement('div', id));
  const windowTarget = new FakeElement('window');
  const documentTarget = Object.assign(new FakeElement('document'), { createElement: (tag) => new FakeElement(tag) });
  const published = [];
  const guest = mountJoinController(root, {
    origin: 'https://beinsiculous.com',
    storage: null,
    windowTarget,
    documentTarget,
    search: '',
    createGuestRoomSession() {
      return {
        async connect() {
          return {
            roomCode: 'K9M4P',
            seat: 1,
            game: 'tong',
            transport: 'webrtc',
            controller: {
              layout: 'move-aim-action',
              title: 'Tong',
              analogAim: true,
              actions: [{ action: 'action-1', label: 'Grip' }],
            },
          };
        },
        setInputState(state) { published.push(state); },
        releaseAllInputs() {},
        disconnect() {},
      };
    },
  });
  await guest.joinRoom('K9M4P');
  const pad = root.querySelector('#controller-pad');
  const moveStick = pad.children[0];
  const aimStick = pad.children[1];
  moveStick.getBoundingClientRect = () => ({ left: 0, top: 0, width: 132, height: 132 });
  aimStick.getBoundingClientRect = () => ({ left: 150, top: 0, width: 132, height: 132 });

  // Stale pointerdown + pointercancel with no touchstart at the same coordinates as moveStick.
  windowTarget.dispatch('pointerdown', { pointerId: 99, pointerType: 'touch', clientX: 66, clientY: 66 });
  windowTarget.dispatch('pointercancel', { pointerId: 99, pointerType: 'touch' });

  // Real two-thumb play: moveStick (pointerId 1, touch 10) and aimStick (pointerId 2, touch 20).
  windowTarget.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 66, clientY: 66 });
  moveStick.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 66, clientY: 66, preventDefault() {} });
  windowTarget.dispatch('touchstart', { touches: [{ identifier: 10, clientX: 66, clientY: 66 }], changedTouches: [{ identifier: 10, clientX: 66, clientY: 66 }] });
  moveStick.dispatch('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 110, clientY: 66 });

  windowTarget.dispatch('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 216, clientY: 66 });
  aimStick.dispatch('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 216, clientY: 66, preventDefault() {} });
  windowTarget.dispatch('touchstart', {
    touches: [{ identifier: 10, clientX: 110, clientY: 66 }, { identifier: 20, clientX: 216, clientY: 66 }],
    changedTouches: [{ identifier: 20, clientX: 216, clientY: 66 }],
  });
  aimStick.dispatch('pointermove', { pointerId: 2, pointerType: 'touch', clientX: 216, clientY: 20 });

  // Lifting touch 10 (move) while touch 20 (aim) remains down must release moveX cleanly.
  windowTarget.dispatch('touchend', {
    touches: [{ identifier: 20, clientX: 216, clientY: 20 }],
    changedTouches: [{ identifier: 10, clientX: 110, clientY: 66 }],
  });
  const latest = published.at(-1);
  assert.equal(latest.moveX, 0, 'move thumb must release when its touch ends');
  assert.ok((latest.actionMask & REMOTE_ACTION.AIM_HOLD) !== 0, 'aim thumb stays held');
  guest.destroy();
});

test('tabbing to an aim-assist button before keyup still releases global Space and Enter', async () => {
  const root = new FakeElement('div', 'join-root');
  for (const id of [
    'join-panel', 'join-form', 'room-code-input', 'join-submit', 'join-status', 'join-error',
    'controller-panel', 'seat-banner', 'seat-label', 'controller-game-title', 'controller-transport',
    'controller-menu', 'controller-sticks', 'controller-haptics', 'controller-leave', 'controller-pad', 'controller-keyboard-hint',
    'game-view', 'game-view-video', 'game-view-note', 'controller-sound', 'controller-picture',
  ]) root.append(new FakeElement('div', id));
  const windowTarget = new FakeElement('window');
  const documentTarget = Object.assign(new FakeElement('document'), { createElement: (tag) => new FakeElement(tag) });
  const published = [];
  const guest = mountJoinController(root, {
    origin: 'https://beinsiculous.com',
    storage: null,
    windowTarget,
    documentTarget,
    search: '',
    createGuestRoomSession() {
      return {
        async connect() {
          return {
            roomCode: 'K9M4P',
            seat: 1,
            game: 'tong',
            transport: 'webrtc',
            controller: {
              layout: 'move-aim-action',
              title: 'Tong',
              analogAim: true,
              actions: [{ action: 'action-1', label: 'Grip' }],
            },
          };
        },
        setInputState(state) { published.push(state); },
        releaseAllInputs() {},
        disconnect() {},
      };
    },
  });
  await guest.joinRoom('K9M4P');
  const pad = root.querySelector('#controller-pad');
  const aimStick = pad.children[1];
  const aimUp = aimStick.children.find((child) => child.dataset?.action === 'aim-up');
  assert.ok(aimUp, 'expected aim-up assist button');

  for (const [code, expectedBit] of [['Space', REMOTE_ACTION.ACTION_1], ['Enter', REMOTE_ACTION.MENU]]) {
    published.length = 0;
    windowTarget.dispatch('keydown', { code, target: pad, preventDefault() {} });
    assert.equal(published.at(-1).actionMask, expectedBit);

    aimUp.dispatch('keyup', { code, preventDefault() {}, stopPropagation() {} });
    assert.equal(published.at(-1).actionMask, 0, `${code} release on aim-assist button must publish cleared state`);
  }
  guest.destroy();
});

test('lost touch on a focused aim-assist button clears its aim and leaves keyboard use working', async () => {
  const root = new FakeElement('div', 'join-root');
  for (const id of [
    'join-panel', 'join-form', 'room-code-input', 'join-submit', 'join-status', 'join-error',
    'controller-panel', 'seat-banner', 'seat-label', 'controller-game-title', 'controller-transport',
    'controller-menu', 'controller-sticks', 'controller-haptics', 'controller-leave', 'controller-pad', 'controller-keyboard-hint',
    'game-view', 'game-view-video', 'game-view-note', 'controller-sound', 'controller-picture',
  ]) root.append(new FakeElement('div', id));
  const windowTarget = new FakeElement('window');
  const documentTarget = Object.assign(new FakeElement('document'), { createElement: (tag) => new FakeElement(tag) });
  const published = [];
  const guest = mountJoinController(root, {
    origin: 'https://beinsiculous.com',
    storage: null,
    windowTarget,
    documentTarget,
    search: '',
    createGuestRoomSession() {
      return {
        async connect() {
          return {
            roomCode: 'K9M4P',
            seat: 1,
            game: 'tong',
            transport: 'webrtc',
            controller: {
              layout: 'move-aim-action',
              title: 'Tong',
              analogAim: true,
              actions: [{ action: 'action-1', label: 'Grip' }],
            },
          };
        },
        setInputState(state) { published.push(state); },
        releaseAllInputs() {},
        disconnect() {},
      };
    },
  });
  await guest.joinRoom('K9M4P');
  const aimStick = root.querySelector('#controller-pad').children[1];
  const aimUp = aimStick.children.find((child) => child.dataset?.action === 'aim-up');
  assert.ok(aimUp, 'expected aim-up assist button');

  windowTarget.dispatch('pointerdown', { pointerId: 41, pointerType: 'touch', clientX: 20, clientY: 20 });
  aimUp.dispatch('pointerdown', { pointerId: 41, pointerType: 'touch', clientX: 20, clientY: 20, preventDefault() {}, stopPropagation() {} });
  windowTarget.dispatch('touchstart', { touches: [{ identifier: 401, clientX: 20, clientY: 20 }], changedTouches: [{ identifier: 401, clientX: 20, clientY: 20 }] });
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.AIM_HOLD, 0, 'aiming by button never grips');
  assert.equal(published.at(-1).aimY, 1);
  assert.equal(aimUp.dataset.pressed, 'true');
  assert.equal(aimStick.dataset.active, 'true');

  // Browser drops touch without pointerup/pointercancel.
  windowTarget.dispatch('touchend', { touches: [], changedTouches: [{ identifier: 401, clientX: 20, clientY: 20 }] });
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.AIM_HOLD, 0);
  assert.equal(published.at(-1).aimY, 0);
  assert.equal(aimUp.dataset.pressed, 'false');
  assert.equal(aimStick.dataset.active, 'false');

  // Later keyboard activation and release on the same button still work cleanly.
  aimUp.dispatch('keydown', { code: 'Space', preventDefault() {}, stopPropagation() {} });
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.AIM_HOLD, 0, 'aiming by button never grips');
  assert.equal(published.at(-1).aimY, 1);
  aimUp.dispatch('keyup', { code: 'Space', preventDefault() {}, stopPropagation() {} });
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.AIM_HOLD, 0);
  assert.equal(published.at(-1).aimY, 0);
  guest.destroy();
});

test('failed pointer capture on ordinary Grip and directional buttons still releases on outside lift', async () => {
  const root = new FakeElement('div', 'join-root');
  for (const id of [
    'join-panel', 'join-form', 'room-code-input', 'join-submit', 'join-status', 'join-error',
    'controller-panel', 'seat-banner', 'seat-label', 'controller-game-title', 'controller-transport',
    'controller-menu', 'controller-sticks', 'controller-haptics', 'controller-leave', 'controller-pad', 'controller-keyboard-hint',
    'game-view', 'game-view-video', 'game-view-note', 'controller-sound', 'controller-picture',
  ]) root.append(new FakeElement('div', id));
  const windowTarget = new FakeElement('window');
  const documentTarget = Object.assign(new FakeElement('document'), { createElement: (tag) => new FakeElement(tag) });
  const published = [];
  const guest = mountJoinController(root, {
    origin: 'https://beinsiculous.com',
    storage: null,
    windowTarget,
    documentTarget,
    search: '',
    createGuestRoomSession() {
      return {
        async connect() {
          return {
            roomCode: 'K9M4P',
            seat: 1,
            game: 'tong',
            transport: 'webrtc',
            controller: {
              layout: 'move-aim-action',
              title: 'Tong',
              actions: [{ action: 'action-1', label: 'Grip' }],
            },
          };
        },
        setInputState(state) { published.push(state); },
        releaseAllInputs() {},
        disconnect() {},
      };
    },
  });
  await guest.joinRoom('K9M4P');
  const pad = root.querySelector('#controller-pad');
  const gripButton = pad.children[2].children[0];
  gripButton.setPointerCapture = () => { throw new Error('capture refused'); };

  windowTarget.dispatch('pointerdown', { pointerId: 51, pointerType: 'touch', clientX: 20, clientY: 20 });
  gripButton.dispatch('pointerdown', { pointerId: 51, pointerType: 'touch', clientX: 20, clientY: 20, preventDefault() {} });
  windowTarget.dispatch('touchstart', { touches: [{ identifier: 501, clientX: 20, clientY: 20 }], changedTouches: [{ identifier: 501, clientX: 20, clientY: 20 }] });
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.ACTION_1, REMOTE_ACTION.ACTION_1);

  // Outside release hits only windowTarget (button never sees pointerup/lostpointercapture).
  windowTarget.dispatch('pointerup', { pointerId: 51, pointerType: 'touch', clientX: 220, clientY: 220 });
  windowTarget.dispatch('touchend', { touches: [], changedTouches: [{ identifier: 501, clientX: 220, clientY: 220 }] });
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.ACTION_1, 0);

  // Directional button behaves identically when pointer capture fails.
  const moveUp = pad.children[0].children.find((child) => child.dataset?.action === 'move-up');
  assert.ok(moveUp, 'expected move-up button');
  moveUp.setPointerCapture = () => { throw new Error('capture refused'); };
  windowTarget.dispatch('pointerdown', { pointerId: 52, pointerType: 'touch', clientX: 10, clientY: 10 });
  moveUp.dispatch('pointerdown', { pointerId: 52, pointerType: 'touch', clientX: 10, clientY: 10, preventDefault() {} });
  windowTarget.dispatch('touchstart', { touches: [{ identifier: 502, clientX: 10, clientY: 10 }], changedTouches: [{ identifier: 502, clientX: 10, clientY: 10 }] });
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.MOVE_UP, REMOTE_ACTION.MOVE_UP);
  windowTarget.dispatch('pointerup', { pointerId: 52, pointerType: 'touch', clientX: 220, clientY: 220 });
  windowTarget.dispatch('touchend', { touches: [], changedTouches: [{ identifier: 502, clientX: 220, clientY: 220 }] });
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.MOVE_UP, 0);

  guest.destroy();
});

test('aim-assist tracks overlapping Space and Enter keys and floating sticks ignore non-primary mouse buttons', async () => {
  const root = new FakeElement('div', 'join-root');
  for (const id of [
    'join-panel', 'join-form', 'room-code-input', 'join-submit', 'join-status', 'join-error',
    'controller-panel', 'seat-banner', 'seat-label', 'controller-game-title', 'controller-transport',
    'controller-menu', 'controller-sticks', 'controller-haptics', 'controller-leave', 'controller-pad', 'controller-keyboard-hint',
    'game-view', 'game-view-video', 'game-view-note', 'controller-sound', 'controller-picture',
  ]) root.append(new FakeElement('div', id));
  const windowTarget = new FakeElement('window');
  const documentTarget = Object.assign(new FakeElement('document'), { createElement: (tag) => new FakeElement(tag) });
  const published = [];
  const memoryStorage = new Map();
  const guest = mountJoinController(root, {
    origin: 'https://beinsiculous.com',
    storage: {
      getItem: (key) => memoryStorage.get(key) ?? null,
      setItem: (key, value) => memoryStorage.set(key, value),
    },
    windowTarget,
    documentTarget,
    search: '',
    createGuestRoomSession() {
      return {
        async connect() {
          return {
            roomCode: 'K9M4P',
            seat: 1,
            game: 'tong',
            transport: 'webrtc',
            controller: {
              layout: 'move-aim-action',
              analogAim: true,
              title: 'Tong',
              actions: [{ action: 'action-1', label: 'Grip' }],
            },
          };
        },
        setInputState(state) { published.push(state); },
        releaseAllInputs() { published.push({ actionMask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 }); },
        disconnect() {},
      };
    },
  });
  await guest.joinRoom('K9M4P');
  const [moveStick, aimStick] = root.querySelector('#controller-pad').children.slice(0, 2);
  const moveUp = moveStick.children.filter((child) => child.className === 'pad-stick-assist')[0];
  const aimUp = aimStick.children.filter((child) => child.className === 'pad-stick-assist')[0];

  moveUp.dispatch('keydown', { code: 'Space', repeat: false, preventDefault() {}, stopPropagation() {} });
  moveUp.dispatch('keydown', { code: 'Enter', repeat: false, preventDefault() {}, stopPropagation() {} });
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.MOVE_UP, REMOTE_ACTION.MOVE_UP);
  assert.equal(moveUp.dataset.pressed, 'true');
  moveUp.dispatch('keyup', { code: 'Space', preventDefault() {}, stopPropagation() {} });
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.MOVE_UP, REMOTE_ACTION.MOVE_UP, 'Enter remains held on move assist');
  assert.equal(moveUp.dataset.pressed, 'true');
  moveUp.dispatch('keyup', { code: 'Enter', preventDefault() {}, stopPropagation() {} });
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.MOVE_UP, 0);

  aimUp.dispatch('keydown', { code: 'Space', repeat: false, preventDefault() {}, stopPropagation() {} });
  aimUp.dispatch('keydown', { code: 'Enter', repeat: false, preventDefault() {}, stopPropagation() {} });
  assert.equal(published.at(-1).actionMask & REMOTE_ACTION.AIM_HOLD, 0, 'aiming by button never grips');
  aimUp.dispatch('keyup', { code: 'Space', preventDefault() {}, stopPropagation() {} });
  assert.equal(published.at(-1).aimY, 1, 'Enter remains held');
  aimUp.dispatch('keyup', { code: 'Enter', preventDefault() {}, stopPropagation() {} });
  assert.equal(published.at(-1).aimY, 0);

  // Failed setPointerCapture still tracks moves outside the stick box via windowTarget without double-firing.
  const outsideStick = new FakeElement('div', 'outside-stick');
  outsideStick.getBoundingClientRect = () => ({ left: 0, top: 0, width: 132, height: 132 });
  outsideStick.setPointerCapture = () => { throw new Error('capture refused'); };
  const dragEvents = [];
  const outsideBinder = bindFloatingStickElement(outsideStick, {
    windowTarget,
    latchEngagement: true,
    onChange: (id, x, y, engaged) => dragEvents.push({ id, x, y, engaged }),
    onRelease: (id) => dragEvents.push({ release: id }),
  });
  outsideStick.dispatch('pointerdown', { pointerId: 77, pointerType: 'touch', button: 0, clientX: 66, clientY: 66, preventDefault() {} });
  windowTarget.dispatch('pointermove', { pointerId: 77, pointerType: 'touch', clientX: 240, clientY: 66 });
  assert.equal(dragEvents.at(-1).engaged, true);
  assert.ok(dragEvents.at(-1).x > 0.9, `expected full +X drag, got ${JSON.stringify(dragEvents.at(-1))}`);
  const sharedMoveEvent = { pointerId: 77, pointerType: 'touch', clientX: 66, clientY: 220 };
  const countBefore = dragEvents.length;
  for (const listener of windowTarget.listeners.get('pointermove') ?? []) listener(sharedMoveEvent);
  for (const listener of outsideStick.listeners.get('pointermove') ?? []) listener(sharedMoveEvent);
  assert.equal(dragEvents.length, countBefore + 1, 'shared capture+target move event must fire once');
  windowTarget.dispatch('pointerup', { pointerId: 77, pointerType: 'touch', clientX: 66, clientY: 220 });
  outsideBinder.destroy();

  // Right-click and middle-click must not claim the floating stick or call preventDefault.
  const stick = new FakeElement('div', 'test-stick');
  stick.getBoundingClientRect = () => ({ left: 0, top: 0, width: 132, height: 132 });
  const events = [];
  const binder = bindFloatingStickElement(stick, {
    windowTarget,
    latchEngagement: true,
    onChange: (id, x, y, engaged) => events.push({ id, x, y, engaged }),
    onRelease: (id) => events.push({ release: id }),
  });
  for (const [button, buttons] of [[2, 2], [1, 4]]) {
    let prevented = false;
    stick.dispatch('pointerdown', {
      pointerId: 90 + button,
      pointerType: 'mouse',
      button,
      buttons,
      clientX: 66,
      clientY: 66,
      preventDefault() { prevented = true; },
    });
    stick.dispatch('pointermove', {
      pointerId: 90 + button,
      pointerType: 'mouse',
      buttons,
      clientX: 120,
      clientY: 66,
    });
    assert.equal(prevented, false);
    assert.equal(events.length, 0);
    assert.notEqual(stick.dataset.active, 'true');
  }
  binder.destroy();
  guest.destroy();
});

test('turn slides use the engine thresholds and leave menu Up alone', () => {
  const samples = JSON.parse(readFileSync(new URL('./fixtures/touch-stick-v1/turn-slide.json', import.meta.url), 'utf8'));
  let held = 0;
  for (const sample of samples) {
    held = turnSlideBits(sample.across, sample.climb, held, sample.ordinary);
    assert.equal(held, sample.expected);
  }
});

test('swipe threshold, corners and recoil match native paths', () => {
  const file = new URL('./fixtures/touch-stick-v1/swipe.json', import.meta.url);
  for (const path of JSON.parse(readFileSync(file, 'utf8'))) {
    const contact = { x: path[0][0], y: path[0][1], mask: 0 };
    for (const [x, y, expected] of path) {
      sampleSwipe(contact, x, y);
      assert.equal(contact.mask, expected);
    }
  }
});

test('Bratdog shares the first moving finger across video and pad, retires holds and switches exclusively', async () => {
  const { root, windowTarget, published, guest } = await makeGestureHarness(false, 'bratdog');
  const pad = root.querySelector('#controller-pad');
  const video = root.querySelector('#game-view-video');
  const surface = pad.children[0];
  assert.equal(pad.dataset.style, 'swipes');
  assert.equal(surface.children.filter(child => child.dataset.action).length, 4);
  const point = (pointerId, clientY) => ({ pointerId, clientX: 60, clientY, button: 0, pointerType: 'touch' });
  const masks = () => published.map(state => state.actionMask);
  surface.dispatch('pointerdown', point(1, 50));
  video.dispatch('pointerdown', point(2, 60));
  windowTarget.dispatch('pointermove', point(2, 30));
  windowTarget.dispatch('pointermove', point(1, 90));
  assert.equal(masks().at(-1), REMOTE_ACTION.MOVE_UP);
  video.dispatch('lostpointercapture', point(2, 10));
  assert.equal(masks().at(-1), 0);
  windowTarget.dispatch('pointerup', point(1, 115));
  assert.deepEqual(masks().slice(-2), [REMOTE_ACTION.MOVE_DOWN, 0]);
  surface.dispatch('pointerdown', point(3, 50));
  windowTarget.dispatch('pointermove', point(3, 100));
  windowTarget.dispatch('pointercancel', point(3, 0));
  assert.equal(masks().at(-1), 0);
  surface.dispatch('pointerdown', point(4, 50));
  windowTarget.dispatch('pointermove', point(4, 100));
  windowTarget.dispatch('orientationchange');
  assert.equal(surface.dataset.active, 'false');
  assert.equal(masks().at(-1), 0);
  surface.dispatch('pointerdown', { ...point(7, 50), pointerType: 'mouse' });
  windowTarget.dispatch('pointermove', { ...point(7, 80), pointerType: 'mouse', buttons: 1 });
  assert.equal(masks().at(-1), REMOTE_ACTION.MOVE_DOWN);
  windowTarget.dispatch('pointermove', { ...point(7, 20), pointerType: 'mouse', buttons: 0 });
  assert.equal(masks().at(-1), 0);
  root.querySelector('#controller-sticks').dispatch('click', { detail: 1 });
  assert.equal(pad.dataset.style, 'dpads');
  const count = published.length;
  video.dispatch('pointerdown', point(5, 50));
  windowTarget.dispatch('pointerup', point(5, 100));
  assert.equal(published.length, count);
  guest.destroy();
});
