// End-to-end transport tests for PeerChannel, HostRoomSession, and GuestRoomSession
// covering direct WebRTC upgrade, automatic corporate-VPN WS relay fallback,
// sequence gating, anti-spoofing, active-input heartbeats, and room teardown.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REMOTE_ACTION, createInputEnvelope } from '../src/lib/party-room/protocol.js';
import { createGuestRoomSession } from '../src/lib/party-room/guest-session.js';
import { createHostRoomSession } from '../src/lib/party-room/host-session.js';
import { PartyRoomCore, handleWorkerFetch } from '../worker/party-room-core.js';

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function createConnectedWebSocketPair(core, activeSockets, socketTags) {
  const clientInbox = [];
  let clientSocket;
  let serverSocket;

  serverSocket = {
    attachment: null,
    closed: false,
    serializeAttachment(value) {
      this.attachment = structuredClone(value);
    },
    deserializeAttachment() {
      return this.attachment === null ? null : structuredClone(this.attachment);
    },
    send(rawText) {
      if (this.closed) throw new Error('Server socket closed');
      queueMicrotask(() => {
        if (clientSocket.closed) return;
        if (typeof clientSocket.onmessage === 'function') {
          clientSocket.onmessage({ data: rawText });
        } else {
          clientInbox.push(rawText);
        }
      });
    },
    close(code = 1000, reason = '') {
      if (this.closed) return;
      this.closed = true;
      activeSockets.delete(serverSocket);
      socketTags.delete(serverSocket);
      queueMicrotask(() => {
        if (clientSocket.closed) return;
        clientSocket.closed = true;
        clientSocket.readyState = 3;
        clientSocket.onclose?.({ code, reason });
      });
    },
  };

  clientSocket = {
    readyState: 0,
    closed: false,
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send(rawText) {
      if (this.closed || this.readyState !== 1) throw new Error('Client socket not open');
      queueMicrotask(() => {
        if (!serverSocket.closed) {
          core.handleMessage(serverSocket, rawText);
        }
      });
    },
    close(code = 1000, reason = '') {
      if (this.closed) return;
      this.closed = true;
      this.readyState = 3;
      if (!serverSocket.closed) {
        serverSocket.closed = true;
        core.handleClose(serverSocket);
        activeSockets.delete(serverSocket);
        socketTags.delete(serverSocket);
      }
      queueMicrotask(() => {
        this.onclose?.({ code, reason });
      });
    },
    markOpen() {
      queueMicrotask(() => {
        if (this.closed) return;
        this.readyState = 1;
        this.onopen?.({});
        while (clientInbox.length > 0 && !this.closed) {
          const message = clientInbox.shift();
          this.onmessage?.({ data: message });
        }
      });
    },
  };

  return { clientSocket, serverSocket };
}

function createSimulatedNetwork() {
  const rooms = new Map();

  function getRoom(name) {
    if (!rooms.has(name)) {
      const activeSockets = new Set();
      const socketTags = new Map();
      let randomCounter = 1;
      const context = {
        acceptWebSocket(socket, tags = []) {
          activeSockets.add(socket);
          socketTags.set(socket, new Set(tags));
        },
        getWebSockets(tag) {
          const sockets = [];
          for (const socket of activeSockets) {
            if (!tag || socketTags.get(socket)?.has(tag)) sockets.push(socket);
          }
          return sockets;
        },
      };
      const core = new PartyRoomCore(context, {
        createWebSocketPair() {
          const { clientSocket, serverSocket } = createConnectedWebSocketPair(core, activeSockets, socketTags);
          return { 0: clientSocket, 1: serverSocket };
        },
        createUpgradeResponse(clientSocket) {
          return { status: 101, webSocket: clientSocket };
        },
        getRandomBytes(buffer) {
          for (let index = 0; index < buffer.length; index += 1) {
            buffer[index] = (randomCounter + index) & 255;
          }
          randomCounter += 1;
        },
      });
      rooms.set(name, { core, activeSockets });
    }
    return rooms.get(name);
  }

  const env = {
    PARTY_ROOM: {
      idFromName(name) {
        return name;
      },
      get(id) {
        const room = getRoom(id);
        return {
          fetch(request) {
            return room.core.handleFetch(request);
          },
        };
      },
    },
  };

  async function fakeFetch(url, init = {}) {
    return handleWorkerFetch(new Request(url, init), env);
  }

  class FakeBrowserWebSocket {
    constructor(wsUrl) {
      const httpUrl = wsUrl.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
      this.readyState = 0;
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      this.inner = null;

      handleWorkerFetch(new Request(httpUrl, {
        method: 'GET',
        headers: { upgrade: 'websocket', origin: new URL(httpUrl).origin },
      }), env).then((response) => {
        if (response.status !== 101 || !response.webSocket) {
          this.readyState = 3;
          this.onerror?.({});
          this.onclose?.({ code: 1006, reason: 'upgrade-rejected' });
          return;
        }
        this.inner = response.webSocket;
        this.inner.onopen = (event) => {
          this.readyState = 1;
          this.onopen?.(event);
        };
        this.inner.onmessage = (event) => this.onmessage?.(event);
        this.inner.onclose = (event) => {
          this.readyState = 3;
          this.onclose?.(event);
        };
        this.inner.markOpen();
      });
    }

    send(text) {
      this.inner.send(text);
    }

    close(code, reason) {
      this.readyState = 3;
      this.inner?.close(code, reason);
    }
  }

  return { fetch: fakeFetch, WebSocketCtor: FakeBrowserWebSocket, rooms };
}

