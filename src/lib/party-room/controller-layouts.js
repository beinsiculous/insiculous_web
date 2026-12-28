// Pure controller layout presets, input bit mappings, seat identity defaults,
// multi-source input combiner, and haptic patterns shared by Host Room UI and /join/.

import { REMOTE_ACTION } from './protocol.js';

export const ACTION_NAME_TO_BIT = Object.freeze({
  'move-up': REMOTE_ACTION.MOVE_UP,
  'move-down': REMOTE_ACTION.MOVE_DOWN,
  'move-left': REMOTE_ACTION.MOVE_LEFT,
  'move-right': REMOTE_ACTION.MOVE_RIGHT,
  'action-1': REMOTE_ACTION.ACTION_1,
  'action-2': REMOTE_ACTION.ACTION_2,
  'action-3': REMOTE_ACTION.ACTION_3,
  'action-4': REMOTE_ACTION.ACTION_4,
  menu: REMOTE_ACTION.MENU,
  cancel: REMOTE_ACTION.CANCEL,
  select: REMOTE_ACTION.SELECT,
});

// High-contrast seat accents against dark #0a0f0c / #10170f surfaces (> 7:1 contrast).
// Color is paired with a text label ("Player 2") so color is never the sole indicator.
// What a phone shows until the game says who its player is. The engine starts its seats with the
// same eight, in the same order: `PlayerColor::ALL` in insiculous_2d's
// crates/engine_core/src/players/identity.rs. Change both together.
export const DEFAULT_SEAT_PALETTE = Object.freeze([
  Object.freeze({ label: 'Player 1', colorHex: '#3DFA7E' }),
  Object.freeze({ label: 'Player 2', colorHex: '#F5C451' }),
  Object.freeze({ label: 'Player 3', colorHex: '#64D2FF' }),
  Object.freeze({ label: 'Player 4', colorHex: '#FF7AA2' }),
  Object.freeze({ label: 'Player 5', colorHex: '#C49BFF' }),
  Object.freeze({ label: 'Player 6', colorHex: '#FF9E64' }),
  Object.freeze({ label: 'Player 7', colorHex: '#80ED99' }),
  Object.freeze({ label: 'Player 8', colorHex: '#FFE066' }),
]);

export const KEYBOARD_CODE_TO_BIT = Object.freeze({
  KeyW: REMOTE_ACTION.MOVE_UP,
  ArrowUp: REMOTE_ACTION.MOVE_UP,
  KeyS: REMOTE_ACTION.MOVE_DOWN,
  ArrowDown: REMOTE_ACTION.MOVE_DOWN,
  KeyA: REMOTE_ACTION.MOVE_LEFT,
  ArrowLeft: REMOTE_ACTION.MOVE_LEFT,
  KeyD: REMOTE_ACTION.MOVE_RIGHT,
  ArrowRight: REMOTE_ACTION.MOVE_RIGHT,
  Space: REMOTE_ACTION.ACTION_1,
  KeyJ: REMOTE_ACTION.ACTION_1,
  KeyZ: REMOTE_ACTION.ACTION_1,
  KeyK: REMOTE_ACTION.ACTION_2,
  KeyX: REMOTE_ACTION.ACTION_2,
  KeyL: REMOTE_ACTION.ACTION_3,
  KeyC: REMOTE_ACTION.ACTION_3,
  KeyU: REMOTE_ACTION.ACTION_4,
  KeyV: REMOTE_ACTION.ACTION_4,
  Enter: REMOTE_ACTION.MENU,
  KeyP: REMOTE_ACTION.MENU,
  Escape: REMOTE_ACTION.CANCEL,
  Backspace: REMOTE_ACTION.CANCEL,
  ShiftRight: REMOTE_ACTION.SELECT,
  KeyE: REMOTE_ACTION.SELECT,
});

/** Where a pad has aim, the arrows are its keys and W/A/S/D alone move. */
const AIM_KEYS = Object.freeze({
  ArrowUp: REMOTE_ACTION.AIM_UP,
  ArrowDown: REMOTE_ACTION.AIM_DOWN,
  ArrowLeft: REMOTE_ACTION.AIM_LEFT,
  ArrowRight: REMOTE_ACTION.AIM_RIGHT,
});

const HAPTIC_PATTERNS = Object.freeze({
  hit: Object.freeze([25]),
  score: Object.freeze([40, 35, 65]),
  eliminate: Object.freeze([90, 40, 90]),
  default: Object.freeze([30]),
});

export function actionNameToBit(actionName) {
  if (typeof actionName !== 'string') return 0;
  return ACTION_NAME_TO_BIT[actionName.trim().toLowerCase()] ?? 0;
}

export function keyboardCodeToBit(code, layout) {
  if (typeof code !== 'string') return 0;
  if (layout === 'move-aim-action' && Object.hasOwn(AIM_KEYS, code)) return AIM_KEYS[code];
  return KEYBOARD_CODE_TO_BIT[code] ?? 0;
}

