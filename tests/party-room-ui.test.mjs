// Unit tests for the party-room SVG QR encoder, controller layout presets,
// multi-source input combiner, and invite URL builder.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  directionBitsAt,
  actionNameToBit,
  createInputCombiner,
  defaultSeatIdentity,
  describeRoomCloseReason,
  hapticPatternMs,
  keyboardCodeToBit,
  resolveControllerLayout,
  transportModeLabel,
} from '../src/lib/party-room/controller-layouts.js';
import { buildInviteUrl, mountHostPartyRoom } from '../src/lib/party-room/host-controller.js';
import { mountJoinController } from '../src/lib/party-room/join-controller.js';
import { REMOTE_ACTION } from '../src/lib/party-room/protocol.js';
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

// Minimal DOM harness for testing mountHostPartyRoom and mountJoinController in Node.
class FakeElement {
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 200, height: 200 };
  }

  constructor(tagName = 'div', id = '') {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.className = '';
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.textContent = '';
    this.innerHTML = '';
    this.focused = false;
    this.style = {
      props: new Map(),
      setProperty(name, value) {
        this.props.set(name, value);
      },
    };
    this.classList = {
      contains: (name) => this.className.split(/\s+/).includes(name),
    };
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes) {
    this.children = [...nodes];
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }

  removeEventListener(type, listener) {
    const list = this.listeners.get(type);
    if (!list) return;
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }

  dispatch(type, event = {}) {
    const payload = {
      target: this,
      preventDefault() {},
      stopPropagation() {
        this.propagationStopped = true;
      },
      propagationStopped: false,
      ...event,
    };
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(payload);
    }
    return payload;
  }

  closest() {
    return null;
  }

  focus() {
    this.focused = true;
  }

  querySelector(selector) {
    if (selector.startsWith('#')) {
      const targetId = selector.slice(1);
      if (this.id === targetId) return this;
      for (const child of this.children) {
        const match = child.querySelector?.(selector);
        if (match) return match;
      }
    }
    return null;
  }
}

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
        endRoom() {},
      };
    },
  });
  await hostUi.startRoom();
  const state = (...seats) => ({
    locked: false, maxSeats: 4, hostPlaysLocally: true, seats: seats.map(([seat, peerId]) => ({ seat, peerId, transport: 'relay' })),
  });
  const reported = [];
  current = state([1, 'a']);
  session.onRoomState(current);
  hostUi.notifyGameBooted({ set_remote_player_input() {}, set_remote_seats: (seatMask) => reported.push(seatMask) });
  assert.deepEqual(reported, [0b10], 'a guest who joined before the game loaded is told of when it has');

  session.onRoomState(state([1, 'a'], [3, 'b']));
  // The session clears a leaver's seat, then sends one state that already names who took it.
  session.onSeatCleared(1);
  session.onRoomState(state([1, 'c'], [3, 'b']));
  assert.deepEqual(reported.slice(1), [0b1010, 0b1000, 0b1010], 'the newcomer is seen to arrive');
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
        },
      };
      sessions.push(session);
      return session;
    },
  });
  return { host, elements, sessions, boot, occupied, input, messages, get picture() { return picture; } };
}

test('an idle guest keeps their assigned seat through boot, transport changes and input silence', async () => {
  const { host, elements, sessions, boot, occupied, input } = roomHarness();
  await host.startRoom();
  assert.deepEqual(occupied, []);
  host.notifyGameBooted(boot);
  assert.deepEqual(occupied.at(-1), [false, true]);
  const [first] = sessions;
  first.seat(1);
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
  for (const [index, held] of [true, false].entries()) {
    assert.deepEqual(messages[index], [
      1, { v: 1, t: 'private', seat: 1, data: { pictureHeld: held, pictureRevision: index + 1 } }, { reliable: true },
    ]);
  }
  sessions[0].endRoom();
  await host.startRoom();
  sessions[1].seat(0);
  first.onPictureHeld(true);
  assert.equal(messages.length, 2);
  sessions[1].events.onTransportChange(0, 'webrtc');
  assert.deepEqual(messages[2][1].data, { pictureHeld: false, pictureRevision: 1 });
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
