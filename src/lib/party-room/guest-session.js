// Guest-side party room controller session: joins a room by short code,
// maintains a WebRTC-first + WS-relay-fallback PeerChannel to the host,
// sends change-driven + heartbeat input updates, and surfaces cues/status.

import { PeerChannel } from './peer-channel.js';
import {
  INPUT_HEARTBEAT_INTERVAL_MS,
  MAX_RECENT_TURNS,
  TURN_HISTORY_MS,
  TURN_MASK,
  REMOTE_ACTION,
  createHeartbeatEnvelope,
  createIdentityEnvelope,
  createInputEnvelope,
  createRelayEnvelope,
  createSignalEnvelope,
  normalizeRoomCode,
  parseEnvelope,
  sanitizeActionMask,
  sanitizeAxis,
} from './protocol.js';

const ANALOG_COALESCE_INTERVAL_MS = 16;
// DRY twin with insiculous_2d/crates/input/src/gamepad.rs::step_menu_direction.
const MENU_AXIS_THRESHOLD = 0.5;
const MENU_RELEASE_THRESHOLD = 0.35;
const MENU_CONE_HYSTERESIS = 0.15;
const MAX_AIM_RELEASE_HISTORY = 4;
/** How long to wait for the host's answer before each time an identity is sent again. The last repeats. */
const IDENTITY_RETRY_DELAYS_MS = Object.freeze([500, 1000, 1000, 2000, 5000]);
const RELEASE_ECHO_DELAYS_MS = Object.freeze([40, 100]);
const COMBINED_HOLD_MASK = REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD;

function stepMenuDirection(current, x, y) {
  const isActive = (magnitude) => magnitude > MENU_AXIS_THRESHOLD;
  const fromNeutral = (axisX, axisY) => {
    const absX = Math.abs(axisX);
    const absY = Math.abs(axisY);
    if (!isActive(absX) && !isActive(absY)) return 'neutral';
    if (absX > absY) return axisX >= 0 ? 'right' : 'left';
    return axisY >= 0 ? 'up' : 'down';
  };
  const advanceAxis = (lead, orthogonal, stay, orthoPos, orthoNeg) => {
    if (isActive(Math.max(-lead, 0))) return fromNeutral(x, y);
    if (
      isActive(Math.abs(orthogonal))
      && (lead < MENU_RELEASE_THRESHOLD || Math.abs(orthogonal) > lead + MENU_CONE_HYSTERESIS)
    ) {
      return orthogonal >= 0 ? orthoPos : orthoNeg;
    }
    return lead >= MENU_RELEASE_THRESHOLD ? stay : 'neutral';
  };
  switch (current) {
    case 'right': return advanceAxis(x, y, 'right', 'up', 'down');
    case 'left': return advanceAxis(-x, y, 'left', 'up', 'down');
    case 'up': return advanceAxis(y, x, 'up', 'right', 'left');
    case 'down': return advanceAxis(-y, x, 'down', 'right', 'left');
    default: return fromNeutral(x, y);
  }
}

function menuDirectionWouldChangeIfSkipped(baseDirection, pending, next) {
  const viaPending = stepMenuDirection(baseDirection, pending.moveX, pending.moveY);
  const direct = stepMenuDirection(baseDirection, next.moveX, next.moveY);
  if (viaPending === direct) return false;
  return stepMenuDirection(viaPending, next.moveX, next.moveY) !== direct;
}

function moveAxisRetreatedOrFlipped(previousAxis, nextAxis) {
  return (previousAxis * nextAxis < 0)
    || (Math.abs(previousAxis) > MENU_AXIS_THRESHOLD && Math.abs(nextAxis) <= MENU_AXIS_THRESHOLD);
}