export function defaultSeatIdentity(seat) {
  const index = Number.isInteger(seat) && seat >= 0 && seat < DEFAULT_SEAT_PALETTE.length
    ? seat
    : 0;
  return {
    label: DEFAULT_SEAT_PALETTE[index].label,
    colorHex: DEFAULT_SEAT_PALETTE[index].colorHex,
  };
}

export function hapticPatternMs(patternName) {
  if (typeof patternName !== 'string') return [...HAPTIC_PATTERNS.default];
  const pattern = HAPTIC_PATTERNS[patternName.trim().toLowerCase()] ?? HAPTIC_PATTERNS.default;
  return [...pattern];
}

export function transportModeLabel(mode) {
  if (mode === 'webrtc') return 'Connected';
  if (mode === 'relay') return 'Relay';
  return 'Connecting…';
}

export function describeRoomCloseReason(reason) {
  if (reason === 'host-ended') return 'The host ended this party room.';
  if (reason === 'host-left') return 'The host disconnected and the room closed.';
  if (reason === 'kicked') return 'You were removed from the room by the host.';
  if (reason === 'guest-left') return 'You left the room.';
  return 'Disconnected from the party room.';
}

function normalizeDeclaredActions(rawActions) {
  if (!Array.isArray(rawActions)) return [];
  const normalized = [];
  for (const entry of rawActions) {
    if (!entry || typeof entry !== 'object') continue;
    const bit = actionNameToBit(entry.action);
    const label = typeof entry.label === 'string' ? entry.label.trim() : '';
    if (!bit || !label) continue;
    normalized.push({ action: entry.action, bit, label });
  }
  return normalized;
}

export function resolveControllerLayout(controller) {
  const layout = typeof controller?.layout === 'string' ? controller.layout : 'dpad-action';
  const declaredActions = normalizeDeclaredActions(controller?.actions);

  if (layout === 'vertical-paddle') {
    const actions = declaredActions.length > 0
      ? declaredActions
      : [{ action: 'action-1', bit: REMOTE_ACTION.ACTION_1, label: 'Action' }];
    return {
      layout: 'vertical-paddle',
      directionalMode: 'vertical',
      directions: [
        { action: 'move-up', bit: REMOTE_ACTION.MOVE_UP, label: 'Up', symbol: '▲' },
        { action: 'move-down', bit: REMOTE_ACTION.MOVE_DOWN, label: 'Down', symbol: '▼' },
      ],
      actions,
      keyboardHint: 'Keyboard: W/S or Up/Down to move, A/D or Left/Right for secondary, Space for action, Enter for menu.',
    };
  }

  if (layout === 'horizontal-paddle') {
    const actions = declaredActions.length > 0
      ? declaredActions
      : [{ action: 'action-1', bit: REMOTE_ACTION.ACTION_1, label: 'Action' }];
    return {
      layout: 'horizontal-paddle',
      directionalMode: 'horizontal',
      directions: [
        { action: 'move-left', bit: REMOTE_ACTION.MOVE_LEFT, label: 'Left', symbol: '◀' },
        { action: 'move-right', bit: REMOTE_ACTION.MOVE_RIGHT, label: 'Right', symbol: '▶' },
      ],
      actions,
      keyboardHint: 'Keyboard: A/D or Left/Right to move, W/S or Up/Down for secondary, Space for action, Enter for menu.',
    };
  }

  if (layout === 'rotate-thrust-fire') {
    const actions = declaredActions.length > 0
      ? declaredActions
      : [
        { action: 'move-up', bit: REMOTE_ACTION.MOVE_UP, label: 'Thrust' },
        { action: 'action-1', bit: REMOTE_ACTION.ACTION_1, label: 'Fire' },
      ];
    return {
      layout: 'rotate-thrust-fire',
      directionalMode: 'horizontal',
      directions: [
        { action: 'move-left', bit: REMOTE_ACTION.MOVE_LEFT, label: 'Rotate Left', symbol: '◀' },
        { action: 'move-right', bit: REMOTE_ACTION.MOVE_RIGHT, label: 'Rotate Right', symbol: '▶' },
      ],
      actions,
      keyboardHint: 'Keyboard: A/D or Left/Right to turn, W or Up to thrust, Space to fire, Enter for menu.',
    };
  }

  if (layout === 'buttons-4') {
    const defaults = [
      { action: 'action-1', bit: REMOTE_ACTION.ACTION_1, label: 'A' },
      { action: 'action-2', bit: REMOTE_ACTION.ACTION_2, label: 'B' },
      { action: 'action-3', bit: REMOTE_ACTION.ACTION_3, label: 'C' },
      { action: 'action-4', bit: REMOTE_ACTION.ACTION_4, label: 'D' },
    ];
    const actions = declaredActions.length > 0 ? declaredActions : defaults;
    return {
      layout: 'buttons-4',
      directionalMode: 'none',
      directions: [],
      actions,
      keyboardHint: 'Keyboard: Space/J, K, L, U for buttons, Enter for menu.',
    };
  }

  const actions = declaredActions.length > 0
    ? declaredActions
    : [{ action: 'action-1', bit: REMOTE_ACTION.ACTION_1, label: 'Action' }];

  if (layout === 'move-aim-action') {
    return {
      layout: 'move-aim-action',
      directionalMode: 'dpad',
      diagonals: true,
      supportsTwinSticks: true,
      directions: [
        { action: 'move-up', bit: REMOTE_ACTION.MOVE_UP, label: 'Move up', symbol: '▲' },
        { action: 'move-left', bit: REMOTE_ACTION.MOVE_LEFT, label: 'Move left', symbol: '◀' },
        { action: 'move-right', bit: REMOTE_ACTION.MOVE_RIGHT, label: 'Move right', symbol: '▶' },
        { action: 'move-down', bit: REMOTE_ACTION.MOVE_DOWN, label: 'Move down', symbol: '▼' },
      ],
      aims: [
        { action: 'aim-up', bit: REMOTE_ACTION.AIM_UP, label: 'Aim up', symbol: '▲' },
        { action: 'aim-left', bit: REMOTE_ACTION.AIM_LEFT, label: 'Aim left', symbol: '◀' },
        { action: 'aim-right', bit: REMOTE_ACTION.AIM_RIGHT, label: 'Aim right', symbol: '▶' },
        { action: 'aim-down', bit: REMOTE_ACTION.AIM_DOWN, label: 'Aim down', symbol: '▼' },
      ],
      actions,
      keyboardHint: 'Keyboard: W/A/S/D to move, arrow keys to aim, Space for action, Enter for menu.',
    };
  }

  return {
    layout: 'dpad-action',
    directionalMode: 'dpad',
    directions: [
      { action: 'move-up', bit: REMOTE_ACTION.MOVE_UP, label: 'Up', symbol: '▲' },
      { action: 'move-left', bit: REMOTE_ACTION.MOVE_LEFT, label: 'Left', symbol: '◀' },
      { action: 'move-right', bit: REMOTE_ACTION.MOVE_RIGHT, label: 'Right', symbol: '▶' },
      { action: 'move-down', bit: REMOTE_ACTION.MOVE_DOWN, label: 'Down', symbol: '▼' },
    ],
    actions,
    keyboardHint: 'Keyboard: W/A/S/D or arrow keys to move, Space for action, Enter for menu.',
  };
}

