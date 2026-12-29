// Browser DOM controller for the accessible /join/ web controller page.
// Works with zero WebGPU: joins a host's ephemeral party room by code or ?room= query,
// renders the declared layout for multi-touch phones and laptop keyboards, applies
// seat identity and haptic cues, and announces state transitions cleanly.

import {
  createInputCombiner,
  defaultSeatIdentity,
  describeRoomCloseReason,
  directionBitsAt,
  turnSlideBits,
  hapticPatternMs,
  keyboardCodeToBit,
  resolveControllerLayout,
  statesEqual,
  transportModeLabel,
} from './controller-layouts.js';
import { mountGameView } from './game-view.js';
import { createGuestRoomSession, fetchRoom } from './guest-session.js';
import { PLAYER_COLORS } from '../shared/player-code.js';
import { REMOTE_ACTION, normalizeRoomCode } from './protocol.js';
import { bindFloatingStickElement } from './touch-stick.js';

import { bindSwipes } from './swipe.js';

const STEERING_KEY = 'beinsiculous.party-room.bratdog-steering';
const TOUCH_STYLE_STORAGE_KEY = 'beinsiculous.party-room.touch-style';

function resolveDefaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readPreferredTouchStyle(storage, key = TOUCH_STYLE_STORAGE_KEY, fallback = 'sticks') {
  try {
    return storage?.getItem?.(key) === 'dpads' ? 'dpads' : fallback;
  } catch {
    return fallback;
  }
}

function writePreferredTouchStyle(storage, style, key = TOUCH_STYLE_STORAGE_KEY) {
  try {
    storage?.setItem?.(key, style);
  } catch {
    // Private browsing or blocked storage keeps the preference in memory.
  }
}

function shouldIgnoreGlobalKey(target) {
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(target.closest('input, textarea, select, a, summary, header, footer, .controller-toolbar'));
}