function moveValleyWouldBeSkipped(lastSent, pending, next) {
  return (
    Math.hypot(lastSent.x, lastSent.y) >= MENU_RELEASE_THRESHOLD
    && Math.hypot(pending.moveX, pending.moveY) < MENU_RELEASE_THRESHOLD
    && Math.hypot(next.moveX, next.moveY) >= MENU_RELEASE_THRESHOLD
  ) || (
    Math.abs(lastSent.x) >= MENU_RELEASE_THRESHOLD
    && Math.abs(pending.moveX) < MENU_RELEASE_THRESHOLD
    && Math.abs(next.moveX) >= MENU_RELEASE_THRESHOLD
  ) || (
    Math.abs(lastSent.y) >= MENU_RELEASE_THRESHOLD
    && Math.abs(pending.moveY) < MENU_RELEASE_THRESHOLD
    && Math.abs(next.moveY) >= MENU_RELEASE_THRESHOLD
  );
}

function resolveOrigins(rawOrigin) {
  const origin = rawOrigin || globalThis.location?.origin || '';
  const parsed = new URL(origin);
  const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  return {
    httpOrigin: parsed.origin,
    wsOrigin: `${wsProtocol}//${parsed.host}`,
  };
}

const defaultNow = () => (
  typeof globalThis.performance?.now === 'function'
    ? globalThis.performance.now()
    : Date.now()
);

/** What the room service says of an open room, or a throw with its reason and `code`. */
export async function fetchRoom(roomCode, { origin, fetch: fetchImpl = globalThis.fetch?.bind(globalThis) } = {}) {
  const response = await fetchImpl(`${resolveOrigins(origin).httpOrigin}/api/room/${roomCode}`, { method: 'GET' });
  const body = await response.json().catch(() => ({}));
  if (response.ok) return body;
  const error = new Error(body.message || 'Unable to join that room.');
  error.code = body.code || 'room-unavailable';
  throw error;
}

