// Browser DOM controller for the accessible /join/ web controller page.
// Works with zero WebGPU: joins a host's ephemeral party room by code or ?room= query,
// renders the declared layout for multi-touch phones and laptop keyboards, applies
// seat identity and haptic cues, and announces state transitions cleanly.

import {
  createInputCombiner,
  defaultSeatIdentity,
  describeRoomCloseReason,
  directionBitsAt,
  hapticPatternMs,
  keyboardCodeToBit,
  resolveControllerLayout,
  transportModeLabel,
} from './controller-layouts.js';
import { mountGameView } from './game-view.js';
import { createGuestRoomSession } from './guest-session.js';
import { REMOTE_ACTION, normalizeRoomCode } from './protocol.js';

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
  const gameTitle = root.querySelector('#controller-game-title');
  const transportBadge = root.querySelector('#controller-transport');
  const menuButton = root.querySelector('#controller-menu');
  const hapticsButton = root.querySelector('#controller-haptics');
  const leaveButton = root.querySelector('#controller-leave');
  const controllerPad = root.querySelector('#controller-pad');
  const keyboardHint = root.querySelector('#controller-keyboard-hint');

  if (!joinPanel || !joinForm || !codeInput || !controllerPanel || !controllerPad) {
    return null;
  }

  const createSession = options.createGuestRoomSession ?? createGuestRoomSession;
  const origin = options.origin ?? globalThis.location?.origin ?? 'https://beinsiculous.com';
  const search = options.search ?? globalThis.location?.search ?? '';
  const vibrate = options.vibrate ?? (
    typeof globalThis.navigator?.vibrate === 'function'
      ? (pattern) => globalThis.navigator.vibrate(pattern)
      : null
  );
  const windowTarget = options.windowTarget ?? globalThis.window ?? null;
  const documentTarget = options.documentTarget ?? globalThis.document ?? null;
  const clickPulseMs = options.clickPulseMs ?? 120;
  const setTimer = options.setTimer ?? ((callback, delayMs) => setTimeout(callback, delayMs));
  const clearTimer = options.clearTimer ?? ((timerId) => clearTimeout(timerId));

  const gameView = mountGameView(root, { announce: announceStatus, focusFallback: controllerPad, documentTarget });

  const combiner = createInputCombiner();
  const pulseTimersByBit = new Map();
  let session = null;
  let connecting = false;
  let hapticsEnabled = typeof vibrate === 'function';
  let customIdentity = null;
  let activeButtonsByBit = new Map();

  /** Pointers pressed on the directions, which steer until they lift or everything is let go. */
  const thumbs = new Set();

  /** Lets go of every input. Returns the mask that leaves. */
  function clearInputs() {
    clearAllPulseTimers();
    thumbs.clear();
    return combiner.clearAll();
  }

  function clearAllPulseTimers() {
    for (const timerId of pulseTimersByBit.values()) {
      clearTimer(timerId);
    }
    pulseTimersByBit.clear();
  }

  function triggerClickPulse(bit) {
    if (!session || controllerPanel.hidden || !bit) return;
    const existingTimer = pulseTimersByBit.get(bit);
    if (existingTimer !== undefined) {
      clearTimer(existingTimer);
    }
    pushInputMask(combiner.pressPulse(bit));
    const timerId = setTimer(() => {
      pulseTimersByBit.delete(bit);
      pushInputMask(combiner.releasePulse(bit));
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

  function pushInputMask(mask) {
    syncPressedVisuals(mask);
    session?.setInputState({ actionMask: mask, moveX: 0, moveY: 0 });
  }

  function applySeatIdentity(seat) {
    const fallback = defaultSeatIdentity(seat);
    const label = customIdentity?.label || fallback.label;
    const colorHex = customIdentity?.colorHex || fallback.colorHex;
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
      pushInputMask(combiner.pressPointer(event.pointerId, bit));
    });

    const releasePointer = (event) => {
      pushInputMask(combiner.releasePointer(event.pointerId));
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
      pushInputMask(combiner.pressButtonKey(bit));
    });

    button.addEventListener('keyup', (event) => {
      if (event.code !== 'Space' && event.code !== 'Enter') return;
      event.preventDefault();
      // Clear both button-level and global key state so moving focus mid-hold never sticks a key.
      combiner.releaseKey(event.code);
      pushInputMask(combiner.releaseButtonKey(bit));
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
      pushInputMask(combiner.releaseButtonKey(bit));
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
      const bits = directionsAt(event);
      pushInputMask(bits ? combiner.pressPointer(event.pointerId, bits) : combiner.releasePointer(event.pointerId));
    };
    group.addEventListener('pointerdown', (event) => {
      thumbs.add(event.pointerId);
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
        if (thumbs.delete(event.pointerId)) pushInputMask(combiner.releasePointer(event.pointerId));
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

  function renderControllerPad(controllerDescriptor) {
    const resolved = resolveControllerLayout(controllerDescriptor);
    activeButtonsByBit = new Map();
    controllerPad.replaceChildren();
    controllerPad.dataset.layout = resolved.layout;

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
      letThumbSlide(directionGroup, directions, { mode: resolved.directionalMode, diagonals: resolved.diagonals });
      controllerPad.append(directionGroup);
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
    }
  }

  function showJoinView({ focusInput = true } = {}) {
    gameView.reset();
    controllerPanel.hidden = true;
    joinPanel.hidden = false;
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
    codeInput.value = normalized;
    codeInput.disabled = true;
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = 'Joining…';
    }
    showError('');
    announceStatus(`Joining room ${normalized}…`);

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
        if (session !== activeSession || typeof envelope.data?.pictureHeld !== 'boolean') return;
        const { pictureHeld, pictureRevision } = envelope.data;
        if (!Number.isSafeInteger(pictureRevision) || pictureRevision <= latestPicture) return;
        latestPicture = pictureRevision;
        gameView.setPictureHeld(pictureHeld);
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
        const description = describeRoomCloseReason(reason);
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
      const identity = defaultSeatIdentity(initialState.seat);
      const label = initialState.controller?.title || initialState.game || `room ${initialState.roomCode}`;
      announceStatus(`Connected to ${label} as ${identity.label}.`);
    } catch (error) {
      const alreadyClosedByUser = session !== activeSession || error?.code === 'session-closed';
      if (session === activeSession) {
        session = null;
      }
      connecting = false;
      clearInputs();
      if (alreadyClosedByUser) return;
      showJoinView({ focusInput: true });
      const message = error?.message || 'Unable to join that party room.';
      showError(message);
      announceStatus('Could not join room.');
    }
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
    if (event.target?.classList?.contains('pad-button') && (event.code === 'Space' || event.code === 'Enter')) {
      return;
    }
    const bit = keyboardCodeToBit(event.code, controllerPad.dataset.layout);
    if (!bit) return;
    event.preventDefault();
    if (event.repeat) return;
    pushInputMask(combiner.pressKey(event.code, bit));
  };

  const handleKeyUp = (event) => {
    if (!session || controllerPanel.hidden) return;
    const bit = keyboardCodeToBit(event.code, controllerPad.dataset.layout);
    if (!bit) return;
    pushInputMask(combiner.releaseKey(event.code));
  };

  const releaseAll = () => {
    if (!session) return;
    pushInputMask(clearInputs());
    session.releaseAllInputs();
  };

  /** Finger presses not known to have ended, oldest first. A mouse or a pen is never among them. */
  const fingers = new Set();
  const noteFinger = ({ pointerId, pointerType }) => {
    if (pointerType !== 'touch') return;
    fingers.delete(pointerId);
    fingers.add(pointerId);
  };

  /** A phone that takes a touch for a gesture of its own may never say the finger lifted. Its list
      of fingers still on the screen is right all the same, so a control nobody holds is let go. */
  const dropLostTouches = (event) => {
    const starting = event.type === 'touchstart';
    if (event.touches.length > (starting ? 1 : 0)) return;
    const keptId = starting ? [...fingers].at(-1) : null;
    const before = combiner.currentMask();
    for (const finger of fingers) {
      if (finger === keptId) continue;
      fingers.delete(finger);
      thumbs.delete(finger);
      combiner.releasePointer(finger);
    }
    if (combiner.currentMask() !== before) pushInputMask(combiner.currentMask());
  };
  const touchListeners = [['pointerdown', noteFinger], ['touchstart', dropLostTouches],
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
  windowTarget?.addEventListener?.('blur', releaseAll);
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
      clearAllPulseTimers();
      windowTarget?.removeEventListener?.('keydown', handleKeyDown);
      windowTarget?.removeEventListener?.('keyup', handleKeyUp);
      windowTarget?.removeEventListener?.('blur', releaseAll);
      windowTarget?.removeEventListener?.('pagehide', handlePageHide);
      for (const [type, listener] of touchListeners) windowTarget?.removeEventListener?.(type, listener, touchListening);
      documentTarget?.removeEventListener?.('visibilitychange', handleVisibilityChange);
      session?.disconnect();
    },
  };
}