export function mountJoinController(root, options = {}) {
  if (!root) return null;

  const joinPanel = root.querySelector('#join-panel');
  const joinForm = root.querySelector('#join-form');
  const codeInput = root.querySelector('#room-code-input');
  const submitButton = root.querySelector('#join-submit');
  const joinStatus = root.querySelector('#join-status');
  const joinError = root.querySelector('#join-error');

  const controllerPanel = root.querySelector('#controller-panel');
  const seatBanner = root.querySelector('#seat-banner');
  const seatLabel = root.querySelector('#seat-label');
  const seatNote = root.querySelector('#seat-note');
  const gameTitle = root.querySelector('#controller-game-title');
  const transportBadge = root.querySelector('#controller-transport');
  const menuButton = root.querySelector('#controller-menu');
  const sticksButton = root.querySelector('#controller-sticks');
  const hapticsButton = root.querySelector('#controller-haptics');
  const leaveButton = root.querySelector('#controller-leave');
  const controllerPad = root.querySelector('#controller-pad');
  const keyboardHint = root.querySelector('#controller-keyboard-hint');

  if (!joinPanel || !joinForm || !codeInput || !controllerPanel || !controllerPad) {
    return null;
  }

  const createSession = options.createGuestRoomSession ?? createGuestRoomSession;
  const readRoom = options.fetchRoom ?? fetchRoom;
  /** Asks who this guest is, from mountJoinPlayer. */
  const player = options.player ?? null;
  const origin = options.origin ?? globalThis.location?.origin ?? 'https://beinsiculous.com';
  const search = options.search ?? globalThis.location?.search ?? '';
  const vibrate = options.vibrate ?? (
    typeof globalThis.navigator?.vibrate === 'function'
      ? (pattern) => globalThis.navigator.vibrate(pattern)
      : null
  );
  const windowTarget = options.windowTarget ?? globalThis.window ?? null;
  const documentTarget = options.documentTarget ?? globalThis.document ?? null;
  const storage = options.storage !== undefined ? options.storage : resolveDefaultStorage();
  const clickPulseMs = options.clickPulseMs ?? 120;
  const setTimer = options.setTimer ?? ((callback, delayMs) => setTimeout(callback, delayMs));
  const clearTimer = options.clearTimer ?? ((timerId) => clearTimeout(timerId));

  const gameView = mountGameView(root, { announce: announceStatus, focusFallback: controllerPad, documentTarget });

  const combiner = createInputCombiner();
  const pulseTimersByBit = new Map();
  const aimAssistTimers = new Map();
  let aimAssistResets = [];
  let aimAssistCleanups = [];
  let aimAssistReleasePointers = [];
  let session = null;
  let connecting = false;
  let hapticsEnabled = typeof vibrate === 'function';
  let customIdentity = null;
  /** What the host let this guest play as, and whether it is waiting for other letters. */
  let ownIdentity = null;
  let isPickingLetters = false;
  let activeButtonsByBit = new Map();
  let gestureBinders = [];
  let activeControllerDescriptor = null;
  let analogAimSupported = false;
  let privateAnalogAim = null;
  let bratdog = false;
  let steering = readPreferredTouchStyle(storage, STEERING_KEY, 'swipes');
  let preferredTouchStyle = readPreferredTouchStyle(storage);

  /** Pointers pressed on the directions, which steer until they lift or everything is let go. */
  const thumbs = new Map();
  /** Pointers pressed on ordinary pad buttons, kept for fallback release when capture fails. */
  const padButtonPointers = new Set();
  /** Touch pointer IDs mapped to their platform Touch.identifier for per-finger reconciliation. */
  const touchIdByPointerId = new Map();
  /** Touch pointerdowns waiting for their matching touchstart identifier. */
  const pendingTouchPointers = [];

  function disposeGestureBinders() {
    for (const binder of gestureBinders) {
      binder.destroy();
    }
    gestureBinders = [];
    for (const cleanup of aimAssistCleanups) {
      cleanup();
    }
    aimAssistCleanups = [];
    aimAssistResets = [];
    aimAssistReleasePointers = [];
    thumbs.clear();
    padButtonPointers.clear();
  }

  /** Lets go of every input and stick binder. Returns the full neutral state. */
  function clearInputs() {
    clearAllPulseTimers();
    for (const reset of aimAssistResets) {
      reset();
    }
    thumbs.clear();
    padButtonPointers.clear();
    touchIdByPointerId.clear();
    pendingTouchPointers.length = 0;
    for (const binder of gestureBinders) {
      binder.reset();
    }
    combiner.clearAll();
    return combiner.currentState();
  }

  function clearAllPulseTimers() {
    for (const timerId of pulseTimersByBit.values()) {
      clearTimer(timerId);
    }
    pulseTimersByBit.clear();
    for (const entry of aimAssistTimers.values()) {
      clearTimer(entry.timerId);
      entry.resetVisuals();
    }
    aimAssistTimers.clear();
  }

  function triggerClickPulse(bit) {
    if (!session || controllerPanel.hidden || !bit) return;
    const existingTimer = pulseTimersByBit.get(bit);
    if (existingTimer !== undefined) {
      clearTimer(existingTimer);
    }
    combiner.pressPulse(bit);
    publishCurrentInput();
    const timerId = setTimer(() => {
      pulseTimersByBit.delete(bit);
      combiner.releasePulse(bit);
      publishCurrentInput();
    }, clickPulseMs);
    pulseTimersByBit.set(bit, timerId);
  }

  if (hapticsButton) {
    if (typeof vibrate !== 'function') {
      hapticsButton.hidden = true;
    } else {
      hapticsButton.hidden = false;
      hapticsButton.setAttribute('aria-pressed', 'true');
      hapticsButton.textContent = 'Haptics: On';
    }
  }

  function announceStatus(text) {
    if (joinStatus) joinStatus.textContent = text;
  }

  function showError(text) {
    if (!joinError) return;
    if (!text) {
      joinError.textContent = '';
      joinError.hidden = true;
      return;
    }
    joinError.textContent = text;
    joinError.hidden = false;
  }

  function syncPressedVisuals(mask) {
    for (const [bit, buttons] of activeButtonsByBit.entries()) {
      const pressed = (mask & bit) !== 0;
      for (const button of buttons) {
        button.dataset.pressed = pressed ? 'true' : 'false';
        button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      }
    }
  }

  let reconcilingTouches = false;
  function publishCurrentInput(interrupted = false) {
    // Stick release callbacks run inside reconciliation, before all fingers are accounted for.
    if (reconcilingTouches) return;
    const state = combiner.currentState();
    const climbing = controllerPad.dataset.layout === 'rotate-thrust-fire' && (state.actionMask & REMOTE_ACTION.AIM_UP);
    syncPressedVisuals(state.actionMask | (climbing ? REMOTE_ACTION.MOVE_UP : 0));
    session?.setInputState(interrupted ? { ...state, interrupted: true } : state);
    return state;
  }

  function syncSticksButton(resolved) {
    if (!sticksButton) return;
    if (bratdog) {
      sticksButton.hidden = false;
      sticksButton.setAttribute('aria-pressed', String(steering === 'swipes'));
      sticksButton.textContent = steering === 'swipes' ? 'Swipe: On' : 'Swipe: Off (D-pad)';
      return;
    }
    const available = Boolean(resolved.supportsTwinSticks && analogAimSupported);
    sticksButton.hidden = !available;
    const sticksOn = available && preferredTouchStyle === 'sticks';
    sticksButton.setAttribute('aria-pressed', sticksOn ? 'true' : 'false');
    sticksButton.textContent = sticksOn ? 'Twin Sticks: On' : 'Twin Sticks: Off';
  }

  function applySeatIdentity(seat) {
    const fallback = defaultSeatIdentity(seat);
    const { label, colorHex } = customIdentity ?? ownIdentity ?? fallback;
    if (seatLabel) seatLabel.textContent = label;
    if (seatBanner) seatBanner.style.setProperty('--seat-color', colorHex);
  }

  function registerPadButton(button, bit) {
    if (!activeButtonsByBit.has(bit)) {
      activeButtonsByBit.set(bit, []);
    }
    activeButtonsByBit.get(bit).push(button);

    // Suppress the trailing click fired after pointerdown or keyboard activation so
    // ordinary mouse/touch/keyboard use never double-fires, while bare click activation
    // from screen readers or switch controls pulses the input cleanly.
    let suppressNextClick = false;
    let suppressClearTimer = null;

    function markDirectActivation() {
      suppressNextClick = true;
      if (suppressClearTimer !== null) clearTimer(suppressClearTimer);
      suppressClearTimer = setTimer(() => {
        suppressNextClick = false;
        suppressClearTimer = null;
      }, 400);
    }

    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      markDirectActivation();
      if (typeof button.setPointerCapture === 'function') {
        try {
          button.setPointerCapture(event.pointerId);
        } catch {
          // Synthetic pointer events in tests may have no active capture target.
        }
      }
      padButtonPointers.add(event.pointerId);
      combiner.pressPointer(event.pointerId, bit);
      publishCurrentInput();
    });

    const releasePointer = (event) => {
      if (!padButtonPointers.delete(event.pointerId)) return;
      combiner.releasePointer(event.pointerId);
      publishCurrentInput(event.type !== 'pointerup' && bit === REMOTE_ACTION.ACTION_1);
    };
    button.addEventListener('pointerup', (event) => {
      // The click comes with the release, however long the button was held.
      markDirectActivation();
      releasePointer(event);
    });
    button.addEventListener('pointercancel', releasePointer);
    button.addEventListener('lostpointercapture', releasePointer);

    button.addEventListener('keydown', (event) => {
      if (event.code !== 'Space' && event.code !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      markDirectActivation();
      if (event.repeat) return;
      combiner.pressButtonKey(bit, event.code);
      publishCurrentInput();
    });

    button.addEventListener('keyup', (event) => {
      if (event.code !== 'Space' && event.code !== 'Enter') return;
      event.preventDefault();
      // Clear both button-level and global key state so moving focus mid-hold never sticks a key.
      combiner.releaseKey(event.code);
      combiner.releaseButtonKey(bit, event.code);
      publishCurrentInput();
    });

    button.addEventListener('click', () => {
      if (suppressNextClick) {
        suppressNextClick = false;
        if (suppressClearTimer !== null) {
          clearTimer(suppressClearTimer);
          suppressClearTimer = null;
        }
        return;
      }
      triggerClickPulse(bit);
    });

    button.addEventListener('blur', () => {
      combiner.releaseButtonKey(bit);
      publishCurrentInput(bit === REMOTE_ACTION.ACTION_1);
    });
  }

  /** A thumb that lands anywhere on the directions holds the one it is over, and changes it by sliding. */
  function letThumbSlide(group, directions, pad) {
    const buttons = [...group.children].filter((child) => child.dataset.action);
    const directionsAt = ({ clientX, clientY }) => {
      const boxes = buttons.map((button) => button.getBoundingClientRect());
      const under = boxes.findIndex(({ left, top, width, height }) => clientX >= left && clientX <= left + width
        && clientY >= top && clientY <= top + height);
      // On a button is that button, however tall or narrow the page has made the pad.
      if (under >= 0) return directions.find(({ action }) => action === buttons[under].dataset.action).bit;
      const box = group.getBoundingClientRect();
      const across = clientX - box.left - box.width / 2;
      const down = clientY - box.top - box.height / 2;
      // The narrowest page stacks Left over Right, where only the height tells them apart.
      const stacked = pad.mode === 'horizontal' && boxes[1].top >= boxes[0].top + boxes[0].height;
      return directionBitsAt(directions, pad, stacked ? { x: down, y: across } : { x: across, y: down }, box);
    };
    const hold = (event) => {
      const thumb = thumbs.get(event.pointerId);
      let bits = directionsAt(event);
      if (pad.turn && thumb) {
        const box = group.getBoundingClientRect();
        const first = buttons[0].getBoundingClientRect();
        const stacked = buttons[1].getBoundingClientRect().top >= first.top + first.height;
        // When the two keys stack vertically, the upward slide is also how
        // players change keys. Keep their ordinary slide and explicit Thrust.
        if (!stacked && box.width > 0) {
          const across = (event.clientX - box.left) / box.width - 0.5;
          bits = turnSlideBits(across, thumb.startY - event.clientY, thumb.bits, bits);
        }
        thumb.bits = bits;
      }
      if (bits) combiner.pressPointer(event.pointerId, bits);
      else combiner.releasePointer(event.pointerId);
      publishCurrentInput();
    };
    group.addEventListener('pointerdown', (event) => {
      thumbs.set(event.pointerId, { startY: event.clientY, bits: 0 });
      if (event.target.closest?.('button')) return;
      // Between the buttons, or on the pad's name, where no button takes the press and its release.
      event.preventDefault();
      group.setPointerCapture?.(event.pointerId);
      hold(event);
    });
    group.addEventListener('pointermove', (event) => {
      if (thumbs.has(event.pointerId)) hold(event);
    });
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      group.addEventListener(end, (event) => {
        if (thumbs.delete(event.pointerId)) {
          combiner.releasePointer(event.pointerId);
          publishCurrentInput();
        }
      });
    }
  }

  function createPadButton({ label, symbol = '', action, bit, extraClass = '' }) {
    const button = documentTarget.createElement('button');
    button.type = 'button';
    button.className = `pad-button${extraClass ? ` ${extraClass}` : ''}`;
    button.dataset.action = action;
    button.dataset.pressed = 'false';
    button.setAttribute('aria-pressed', 'false');
    if (symbol) {
      const symbolSpan = documentTarget.createElement('span');
      symbolSpan.className = 'pad-symbol';
      symbolSpan.setAttribute('aria-hidden', 'true');
      symbolSpan.textContent = symbol;
      const textSpan = documentTarget.createElement('span');
      textSpan.className = 'pad-label';
      textSpan.textContent = label;
      button.append(symbolSpan, textSpan);
    } else {
      button.textContent = label;
    }
    registerPadButton(button, bit);
    return button;
  }

  function aimAxesForAction(action) {
    if (action === 'aim-left') return [-1, 0];
    if (action === 'aim-right') return [1, 0];
    if (action === 'aim-down') return [0, -1];
    if (action === 'aim-up') return [0, 1];
    return [0, 0];
  }

  function registerAimAssistButton(button, stick, control) {
    const assistKey = `assist:${control.action}`;
    const [aimX, aimY] = aimAxesForAction(control.action);
    const heldPointers = new Set();
    const heldKeys = new Set();
    let suppressNextClick = false;
    let suppressClearTimer = null;

    const isHeld = () => heldKeys.size > 0 || heldPointers.size > 0;

    const setVisualPressed = (pressed) => {
      button.dataset.pressed = pressed ? 'true' : 'false';
      button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      if (stick.dataset) {
        const anyPressed = [...(stick.children ?? [])].some(
          (child) => child.dataset?.pressed === 'true'
        );
        stick.dataset.active = anyPressed ? 'true' : 'false';
      }
    };

    aimAssistResets.push(() => {
      heldKeys.clear();
      heldPointers.clear();
      setVisualPressed(false);
    });
    aimAssistReleasePointers.push((pointerId) => {
      if (!heldPointers.delete(pointerId) || isHeld()) return;
      const pending = aimAssistTimers.get(assistKey);
      if (pending) {
        clearTimer(pending.timerId);
        aimAssistTimers.delete(assistKey);
      }
      combiner.releasePointer(assistKey);
      setVisualPressed(false);
    });

    const markDirectActivation = () => {
      suppressNextClick = true;
      if (suppressClearTimer !== null) clearTimer(suppressClearTimer);
      suppressClearTimer = setTimer(() => {
        suppressNextClick = false;
        suppressClearTimer = null;
      }, 400);
    };

    const engage = () => {
      const pending = aimAssistTimers.get(assistKey);
      if (pending) {
        clearTimer(pending.timerId);
        aimAssistTimers.delete(assistKey);
      }
      // Aim alone: gripping here would throw a held patty the moment the button is let go.
      combiner.setAimStick(assistKey, aimX, aimY, 0);
      setVisualPressed(true);
      publishCurrentInput();
    };

    const release = () => {
      if (isHeld()) return;
      const pending = aimAssistTimers.get(assistKey);
      if (pending) {
        clearTimer(pending.timerId);
        aimAssistTimers.delete(assistKey);
      }
      combiner.releasePointer(assistKey);
      setVisualPressed(false);
      publishCurrentInput();
    };

    const finishPointer = (event, markClick = false) => {
      if (!heldPointers.delete(event.pointerId)) return;
      if (markClick) markDirectActivation();
      release();
    };

    button.addEventListener('pointerdown', (event) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      markDirectActivation();
      try {
        button.setPointerCapture?.(event.pointerId);
      } catch {
        // Synthetic events or detached nodes may refuse capture; window listeners still finish.
      }
      heldPointers.add(event.pointerId);
      engage();
    });
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(end, (event) => {
        event.stopPropagation?.();
        finishPointer(event, end === 'pointerup');
      });
    }
    const handleWindowPointerEnd = (event) => {
      finishPointer(event, event.type === 'pointerup');
    };
    windowTarget?.addEventListener?.('pointerup', handleWindowPointerEnd);
    windowTarget?.addEventListener?.('pointercancel', handleWindowPointerEnd);
    aimAssistCleanups.push(() => {
      windowTarget?.removeEventListener?.('pointerup', handleWindowPointerEnd);
      windowTarget?.removeEventListener?.('pointercancel', handleWindowPointerEnd);
    });
    button.addEventListener('keydown', (event) => {
      if (event.code !== 'Space' && event.code !== 'Enter') return;
      event.preventDefault?.();
      event.stopPropagation?.();
      markDirectActivation();
      if (event.repeat) return;
      heldKeys.add(event.code);
      engage();
    });
    button.addEventListener('keyup', (event) => {
      if (event.code !== 'Space' && event.code !== 'Enter') return;
      event.preventDefault?.();
      event.stopPropagation?.();
      const before = combiner.currentState();
      combiner.releaseKey(event.code);
      const wasKeyHeld = heldKeys.delete(event.code);
      if (wasKeyHeld && !isHeld()) {
        release();
        return;
      }
      if (!statesEqual(before, combiner.currentState())) {
        publishCurrentInput();
      }
    });
    button.addEventListener('blur', () => {
      if (!isHeld() && !aimAssistTimers.has(assistKey)) return;
      heldKeys.clear();
      heldPointers.clear();
      release();
    });
    button.addEventListener('click', (event) => {
      event.stopPropagation?.();
      if (suppressNextClick) {
        suppressNextClick = false;
        if (suppressClearTimer !== null) {
          clearTimer(suppressClearTimer);
          suppressClearTimer = null;
        }
        return;
      }
      if (!session || controllerPanel.hidden) return;
      engage();
      const timerId = setTimer(() => {
        aimAssistTimers.delete(assistKey);
        if (isHeld()) return;
        combiner.releasePointer(assistKey);
        setVisualPressed(false);
        publishCurrentInput();
      }, clickPulseMs);
      aimAssistTimers.set(assistKey, {
        timerId,
        resetVisuals: () => {
          heldKeys.clear();
          heldPointers.clear();
          setVisualPressed(false);
        },
      });
    });
  }

  function createStickElement({ role, heading, ariaLabel, controls = [] }) {
    const stick = documentTarget.createElement('div');
    stick.className = `pad-stick pad-stick-${role}`;
    stick.dataset.stick = role;
    stick.dataset.active = 'false';
    stick.setAttribute('role', 'group');
    stick.setAttribute('aria-label', ariaLabel);

    const label = documentTarget.createElement('span');
    label.className = 'pad-stick-label';
    label.setAttribute('aria-hidden', 'true');
    label.textContent = heading;

    const well = documentTarget.createElement('span');
    well.className = 'pad-stick-well';
    well.setAttribute('aria-hidden', 'true');

    const puck = documentTarget.createElement('span');
    puck.className = 'pad-stick-puck';
    puck.setAttribute('aria-hidden', 'true');

    stick.append(label, well, puck);
    addAssistButtons(stick, controls, role);
    bindStick(stick, role);
    return stick;
  }

  function addAssistButtons(stick, controls, role) {
    // Keep semantic directional buttons inside each stick (visually hidden until focused)
    // so keyboard, switch, and screen-reader users can move and aim without toggling modes.
    for (const control of controls) {
      const button = documentTarget.createElement('button');
      button.type = 'button';
      button.className = 'pad-stick-assist';
      button.dataset.action = control.action;
      button.dataset.pressed = 'false';
      button.setAttribute('aria-pressed', 'false');
      button.textContent = control.label;
      if (role === 'aim') {
        registerAimAssistButton(button, stick, control);
      } else {
        for (const pointerEvent of ['pointerdown', 'pointerup', 'pointercancel']) {
          button.addEventListener(pointerEvent, (event) => {
            event.stopPropagation?.();
          });
        }
        registerPadButton(button, control.bit);
      }
      stick.append(button);
    }
  }

  function bindStick(stick, role) {
    const binder = bindFloatingStickElement(stick, {
      windowTarget,
      latchEngagement: role === 'aim',
      onChange(pointerId, axisX, axisY, engaged) {
        if (role === 'aim') {
          combiner.setAimStick(pointerId, axisX, axisY, engaged ? REMOTE_ACTION.AIM_HOLD : 0);
        } else {
          combiner.setMoveStick(pointerId, axisX, axisY);
        }
        publishCurrentInput();
      },
      onRelease(pointerId, interrupted) {
        combiner.releasePointer(pointerId);
        publishCurrentInput(interrupted && role === 'aim');
      },
    });
    gestureBinders.push(binder);
  }

  function createSwipeElement(controls) {
    const surface = documentTarget.createElement('div');
    surface.className = 'pad-stick pad-swipe';
    surface.setAttribute('role', 'group');
    surface.setAttribute('aria-label', 'Swipe to steer');
    const label = documentTarget.createElement('span');
    label.setAttribute('aria-hidden', 'true');
    label.textContent = 'Swipe';
    surface.append(label);
    addAssistButtons(surface, controls, 'move');
    const video = root.querySelector('#game-view-video');
    const resetLabel = () => {
      surface.dataset.active = "false";
      label.textContent = "Swipe";
    };
    gestureBinders.push(bindSwipes([surface, video].filter(Boolean), windowTarget, (pointerId, mask) => {
      if (mask) combiner.pressPointer(pointerId, mask);
      else combiner.releasePointer(pointerId);
      surface.dataset.active = String(Boolean(mask));
      label.textContent = controls.find(control => control.bit === mask)?.label ?? 'Swipe';
      publishCurrentInput();
    }, resetLabel));
    return surface;
  }

  function renderControllerPad(controllerDescriptor) {
    activeControllerDescriptor = controllerDescriptor;
    disposeGestureBinders();
    const resolved = resolveControllerLayout(controllerDescriptor);
    const useSticks = Boolean(resolved.supportsTwinSticks && analogAimSupported && preferredTouchStyle === 'sticks');
    activeButtonsByBit = new Map();
    controllerPad.replaceChildren();
    controllerPad.dataset.layout = resolved.layout;
    controllerPad.dataset.style = bratdog ? steering : useSticks ? 'sticks' : 'dpads';
    syncSticksButton(resolved);

    if (controllerPad.dataset.style === 'swipes') {
      controllerPad.append(createSwipeElement(resolved.directions));
    } else if (useSticks) {
      controllerPad.append(
        createStickElement({
          role: 'move',
          heading: 'Move',
          ariaLabel: 'Movement stick',
          controls: resolved.directions,
        }),
        createStickElement({
          role: 'aim',
          heading: 'Aim & Grip',
          ariaLabel: 'Aim and grip stick',
          controls: resolved.aims ?? [],
        })
      );
    } else {
      const directionGroups = [[resolved.directions, 'Movement controls'], [resolved.aims ?? [], 'Aim controls']];
      for (const [directions, name] of directionGroups) {
        if (directions.length === 0) continue;
        const directionGroup = documentTarget.createElement('div');
        directionGroup.className = `pad-directions pad-directions-${resolved.directionalMode}`;
        directionGroup.setAttribute('role', 'group');
        directionGroup.setAttribute('aria-label', name);

        if (resolved.aims) {
          // The two sets look alike and their buttons show arrows alone, so each says which it is.
          const heading = documentTarget.createElement('span');
          heading.className = 'pad-heading';
          heading.setAttribute('aria-hidden', 'true');
          heading.textContent = directions === resolved.aims ? 'Aim' : 'Move';
          directionGroup.append(heading);
        }
        for (const control of directions) {
          directionGroup.append(createPadButton({
            label: control.label,
            symbol: control.symbol,
            action: control.action,
            bit: control.bit,
            extraClass: `pad-dir-${control.action.split('-')[1]}`,
          }));
        }
        letThumbSlide(directionGroup, directions, {
          mode: resolved.directionalMode, diagonals: resolved.diagonals, turn: resolved.layout === 'rotate-thrust-fire',
        });
        controllerPad.append(directionGroup);
      }
    }

    if (resolved.actions.length > 0) {
      const actionGroup = documentTarget.createElement('div');
      actionGroup.className = `pad-actions pad-actions-${resolved.layout}`;
      actionGroup.setAttribute('role', 'group');
      actionGroup.setAttribute('aria-label', 'Action buttons');

      for (const control of resolved.actions) {
        actionGroup.append(createPadButton({
          label: control.label,
          action: control.action,
          bit: control.bit,
          extraClass: 'pad-action-btn',
        }));
      }
      controllerPad.append(actionGroup);
    }

    if (menuButton) {
      if (!activeButtonsByBit.has(REMOTE_ACTION.MENU)) {
        activeButtonsByBit.set(REMOTE_ACTION.MENU, []);
      }
      activeButtonsByBit.get(REMOTE_ACTION.MENU).push(menuButton);
    }

    if (keyboardHint) {
      keyboardHint.textContent = resolved.keyboardHint;
      if (controllerPad.dataset.style === 'swipes') {
        const hint = documentTarget.createElement('span');
        hint.className = 'swipe-hint';
        hint.textContent = 'Swipe to steer. Change direction without lifting to turn a corner. ';
        const pictureHint = documentTarget.createElement('span');
        pictureHint.className = 'swipe-picture-hint';
        pictureHint.textContent = 'You can swipe on the picture too. ';
        keyboardHint.replaceChildren(hint, pictureHint, resolved.keyboardHint);
      }
    }
  }

  function showJoinView({ focusInput = true } = {}) {
    disposeGestureBinders();
    activeControllerDescriptor = null;
    bratdog = false;
    analogAimSupported = false;
    privateAnalogAim = null;
    gameView.reset();
    controllerPanel.hidden = true;
    joinPanel.hidden = false;
    if (sticksButton) sticksButton.hidden = true;
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = 'Join room';
    }
    codeInput.disabled = false;
    if (focusInput) codeInput.focus();
  }

  function showControllerView(state) {
    joinPanel.hidden = true;
    controllerPanel.hidden = false;
    bratdog = state.game === 'bratdog';
    analogAimSupported = privateAnalogAim ?? (state.controller?.analogAim === true);
    applySeatIdentity(state.seat);
    if (gameTitle) {
      gameTitle.textContent = state.controller?.title || state.game || 'Party room';
    }
    if (transportBadge) {
      transportBadge.textContent = transportModeLabel(state.transport);
    }
    gameView.setTransport(state.transport);
    renderControllerPad(state.controller);
    controllerPad.focus();
  }

  /** The host's answer to who this guest is. */
  async function followIdentityReply(activeSession, identity, reply) {
    if (reply.result === 'accepted') {
      const color = PLAYER_COLORS.find(({ id }) => id === reply.color) ?? PLAYER_COLORS[0];
      const isNew = ownIdentity?.label !== reply.code || ownIdentity.colorHex !== color.hex;
      // Whatever was shown before they were let in, a request to reload included, is over.
      if (ownIdentity === null) customIdentity = null;
      ownIdentity = { label: reply.code, colorHex: color.hex };
      isPickingLetters = false;
      player.cancel();
      player.letIn(identity);
      if (controllerPanel.hidden) showControllerView(activeSession.getState());
      else applySeatIdentity(activeSession.getState()?.seat ?? 0);
      const isOtherColor = identity.color && identity.color !== color.id;
      // A line of its own: the status line has moved on to the picture before anyone reads it.
      if (seatNote) seatNote.textContent = isOtherColor ? `Someone has your color, so you are ${color.name} here.` : '';
      if (isNew) announceStatus(`You are ${reply.code}.`);
      return;
    }
    // Said twice, it is still one question.
    if (isPickingLetters) return;
    ownIdentity = null;
    customIdentity = null;
    isPickingLetters = true;
    clearInputs();
    syncPressedVisuals(0);
    activeSession.releaseAllInputs();
    controllerPanel.hidden = true;
    announceStatus('');
    const next = await player.askForOtherCode(identity);
    // Leaving, or being let in after all, has answered it already.
    if (session !== activeSession || !isPickingLetters) return;
    if (next === null) {
      activeSession.disconnect();
      return;
    }
    announceStatus(`Asking to play as ${next.code}…`);
    showControllerView(activeSession.getState());
    introduce(activeSession, next);
  }

  /** The player the host has been told of last, which its answers are about. */
  let introduced = null;
  function introduce(activeSession, identity) {
    introduced = identity;
    isPickingLetters = false;
    activeSession.identify(identity);
  }

  /** Who joins, once the room is known to be open. Throws what the room says, and null is no longer joining. */
  async function askWhoJoins(roomCode) {
    const room = await readRoom(roomCode, { origin });
    joinPanel.hidden = true;
    announceStatus('');
    const identity = await player.introduce(room.game);
    joinPanel.hidden = false;
    return identity;
  }

  async function joinRoom(rawCode) {
    if (connecting || session) return;
    const normalized = normalizeRoomCode(rawCode);
    if (!normalized) {
      showError('Enter a valid 4 to 6 character room code (letters and numbers, excluding 0, O, 1, and I).');
      codeInput.focus();
      return;
    }

    connecting = true;
    customIdentity = null;
    ownIdentity = null;
    isPickingLetters = false;
    if (seatNote) seatNote.textContent = '';
    privateAnalogAim = null;
    codeInput.value = normalized;
    codeInput.disabled = true;
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = 'Joining…';
    }
    showError('');
    announceStatus(`Joining room ${normalized}…`);

    let identity = null;
    if (player) {
      try {
        identity = await askWhoJoins(normalized);
      } catch (error) {
        refuseJoin(error);
        return;
      }
      if (identity === null) {
        connecting = false;
        showJoinView();
        return;
      }
      announceStatus(`Joining room ${normalized}…`);
    }

    let latestPicture = 0;
    const activeSession = createSession({
      origin,
      onRoomState(state) {
        if (session !== activeSession) return;
        applySeatIdentity(state.seat);
        if (transportBadge) {
          transportBadge.textContent = transportModeLabel(state.transport);
        }
      },
      onCue(cue) {
        if (session !== activeSession) return;
        if (cue.cue === 'identity') {
          customIdentity = { label: cue.label, colorHex: cue.color_hex };
          applySeatIdentity(activeSession.getState()?.seat ?? 0);
          announceStatus(`Seat updated: ${cue.label}.`);
          return;
        }
        if (cue.cue === 'haptic' && hapticsEnabled && typeof vibrate === 'function') {
          try {
            vibrate(hapticPatternMs(cue.pattern));
          } catch {
            // Vibration can be blocked before a user gesture.
          }
        }
      },
      onPrivate(envelope) {
        if (session !== activeSession) return;
        if (!bratdog && typeof envelope.data?.analogAim === 'boolean') {
          privateAnalogAim = envelope.data.analogAim;
          if (envelope.data.analogAim !== analogAimSupported) {
            const previousStyle = controllerPad.dataset.style;
            analogAimSupported = envelope.data.analogAim;
            if (activeControllerDescriptor && !controllerPanel.hidden) {
              const resolved = resolveControllerLayout(activeControllerDescriptor);
              const nextStyle = resolved.supportsTwinSticks && analogAimSupported && preferredTouchStyle === 'sticks'
                ? 'sticks'
                : 'dpads';
              syncSticksButton(resolved);
              if (nextStyle !== previousStyle) {
                clearInputs();
                syncPressedVisuals(0);
                session?.releaseAllInputs?.();
                renderControllerPad(activeControllerDescriptor);
              }
            }
          }
        }
        if (typeof envelope.data?.pictureHeld !== 'boolean') return;
        const { pictureHeld, pictureRevision } = envelope.data;
        if (!Number.isSafeInteger(pictureRevision) || pictureRevision <= latestPicture) return;
        latestPicture = pictureRevision;
        gameView.setPictureHeld(pictureHeld);
      },
      onIdentityReply(reply) {
        if (session === activeSession) void followIdentityReply(activeSession, introduced, reply);
      },
      onIdentityUnanswered() {
        if (session === activeSession && ownIdentity === null) {
          announceStatus('The game has not answered yet. If your buttons work, you can play.');
        }
      },
      onStream(stream) {
        if (session !== activeSession) return;
        gameView.setStream(stream);
      },
      onTransportMode(mode) {
        if (session !== activeSession) return;
        gameView.setTransport(mode);
        if (transportBadge) {
          transportBadge.textContent = transportModeLabel(mode);
        }
      },
      onError(error) {
        if (session !== activeSession) return;
        showError(error?.message || 'Room error.');
      },
      onClosed(reason) {
        if (session !== activeSession) return;
        session = null;
        connecting = false;
        clearInputs();
        syncPressedVisuals(0);
        const description = isPickingLetters && reason === 'kicked'
          ? 'Your seat was let go. Join again to pick other letters.'
          : describeRoomCloseReason(reason);
        player?.cancel();
        showJoinView({ focusInput: true });
        if (reason === 'guest-left') {
          showError('');
          announceStatus(description);
        } else {
          showError(description);
          announceStatus(description);
        }
      },
    });

    session = activeSession;

    try {
      const initialState = await activeSession.connect(normalized);
      connecting = false;
      showControllerView(initialState);
      const label = initialState.controller?.title || initialState.game || `room ${initialState.roomCode}`;
      if (identity) {
        announceStatus(`Joining ${label} as ${identity.code}…`);
        introduce(activeSession, identity);
      } else {
        announceStatus(`Connected to ${label} as ${defaultSeatIdentity(initialState.seat).label}.`);
      }
    } catch (error) {
      const alreadyClosedByUser = session !== activeSession || error?.code === 'session-closed';
      if (session === activeSession) {
        session = null;
      }
      connecting = false;
      clearInputs();
      if (!alreadyClosedByUser) refuseJoin(error);
    }
  }

  function refuseJoin(error) {
    connecting = false;
    showJoinView({ focusInput: true });
    showError(error?.message || 'Unable to join that party room.');
    announceStatus('Could not join room.');
  }

  joinForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void joinRoom(codeInput.value);
  });

  codeInput.addEventListener('input', () => {
    const cleaned = codeInput.value.toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (cleaned !== codeInput.value) codeInput.value = cleaned;
  });

  if (menuButton) {
    registerPadButton(menuButton, REMOTE_ACTION.MENU);
  }

  sticksButton?.addEventListener('click', (event) => {
    if (!activeControllerDescriptor || (!bratdog && !analogAimSupported)) return;
    clearInputs();
    syncPressedVisuals(0);
    session?.releaseAllInputs?.();
    if (bratdog) {
      steering = steering === 'swipes' ? 'dpads' : 'swipes';
      writePreferredTouchStyle(storage, steering, STEERING_KEY);
      announceStatus(steering === 'swipes' ? 'Swipe enabled.' : 'D-pad enabled.');
    } else {
      preferredTouchStyle = preferredTouchStyle === 'sticks' ? 'dpads' : 'sticks';
      writePreferredTouchStyle(storage, preferredTouchStyle);
      announceStatus(preferredTouchStyle === 'sticks' ? 'Twin Sticks enabled.' : 'D-Pads enabled.');
    }
    renderControllerPad(activeControllerDescriptor);
    if (event.detail > 0) controllerPad.focus({ preventScroll: true });
  });

  hapticsButton?.addEventListener('click', (event) => {
    hapticsEnabled = !hapticsEnabled;
    hapticsButton.setAttribute('aria-pressed', hapticsEnabled ? 'true' : 'false');
    hapticsButton.textContent = hapticsEnabled ? 'Haptics: On' : 'Haptics: Off';
    announceStatus(hapticsEnabled ? 'Haptics enabled.' : 'Haptics muted.');
    // Pressed by a mouse or finger, the button would keep focus and swallow the game's keys.
    if (event.detail > 0) controllerPad.focus({ preventScroll: true });
  });

  leaveButton?.addEventListener('click', () => {
    session?.disconnect();
  });

  const handleKeyDown = (event) => {
    if (!session || controllerPanel.hidden) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (shouldIgnoreGlobalKey(event.target)) return;
    if (
      (event.target?.classList?.contains('pad-button') || event.target?.classList?.contains('pad-stick-assist'))
      && (event.code === 'Space' || event.code === 'Enter')
    ) {
      return;
    }
    const bit = keyboardCodeToBit(event.code, controllerPad.dataset.layout);
    if (!bit) return;
    event.preventDefault();
    if (event.repeat) return;
    combiner.pressKey(event.code, bit);
    publishCurrentInput();
  };

  const handleKeyUp = (event) => {
    if (!session || controllerPanel.hidden) return;
    const before = combiner.currentMask();
    combiner.releaseButtonKeyCode(event.code);
    const bit = keyboardCodeToBit(event.code, controllerPad.dataset.layout);
    if (bit) {
      combiner.releaseKey(event.code);
    }
    if (combiner.currentMask() !== before) {
      publishCurrentInput();
    }
  };

  const releaseAll = () => {
    if (!session) return;
    clearInputs();
    syncPressedVisuals(0);
    session.releaseAllInputs();
  };

  /** Finger presses not known to have ended, oldest first. A mouse or a pen is never among them. */
  const fingers = new Set();

  function removePendingTouchPointer(pointerId) {
    for (let index = pendingTouchPointers.length - 1; index >= 0; index -= 1) {
      if (pendingTouchPointers[index].pointerId === pointerId) {
        pendingTouchPointers.splice(index, 1);
      }
    }
  }

  function pairPendingTouches(changedTouches) {
    const claimed = new Set(touchIdByPointerId.values());
    for (const touch of changedTouches) {
      if (claimed.has(touch.identifier) || pendingTouchPointers.length === 0) continue;
      let bestIndex = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let index = 0; index < pendingTouchPointers.length; index += 1) {
        const candidate = pendingTouchPointers[index];
        const distance = Math.hypot(touch.clientX - candidate.clientX, touch.clientY - candidate.clientY);
        if (distance <= bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      }
      const [matched] = pendingTouchPointers.splice(bestIndex, 1);
      touchIdByPointerId.set(matched.pointerId, touch.identifier);
      claimed.add(touch.identifier);
    }
  }

  const noteFinger = ({ pointerId, pointerType, clientX = 0, clientY = 0 }) => {
    if (pointerType !== 'touch') return;
    fingers.delete(pointerId);
    fingers.add(pointerId);
    removePendingTouchPointer(pointerId);
    pendingTouchPointers.push({ pointerId, clientX, clientY });
  };

  const forgetFinger = ({ pointerId, pointerType }) => {
    if (pointerType !== 'touch') return;
    if (thumbs.has(pointerId) || padButtonPointers.has(pointerId)) return;
    fingers.delete(pointerId);
    touchIdByPointerId.delete(pointerId);
    removePendingTouchPointer(pointerId);
  };

  const handleWindowPointerEnd = (event) => {
    const releasedThumb = thumbs.delete(event.pointerId);
    const releasedButton = padButtonPointers.delete(event.pointerId);
    if (releasedThumb || releasedButton) {
      combiner.releasePointer(event.pointerId);
      publishCurrentInput(event.type === 'pointercancel' && releasedButton);
    }
    if (event.pointerType === 'touch') {
      fingers.delete(event.pointerId);
      touchIdByPointerId.delete(event.pointerId);
      removePendingTouchPointer(event.pointerId);
    }
  };

  /** Reconcile tracked touch pointers against the browser's active touch list on every touch
      event so losing one thumb during two-thumb play releases that control right away. */
  const dropLostTouches = (event) => {
    const starting = event.type === 'touchstart';
    const activeTouches = [...(event.touches ?? [])];
    if (starting && event.changedTouches) {
      pairPendingTouches([...event.changedTouches]);
    }
    const activeTouchIds = new Set(activeTouches.map((touch) => touch.identifier));
    const before = combiner.currentState();
    const toDrop = new Set();

    if (activeTouches.length === 0) {
      pendingTouchPointers.length = 0;
      for (const finger of fingers) toDrop.add(finger);
    } else if (activeTouches.length === 1 && starting) {
      const keptId = [...fingers].at(-1);
      for (const finger of fingers) {
        if (finger !== keptId) toDrop.add(finger);
      }
    } else {
      for (const [pointerId, touchId] of touchIdByPointerId.entries()) {
        if (!activeTouchIds.has(touchId)) toDrop.add(pointerId);
      }
    }

    const lifted = new Set(event.type === 'touchend'
      ? [...(event.changedTouches ?? [])].map(touch => touch.identifier) : []);
    const grip = REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD;
    let interrupted = false;
    let liftedGrip = false;
    reconcilingTouches = true;
    try {
      for (const finger of toDrop) {
        const intentional = lifted.has(touchIdByPointerId.get(finger));
        const held = combiner.currentState().actionMask & grip;
        fingers.delete(finger);
        touchIdByPointerId.delete(finger);
        removePendingTouchPointer(finger);
        thumbs.delete(finger);
        padButtonPointers.delete(finger);
        for (const binder of gestureBinders) binder.releasePointer(finger);
        for (const releaseAimPointer of aimAssistReleasePointers) releaseAimPointer(finger);
        combiner.releasePointer(finger);
        if (held & ~combiner.currentState().actionMask) {
          if (intentional) liftedGrip = true;
          else interrupted = true;
        }
      }
    } finally {
      reconcilingTouches = false;
    }
    // An identified lift owns the throw even if another grip finger was lost.
    if (!statesEqual(before, combiner.currentState())) publishCurrentInput(interrupted && !liftedGrip);
  };
  const touchListeners = [['pointerdown', noteFinger], ['pointerup', forgetFinger],
    ['pointercancel', forgetFinger], ['touchstart', dropLostTouches],
    ['touchend', dropLostTouches], ['touchcancel', dropLostTouches]];
  // On the way down, so the newest finger is known whatever a control does with the event.
  const touchListening = { capture: true, passive: true };

  const handleVisibilityChange = () => {
    if (documentTarget?.hidden) releaseAll();
  };

  const handlePageHide = () => {
    session?.disconnect();
  };

  windowTarget?.addEventListener?.('keydown', handleKeyDown);
  windowTarget?.addEventListener?.('keyup', handleKeyUp);
  windowTarget?.addEventListener?.('pointerup', handleWindowPointerEnd);
  windowTarget?.addEventListener?.('pointercancel', handleWindowPointerEnd);
  windowTarget?.addEventListener?.('blur', releaseAll);
  windowTarget?.addEventListener?.('orientationchange', releaseAll);
  windowTarget?.addEventListener?.('pagehide', handlePageHide);
  for (const [type, listener] of touchListeners) windowTarget?.addEventListener?.(type, listener, touchListening);
  documentTarget?.addEventListener?.('visibilitychange', handleVisibilityChange);

  const initialParams = new URLSearchParams(search);
  const initialRoomParam = initialParams.get('room');
  if (initialRoomParam) {
    const normalized = normalizeRoomCode(initialRoomParam);
    codeInput.value = normalized ?? initialRoomParam.trim().toUpperCase();
    if (normalized) {
      void joinRoom(normalized);
    }
  }

  return {
    joinRoom,
    destroy() {
      disposeGestureBinders();
      clearAllPulseTimers();
      windowTarget?.removeEventListener?.('keydown', handleKeyDown);
      windowTarget?.removeEventListener?.('keyup', handleKeyUp);
      windowTarget?.removeEventListener?.('pointerup', handleWindowPointerEnd);
      windowTarget?.removeEventListener?.('pointercancel', handleWindowPointerEnd);
      windowTarget?.removeEventListener?.('blur', releaseAll);
      windowTarget?.removeEventListener?.('orientationchange', releaseAll);
      windowTarget?.removeEventListener?.('pagehide', handlePageHide);
      for (const [type, listener] of touchListeners) windowTarget?.removeEventListener?.(type, listener, touchListening);
      documentTarget?.removeEventListener?.('visibilitychange', handleVisibilityChange);
      session?.disconnect();
    },
  };
}
