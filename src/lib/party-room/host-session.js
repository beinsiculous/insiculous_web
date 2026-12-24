// Host-side party room session: allocates an ephemeral room code, manages one
// PeerChannel per connected guest, gates input packets by sequence number, and
// relays outbound cues (haptics, seat identity) back to each seat.

import { PeerChannel } from './peer-channel.js';
import {
  MIN_ROOM_SEATS,
  ROOM_PROTOCOL_VERSION,
  clampMaxSeats,
  createHostControlEnvelope,
  createHostInitEnvelope,
  createRelayEnvelope,
  createSignalEnvelope,
  normalizeRoomCode,
  parseChannelEnvelope,
  parseEnvelope,
  sanitizeControllerDescriptor,
  sanitizeGameSlug,
  validateEnvelopeObject,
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

export function createHostRoomSession(options = {}) {
  const maxSeats = clampMaxSeats(options.maxSeats ?? MIN_ROOM_SEATS);
  const hostPlaysLocally = options.hostPlaysLocally !== false;
  const game = sanitizeGameSlug(options.game ?? '');
  const controller = sanitizeControllerDescriptor(options.controller ?? null);
  const fetchImpl = options.fetch ?? globalThis.fetch?.bind(globalThis);
  const WebSocketCtor = options.WebSocketCtor ?? globalThis.WebSocket;
  const PeerConnectionCtor = options.PeerConnectionCtor ?? globalThis.RTCPeerConnection ?? null;
  const iceServers = options.iceServers;
  const iceTimeoutMs = options.iceTimeoutMs;
  const setTimer = options.setTimer;
  const clearTimer = options.clearTimer;

  const onRoomState = options.onRoomState ?? (() => {});
  const onRemoteInput = options.onRemoteInput ?? (() => {});
  const onSeatCleared = options.onSeatCleared ?? (() => {});
  const onPeerConnection = options.onPeerConnection ?? (() => {});
  const onTransportChange = options.onTransportChange ?? (() => {});
  const onError = options.onError ?? (() => {});
  const onClosed = options.onClosed ?? (() => {});

  const peers = new Map();
  /** TURN servers by peerId, which arrive just before the room state that names the peer. */
  const turnServers = new Map();
  let socket = null;
  let roomCode = options.roomCode ? normalizeRoomCode(options.roomCode) : null;
  let roomState = null;
  let status = 'idle';
  let cancelPendingOpen = null;
  let frameSequence = 0;

  function sendSocketEnvelope(envelope) {
    if (!socket || socket.readyState !== 1) return false;
    try {
      socket.send(JSON.stringify(envelope));
      return true;
    } catch {
      return false;
    }
  }

  function snapshotSeats() {
    const entries = [];
    for (const peer of peers.values()) {
      entries.push({
        seat: peer.seat,
        peerId: peer.peerId,
        transport: peer.channel.getMode(),
      });
    }
    entries.sort((first, second) => first.seat - second.seat);
    return entries;
  }

  function emitState() {
    if (!roomState) return;
    onRoomState({
      ...roomState,
      seats: snapshotSeats(),
    });
  }

  function handlePeerChannelMessage(peerEntry, envelope) {
    if (envelope.t === 'input') {
      if (envelope.seq <= peerEntry.lastInputSeq) return;
      peerEntry.lastInputSeq = envelope.seq;
      // Always stamp the seat owned by this peer so a remote client cannot spoof another seat.
      onRemoteInput(peerEntry.seat, envelope.mask, envelope.moveX, envelope.moveY);
    }
  }

  function syncPeers(seatEntries) {
    const activePeerIds = new Set(seatEntries.map((entry) => entry.peerId));

    for (const [peerId, peerEntry] of peers.entries()) {
      if (activePeerIds.has(peerId)) continue;
      peerEntry.channel.close();
      peers.delete(peerId);
      onSeatCleared(peerEntry.seat, peerId);
    }

    for (const entry of seatEntries) {
      if (peers.has(entry.peerId)) continue;
      const peerEntry = {
        peerId: entry.peerId,
        seat: entry.seat,
        lastInputSeq: -1,
        channel: null,
      };
      peerEntry.channel = new PeerChannel({
        role: 'host',
        peerId: entry.peerId,
        PeerConnectionCtor,
        iceServers,
        turnServers: turnServers.get(entry.peerId),
        iceTimeoutMs,
        setTimer,
        clearTimer,
        sendSignal: (signalType, payload) => {
          sendSocketEnvelope(createSignalEnvelope({
            targetPeerId: entry.peerId,
            signalType,
            payload,
          }));
        },
        sendRelay: (payload) => {
          sendSocketEnvelope(createRelayEnvelope({
            targetPeerId: entry.peerId,
            targetSeat: entry.seat,
            payload,
          }));
        },
        onMessage: (envelope) => {
          handlePeerChannelMessage(peerEntry, envelope);
        },
        onPeerConnection,
        onModeChange: (mode) => {
          onTransportChange(entry.seat, mode, entry.peerId);
          emitState();
        },
      });
      turnServers.delete(entry.peerId);
      peers.set(entry.peerId, peerEntry);
      peerEntry.channel.start();
    }
  }

  function cleanupAllPeers() {
    for (const [peerId, peerEntry] of peers.entries()) {
      peerEntry.channel.close();
      peers.delete(peerId);
      onSeatCleared(peerEntry.seat, peerId);
    }
  }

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

  async function open() {
    if (status === 'closed') {
      const error = new Error('Cannot reopen a closed host room session.');
      error.code = 'session-closed';
      throw error;
    }
    if (status === 'opening' || status === 'open') {
      const error = new Error('Host room session is already open.');
      error.code = 'already-open';
      throw error;
    }

    status = 'opening';
    const { httpOrigin, wsOrigin } = resolveOrigins(options.origin);

    if (!roomCode) {
      let response;
      let body = {};
      try {
        response = await fetchImpl(`${httpOrigin}/api/room`, {
          method: 'POST',
        });
        body = await response.json().catch(() => ({}));
      } catch (fetchError) {
        if (status === 'opening') status = 'idle';
        throw fetchError;
      }
      if (status !== 'opening') {
        const error = new Error('Host room session was closed before connecting.');
        error.code = 'session-closed';
        throw error;
      }
      if (!response.ok || !body.roomCode) {
        status = 'idle';
        const error = new Error(body.message || 'Unable to create a party room.');
        error.code = body.code || 'room-create-failed';
        throw error;
      }
      roomCode = normalizeRoomCode(body.roomCode);
      if (!roomCode) {
        status = 'idle';
        const error = new Error('Server returned an invalid room code.');
        error.code = 'invalid-room-code';
        throw error;
      }
    }

    if (status !== 'opening') {
      const error = new Error('Host room session was closed before connecting.');
      error.code = 'session-closed';
      throw error;
    }

    const wsUrl = `${wsOrigin}/api/room/${roomCode}/ws?role=host`;
    const currentSocket = new WebSocketCtor(wsUrl);
    socket = currentSocket;

    return new Promise((resolve, reject) => {
      let settled = false;

      function failBeforeOpen(error) {
        if (settled) return;
        settled = true;
        cancelPendingOpen = null;
        if (socket === currentSocket) {
          socket = null;
        }
        closeSocket(currentSocket, 1000, 'init-failed');
        cleanupAllPeers();
        if (status === 'opening') {
          status = 'idle';
        }
        reject(error);
      }

      cancelPendingOpen = () => {
        const error = new Error('Host room session was closed before initialization.');
        error.code = 'session-closed';
        failBeforeOpen(error);
      };

      currentSocket.onopen = () => {
        if (socket !== currentSocket || status !== 'opening') {
          closeSocket(currentSocket, 1000, 'session-closed');
          return;
        }
        sendSocketEnvelope(createHostInitEnvelope({
          maxSeats,
          hostPlaysLocally,
          game,
          controller,
        }));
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
          syncPeers(message.seats);
          emitState();
          if (!settled) {
            settled = true;
            cancelPendingOpen = null;
            resolve(getState());
          }
          return;
        }

        if (message.t === 'ice-servers') {
          turnServers.set(message.peerId, message.iceServers);
          return;
        }

        if (message.t === 'signal') {
          const peerEntry = peers.get(message.fromPeerId);
          if (peerEntry) {
            peerEntry.channel.handleSignal(message.signalType, message.payload);
          }
          return;
        }

        if (message.t === 'relay') {
          const peerEntry = peers.get(message.fromPeerId);
          if (peerEntry) {
            peerEntry.channel.handleRelayMessage(message.payload);
          }
          return;
        }

        if (message.t === 'error') {
          onError(message);
          if (!settled) {
            const error = new Error(message.message);
            error.code = message.code;
            failBeforeOpen(error);
          }
        }
      };

      currentSocket.onerror = () => {
        if (socket !== currentSocket) return;
        if (!settled) {
          const error = new Error('Unable to connect to the party room service.');
          error.code = 'connection-failed';
          failBeforeOpen(error);
        }
      };

      currentSocket.onclose = (event) => {
        if (socket !== currentSocket) return;
        socket = null;
        const reason = event?.reason || 'host-closed';
        cleanupAllPeers();
        if (!settled) {
          const error = new Error('Host room connection closed before initialization.');
          error.code = reason;
          failBeforeOpen(error);
          return;
        }
        if (status !== 'closed') {
          status = 'closed';
          onClosed(reason);
        }
      };
    });
  }

  function findPeerBySeat(seat) {
    for (const peerEntry of peers.values()) {
      if (peerEntry.seat === seat) return peerEntry;
    }
    return null;
  }

  function sendCue(cueOrJson) {
    const parsed = typeof cueOrJson === 'string'
      ? parseChannelEnvelope(cueOrJson)
      : validateEnvelopeObject(cueOrJson);
    if (!parsed.ok || parsed.message.t !== 'cue') return false;

    const peerEntry = findPeerBySeat(parsed.message.seat);
    if (!peerEntry) return false;
    peerEntry.channel.send(parsed.message, { reliable: true });
    return true;
  }

  function sendToSeat(seat, envelope, sendOptions = {}) {
    const parsed = validateEnvelopeObject(envelope);
    if (!parsed.ok) return false;
    const peerEntry = findPeerBySeat(seat);
    if (!peerEntry) return false;
    peerEntry.channel.send(parsed.message, sendOptions);
    return true;
  }

  function broadcastFrame(snapshot) {
    frameSequence += 1;
    const envelope = {
      v: ROOM_PROTOCOL_VERSION,
      t: 'frame',
      seq: frameSequence,
      snapshot,
    };
    for (const peerEntry of peers.values()) {
      peerEntry.channel.send(envelope, { reliable: false });
    }
  }

  function lock() {
    return sendSocketEnvelope(createHostControlEnvelope('lock'));
  }

  function unlock() {
    return sendSocketEnvelope(createHostControlEnvelope('unlock'));
  }

  function kickSeat(seat) {
    return sendSocketEnvelope(createHostControlEnvelope('kick', seat));
  }

  function endRoom() {
    if (status === 'closed') return;
    status = 'closed';
    sendSocketEnvelope(createHostControlEnvelope('end'));
    if (cancelPendingOpen) {
      cancelPendingOpen();
    } else {
      cleanupAllPeers();
      const activeSocket = socket;
      socket = null;
      closeSocket(activeSocket, 1000, 'host-ended');
    }
    onClosed('host-ended');
  }

  function getState() {
    if (!roomState) return null;
    return {
      ...roomState,
      seats: snapshotSeats(),
    };
  }

  return {
    open,
    sendCue,
    sendToSeat,
    broadcastFrame,
    lock,
    unlock,
    kickSeat,
    endRoom,
    getState,
  };
}