function createFakeRtcNetwork({ mode = 'succeed' } = {}) {
  let nextId = 1;
  const peersBySdp = new Map();
  let dataChannelFramesSent = 0;

  class FakeDataChannel {
    constructor(label, options = {}) {
      this.label = label;
      this.options = options;
      this.readyState = 'connecting';
      this.partner = null;
      this.onopen = null;
      this.onclose = null;
      this.onerror = null;
      this.onmessage = null;
    }

    send(text) {
      if (this.readyState !== 'open') throw new Error('DataChannel is not open');
      dataChannelFramesSent += 1;
      const partner = this.partner;
      queueMicrotask(() => {
        if (partner && partner.readyState === 'open') {
          partner.onmessage?.({ data: text });
        }
      });
    }

    close() {
      if (this.readyState === 'closed') return;
      this.readyState = 'closed';
      this.onclose?.({});
    }
  }

  class FakeRTCPeerConnection {
    constructor() {
      this.id = `rtc_${nextId}`;
      nextId += 1;
      this.iceConnectionState = 'new';
      this.connectionState = 'new';
      this.localChannels = [];
      this.remotePeer = null;
      this.addedCandidates = [];
      this.onicecandidate = null;
      this.oniceconnectionstatechange = null;
      this.onconnectionstatechange = null;
      this.ondatachannel = null;
    }

    createDataChannel(label, options) {
      const channel = new FakeDataChannel(label, options);
      this.localChannels.push(channel);
      return channel;
    }

    async createOffer() {
      return { type: 'offer', sdp: `sdp:${this.id}` };
    }

    async createAnswer() {
      return { type: 'answer', sdp: `sdp:${this.id}` };
    }

    async setLocalDescription(description) {
      peersBySdp.set(description.sdp, this);
      queueMicrotask(() => {
        this.onicecandidate?.({ candidate: { candidate: `cand:${this.id}`, sdpMid: '0' } });
      });
    }

    async setRemoteDescription(description) {
      this.remotePeer = peersBySdp.get(description.sdp) ?? null;
      if (description.type !== 'answer' || !this.remotePeer) return;

      if (mode === 'ice-fail') {
        queueMicrotask(() => {
          this.iceConnectionState = 'failed';
          this.connectionState = 'failed';
          this.oniceconnectionstatechange?.();
          this.onconnectionstatechange?.();
          this.remotePeer.iceConnectionState = 'failed';
          this.remotePeer.connectionState = 'failed';
          this.remotePeer.oniceconnectionstatechange?.();
          this.remotePeer.onconnectionstatechange?.();
        });
        return;
      }

      if (mode === 'ice-hang') {
        return;
      }

      // Connect each host-created DataChannel to a matching guest channel.
      const hostPeer = this;
      const guestPeer = this.remotePeer;
      queueMicrotask(() => {
        hostPeer.iceConnectionState = 'connected';
        hostPeer.connectionState = 'connected';
        guestPeer.iceConnectionState = 'connected';
        guestPeer.connectionState = 'connected';
        for (const hostChannel of hostPeer.localChannels) {
          const guestChannel = new FakeDataChannel(hostChannel.label, hostChannel.options);
          hostChannel.partner = guestChannel;
          guestChannel.partner = hostChannel;
          guestPeer.ondatachannel?.({ channel: guestChannel });
          hostChannel.readyState = 'open';
          guestChannel.readyState = 'open';
          hostChannel.onopen?.({});
          guestChannel.onopen?.({});
        }
      });
    }

    async addIceCandidate(candidate) {
      this.addedCandidates.push(candidate);
    }

    close() {
      this.connectionState = 'closed';
      this.iceConnectionState = 'closed';
    }
  }

  return {
    PeerConnectionCtor: FakeRTCPeerConnection,
    getDataChannelFramesSent: () => dataChannelFramesSent,
  };
}