export function createGuestRoomSession(options = {}) {
  const fetchImpl = options.fetch ?? globalThis.fetch?.bind(globalThis);
  const WebSocketCtor = options.WebSocketCtor ?? globalThis.WebSocket;
  const PeerConnectionCtor = options.PeerConnectionCtor ?? globalThis.RTCPeerConnection ?? null;
  const iceServers = options.iceServers;
  const iceTimeoutMs = options.iceTimeoutMs;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? INPUT_HEARTBEAT_INTERVAL_MS;
  const setTimer = options.setTimer ?? ((callback, delayMs) => {
    const handle = setTimeout(callback, delayMs);
    handle?.unref?.();
    return handle;
  });
  const clearTimer = options.clearTimer ?? ((timerId) => clearTimeout(timerId));
  const setRepeatTimer = options.setInterval ?? ((callback, intervalMs) => {
    const handle = setInterval(callback, intervalMs);
    handle?.unref?.();
    return handle;
  });
  const clearRepeatTimer = options.clearInterval ?? ((timerId) => clearInterval(timerId));
  const now = options.now ?? defaultNow;
  const releaseTtlMs = options.releaseTtlMs ?? 500;

  const onRoomState = options.onRoomState ?? (() => {});
  const onCue = options.onCue ?? (() => {});
  const onFrame = options.onFrame ?? (() => {});
  const onPrivate = options.onPrivate ?? (() => {});
  const onIdentityReply = options.onIdentityReply ?? (() => {});
  const onIdentityUnanswered = options.onIdentityUnanswered ?? (() => {});
  const onStream = options.onStream ?? (() => {});
  const onTransportMode = options.onTransportMode ?? (() => {});
  const onClosed = options.onClosed ?? (() => {});
  const onError = options.onError ?? (() => {});

  let socket = null;
  let peerChannel = null;
  let turnServers = [];
  let roomState = null;
  let status = 'idle';
  let cancelPendingConnect = null;
  let closeReason = null;
  let inputSequence = 0;
  let recentTurns = [];
  let lastDirection = 0;
  let heartbeatTimerId = null;
  let coalesceTimerId = null;
  let releaseEchoTimerIds = [];
  let currentInput = { mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 };
  let lastSentMove = { x: 0, y: 0 };
  let sentMenuDirection = 'neutral';
  let lastNonZeroAim = { x: 0, y: 0 };
  let aimHoldSeq = 0;
  let holdGroupSeq = 0;
  let interruptedAtSeq = 0;
  let aimReleaseSeq = 0;
  let lastReleaseAim = { x: 0, y: 0 };
  let lastReleaseAtMs = null;
  let recentAimReleases = [];
  let identityMessage = null;
  let identityAttempts = 0;
  let identityRevision = 0;
  let identityTimerId = null;

  function closeSocket(targetSocket, code = 1000, reason = '') {
    if (!targetSocket) return;
    targetSocket.onopen = null;
    targetSocket.onmessage = null;
    targetSocket.onerror = null;
    targetSocket.onclose = null;
    try {
      targetSocket.close(code, reason);
    } catch {
      // Socket may already be closing.
    }
  }

  function sendSocketEnvelope(envelope) {
    if (!socket || socket.readyState !== 1) return false;
    try {
      socket.send(JSON.stringify(envelope));
      return true;
    } catch {
      return false;
    }
  }

  function hasActiveInput(input) {
    return input.mask !== 0
      || input.moveX !== 0
      || input.moveY !== 0
      || input.aimX !== 0
      || input.aimY !== 0;
  }

  function clearReleaseEchoTimers() {
    for (const timerId of releaseEchoTimerIds) {
      clearTimer(timerId);
    }
    releaseEchoTimerIds = [];
  }

  function clearCoalesceTimer() {
    if (coalesceTimerId !== null) {
      clearTimer(coalesceTimerId);
      coalesceTimerId = null;
    }
  }

  function stopHeartbeat() {
    if (heartbeatTimerId !== null) {
      clearRepeatTimer(heartbeatTimerId);
      heartbeatTimerId = null;
    }
  }

  function recordAimRelease(mask, centered = false) {
    aimReleaseSeq += 1;
    lastReleaseAim = { ...lastNonZeroAim };
    lastReleaseAtMs = now();
    lastNonZeroAim = { x: 0, y: 0 };
    recentAimReleases.push({
      seq: aimReleaseSeq,
      holdSeq: aimHoldSeq,
      groupSeq: holdGroupSeq,
      atSeq: null,
      aimX: lastReleaseAim.x,
      aimY: lastReleaseAim.y,
      ...(centered ? { centered: true } : {}),
      mask: mask & ~REMOTE_ACTION.AIM_HOLD,
      releasedAtMs: lastReleaseAtMs,
    });
    if (recentAimReleases.length > MAX_AIM_RELEASE_HISTORY) {
      recentAimReleases.splice(0, recentAimReleases.length - MAX_AIM_RELEASE_HISTORY);
    }
  }

  function transmitCurrentInput(reliable = false) {
    if (status === 'closed' || !peerChannel || !roomState || roomState.seat === null) return false;
    inputSequence += 1;
    const sentAtMs = Math.max(0, Math.floor(now()));
    for (const entry of recentAimReleases) {
      if (entry.atSeq === null) {
        entry.atSeq = inputSequence;
      }
    }
    recentAimReleases = recentAimReleases.filter(
      (entry) => Math.max(0, sentAtMs - Math.floor(entry.releasedAtMs)) < releaseTtlMs
    );
    const aimReleases = recentAimReleases.map((entry) => ({
      seq: entry.seq,
      ...(entry.holdSeq > 0 ? { holdSeq: entry.holdSeq } : {}),
      ...(entry.groupSeq > 0 ? { groupSeq: entry.groupSeq } : {}),
      ...(entry.atSeq > 0 ? { atSeq: entry.atSeq } : {}),
      aimX: entry.aimX,
      aimY: entry.aimY,
      ...(entry.centered ? { centered: true } : {}),
      mask: entry.mask,
      ageMs: Math.max(0, sentAtMs - Math.floor(entry.releasedAtMs)),
    }));
    const latestRelease = aimReleases.at(-1);
    const envelope = createInputEnvelope({
      seat: roomState.seat,
      actionMask: currentInput.mask,
      moveX: currentInput.moveX,
      moveY: currentInput.moveY,
      aimX: currentInput.aimX,
      aimY: currentInput.aimY,
      aimHoldSeq: (currentInput.mask & REMOTE_ACTION.AIM_HOLD) !== 0 ? aimHoldSeq : 0,
      holdGroupSeq: (currentInput.mask & COMBINED_HOLD_MASK) !== 0 ? holdGroupSeq : 0,
      ...(latestRelease
        ? {
            aimReleases,
            aimReleaseSeq: latestRelease.seq,
            releaseAimX: latestRelease.aimX,
            releaseAimY: latestRelease.aimY,
            ...(latestRelease.centered ? { releaseCentered: true } : {}),
            releaseAgeMs: latestRelease.ageMs,
          }
        : {}),
      sentAtMs,
      interruptedAtSeq,
      sequence: inputSequence,
    });
    // A lift may overtake the turn on either route, including during a handoff.
    if (roomState.game === 'bratdog') {
      recentTurns = recentTurns.filter(turn => turn.time <= sentAtMs && sentAtMs - turn.time < TURN_HISTORY_MS);
      if (recentTurns.length) {
        envelope.turns = recentTurns.map(({ mask, seq, time }) => ({ mask, seq, ageMs: sentAtMs - time }));
      }
      const direction = envelope.mask & TURN_MASK;
      if (direction !== lastDirection) {
        recentTurns.push({ mask: direction, seq: inputSequence, time: sentAtMs });
        if (recentTurns.length > MAX_RECENT_TURNS) recentTurns.shift();
        lastDirection = direction;
      }
    }
    peerChannel.send(envelope, { reliable });
    lastSentMove = { x: currentInput.moveX, y: currentInput.moveY };
    sentMenuDirection = stepMenuDirection(sentMenuDirection, currentInput.moveX, currentInput.moveY);
    return true;
  }

  function scheduleReleaseEchoes() {
    clearReleaseEchoTimers();
    for (const delayMs of RELEASE_ECHO_DELAYS_MS) {
      const timerId = setTimer(() => {
        releaseEchoTimerIds = releaseEchoTimerIds.filter((entry) => entry !== timerId);
        if (status === 'closed') return;
        // A pending coalesce timer would duplicate the state this echo is already carrying.
        clearCoalesceTimer();
        // A lost terminal packet has no heartbeat behind it. Keep the first two sends fast.
        transmitCurrentInput(!hasActiveInput(currentInput) && delayMs === RELEASE_ECHO_DELAYS_MS.at(-1));
      }, delayMs);
      releaseEchoTimerIds.push(timerId);
    }
  }

  function syncHeartbeat() {
    if (hasActiveInput(currentInput)) {
      if (heartbeatTimerId === null && heartbeatIntervalMs > 0) {
        heartbeatTimerId = setRepeatTimer(() => {
          if (status === 'closed' || !hasActiveInput(currentInput)) {
            stopHeartbeat();
            return;
          }
          transmitCurrentInput();
        }, heartbeatIntervalMs);
      }
    } else {
      stopHeartbeat();
    }
  }

  function sendIdentity() {
    clearIdentityTimer();
    if (status === 'closed' || identityMessage === null) return;
    peerChannel?.send(identityMessage, { reliable: true });
    const delayMs = IDENTITY_RETRY_DELAYS_MS[Math.min(identityAttempts, IDENTITY_RETRY_DELAYS_MS.length - 1)];
    identityAttempts += 1;
    if (identityAttempts === IDENTITY_RETRY_DELAYS_MS.length) onIdentityUnanswered();
    identityTimerId = setTimer(sendIdentity, delayMs);
  }

  function clearIdentityTimer() {
    if (identityTimerId !== null) clearTimer(identityTimerId);
    identityTimerId = null;
  }

  function receiveIdentityReply(reply) {
    if (reply.seq !== identityMessage?.seq || reply.revision <= identityRevision) return;
    identityRevision = reply.revision;
    clearIdentityTimer();
    onIdentityReply(reply);
  }

  /** Tell the host who this guest is, and keep telling them until they answer. Before the room is
   *  joined it waits for that. */
  function identify({ code, color, look }) {
    identityMessage = createIdentityEnvelope({ seq: (identityMessage?.seq ?? -1) + 1, code, color, look });
    identityAttempts = 0;
    if (status === 'open') sendIdentity();
  }

  function ensurePeerChannel() {
    if (peerChannel || status === 'closed') return peerChannel;
    peerChannel = new PeerChannel({
      role: 'guest',
      peerId: 'host',
      PeerConnectionCtor,
      iceServers,
      turnServers,
      iceTimeoutMs,
      setTimer,
      clearTimer,
      sendSignal: (signalType, payload) => {
        sendSocketEnvelope(createSignalEnvelope({
          targetPeerId: 'host',
          signalType,
          payload,
        }));
      },
      sendRelay: (payload) => {
        sendSocketEnvelope(createRelayEnvelope({
          targetPeerId: 'host',
          payload,
        }));
      },
      onMessage: (envelope) => {
        if (envelope.t === 'cue') {
          onCue(envelope);
        } else if (envelope.t === 'frame') {
          onFrame(envelope);
        } else if (envelope.t === 'private') {
          onPrivate(envelope);
        } else if (envelope.t === 'identity-reply') {
          receiveIdentityReply(envelope);
        } else if (envelope.t === 'heartbeat') {
          peerChannel?.send(
            createHeartbeatEnvelope(
              Math.max(0, Math.floor(now())),
              envelope.probeId ? { replyTo: envelope.probeId } : undefined
            ),
            { reliable: false }
          );
        }
      },
      onStream,
      onModeChange: (mode) => {
        onTransportMode(mode);
      },
    });
    peerChannel.start();
    return peerChannel;
  }

  async function connect(rawRoomCode) {
    if (status === 'closed') {
      const error = new Error('Cannot reconnect a closed guest room session.');
      error.code = 'session-closed';
      throw error;
    }
    if (status === 'opening' || status === 'open') {
      const error = new Error('Guest room session is already connected.');
      error.code = 'already-connected';
      throw error;
    }

    const roomCode = normalizeRoomCode(rawRoomCode);
    if (!roomCode) {
      const error = new Error('Enter a valid 4–6 character room code.');
      error.code = 'invalid-room-code';
      throw error;
    }

    status = 'opening';
    const { wsOrigin } = resolveOrigins(options.origin);

    if (!options.skipPreflight && typeof fetchImpl === 'function') {
      try {
        await fetchRoom(roomCode, { origin: options.origin, fetch: fetchImpl });
      } catch (error) {
        // Leaving while this waited is said below, whatever the service answered.
        if (status === 'opening') {
          status = 'idle';
          throw error;
        }
      }
    }

    if (status !== 'opening') {
      const error = new Error('Guest room session was disconnected before joining.');
      error.code = 'session-closed';
      throw error;
    }

    const wsUrl = `${wsOrigin}/api/room/${roomCode}/ws?role=guest`;
    const currentSocket = new WebSocketCtor(wsUrl);
    socket = currentSocket;

    return new Promise((resolve, reject) => {
      let settled = false;

      function failBeforeJoin(error) {
        if (settled) return;
        settled = true;
        cancelPendingConnect = null;
        if (socket === currentSocket) {
          socket = null;
        }
        stopHeartbeat();
        clearCoalesceTimer();
        clearReleaseEchoTimers();
        peerChannel?.close();
        peerChannel = null;
        closeSocket(currentSocket, 1000, 'join-failed');
        if (status === 'opening') {
          status = 'idle';
        }
        reject(error);
      }

      cancelPendingConnect = () => {
        const error = new Error('Guest room session was disconnected before joining.');
        error.code = 'session-closed';
        failBeforeJoin(error);
      };

      currentSocket.onmessage = (event) => {
        if (socket !== currentSocket || status === 'closed') return;
        if (typeof event.data !== 'string') return;
        const parsed = parseEnvelope(event.data);
        if (!parsed.ok) {
          onError({ code: 'invalid-message', message: parsed.error });
          return;
        }
        const message = parsed.message;

        if (message.t === 'room-state') {
          roomState = message;
          if (status === 'opening') status = 'open';
          ensurePeerChannel();
          onRoomState(getState());
          if (!settled) {
            settled = true;
            cancelPendingConnect = null;
            // Establish the guest-to-host clock baseline before any unreliable input arrives.
            peerChannel?.send(createHeartbeatEnvelope(Math.max(0, Math.floor(now()))));
            sendIdentity();
            resolve(getState());
          }
          return;
        }

        if (message.t === 'ice-servers') {
          turnServers = message.iceServers;
          return;
        }

        if (message.t === 'signal') {
          ensurePeerChannel()?.handleSignal(message.signalType, message.payload);
          return;
        }

        if (message.t === 'relay') {
          ensurePeerChannel()?.handleRelayMessage(message.payload);
          return;
        }

        if (message.t === 'room-closed') {
          closeReason = message.reason;
          stopHeartbeat();
          clearCoalesceTimer();
          clearReleaseEchoTimers();
          return;
        }

        if (message.t === 'error') {
          onError(message);
          if (!settled) {
            const error = new Error(message.message);
            error.code = message.code;
            failBeforeJoin(error);
          }
        }
      };

      currentSocket.onerror = () => {
        if (socket !== currentSocket) return;
        if (!settled) {
          const error = new Error('Unable to connect to the party room.');
          error.code = 'connection-failed';
          failBeforeJoin(error);
        }
      };

      currentSocket.onclose = (event) => {
        if (socket !== currentSocket) return;
        socket = null;
        const reason = closeReason || event?.reason || 'disconnected';
        stopHeartbeat();
        clearCoalesceTimer();
        clearReleaseEchoTimers();
        peerChannel?.close();
        if (!settled) {
          const error = new Error('Connection closed before joining the room.');
          error.code = reason;
          failBeforeJoin(error);
          return;
        }
        if (status !== 'closed') {
          status = 'closed';
          onClosed(reason);
        }
      };
    });
  }

  function setInputState({ actionMask = 0, moveX = 0, moveY = 0, aimX = 0, aimY = 0, interrupted = false }) {
    if (status === 'closed') return false;
    const nextInput = {
      mask: sanitizeActionMask(actionMask),
      moveX: sanitizeAxis(moveX),
      moveY: sanitizeAxis(moveY),
      aimX: sanitizeAxis(aimX),
      aimY: sanitizeAxis(aimY),
    };
    const previousInput = currentInput;
    const changed = (
      nextInput.mask !== previousInput.mask
      || nextInput.moveX !== previousInput.moveX
      || nextInput.moveY !== previousInput.moveY
      || nextInput.aimX !== previousInput.aimX
      || nextInput.aimY !== previousInput.aimY
    );
    if (changed && interrupted && (previousInput.mask & COMBINED_HOLD_MASK)
      && !(nextInput.mask & COMBINED_HOLD_MASK)) {
      clearCoalesceTimer();
      clearReleaseEchoTimers();
      recentAimReleases = [];
      lastNonZeroAim = { x: 0, y: 0 };
      // Repeat the boundary on later snapshots in case the cancel packet is lost.
      interruptedAtSeq = inputSequence + 1;
      currentInput = nextInput;
      transmitCurrentInput(true);
      scheduleReleaseEchoes();
      syncHeartbeat();
      return true;
    }
    if (!changed) return false;

    const aimEngaged = (previousInput.mask & REMOTE_ACTION.AIM_HOLD) === 0
      && (nextInput.mask & REMOTE_ACTION.AIM_HOLD) !== 0;
    const holdGroupStarted = (previousInput.mask & COMBINED_HOLD_MASK) === 0
      && (nextInput.mask & COMBINED_HOLD_MASK) !== 0;
    const aimReleased = (previousInput.mask & REMOTE_ACTION.AIM_HOLD) !== 0
      && (nextInput.mask & REMOTE_ACTION.AIM_HOLD) === 0;

    const maskChanged = nextInput.mask !== previousInput.mask;
    const axisReleased = (previousInput.moveX !== 0 && nextInput.moveX === 0)
      || (previousInput.moveY !== 0 && nextInput.moveY === 0)
      || (previousInput.aimX !== 0 && nextInput.aimX === 0)
      || (previousInput.aimY !== 0 && nextInput.aimY === 0);
    const bitDropped = (previousInput.mask & ~nextInput.mask) !== 0;
    const isRelease = bitDropped || axisReleased || !hasActiveInput(nextInput);
    const moveTransitionNeedsFlush = (
      moveAxisRetreatedOrFlipped(previousInput.moveX, nextInput.moveX)
      || moveAxisRetreatedOrFlipped(previousInput.moveY, nextInput.moveY)
      || moveValleyWouldBeSkipped(lastSentMove, previousInput, nextInput)
      || menuDirectionWouldChangeIfSkipped(sentMenuDirection, previousInput, nextInput)
    );
    const flushPendingCoalesced = coalesceTimerId !== null && (isRelease || moveTransitionNeedsFlush);
    const immediate = maskChanged || isRelease;

    if (immediate) {
      clearCoalesceTimer();
      // Flush the pending held snapshot before advancing aimReleaseSeq or overwriting a
      // move-axis peak so the host sees the transition in chronological order.
      if (flushPendingCoalesced) {
        transmitCurrentInput();
      }
      if (nextInput.aimX !== 0 || nextInput.aimY !== 0) {
        lastNonZeroAim = { x: nextInput.aimX, y: nextInput.aimY };
      }
      // A key or assist button can supersede a lost analog turn while the stick is centered.
      const directions = REMOTE_ACTION.AIM_LEFT | REMOTE_ACTION.AIM_RIGHT | REMOTE_ACTION.AIM_UP | REMOTE_ACTION.AIM_DOWN;
      if ((previousInput.mask & REMOTE_ACTION.AIM_HOLD) && !(nextInput.mask & directions)
        && !previousInput.aimX && !previousInput.aimY && !nextInput.aimX && !nextInput.aimY) {
        const held = bit => Number(Boolean(previousInput.mask & bit));
        const x = held(REMOTE_ACTION.AIM_RIGHT) - held(REMOTE_ACTION.AIM_LEFT);
        const y = held(REMOTE_ACTION.AIM_UP) - held(REMOTE_ACTION.AIM_DOWN);
        if (x || y) lastNonZeroAim = { x, y };
      }
      if (aimEngaged) {
        aimHoldSeq += 1;
      }
      if (holdGroupStarted) {
        holdGroupSeq += 1;
      }
      if (aimReleased && interrupted) {
        // A surviving Grip keeps ownership. Never log the lost aim finger as a throw.
        lastNonZeroAim = { x: 0, y: 0 };
      } else if (aimReleased) {
        const releaseCentered = previousInput.aimX === 0
          && previousInput.aimY === 0
          && nextInput.aimX === 0
          && nextInput.aimY === 0;
        recordAimRelease(nextInput.mask, releaseCentered);
      }
      currentInput = nextInput;
      transmitCurrentInput();
      if (isRelease) scheduleReleaseEchoes();
    } else {
      if (flushPendingCoalesced) {
        clearCoalesceTimer();
        transmitCurrentInput();
      }
      if (nextInput.aimX !== 0 || nextInput.aimY !== 0) {
        lastNonZeroAim = { x: nextInput.aimX, y: nextInput.aimY };
      }
      currentInput = nextInput;
      if (coalesceTimerId === null) {
        coalesceTimerId = setTimer(() => {
          coalesceTimerId = null;
          if (status === 'closed') return;
          transmitCurrentInput();
        }, ANALOG_COALESCE_INTERVAL_MS);
      }
    }
    syncHeartbeat();
    return true;
  }

  function releaseAllInputs() {
    clearCoalesceTimer();
    if (!hasActiveInput(currentInput)) {
      // A terminal snapshot can have been lost during transport fallback.
      transmitCurrentInput(true);
      return false;
    }
    return setInputState({ interrupted: true });
  }

  function disconnect() {
    if (status === 'closed') return;
    if (status === 'open' && hasActiveInput(currentInput)) {
      releaseAllInputs();
    }
    status = 'closed';
    clearIdentityTimer();
    clearCoalesceTimer();
    clearReleaseEchoTimers();
    if (cancelPendingConnect) {
      cancelPendingConnect();
    } else {
      stopHeartbeat();
      peerChannel?.close();
      const activeSocket = socket;
      socket = null;
      closeSocket(activeSocket, 1000, 'guest-left');
    }
    onClosed('guest-left');
  }

  function getState() {
    if (!roomState) return null;
    return {
      ...roomState,
      transport: peerChannel ? peerChannel.getMode() : 'connecting',
    };
  }

  return {
    connect,
    identify,
    setInputState,
    releaseAllInputs,
    disconnect,
    getState,
  };
}