/**
 * The directions a thumb holds at `offset` from the middle of a pad `size` big, so it can slide
 * from one to the next. The same rule as the pad the game draws on a phone of its own:
 * insiculous_2d's crates/engine_core/src/touch/placement.rs, `Control::held_by`.
 */
export function directionBitsAt(directions, { mode, diagonals = false }, offset, size) {
  if (Math.hypot(offset.x, offset.y) < Math.min(size.width, size.height) * 0.08) return 0;
  const bitOf = (side) => directions.find(({ action }) => action.endsWith(`-${side}`))?.bit ?? 0;
  const across = bitOf(offset.x < 0 ? 'left' : 'right');
  const along = bitOf(offset.y < 0 ? 'up' : 'down');
  if (mode === 'horizontal') return across;
  if (mode === 'vertical') return along;
  const [reachX, reachY] = [Math.abs(offset.x), Math.abs(offset.y)];
  // An eighth of a turn each: past tan(22.5°) the lesser axis counts too.
  if (diagonals && Math.min(reachX, reachY) > Math.max(reachX, reachY) * 0.414) return across | along;
  return reachX > reachY ? across : along;
}

/**
 * Convert analog aim axes and `AIM_HOLD` into the legacy 15-bit mask accepted by older game
 * bundles that lack `set_remote_player_axes`. `+aimY` is up.
 */
export function legacyMaskFromAxes(actionMask, aimX = 0, aimY = 0) {
  let mask = actionMask & REMOTE_ACTION.KNOWN_MASK;
  if ((mask & REMOTE_ACTION.AIM_HOLD) !== 0) {
    mask = (mask & ~REMOTE_ACTION.AIM_HOLD) | REMOTE_ACTION.ACTION_1;
  }
  const reachX = Math.abs(aimX);
  const reachY = Math.abs(aimY);
  if (reachX > 0 || reachY > 0) {
    const across = aimX < 0 ? REMOTE_ACTION.AIM_LEFT : REMOTE_ACTION.AIM_RIGHT;
    const along = aimY < 0 ? REMOTE_ACTION.AIM_DOWN : REMOTE_ACTION.AIM_UP;
    const diagonal = Math.min(reachX, reachY) > Math.max(reachX, reachY) * 0.414;
    if (diagonal) mask |= across | along;
    else mask |= reachX > reachY ? across : along;
  }
  return mask;
}

