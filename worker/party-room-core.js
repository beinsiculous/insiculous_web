// Ephemeral, RAM-only signaling and relay core for the PartyRoom Durable Object.
//
// Privacy invariant: this module never accesses durable storage (no ctx.storage,
// KV, D1, or R2), never sets cookies, and never logs IP addresses or payloads.
// All room state lives exclusively in the ephemeral WebSocket attachments of
// currently connected sockets and evaporates as soon as the host disconnects.

import {
  GUEST_TO_HOST_CHANNEL_TYPES,
  HOST_TO_GUEST_CHANNEL_TYPES,
  MAX_ATTACHMENT_BYTES,
  MAX_PEER_CONNECTIONS_PER_ROOM,
  MIN_ROOM_SEATS,
  ROOM_PROTOCOL_VERSION,
  clampMaxSeats,
  createErrorEnvelope,
  createIceServersEnvelope,
  createRelayEnvelope,
  createSignalEnvelope,
  generatePeerId,
  generateRoomCode,
  normalizeRoomCode,
  parseEnvelope,
  sanitizeControllerDescriptor,
  sanitizeGameSlug,
  utf8ByteLength,
} from '../src/lib/party-room/protocol.js';

const NO_STORE_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
});

const MAX_ROOM_CODE_ATTEMPTS = 4;
export const TURN_OUTCOME_HEADER = 'x-turn-pass';

export function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: NO_STORE_HEADERS,
  });
}

function isSameOriginAllowed(request) {
  const originHeader = request.headers.get('origin');
  if (!originHeader) return true;
  try {
    const requestUrl = new URL(request.url);
    const originUrl = new URL(originHeader);
    return originUrl.origin === requestUrl.origin;
  } catch {
    return false;
  }
}