test('host and guest negotiate direct WebRTC DataChannels for low-latency input and reliable cues', async () => {
  const network = createSimulatedNetwork();
  const rtc = createFakeRtcNetwork({ mode: 'succeed' });

  const receivedInputs = [];
  const clearedSeats = [];
  const receivedCues = [];
  const guestModes = [];

  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: rtc.PeerConnectionCtor,
    maxSeats: 2,
    game: 'tong',
    controller: { layout: 'vertical-paddle', title: 'Tong', actions: [{ action: 'action-1', label: 'Serve' }] },
    onRemoteInput(seat, mask, moveX, moveY) {
      receivedInputs.push({ seat, mask, moveX, moveY });
    },
    onSeatCleared(seat) {
      clearedSeats.push(seat);
    },
  });

  const hostState = await host.open();
  assert.equal(hostState.roomCode.length, 5);

  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: rtc.PeerConnectionCtor,
    heartbeatIntervalMs: 0,
    onCue(cue) {
      receivedCues.push(cue);
    },
    onTransportMode(mode) {
      guestModes.push(mode);
    },
  });

  const guestState = await guest.connect(hostState.roomCode);
  assert.equal(guestState.seat, 1);
  assert.equal(guestState.game, 'tong');

  await flushMicrotasks();
  await flushMicrotasks();

  assert.equal(guestModes.at(-1), 'webrtc');
  assert.equal(host.getState().seats[0].transport, 'webrtc');

  guest.setInputState({ actionMask: REMOTE_ACTION.MOVE_UP, moveX: 0, moveY: 0.75 });
  await flushMicrotasks();

  assert.equal(receivedInputs.length, 1);
  assert.deepEqual(receivedInputs[0], {
    seat: 1,
    mask: REMOTE_ACTION.MOVE_UP,
    moveX: 0,
    moveY: 0.75,
  });

  // Host forwards an outbound insiculous-room-cue JSON string directly to seat 1.
  const sentCue = host.sendCue(JSON.stringify({
    v: 1,
    t: 'cue',
    seat: 1,
    cue: 'identity',
    label: 'Player 2 — Right Paddle',
    color_hex: '#F5C451',
  }));
  assert.equal(sentCue, true);
  await flushMicrotasks();

  assert.equal(receivedCues.length, 1);
  assert.equal(receivedCues[0].cue, 'identity');
  assert.equal(receivedCues[0].color_hex, '#F5C451');
  assert.ok(rtc.getDataChannelFramesSent() >= 2, 'both input and cue must flow over WebRTC DataChannels');

  host.endRoom();
  await flushMicrotasks();
  assert.deepEqual(clearedSeats, [1]);
});