export function statesEqual(first, second) {
  return first.actionMask === second.actionMask
    && first.moveX === second.moveX
    && first.moveY === second.moveY
    && first.aimX === second.aimX
    && first.aimY === second.aimY;
}

// Tracks multi-touch pointers, floating thumbsticks, held keyboard codes, focused-button key
// presses, and synthesized click pulses independently so releasing one source never clears another.
export function createInputCombiner() {
  const pointers = new Map();
  const moveSticks = new Map();
  const aimSticks = new Map();
  const keys = new Map();
  const buttonKeys = new Map();
  const pulses = new Set();

  function currentMask() {
    let mask = 0;
    for (const bit of pointers.values()) mask |= bit;
    for (const stick of aimSticks.values()) mask |= stick.engageBit;
    for (const bit of keys.values()) mask |= bit;
    for (const bit of buttonKeys.values()) mask |= bit;
    for (const bit of pulses.values()) mask |= bit;
    return mask & REMOTE_ACTION.KNOWN_MASK;
  }

  function currentState() {
    let moveX = 0;
    let moveY = 0;
    for (const stick of moveSticks.values()) {
      moveX = stick.x;
      moveY = stick.y;
    }
    let aimX = 0;
    let aimY = 0;
    for (const stick of aimSticks.values()) {
      aimX = stick.x;
      aimY = stick.y;
    }
    return { actionMask: currentMask(), moveX, moveY, aimX, aimY };
  }

  function setMoveStick(pointerId, moveX, moveY) {
    moveSticks.set(pointerId, { x: moveX, y: moveY });
    return currentState();
  }

  function setAimStick(pointerId, aimX, aimY, engageBit = 0) {
    aimSticks.set(pointerId, { x: aimX, y: aimY, engageBit });
    return currentState();
  }

  function pressPointer(pointerId, bit) {
    if (!bit) return currentMask();
    pointers.set(pointerId, bit);
    return currentMask();
  }

  function releasePointer(pointerId) {
    pointers.delete(pointerId);
    moveSticks.delete(pointerId);
    aimSticks.delete(pointerId);
    return currentMask();
  }

  function pressKey(keyCode, bit) {
    if (!bit) return currentMask();
    keys.set(keyCode, bit);
    return currentMask();
  }

  function releaseKey(keyCode) {
    keys.delete(keyCode);
    return currentMask();
  }

  function pressButtonKey(bit, keyCode = '') {
    if (!bit) return currentMask();
    buttonKeys.set(`${bit}:${keyCode}`, bit);
    return currentMask();
  }

  function releaseButtonKey(bit, keyCode = null) {
    if (keyCode === null) {
      for (const [entryKey, entryBit] of buttonKeys.entries()) {
        if (entryBit === bit) buttonKeys.delete(entryKey);
      }
    } else {
      buttonKeys.delete(`${bit}:${keyCode}`);
    }
    return currentMask();
  }

  function releaseButtonKeyCode(keyCode) {
    for (const entryKey of buttonKeys.keys()) {
      if (entryKey.endsWith(`:${keyCode}`)) buttonKeys.delete(entryKey);
    }
    return currentMask();
  }

  function pressPulse(bit) {
    if (!bit) return currentMask();
    pulses.add(bit);
    return currentMask();
  }

  function releasePulse(bit) {
    pulses.delete(bit);
    return currentMask();
  }

  function clearAll() {
    pointers.clear();
    moveSticks.clear();
    aimSticks.clear();
    keys.clear();
    buttonKeys.clear();
    pulses.clear();
    return 0;
  }

  return {
    currentMask,
    currentState,
    setMoveStick,
    setAimStick,
    pressPointer,
    releasePointer,
    pressKey,
    releaseKey,
    pressButtonKey,
    releaseButtonKey,
    releaseButtonKeyCode,
    pressPulse,
    releasePulse,
    clearAll,
  };
}

/** Twin of Control::slide in engine_core/touch/placement.rs. AIM_UP is the
 * fourth custom direction, reserved here for thrust without a menu step. */
export function turnSlideBits(across, climb, previous, ordinary) {
  const { MOVE_LEFT, MOVE_RIGHT, AIM_UP } = REMOTE_ACTION;
  const thrusting = (previous & AIM_UP) !== 0;
  if (climb < (thrusting ? 20 : 36)) return ordinary;
  const direction = across < 0 ? MOVE_LEFT : MOVE_RIGHT;
  const lane = thrusting && (previous & direction) ? 0.12 : 0.18;
  return AIM_UP | (Math.abs(across) < lane ? 0 : direction);
}