function safeSend(socket, envelope) {
  try {
    socket.send(JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

function safeClose(socket, code = 1000, reason = '') {
  try {
    socket.close(code, reason);
  } catch {
    // Socket may already be closed or closing.
  }
}

function readAttachment(socket) {
  try {
    const attachment = socket.deserializeAttachment();
    return attachment && typeof attachment === 'object' ? attachment : null;
  } catch {
    return null;
  }
}

function fitHostAttachment(hostMeta) {
  if (utf8ByteLength(JSON.stringify(hostMeta)) <= MAX_ATTACHMENT_BYTES) {
    return hostMeta;
  }
  const compactController = hostMeta.controller
    ? { layout: hostMeta.controller.layout, actions: [] }
    : null;
  const trimmedMeta = { ...hostMeta, controller: compactController };
  if (utf8ByteLength(JSON.stringify(trimmedMeta)) <= MAX_ATTACHMENT_BYTES) {
    return trimmedMeta;
  }
  return { ...trimmedMeta, controller: null };
}

function firstGuestSeatFor(hostMeta) {
  return hostMeta.hostPlaysLocally ? 1 : 0;
}

export class PartyRoomCore {
  constructor(context, options = {}) {
    this.context = context;
    this.createWebSocketPair = options.createWebSocketPair ?? (() => new WebSocketPair());
    this.createUpgradeResponse = options.createUpgradeResponse ?? ((clientSocket, headers) => (
      new Response(null, { status: 101, webSocket: clientSocket, headers })
    ));
    this.getRandomBytes = options.getRandomBytes;
    this.turnPasses = options.turnPasses ?? { issue: async () => ({ pass: null, outcome: 'off' }), revoke: async () => {} };
  }

  getActiveSockets(tag, excludedSocket = null) {
    const sockets = tag ? this.context.getWebSockets(tag) : this.context.getWebSockets();
    return sockets.filter((socket) => {
      if (socket === excludedSocket) return false;
      // Hibernating sockets remain listed while in CLOSING (2) until the peer ACKs close.
      if (typeof socket.readyState === 'number' && socket.readyState !== 1) return false;
      const meta = readAttachment(socket);
      return meta !== null && !meta.closing;
    });
  }

  getHostEntry(excludedSocket = null) {
    const hostSockets = this.getActiveSockets('host', excludedSocket);
    if (hostSockets.length === 0) return null;
    const socket = hostSockets[0];
    const meta = readAttachment(socket);
    if (!meta || meta.role !== 'host') return null;
    return { socket, meta };
  }

  getGuestEntries(excludedSocket = null) {
    const entries = [];
    for (const socket of this.getActiveSockets('guest', excludedSocket)) {
      const meta = readAttachment(socket);
      if (meta && meta.role === 'guest' && Number.isInteger(meta.seat)) {
        entries.push({ socket, meta });
      }
    }
    entries.sort((first, second) => first.meta.seat - second.meta.seat);
    return entries;
  }

  findFreeSeat(hostMeta, guestEntries) {
    const occupiedSeats = new Set(guestEntries.map((entry) => entry.meta.seat));
    const startSeat = firstGuestSeatFor(hostMeta);
    for (let seat = startSeat; seat < hostMeta.maxSeats; seat += 1) {
      if (!occupiedSeats.has(seat)) return seat;
    }
    return null;
  }

  buildRoomStateEnvelope(hostMeta, recipientMeta, guestEntries) {
    return {
      v: ROOM_PROTOCOL_VERSION,
      t: 'room-state',
      roomCode: hostMeta.roomCode,
      role: recipientMeta.role,
      peerId: recipientMeta.peerId,
      seat: recipientMeta.role === 'guest' ? recipientMeta.seat : null,
      locked: Boolean(hostMeta.locked),
      maxSeats: hostMeta.maxSeats,
      hostPlaysLocally: Boolean(hostMeta.hostPlaysLocally),
      game: hostMeta.game,
      controller: hostMeta.controller,
      seats: guestEntries.map((entry) => ({
        seat: entry.meta.seat,
        peerId: entry.meta.peerId,
      })),
    };
  }

  broadcastRoomState(excludedSocket = null) {
    const hostEntry = this.getHostEntry(excludedSocket);
    if (!hostEntry) return;
    const guestEntries = this.getGuestEntries(excludedSocket);
    safeSend(hostEntry.socket, this.buildRoomStateEnvelope(hostEntry.meta, hostEntry.meta, guestEntries));
    for (const guestEntry of guestEntries) {
      safeSend(guestEntry.socket, this.buildRoomStateEnvelope(hostEntry.meta, guestEntry.meta, guestEntries));
    }
  }

  /** Cancels a guest's TURN pass, once, without keeping anybody waiting for Cloudflare. */
  revokePass(username) {
    if (username) this.context.waitUntil(this.turnPasses.revoke(username));
  }

  /** A guest told to go can keep its socket closing for as long as it likes, so its pass ends here. */
  dismissGuest({ socket, meta }) {
    socket.serializeAttachment({ ...meta, closing: true, turnUsername: null });
    this.revokePass(meta.turnUsername);
  }

  closeAllGuests(reason, excludedSocket = null) {
    const closeEnvelope = {
      v: ROOM_PROTOCOL_VERSION,
      t: 'room-closed',
      reason,
    };
    for (const guestEntry of this.getGuestEntries(excludedSocket)) {
      this.dismissGuest(guestEntry);
      safeSend(guestEntry.socket, closeEnvelope);
      safeClose(guestEntry.socket, 1000, reason);
    }
  }

  async handleFetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/internal/available') {
      const hostEntry = this.getHostEntry();
      return jsonResponse({ available: hostEntry === null }, 200);
    }

    if (url.pathname === '/status') {
      return this.handleStatusRequest();
    }

    if (url.pathname === '/ws') {
      return this.handleWebSocketUpgrade(request, url);
    }

    return jsonResponse({ ok: false, code: 'not-found', message: 'Unknown room action.' }, 404);
  }

  handleStatusRequest() {
    const hostEntry = this.getHostEntry();
    if (!hostEntry || !hostEntry.meta.initialized) {
      return jsonResponse({ ok: false, code: 'room-not-found', message: 'No active room with that code.' }, 404);
    }
    const guestEntries = this.getGuestEntries();
    if (hostEntry.meta.locked) {
      return jsonResponse({ ok: false, code: 'room-locked', message: 'This room is locked by the host.' }, 423);
    }
    const totalGuestSlots = hostEntry.meta.maxSeats - firstGuestSeatFor(hostEntry.meta);
    const availableSeats = Math.max(0, totalGuestSlots - guestEntries.length);
    if (availableSeats === 0) {
      return jsonResponse({ ok: false, code: 'room-full', message: 'This room is full.' }, 409);
    }
    return jsonResponse({
      ok: true,
      joinable: true,
      roomCode: hostEntry.meta.roomCode,
      locked: false,
      maxSeats: hostEntry.meta.maxSeats,
      hostPlaysLocally: hostEntry.meta.hostPlaysLocally,
      occupiedSeats: guestEntries.length,
      availableSeats,
      game: hostEntry.meta.game,
      controller: hostEntry.meta.controller,
    }, 200);
  }

  /** The seat a guest would get now, or the response that turns them away. */
  findSeatForGuest() {
    const refuse = (code, message, status) => ({ refusal: jsonResponse({ ok: false, code, message }, status) });
    if (this.getActiveSockets().length >= MAX_PEER_CONNECTIONS_PER_ROOM) {
      return refuse('room-busy', 'Room connection limit reached.', 503);
    }
    const hostEntry = this.getHostEntry();
    if (!hostEntry || !hostEntry.meta.initialized) {
      return refuse('room-not-found', 'No active room with that code.', 404);
    }
    if (hostEntry.meta.locked) {
      return refuse('room-locked', 'This room is locked by the host.', 423);
    }
    const seat = this.findFreeSeat(hostEntry.meta, this.getGuestEntries());
    if (seat === null) return refuse('room-full', 'This room is full.', 409);
    return { hostEntry, seat };
  }

  async handleWebSocketUpgrade(request, url) {
    const upgradeHeader = request.headers.get('upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return jsonResponse({ ok: false, code: 'upgrade-required', message: 'Expected a WebSocket upgrade request.' }, 426);
    }

    const totalConnections = this.getActiveSockets().length;
    if (totalConnections >= MAX_PEER_CONNECTIONS_PER_ROOM) {
      return jsonResponse({ ok: false, code: 'room-busy', message: 'Room connection limit reached.' }, 503);
    }

    const role = url.searchParams.get('role');
    const roomCode = normalizeRoomCode(url.searchParams.get('code') ?? '');
    if (!roomCode) {
      return jsonResponse({ ok: false, code: 'invalid-room-code', message: 'Room code is invalid.' }, 400);
    }

    if (role === 'host') {
      if (this.getHostEntry() !== null) {
        return jsonResponse({ ok: false, code: 'room-in-use', message: 'A host is already connected to this room.' }, 409);
      }
      const pair = this.createWebSocketPair();
      const [clientSocket, serverSocket] = Object.values(pair);
      this.context.acceptWebSocket(serverSocket, ['host']);
      serverSocket.serializeAttachment({
        role: 'host',
        peerId: 'host',
        roomCode,
        initialized: false,
        locked: false,
        maxSeats: MIN_ROOM_SEATS,
        hostPlaysLocally: true,
        game: '',
        controller: null,
      });
      return this.createUpgradeResponse(clientSocket);
    }

    if (role === 'guest') {
      const refusal = this.findSeatForGuest().refusal;
      if (refusal) return refusal;
      const { pass, outcome } = await this.turnPasses.issue();
      // The room may have filled, locked or closed meanwhile. From here to the seat, nothing waits.
      const { hostEntry, seat: assignedSeat, refusal: lateRefusal } = this.findSeatForGuest();
      if (lateRefusal) {
        this.revokePass(pass?.username);
        return lateRefusal;
      }

      const peerId = generatePeerId(this.getRandomBytes);
      const pair = this.createWebSocketPair();
      const [clientSocket, serverSocket] = Object.values(pair);
      this.context.acceptWebSocket(serverSocket, ['guest']);
      serverSocket.serializeAttachment({
        role: 'guest',
        peerId,
        seat: assignedSeat,
        turnUsername: pass?.username ?? null,
      });

      // Only the two ends of this connection get the pass, and before the state that starts it.
      if (pass) {
        safeSend(hostEntry.socket, createIceServersEnvelope(peerId, [pass]));
        safeSend(serverSocket, createIceServersEnvelope('host', [pass]));
      }
      this.broadcastRoomState();
      // Read by the deployed-site check. It says what happened and holds nothing secret.
      return this.createUpgradeResponse(clientSocket, { [TURN_OUTCOME_HEADER]: outcome });
    }

    return jsonResponse({ ok: false, code: 'invalid-role', message: 'Role must be host or guest.' }, 400);
  }

  handleMessage(socket, rawMessage) {
    const senderMeta = readAttachment(socket);
    if (!senderMeta) {
      safeClose(socket, 1008, 'missing-session');
      return;
    }

    if (typeof rawMessage !== 'string') {
      safeSend(socket, createErrorEnvelope('unsupported-payload', 'Only UTF-8 text envelopes are supported.'));
      return;
    }

    const parsed = parseEnvelope(rawMessage);
    if (!parsed.ok) {
      safeSend(socket, createErrorEnvelope('invalid-message', parsed.error));
      return;
    }

    const envelope = parsed.message;

    switch (envelope.t) {
      case 'host-init':
        this.handleHostInit(socket, senderMeta, envelope);
        return;

      case 'host-control':
        this.handleHostControl(socket, senderMeta, envelope);
        return;

      case 'signal':
        this.handleSignal(socket, senderMeta, envelope);
        return;

      case 'relay':
        this.handleRelay(socket, senderMeta, envelope);
        return;

      case 'heartbeat':
        safeSend(socket, envelope);
        return;

      default:
        safeSend(socket, createErrorEnvelope('unsupported-message', `Unsupported signaling message type: ${envelope.t}.`));
    }
  }

  handleHostInit(socket, senderMeta, envelope) {
    if (senderMeta.role !== 'host') {
      safeSend(socket, createErrorEnvelope('forbidden', 'Only the host can initialize the room.'));
      return;
    }
    if (senderMeta.initialized) {
      safeSend(socket, createErrorEnvelope('already-initialized', 'Room has already been initialized.'));
      return;
    }

    const updatedMeta = fitHostAttachment({
      ...senderMeta,
      initialized: true,
      maxSeats: clampMaxSeats(envelope.maxSeats),
      hostPlaysLocally: Boolean(envelope.hostPlaysLocally),
      game: sanitizeGameSlug(envelope.game),
      controller: sanitizeControllerDescriptor(envelope.controller),
    });

    socket.serializeAttachment(updatedMeta);
    this.broadcastRoomState();
  }

  handleHostControl(socket, senderMeta, envelope) {
    if (senderMeta.role !== 'host') {
      safeSend(socket, createErrorEnvelope('forbidden', 'Host controls are only available to the room host.'));
      return;
    }

    if (envelope.action === 'lock' || envelope.action === 'unlock') {
      const updatedMeta = { ...senderMeta, locked: envelope.action === 'lock' };
      socket.serializeAttachment(updatedMeta);
      this.broadcastRoomState();
      return;
    }

    if (envelope.action === 'kick') {
      const guestEntry = this.getGuestEntries().find((entry) => entry.meta.seat === envelope.seat);
      // They have left already, and someone else may have the seat now.
      if (envelope.peerId !== undefined && guestEntry?.meta.peerId !== envelope.peerId) return;
      if (!guestEntry) {
        safeSend(socket, createErrorEnvelope('seat-not-found', 'No guest is currently connected in that seat.'));
        return;
      }
      this.dismissGuest(guestEntry);
      safeSend(guestEntry.socket, {
        v: ROOM_PROTOCOL_VERSION,
        t: 'room-closed',
        reason: 'kicked',
      });
      safeClose(guestEntry.socket, 4003, 'kicked');
      this.broadcastRoomState(guestEntry.socket);
      return;
    }

    if (envelope.action === 'end') {
      socket.serializeAttachment({ ...senderMeta, closing: true });
      this.closeAllGuests('host-ended', socket);
      safeClose(socket, 1000, 'host-ended');
    }
  }

  handleSignal(socket, senderMeta, envelope) {
    if (senderMeta.role === 'guest') {
      const hostEntry = this.getHostEntry();
      if (!hostEntry) {
        safeSend(socket, createErrorEnvelope('host-unavailable', 'The host is no longer connected.'));
        return;
      }
      safeSend(hostEntry.socket, createSignalEnvelope({
        targetPeerId: 'host',
        fromPeerId: senderMeta.peerId,
        fromSeat: senderMeta.seat,
        signalType: envelope.signalType,
        payload: envelope.payload,
      }));
      return;
    }

    if (senderMeta.role === 'host') {
      const targetGuest = this.getGuestEntries().find((entry) => entry.meta.peerId === envelope.targetPeerId);
      if (!targetGuest) {
        safeSend(socket, createErrorEnvelope('peer-not-found', 'Target guest is not connected.'));
        return;
      }
      safeSend(targetGuest.socket, createSignalEnvelope({
        targetPeerId: targetGuest.meta.peerId,
        fromPeerId: 'host',
        signalType: envelope.signalType,
        payload: envelope.payload,
      }));
    }
  }

  handleRelay(socket, senderMeta, envelope) {
    if (senderMeta.role === 'guest') {
      if (!GUEST_TO_HOST_CHANNEL_TYPES.includes(envelope.payload.t)) {
        safeSend(socket, createErrorEnvelope('forbidden', `Guests cannot relay ${envelope.payload.t} messages.`));
        return;
      }
      const hostEntry = this.getHostEntry();
      if (!hostEntry) {
        safeSend(socket, createErrorEnvelope('host-unavailable', 'The host is no longer connected.'));
        return;
      }
      // Stamp the guest's authoritative seat so a controller can never spoof another player.
      const authoritativePayload = envelope.payload.t === 'input'
        ? { ...envelope.payload, seat: senderMeta.seat }
        : envelope.payload;

      safeSend(hostEntry.socket, createRelayEnvelope({
        targetPeerId: 'host',
        fromPeerId: senderMeta.peerId,
        fromSeat: senderMeta.seat,
        payload: authoritativePayload,
      }));
      return;
    }

    if (senderMeta.role === 'host') {
      if (!HOST_TO_GUEST_CHANNEL_TYPES.includes(envelope.payload.t)) {
        safeSend(socket, createErrorEnvelope('forbidden', `Hosts cannot relay ${envelope.payload.t} messages.`));
        return;
      }
      const guestEntries = this.getGuestEntries();
      const targetGuest = envelope.targetPeerId
        ? guestEntries.find((entry) => entry.meta.peerId === envelope.targetPeerId)
        : guestEntries.find((entry) => entry.meta.seat === envelope.targetSeat);

      if (!targetGuest) {
        safeSend(socket, createErrorEnvelope('peer-not-found', 'Target guest is not connected.'));
        return;
      }
      if (
        (envelope.payload.t === 'cue' || envelope.payload.t === 'private')
        && envelope.payload.seat !== targetGuest.meta.seat
      ) {
        safeSend(socket, createErrorEnvelope('seat-mismatch', 'Target seat does not match addressed payload seat.'));
        return;
      }

      safeSend(targetGuest.socket, createRelayEnvelope({
        targetPeerId: targetGuest.meta.peerId,
        targetSeat: targetGuest.meta.seat,
        fromPeerId: 'host',
        payload: envelope.payload,
      }));
    }
  }

  handleClose(socket) {
    const meta = readAttachment(socket);
    if (!meta) return;
    if (meta.role === 'host') {
      this.closeAllGuests('host-left', socket);
      return;
    }
    if (meta.role === 'guest') {
      this.broadcastRoomState(socket);
      this.revokePass(meta.turnUsername);
    }
  }

  handleError(socket) {
    this.handleClose(socket);
  }
}

export async function handleWorkerFetch(request, env, options = {}) {
  const url = new URL(request.url);

  if (!url.pathname.startsWith('/api/room')) {
    if (env?.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }
    return jsonResponse({ ok: false, code: 'not-found', message: 'Not found.' }, 404);
  }

  if (!env?.PARTY_ROOM) {
    return jsonResponse({ ok: false, code: 'service-unavailable', message: 'Party rooms are not configured.' }, 503);
  }

  if (url.pathname === '/api/room' || url.pathname === '/api/room/') {
    if (request.method !== 'POST') {
      return jsonResponse({ ok: false, code: 'method-not-allowed', message: 'Use POST to create a room code.' }, 405);
    }
    if (!isSameOriginAllowed(request)) {
      return jsonResponse({ ok: false, code: 'forbidden-origin', message: 'Cross-origin room creation is not allowed.' }, 403);
    }

    for (let attempt = 0; attempt < MAX_ROOM_CODE_ATTEMPTS; attempt += 1) {
      const candidateCode = generateRoomCode(options.getRandomBytes);
      const roomStub = env.PARTY_ROOM.get(env.PARTY_ROOM.idFromName(candidateCode));
      const checkResponse = await roomStub.fetch(new Request('https://party-room.internal/internal/available'));
      if (checkResponse.ok) {
        const result = await checkResponse.json();
        if (result.available) {
          return jsonResponse({ ok: true, roomCode: candidateCode }, 201);
        }
      }
    }

    return jsonResponse({ ok: false, code: 'code-allocation-failed', message: 'Unable to allocate a fresh room code.' }, 503);
  }

  const routeMatch = /^\/api\/room\/([^/]+)(\/ws)?\/?$/.exec(url.pathname);
  if (!routeMatch) {
    return jsonResponse({ ok: false, code: 'not-found', message: 'Unknown room endpoint.' }, 404);
  }

  let decodedSegment;
  try {
    decodedSegment = decodeURIComponent(routeMatch[1]);
  } catch {
    return jsonResponse({ ok: false, code: 'invalid-room-code', message: 'Room code must be 4–6 valid characters.' }, 400);
  }
  const roomCode = normalizeRoomCode(decodedSegment);
  if (!roomCode) {
    return jsonResponse({ ok: false, code: 'invalid-room-code', message: 'Room code must be 4–6 valid characters.' }, 400);
  }

  const isWebSocketPath = routeMatch[2] === '/ws';
  const roomStub = env.PARTY_ROOM.get(env.PARTY_ROOM.idFromName(roomCode));

  if (!isWebSocketPath) {
    if (request.method !== 'GET') {
      return jsonResponse({ ok: false, code: 'method-not-allowed', message: 'Use GET to inspect room availability.' }, 405);
    }
    return roomStub.fetch(new Request('https://party-room.internal/status'));
  }

  if (request.method !== 'GET') {
    return jsonResponse({ ok: false, code: 'method-not-allowed', message: 'WebSocket connections require GET.' }, 405);
  }
  if (!isSameOriginAllowed(request)) {
    return jsonResponse({ ok: false, code: 'forbidden-origin', message: 'Cross-origin WebSocket connections are not allowed.' }, 403);
  }

  const role = url.searchParams.get('role') ?? '';
  const forwardedUrl = new URL('https://party-room.internal/ws');
  forwardedUrl.searchParams.set('role', role);
  forwardedUrl.searchParams.set('code', roomCode);

  return roomStub.fetch(new Request(forwardedUrl.toString(), {
    method: 'GET',
    headers: request.headers,
  }));
}