test('corporate VPN ICE failure automatically falls back to RAM-only WebSocket relay for Stage 1 and Stage 2 frames', async () => {
  const network = createSimulatedNetwork();
  const rtc = createFakeRtcNetwork({ mode: 'ice-fail' });

  const receivedInputs = [];
  const receivedCues = [];
  const receivedFrames = [];
  const receivedPrivates = [];
  const guestModes = [];

  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: rtc.PeerConnectionCtor,
    maxSeats: 2,
    game: 'tong',
    onRemoteInput(seat, mask, moveX, moveY) {
      receivedInputs.push({ seat, mask, moveX, moveY });
    },
  });
  const hostState = await host.open();

  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: rtc.PeerConnectionCtor,
    heartbeatIntervalMs: 0,
    onCue(cue) {
      receivedCues.push(cue);
    },
    onFrame(frame) {
      receivedFrames.push(frame);
    },
    onPrivate(privateEnvelope) {
      receivedPrivates.push(privateEnvelope);
    },
    onTransportMode(mode) {
      guestModes.push(mode);
    },
  });
  await guest.connect(hostState.roomCode);

  await flushMicrotasks();
  await flushMicrotasks();

  assert.equal(guestModes.at(-1), 'relay');
  assert.equal(host.getState().seats[0].transport, 'relay');

  guest.setInputState({ actionMask: REMOTE_ACTION.ACTION_1, moveX: -0.5, moveY: 0 });
  host.sendCue({ v: 1, t: 'cue', seat: 1, cue: 'haptic', pattern: 'hit' });
  host.broadcastFrame({ tick: 42 });
  host.sendToSeat(1, { v: 1, t: 'private', seat: 1, data: { hand: ['ace'] } }, { reliable: true });

  await flushMicrotasks();
  await flushMicrotasks();

  assert.equal(receivedInputs.length, 1);
  assert.equal(receivedInputs[0].mask, REMOTE_ACTION.ACTION_1);
  assert.equal(receivedCues.length, 1);
  assert.equal(receivedCues[0].pattern, 'hit');
  assert.equal(receivedFrames.length, 1);
  assert.equal(receivedFrames[0].snapshot.tick, 42);
  assert.equal(receivedPrivates.length, 1);
  assert.deepEqual(receivedPrivates[0].data, { hand: ['ace'] });
  assert.equal(rtc.getDataChannelFramesSent(), 0);

  host.endRoom();
});

test('ICE timeout triggers fallback to relay, and active inputs send heartbeats until released', async () => {
  const network = createSimulatedNetwork();
  const rtc = createFakeRtcNetwork({ mode: 'ice-hang' });

  const scheduledTimers = [];
  const repeatedTimers = [];
  let nextTimerId = 1;

  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    scheduledTimers.push({ id, callback, delayMs, cleared: false });
    return id;
  };
  const clearTimer = (id) => {
    const entry = scheduledTimers.find((item) => item.id === id);
    if (entry) entry.cleared = true;
  };
  const setIntervalMock = (callback, intervalMs) => {
    const id = nextTimerId++;
    repeatedTimers.push({ id, callback, intervalMs, cleared: false });
    return id;
  };
  const clearIntervalMock = (id) => {
    const entry = repeatedTimers.find((item) => item.id === id);
    if (entry) entry.cleared = true;
  };

  const receivedInputs = [];
  const guestModes = [];

  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: rtc.PeerConnectionCtor,
    iceTimeoutMs: 4000,
    setTimer,
    clearTimer,
    onRemoteInput(seat, mask, moveX, moveY) {
      receivedInputs.push({ seat, mask, moveX, moveY });
    },
  });
  const hostState = await host.open();

  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: rtc.PeerConnectionCtor,
    iceTimeoutMs: 4000,
    heartbeatIntervalMs: 200,
    setTimer,
    clearTimer,
    setInterval: setIntervalMock,
    clearInterval: clearIntervalMock,
    onTransportMode(mode) {
      guestModes.push(mode);
    },
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Trigger all armed ICE fallback timers -> both ends switch cleanly to relay.
  for (const timer of scheduledTimers) {
    if (!timer.cleared) timer.callback();
  }
  assert.equal(guestModes.at(-1), 'relay');

  // Holding an input sends immediately and arms the 200ms heartbeat timer.
  guest.setInputState({ actionMask: REMOTE_ACTION.MOVE_DOWN });
  await flushMicrotasks();
  assert.equal(receivedInputs.length, 1);
  assert.equal(repeatedTimers.length, 1);
  assert.equal(repeatedTimers[0].cleared, false);

  // Heartbeat tick re-sends the held input with a higher sequence number so the engine stays alive.
  repeatedTimers[0].callback();
  await flushMicrotasks();
  assert.equal(receivedInputs.length, 2);
  assert.equal(receivedInputs[1].mask, REMOTE_ACTION.MOVE_DOWN);

  // Releasing sends neutral (0, 0, 0) once and stops the heartbeat timer.
  guest.releaseAllInputs();
  await flushMicrotasks();
  assert.equal(receivedInputs.length, 3);
  assert.equal(receivedInputs[2].mask, 0);
  assert.equal(repeatedTimers[0].cleared, true);

  host.endRoom();
});

