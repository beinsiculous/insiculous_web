// Guest-side party room controller session: joins a room by short code,
// maintains a WebRTC-first + WS-relay-fallback PeerChannel to the host,
// sends change-driven + heartbeat input updates, and surfaces cues/status.

import { PeerChannel } from './peer-channel.js';
import {
  INPUT_HEARTBEAT_INTERVAL_MS,
  createInputEnvelope,
  createRelayEnvelope,
  createSignalEnvelope,
  normalizeRoomCode,
  parseEnvelope,
  sanitizeActionMask,
  sanitizeAxis,
} from './protocol.js';

function resolveOrigins(rawOrigin) {
  const origin = rawOrigin || globalThis.location?.origin || '';
  const parsed = new URL(origin);
  const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  return {
    httpOrigin: parsed.origin,
    wsOrigin: `${wsProtocol}//${parsed.host}`,
  };
}

export function createGuestRoomSession(options = {}) {
  const fetchImpl = options.fetch ?? globalThis.fetch?.bind(globalThis);
  const WebSocketCtor = options.WebSocketCtor ?? globalThis.WebSocket;
  const PeerConnectionCtor = options.PeerConnectionCtor ?? globalThis.RTCPeerConnection ?? null;
  const iceServers = options.iceServers;
  const iceTimeoutMs = options.iceTimeoutMs;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? INPUT_HEARTBEAT_INTERVAL_MS;
  const setTimer = options.setTimer ?? ((callback, delayMs) => setTimeout(callback, delayMs));
  const clearTimer = options.clearTimer ?? ((timerId) => clearTimeout(timerId));
  const setRepeatTimer = options.setInterval ?? ((callback, intervalMs) => setInterval(callback, intervalMs));
  const clearRepeatTimer = options.clearInterval ?? ((timerId) => clearInterval(timerId));

  const onRoomState = options.onRoomState ?? (() => {});
  const onCue = options.onCue ?? (() => {});
  const onFrame = options.onFrame ?? (() => {});
  const onPrivate = options.onPrivate ?? (() => {});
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
  let heartbeatTimerId = null;
  let currentInput = { mask: 0, moveX: 0, moveY: 0 };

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
    return input.mask !== 0 || input.moveX !== 0 || input.moveY !== 0;
  }

  function stopHeartbeat() {
    if (heartbeatTimerId !== null) {
      clearRepeatTimer(heartbeatTimerId);
      heartbeatTimerId = null;
    }
  }

  function transmitCurrentInput() {
    if (status === 'closed' || !peerChannel || !roomState || roomState.seat === null) return false;
    inputSequence += 1;
    const envelope = createInputEnvelope({
      seat: roomState.seat,
      actionMask: currentInput.mask,
      moveX: currentInput.moveX,
      moveY: currentInput.moveY,
      sequence: inputSequence,
    });
    peerChannel.send(envelope, { reliable: false });
    return true;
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
    const { httpOrigin, wsOrigin } = resolveOrigins(options.origin);

    if (!options.skipPreflight && typeof fetchImpl === 'function') {
      let statusResponse;
      let statusBody = {};
      try {
        statusResponse = await fetchImpl(`${httpOrigin}/api/room/${roomCode}`, {
          method: 'GET',
        });
        statusBody = await statusResponse.json().catch(() => ({}));
      } catch (fetchError) {
        if (status === 'opening') status = 'idle';
        throw fetchError;
      }
      if (status !== 'opening') {
        const error = new Error('Guest room session was disconnected before joining.');
        error.code = 'session-closed';
        throw error;
      }
      if (!statusResponse.ok) {
        status = 'idle';
        const error = new Error(statusBody.message || 'Unable to join that room.');
        error.code = statusBody.code || 'room-unavailable';
        throw error;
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

  function setInputState({ actionMask = 0, moveX = 0, moveY = 0 }) {
    if (status === 'closed') return false;
    const nextInput = {
      mask: sanitizeActionMask(actionMask),
      moveX: sanitizeAxis(moveX),
      moveY: sanitizeAxis(moveY),
    };
    const changed = (
      nextInput.mask !== currentInput.mask
      || nextInput.moveX !== currentInput.moveX
      || nextInput.moveY !== currentInput.moveY
    );
    currentInput = nextInput;
    if (changed) {
      transmitCurrentInput();
      syncHeartbeat();
    }
    return changed;
  }

  function releaseAllInputs() {
    return setInputState({ actionMask: 0, moveX: 0, moveY: 0 });
  }

  function disconnect() {
    if (status === 'closed') return;
    if (status === 'open' && hasActiveInput(currentInput)) {
      currentInput = { mask: 0, moveX: 0, moveY: 0 };
      transmitCurrentInput();
    }
    status = 'closed';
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
    setInputState,
    releaseAllInputs,
    disconnect,
    getState,
  };
}