test('guest preflight reports friendly error codes for invalid, missing, locked, and kicked rooms', async () => {
  const network = createSimulatedNetwork();

  const badCodeGuest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
  });
  await assert.rejects(() => badCodeGuest.connect('0000'), { code: 'invalid-room-code' });

  const missingGuest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
  });
  await assert.rejects(() => missingGuest.connect('ZZZZZ'), { code: 'room-not-found' });

  const clearedSeats = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    onSeatCleared(seat) {
      clearedSeats.push(seat);
    },
  });
  const hostState = await host.open();

  const closeReasons = [];
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    onClosed(reason) {
      closeReasons.push(reason);
    },
  });
  await guest.connect(hostState.roomCode);

  host.kickSeat(1);
  await flushMicrotasks();
  await flushMicrotasks();

  assert.deepEqual(closeReasons, ['kicked']);
  assert.deepEqual(clearedSeats, [1]);

  host.lock();
  await flushMicrotasks();
  const lockedGuest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
  });
  await assert.rejects(() => lockedGuest.connect(hostState.roomCode), { code: 'room-locked' });

  host.endRoom();
});

test('host drops stale out-of-order input packets and never trusts a spoofed seat over WebRTC', async () => {
  const network = createSimulatedNetwork();
  let capturedGuestInputChannel = null;

  const baseRtc = createFakeRtcNetwork({ mode: 'succeed' });
  class SpyPeerConnection extends baseRtc.PeerConnectionCtor {
    constructor() {
      super();
      const originalSetter = Object.getOwnPropertyDescriptor(this, 'ondatachannel');
      let currentHandler = originalSetter?.value ?? null;
      Object.defineProperty(this, 'ondatachannel', {
        get() {
          return currentHandler;
        },
        set(handler) {
          currentHandler = (event) => {
            if (event?.channel?.label === 'party-room-input') {
              capturedGuestInputChannel = event.channel;
            }
            handler?.(event);
          };
        },
      });
    }
  }

  const receivedInputs = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: SpyPeerConnection,
    maxSeats: 4,
    onRemoteInput(seat, mask, moveX, moveY) {
      receivedInputs.push({ seat, mask, moveX, moveY });
    },
  });
  const hostState = await host.open();

  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: SpyPeerConnection,
    heartbeatIntervalMs: 0,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();
  await flushMicrotasks();

  assert.ok(capturedGuestInputChannel, 'expected WebRTC input DataChannel');

  // Inject seq=5 with a spoofed seat=3; host must stamp seat=1.
  capturedGuestInputChannel.send(JSON.stringify(createInputEnvelope({
    seat: 3,
    actionMask: REMOTE_ACTION.ACTION_2,
    sequence: 5,
  })));
  // Inject stale seq=4 and duplicate seq=5; both must be dropped.
  capturedGuestInputChannel.send(JSON.stringify(createInputEnvelope({
    seat: 1,
    actionMask: REMOTE_ACTION.ACTION_1,
    sequence: 4,
  })));
  capturedGuestInputChannel.send(JSON.stringify(createInputEnvelope({
    seat: 1,
    actionMask: REMOTE_ACTION.ACTION_3,
    sequence: 5,
  })));

  await flushMicrotasks();
  assert.equal(receivedInputs.length, 1);
  assert.deepEqual(receivedInputs[0], {
    seat: 1,
    mask: REMOTE_ACTION.ACTION_2,
    moveX: 0,
    moveY: 0,
  });

  host.endRoom();
});

test('re-entrant open/connect and cancel-during-fetch never leak sockets or occupy phantom seats', async () => {
  const network = createSimulatedNetwork();
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
  });
  const hostState = await host.open();
  await assert.rejects(() => host.open(), { code: 'already-open' });

  let resolvePreflight;
  let socketsOpened = 0;
  class CountingWebSocket extends network.WebSocketCtor {
    constructor(url) {
      socketsOpened += 1;
      super(url);
    }
  }

  const cancellingGuest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: () => new Promise((resolve) => {
      resolvePreflight = resolve;
    }),
    WebSocketCtor: CountingWebSocket,
    PeerConnectionCtor: null,
  });

  const connectPromise = cancellingGuest.connect(hostState.roomCode);
  await assert.rejects(() => cancellingGuest.connect(hostState.roomCode), { code: 'already-connected' });
  cancellingGuest.disconnect();
  resolvePreflight(new Response(JSON.stringify({ ok: true, joinable: true }), { status: 200 }));

  await assert.rejects(() => connectPromise, { code: 'session-closed' });
  assert.equal(socketsOpened, 0);
  assert.equal(host.getState().seats.length, 0);

  // Host cancelling while POST /api/room is pending must not open a WebSocket either.
  let resolveCreate;
  const cancellingHost = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: () => new Promise((resolve) => {
      resolveCreate = resolve;
    }),
    WebSocketCtor: CountingWebSocket,
    PeerConnectionCtor: null,
  });
  const openPromise = cancellingHost.open();
  cancellingHost.endRoom();
  resolveCreate(new Response(JSON.stringify({ ok: true, roomCode: 'NEW99' }), { status: 201 }));
  await assert.rejects(() => openPromise, { code: 'session-closed' });
  assert.equal(socketsOpened, 0);

  host.endRoom();
});

test('pre-settlement error envelopes reject and close sockets cleanly for both host and guest', async () => {
  const closedSockets = [];
  class ErroringWebSocket {
    constructor() {
      this.readyState = 1;
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      queueMicrotask(() => {
        this.onopen?.({});
        this.onmessage?.({
          data: JSON.stringify({ v: 1, t: 'error', code: 'invalid-message', message: 'Bad frame.' }),
        });
      });
    }

    send() {}

    close(code, reason) {
      this.readyState = 3;
      closedSockets.push({ code, reason });
    }
  }

  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    roomCode: 'ERR99',
    WebSocketCtor: ErroringWebSocket,
    PeerConnectionCtor: null,
  });
  await assert.rejects(() => host.open(), { code: 'invalid-message' });

  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    skipPreflight: true,
    WebSocketCtor: ErroringWebSocket,
    PeerConnectionCtor: null,
  });
  await assert.rejects(() => guest.connect('ERR99'), { code: 'invalid-message' });

  assert.equal(closedSockets.length, 2);
});

test('dropping the WebRTC input DataChannel tears down the peer connection so reliable cues fall back to WS relay', async () => {
  const network = createSimulatedNetwork();
  const baseRtc = createFakeRtcNetwork({ mode: 'succeed' });
  const createdPeers = [];

  class TrackingPeerConnection extends baseRtc.PeerConnectionCtor {
    constructor() {
      super();
      createdPeers.push(this);
    }
  }

  const receivedCues = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: TrackingPeerConnection,
    maxSeats: 2,
  });
  const hostState = await host.open();

  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: TrackingPeerConnection,
    heartbeatIntervalMs: 0,
    onCue(cue) {
      receivedCues.push(cue);
    },
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();
  await flushMicrotasks();

  assert.equal(host.getState().seats[0].transport, 'webrtc');
  const hostPeer = createdPeers[0];
  const hostInputChannel = hostPeer.localChannels.find((channel) => channel.label === 'party-room-input');
  const hostReliableChannel = hostPeer.localChannels.find((channel) => channel.label === 'party-room-reliable');

  // Drop only the input channel while the reliable channel still reports open.
  hostInputChannel.close();
  assert.equal(host.getState().seats[0].transport, 'relay');
  assert.equal(hostPeer.connectionState, 'closed');
  assert.equal(hostReliableChannel.readyState, 'closed');

  const framesBeforeCue = baseRtc.getDataChannelFramesSent();
  host.sendCue({ v: 1, t: 'cue', seat: 1, cue: 'haptic', pattern: 'score' });
  await flushMicrotasks();
  await flushMicrotasks();

  assert.equal(receivedCues.length, 1);
  assert.equal(receivedCues[0].pattern, 'score');
  assert.equal(baseRtc.getDataChannelFramesSent(), framesBeforeCue, 'cue must route over WS relay once input channel drops');

  host.endRoom();
});
