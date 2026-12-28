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

test('host recovers final aim on dropped reversal and missed release overtaken by re-engage', async () => {
  const network = createSimulatedNetwork();
  let capturedGuestSocket = null;
  function SpyGuestSocket(url) {
    const socket = new network.WebSocketCtor(url);
    if (url.includes('role=guest')) capturedGuestSocket = socket;
    return socket;
  }
  const receivedInputs = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      receivedInputs.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Send seq=1 aiming right while held.
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 1, aimY: 0 });
  await flushMicrotasks();
  receivedInputs.length = 0;

  // Directly inject seq=3 (release with aimReleaseSeq=1, releaseAim=(-1,0)) skipping dropped reversal seq=2.
  assert.ok(capturedGuestSocket, 'captured guest socket');
  capturedGuestSocket.send(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimX: 0,
      aimY: 0,
      aimReleaseSeq: 1,
      releaseAimX: -1,
      releaseAimY: 0,
      sequence: 3,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(receivedInputs, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: -1, aimY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  // Inject seq=5 (already re-engaged upward) carrying missed aimReleaseSeq=2 with releaseAim=(0,-1).
  receivedInputs.length = 0;
  capturedGuestSocket.send(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.AIM_HOLD,
      aimX: 0,
      aimY: 1,
      aimReleaseSeq: 2,
      releaseAimX: 0,
      releaseAimY: -1,
      sequence: 5,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(receivedInputs, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: -1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
  ]);

  host.endRoom();
});

test('guest coalesces rapid analog moves and echoes releases twice on single channel', async () => {
  const network = createSimulatedNetwork();
  const timers = [];
  const sent = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      sent.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer(callback, delayMs) {
      const entry = { callback, delayMs, cleared: false };
      timers.push(entry);
      return entry;
    },
    clearTimer(entry) {
      if (entry) entry.cleared = true;
    },
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Rapid continuous analog updates schedule one 16ms coalesced send instead of flooding.
  guest.setInputState({ moveX: 0.2 });
  guest.setInputState({ moveX: 0.6 });
  guest.setInputState({ moveX: 0.9 });
  await flushMicrotasks();
  assert.equal(sent.length, 0);
  const coalesceTimers = timers.filter((entry) => entry.delayMs === 16 && !entry.cleared);
  assert.equal(coalesceTimers.length, 1);
  coalesceTimers[0].callback();
  await flushMicrotasks();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].moveX, 0.9);

  // Releasing flushes immediately and schedules 40ms + 100ms release echoes.
  guest.setInputState({ moveX: 0 });
  await flushMicrotasks();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].moveX, 0);
  const echoTimers = timers.filter((entry) => (entry.delayMs === 40 || entry.delayMs === 100) && !entry.cleared);
  assert.equal(echoTimers.length, 2);
  for (const echo of echoTimers) echo.callback();
  await flushMicrotasks();
  assert.equal(sent.length, 4);
  assert.equal(sent[2].moveX, 0);
  assert.equal(sent[3].moveX, 0);

  host.endRoom();
});

test('sub-16ms movement stick swipe flushes peak deflection before sending release zero', async () => {
  const network = createSimulatedNetwork();
  const timers = [];
  const sent = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      sent.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer(callback, delayMs) {
      const entry = { callback, delayMs, cleared: false };
      timers.push(entry);
      return entry;
    },
    clearTimer(entry) {
      if (entry) entry.cleared = true;
    },
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  guest.setInputState({ moveY: -0.2 });
  guest.setInputState({ moveY: -0.85 });
  guest.setInputState({ moveY: 0 });
  await flushMicrotasks();
  assert.equal(sent.length, 2);
  assert.equal(sent[0].moveY, -0.85);
  assert.equal(sent[1].moveY, 0);

  // Explicit releaseAllInputs cancels pending coalesced movement without synthesizing a swipe.
  sent.length = 0;
  guest.setInputState({ moveY: 0.7 });
  guest.releaseAllInputs();
  await flushMicrotasks();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].moveY, 0);

  // Peak -> partial return -> release within one 16ms window preserves the 0.5 threshold crossing.
  sent.length = 0;
  guest.setInputState({ moveY: -0.9 });
  guest.setInputState({ moveY: -0.2 });
  guest.setInputState({ moveY: 0 });
  await flushMicrotasks();
  assert.deepEqual(sent.map((entry) => entry.moveY), [-0.9, -0.2, 0]);

  // Peak -> partial return without release flushes the peak while keeping the return coalesced.
  sent.length = 0;
  timers.length = 0;
  guest.setInputState({ moveY: 0.2 });
  guest.setInputState({ moveY: 0.9 });
  guest.setInputState({ moveY: 0.3 });
  await flushMicrotasks();
  assert.deepEqual(sent.map((entry) => entry.moveY), [0.9]);
  const returnTimer = timers.filter((entry) => entry.delayMs === 16 && !entry.cleared);
  assert.equal(returnTimer.length, 1);
  returnTimer[0].callback();
  await flushMicrotasks();
  assert.deepEqual(sent.map((entry) => entry.moveY), [0.9, 0.3]);

  // Rapid opposite-sign movement whip flushes both peaks before release zero.
  sent.length = 0;
  guest.setInputState({ moveY: -0.9 });
  guest.setInputState({ moveY: 0.85 });
  guest.setInputState({ moveY: 0 });
  await flushMicrotasks();
  assert.deepEqual(sent.map((entry) => entry.moveY), [-0.9, 0.85, 0]);

  host.endRoom();
});

test('coalesced aim update followed by lift never injects a phantom double release-reengage edge', async () => {
  const network = createSimulatedNetwork();
  const sent = [];
  let clockMs = 1000;
  const timers = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      sent.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
    setTimer(callback, delayMs) {
      const entry = { callback, delayMs, cleared: false };
      timers.push(entry);
      return entry;
    },
    clearTimer(entry) {
      if (entry) entry.cleared = true;
    },
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 1, aimY: 0 });
  await flushMicrotasks();
  sent.length = 0;

  // Coalesce a diagonal drag, then lift before the 16ms timer fires.
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0.8, aimY: 0.6 });
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  await flushMicrotasks();
  // Flush emits held (0.8, 0.6), release triggers idempotent held echo at releaseAim before 0,
  // with exactly one AIM_HOLD -> 0 edge (no phantom release-reengage pair).
  assert.deepEqual(sent.map((entry) => ({ mask: entry.mask, aimX: entry.aimX, aimY: entry.aimY })), [
    { mask: REMOTE_ACTION.AIM_HOLD, aimX: 0.8, aimY: 0.6 },
    { mask: REMOTE_ACTION.AIM_HOLD, aimX: 0.8, aimY: 0.6 },
    { mask: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
});

test('delayed release metadata after 500ms remote timeout never resurrects a timed-out aim gesture', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 1000;
  let capturedGuestSocket = null;
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      capturedGuestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 1, aimY: 0 });
  await flushMicrotasks();
  received.length = 0;

  // Outage exceeds 500ms timeout; host must not resurrect the expired aim hold.
  clockMs += 600;
  capturedGuestSocket.send(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      moveX: 0.5,
      moveY: 0,
      aimX: 0,
      aimY: 0,
      aimReleaseSeq: 1,
      releaseAimX: 1,
      releaseAimY: 0,
      sequence: 5,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: 0, moveX: 0.5, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
});

test('fresh timestamped release suppresses timed-out hold while recovering a genuinely new dropped-engagement flick', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 1000;
  let capturedGuestSocket = null;
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      capturedGuestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Guest engages AIM_HOLD (holdSeq 1), stalls past 500ms, then lifts thumb with fresh sentAtMs/ageMs.
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 1, aimY: 0 });
  await flushMicrotasks();
  received.length = 0;

  clockMs += 600;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ], 'timed-out hold release must not resurrect even with fresh sentAtMs/ageMs');

  // Later, a new flick (holdSeq 2) loses its engage packet; its fresh release recovers cleanly.
  received.length = 0;
  const originalSend = capturedGuestSocket.send.bind(capturedGuestSocket);
  const droppedPayloads = [];
  capturedGuestSocket.send = (raw) => {
    const parsed = JSON.parse(raw);
    if (parsed.t === 'relay' && parsed.payload?.t === 'input') {
      droppedPayloads.push(raw);
      return;
    }
    originalSend(raw);
  };
  clockMs += 200;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  clockMs += 20;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  clockMs += 20;
  assert.ok(droppedPayloads.length >= 2);
  originalSend(droppedPayloads.at(-1));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ], 'genuinely new flick with dropped engagement packet still recovers');

  host.endRoom();
});

test('delayed reply to superseded probe never re-baselines clock offset under sustained latency', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  const guestSkewMs = 50_000;
  let capturedGuestSocket = null;
  let hostSocket = null;
  const scheduled = [];
  class DelayedGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      capturedGuestSocket = this;
    }
  }
  let delayHeartbeats = false;
  const deliveredProbeIds = [];
  const deliveredReplyIds = [];
  class InterceptHostSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      hostSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (delayHeartbeats && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: clockMs + 600, raw, target: 'guest' });
        return;
      }
      super.send(raw);
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: InterceptHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: DelayedGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs + guestSkewMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  delayHeartbeats = true;
  const originalGuestSend = capturedGuestSocket.send.bind(capturedGuestSocket);
  const originalHostSend = network.WebSocketCtor.prototype.send;
  capturedGuestSocket.send = (raw) => {
    const parsed = JSON.parse(raw);
    if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
      scheduled.push({ deliverAt: clockMs + 600, raw, target: 'host' });
      return;
    }
    originalGuestSend(raw);
  };

  const deliverDue = async () => {
    const due = scheduled.filter((item) => item.deliverAt <= clockMs);
    for (const item of due) {
      scheduled.splice(scheduled.indexOf(item), 1);
      const parsed = JSON.parse(item.raw);
      if (item.target === 'guest') {
        if (parsed.payload?.probeId !== undefined) deliveredProbeIds.push(parsed.payload.probeId);
        originalHostSend.call(hostSocket, item.raw);
      } else {
        if (parsed.payload?.replyTo !== undefined) deliveredReplyIds.push(parsed.payload.replyTo);
        originalGuestSend(item.raw);
      }
      await flushMicrotasks();
    }
  };

  // t=10_600: stale input triggers probe 2 (probe 1 calibrated at connect time).
  const sendDelayedInput = async (sequence, releaseSeq) => {
    const sentAtMs = clockMs + guestSkewMs;
    clockMs += 600;
    await deliverDue();
    originalGuestSend(JSON.stringify({
      v: 1,
      t: 'relay',
      targetPeerId: 'host',
      payload: createInputEnvelope({
        seat: 1,
        actionMask: REMOTE_ACTION.AIM_HOLD | REMOTE_ACTION.ACTION_1,
        moveX: 0.2,
        aimX: 1,
        aimY: 0,
        aimHoldSeq: sequence,
        aimReleases: [{ seq: releaseSeq, holdSeq: releaseSeq, aimX: 0, aimY: 1, mask: 0, ageMs: 0 }],
        sentAtMs,
        sequence,
      }),
    }));
    await flushMicrotasks();
  };

  received.length = 0;
  await sendDelayedInput(2, 1);
  assert.deepEqual(received, [], 'calibrated host must drop 600ms-delayed packet');

  // Deliver probe 2 to guest at 11_200 (queues reply 2 for 11_800), then stale input at 11_600 triggers probe 3.
  clockMs = 11_200;
  await deliverDue();
  clockMs = 11_600 - 600;
  received.length = 0;
  await sendDelayedInput(3, 2);
  assert.deepEqual(received, [], 'second 600ms-delayed packet must stay suppressed');

  // At 11_800, delayed reply to probe 2 arrives while probe 3 is pending; must NOT recalibrate.
  clockMs = 11_800;
  await deliverDue();
  assert.deepEqual(deliveredProbeIds, [2], 'probe 2 must actually reach the guest');
  assert.deepEqual(deliveredReplyIds, [2], 'superseded reply to probe 2 must actually reach the host');

  // Subsequent 600ms-delayed packets must stay suppressed.
  received.length = 0;
  await sendDelayedInput(4, 3);
  assert.deepEqual(received, [], 'superseded probe reply must not recalibrate clock');

  host.endRoom();
});

test('host checks release freshness across skewed clocks for dropped engagements on idle seats', async () => {
  const network = createSimulatedNetwork();
  let hostClockMs = 10_000;
  const guestSkewMs = 300_000;
  let capturedGuestSocket = null;
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      capturedGuestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => hostClockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => hostClockMs + guestSkewMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Dropped engagement + delayed release (> 500ms in transit) on an idle seat must not resurrect.
  const staleSentAtMs = hostClockMs + guestSkewMs;
  hostClockMs += 600;
  capturedGuestSocket.send(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_1,
      moveX: 1,
      aimX: 0,
      aimY: 0,
      aimReleaseSeq: 1,
      releaseAimX: 1,
      releaseAimY: 0,
      sentAtMs: staleSentAtMs,
      releaseAgeMs: 0,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, []);

  // After 10 seconds idle, dropped engagement + fresh release (25ms transit) recovers cleanly.
  received.length = 0;
  hostClockMs += 10_000;
  const freshSentAtMs = hostClockMs + guestSkewMs;
  hostClockMs += 25;
  capturedGuestSocket.send(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimX: 0,
      aimY: 0,
      aimReleaseSeq: 2,
      releaseAimX: 0,
      releaseAimY: 1,
      sentAtMs: freshSentAtMs,
      releaseAgeMs: 0,
      sequence: 4,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
});

test('sustained congestion stays suppressed while RTT probe re-baselines a backward clock step', async () => {
  const network = createSimulatedNetwork();
  let hostClockMs = 10_000;
  let guestSkewMs = 300_000;
  let capturedGuestSocket = null;
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      capturedGuestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => hostClockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => hostClockMs + guestSkewMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Prime an active seat, then enter sustained 700ms congestion across 5+ seconds:
  // expired packets are dropped without injecting synthetic neutral releases.
  capturedGuestSocket.send(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_1,
      moveX: 0.5,
      moveY: 0,
      sentAtMs: hostClockMs + guestSkewMs,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  for (let step = 0; step < 8; step += 1) {
    received.length = 0;
    const sentAtMs = hostClockMs + guestSkewMs;
    hostClockMs += 700;
    capturedGuestSocket.send(JSON.stringify({
      v: 1,
      t: 'relay',
      targetPeerId: 'host',
      payload: createInputEnvelope({
        seat: 1,
        actionMask: REMOTE_ACTION.AIM_HOLD | REMOTE_ACTION.ACTION_1,
        moveX: 1,
        moveY: 0,
        aimX: 1,
        aimY: 0,
        aimReleases: [{ seq: step + 1, aimX: 0, aimY: 1, mask: 0, ageMs: 0 }],
        sentAtMs,
        sequence: step + 2,
      }),
    }));
    await flushMicrotasks();
    assert.deepEqual(
      received,
      [],
      `congestion step ${step} must stay suppressed without emitting neutral`
    );
  }

  // Healthy link after a 2_000ms backward clock step triggers an RTT probe that re-baselines.
  const hostNetwork = createSimulatedNetwork();
  let healthyClock = 20_000;
  let healthySkew = 300_000;
  const healthyReceived = [];
  let healthyGuestSocket = null;
  class HealthyGuestSocket extends hostNetwork.WebSocketCtor {
    constructor(url) {
      super(url);
      healthyGuestSocket = this;
    }
  }
  const healthyHost = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: hostNetwork.fetch,
    WebSocketCtor: hostNetwork.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => healthyClock,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      healthyReceived.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const healthyState = await healthyHost.open();
  const healthyGuest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: hostNetwork.fetch,
    WebSocketCtor: HealthyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => healthyClock + healthySkew,
  });
  await healthyGuest.connect(healthyState.roomCode);
  await flushMicrotasks();

  // Guest clock steps back by 2_000ms on a 20ms link; host probe round-trips within < 500ms.
  healthySkew -= 2_000;
  healthyClock += 20;
  healthyGuestSocket.send(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      sentAtMs: healthyClock + healthySkew - 20,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  await flushMicrotasks();
  await flushMicrotasks();

  healthyReceived.length = 0;
  const postProbeSentAt = healthyClock + healthySkew;
  healthyClock += 20;
  healthyGuestSocket.send(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimReleases: [{ seq: 1, aimX: -1, aimY: 0, mask: 0, ageMs: 0 }],
      sentAtMs: postProbeSentAt,
      sequence: 3,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(healthyReceived, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: -1, aimY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
  healthyHost.endRoom();
});

test('reordered aimReleases replay in order and preserve release action mask without later Grip', async () => {
  const network = createSimulatedNetwork();
  let capturedGuestSocket = null;
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      capturedGuestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Capture what guest sends when releasing up, flicking right + releasing, then pressing Grip.
  const sentPayloads = [];
  const originalSend = capturedGuestSocket.send.bind(capturedGuestSocket);
  capturedGuestSocket.send = (raw) => {
    const parsed = JSON.parse(raw);
    if (parsed.t === 'relay' && parsed.payload?.t === 'input') {
      sentPayloads.push(raw);
      return;
    }
    originalSend(raw);
  };

  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 1, aimY: 0 });
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  guest.setInputState({ actionMask: REMOTE_ACTION.ACTION_1, aimX: 0, aimY: 0 });

  // Drop every intermediate packet and deliver only the final Grip packet.
  assert.ok(sentPayloads.length >= 5);
  originalSend(sentPayloads.at(-1));
  await flushMicrotasks();

  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 1, aimY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.ACTION_1, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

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

test('ongoing AIM_HOLD recovers when fresh transit resumes after a stall and times out again on a second stall', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let capturedGuestSocket = null;
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      capturedGuestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Engage holdSeq=1 aiming right, then stall >500ms so the first packet arrives expired.
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 1, aimY: 0 });
  await flushMicrotasks();
  received.length = 0;

  const stalledSentAt = clockMs;
  clockMs += 650;
  capturedGuestSocket.send(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.AIM_HOLD,
      aimX: 1,
      aimY: 0,
      aimHoldSeq: 1,
      sentAtMs: stalledSentAt,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [], 'stalled packet must not emit a synthetic neutral release');

  // Fresh transit resumes with the same holdSeq=1 still held; host re-accepts it.
  received.length = 0;
  const freshSentAt = clockMs;
  clockMs += 20;
  capturedGuestSocket.send(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.AIM_HOLD,
      aimX: 0,
      aimY: 1,
      aimHoldSeq: 1,
      sentAtMs: freshSentAt,
      sequence: 3,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [{ seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 }]);

  // A second stall drops the stale packet and suppresses its delayed release without forcing neutral.
  received.length = 0;
  const secondStallSentAt = clockMs;
  clockMs += 650;
  capturedGuestSocket.send(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimX: 0,
      aimY: 0,
      aimReleases: [{ seq: 1, holdSeq: 1, aimX: 0, aimY: 1, mask: 0, ageMs: 0 }],
      sentAtMs: secondStallSentAt,
      sequence: 4,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [], 'second stalled packet must not replay release or emit neutral');

  host.endRoom();
});

test('coalescing flushes rapid retreat below menu release threshold before a renewed push', async () => {
  const network = createSimulatedNetwork();
  const scheduled = [];
  let nextTimerId = 1;
  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    scheduled.push({ id, callback, delayMs, cleared: false });
    return id;
  };
  const clearTimer = (id) => {
    const entry = scheduled.find((item) => item.id === id);
    if (entry) entry.cleared = true;
  };
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    onRemoteInput(seat, mask, moveX, moveY) {
      received.push({ seat, mask, moveX, moveY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer,
    clearTimer,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // First push sends 0.9 immediately when coalescing timer fires.
  guest.setInputState({ actionMask: 0, moveX: 0, moveY: 0.9 });
  for (const timer of scheduled) {
    if (!timer.cleared) {
      timer.cleared = true;
      timer.callback();
    }
  }
  await flushMicrotasks();

  // Within the next 16ms coalesce window: retreat to 0.2 then push back to 0.9.
  guest.setInputState({ actionMask: 0, moveX: 0, moveY: 0.2 });
  guest.setInputState({ actionMask: 0, moveX: 0, moveY: 0.9 });
  for (const timer of scheduled) {
    if (!timer.cleared) {
      timer.cleared = true;
      timer.callback();
    }
  }
  await flushMicrotasks();

  assert.deepEqual(
    received.map((entry) => entry.moveY),
    [0.9, 0.2, 0.9],
    'rapid retreat below 0.35 must reach the host before the renewed 0.9 push'
  );

  host.endRoom();
});

test('delayed initial heartbeat on a congested join never sets a permissive baseline until an RTT probe succeeds', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let latencyMs = 700;
  const scheduled = [];
  let hostSocket = null;
  let guestSocket = null;

  class CongestedHostSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      hostSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: clockMs + latencyMs, raw, target: 'guest' });
        return;
      }
      super.send(raw);
    }
  }
  class CongestedGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: clockMs + latencyMs, raw, target: 'host' });
        return;
      }
      super.send(raw);
    }
  }

  const deliverDue = async () => {
    const due = scheduled.filter((item) => item.deliverAt <= clockMs);
    for (const item of due) {
      scheduled.splice(scheduled.indexOf(item), 1);
      if (item.target === 'guest') network.WebSocketCtor.prototype.send.call(hostSocket, item.raw);
      else network.WebSocketCtor.prototype.send.call(guestSocket, item.raw);
      await flushMicrotasks();
    }
  };

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: CongestedHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: CongestedGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Deliver the delayed initial heartbeat (700ms one-way) and probe reply (1400ms RTT).
  clockMs += 700;
  await deliverDue();
  clockMs += 700;
  await deliverDue();

  // While uncalibrated on a 700ms link, live input still forwards so the guest can play,
  // while historical aimReleases stay suppressed until an RTT probe succeeds.
  received.length = 0;
  const sentAtMs = clockMs;
  clockMs += 700;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.AIM_HOLD | REMOTE_ACTION.ACTION_1,
      moveX: 1,
      aimX: 1,
      aimY: 0,
      aimReleases: [{ seq: 1, aimX: 0, aimY: 1, mask: 0, ageMs: 0 }],
      sentAtMs,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(
    received,
    [{ seat: 1, mask: REMOTE_ACTION.AIM_HOLD | REMOTE_ACTION.ACTION_1, moveX: 1, moveY: 0, aimX: 1, aimY: 0 }],
    'uncalibrated links must forward live input while suppressing historical aimReleases'
  );

  // Let the already-queued stale probe finish (its RTT is > 500ms), then trigger a fresh probe
  // now that latency is 20ms so it calibrates the clock and fresh input + releases work.
  latencyMs = 20;
  clockMs += 700;
  await deliverDue();
  clockMs += 20;
  await deliverDue();
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      moveX: 0,
      sentAtMs: clockMs,
      sequence: 3,
    }),
  }));
  await flushMicrotasks();
  clockMs += 20;
  await deliverDue();
  clockMs += 20;
  await deliverDue();

  received.length = 0;
  const freshSentAt = clockMs;
  clockMs += 20;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      moveX: 0,
      aimReleases: [{ seq: 2, aimX: 0, aimY: 1, mask: 0, ageMs: 0 }],
      sentAtMs: freshSentAt,
      sequence: 4,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
});

test('coalescing flushes a pending movement peak before a simultaneous button press', async () => {
  const network = createSimulatedNetwork();
  const scheduled = [];
  let nextTimerId = 1;
  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    scheduled.push({ id, callback, delayMs, cleared: false });
    return id;
  };
  const clearTimer = (id) => {
    const entry = scheduled.find((item) => item.id === id);
    if (entry) entry.cleared = true;
  };
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    onRemoteInput(seat, mask, moveX, moveY) {
      received.push({ seat, mask, moveX, moveY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer,
    clearTimer,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  guest.setInputState({ actionMask: 0, moveX: 0, moveY: -0.9 });
  guest.setInputState({ actionMask: REMOTE_ACTION.ACTION_1, moveX: 0, moveY: -0.2 });
  await flushMicrotasks();

  assert.deepEqual(received, [
    { seat: 1, mask: 0, moveX: 0, moveY: -0.9 },
    { seat: 1, mask: REMOTE_ACTION.ACTION_1, moveX: 0, moveY: -0.2 },
  ]);

  host.endRoom();
});

test('high-latency guest with RTT >= timeout keeps digital controls usable while skipping historical replay', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  const scheduled = [];
  let hostSocket = null;
  let guestSocket = null;

  class HighLatencyHostSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      hostSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: clockMs + 300, raw, target: 'guest' });
        return;
      }
      super.send(raw);
    }
  }
  class HighLatencyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: clockMs + 300, raw, target: 'host' });
        return;
      }
      super.send(raw);
    }
  }

  const deliverDue = async () => {
    const due = scheduled.filter((item) => item.deliverAt <= clockMs);
    for (const item of due) {
      scheduled.splice(scheduled.indexOf(item), 1);
      if (item.target === 'guest') network.WebSocketCtor.prototype.send.call(hostSocket, item.raw);
      else network.WebSocketCtor.prototype.send.call(guestSocket, item.raw);
      await flushMicrotasks();
    }
  };

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: HighLatencyHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: HighLatencyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Complete a 600ms RTT probe (fails < 500ms calibration budget).
  clockMs += 300;
  await deliverDue();
  clockMs += 300;
  await deliverDue();

  received.length = 0;
  clockMs += 800;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.MOVE_LEFT,
      aimReleases: [{ seq: 1, aimX: 0, aimY: 1, mask: 0, ageMs: 0 }],
      sentAtMs: clockMs - 300,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.MOVE_LEFT, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
});

test('dropped initial clock probe preserves the guest first short digital tap after idle join', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let droppedFirstProbe = false;
  let retryProbesSent = 0;
  let guestSocket = null;

  class ProbeDropHostSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.probeId) {
        if (!droppedFirstProbe) {
          droppedFirstProbe = true;
          return;
        }
        retryProbesSent += 1;
      }
      super.send(raw);
    }
  }
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: ProbeDropHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY) {
      received.push({ seat, mask, moveX, moveY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  assert.equal(droppedFirstProbe, true);
  clockMs += 2_000;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.MOVE_DOWN,
      sentAtMs: clockMs - 20,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [{ seat: 1, mask: REMOTE_ACTION.MOVE_DOWN, moveX: 0, moveY: 0 }]);
  assert.equal(retryProbesSent, 1);

  host.endRoom();
});

test('probe just below RTT limit followed by modestly slower delivery keeps live controls working', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let oneWayMs = 240;
  const scheduled = [];
  let hostSocket = null;
  let guestSocket = null;

  class LatencyHostSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      hostSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: clockMs + oneWayMs, raw, target: 'guest' });
        return;
      }
      super.send(raw);
    }
  }
  class LatencyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: clockMs + oneWayMs, raw, target: 'host' });
        return;
      }
      super.send(raw);
    }
  }
  const deliverDue = async () => {
    const due = scheduled.filter((item) => item.deliverAt <= clockMs);
    for (const item of due) {
      scheduled.splice(scheduled.indexOf(item), 1);
      if (item.target === 'guest') network.WebSocketCtor.prototype.send.call(hostSocket, item.raw);
      else network.WebSocketCtor.prototype.send.call(guestSocket, item.raw);
      await flushMicrotasks();
    }
  };

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: LatencyHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY) {
      received.push({ seat, mask, moveX, moveY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: LatencyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Complete 480ms RTT probe (240ms each way), then increase latency to 270ms one-way (540ms RTT).
  clockMs += 240;
  await deliverDue();
  clockMs += 240;
  await deliverDue();
  oneWayMs = 270;

  received.length = 0;
  const pressSentAt = clockMs;
  clockMs += 270;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.MOVE_RIGHT | REMOTE_ACTION.ACTION_1,
      sentAtMs: pressSentAt,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.MOVE_RIGHT | REMOTE_ACTION.ACTION_1, moveX: 0, moveY: 0 },
  ]);

  // Follow-up 540ms RTT probe reply arrives and clears stale calibration without dropping live releases.
  clockMs += 270;
  await deliverDue();
  clockMs += 270;
  await deliverDue();
  received.length = 0;
  const releaseSentAt = clockMs;
  clockMs += 270;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      sentAtMs: releaseSentAt,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [{ seat: 1, mask: 0, moveX: 0, moveY: 0 }]);

  host.endRoom();
});

test('uncalibrated stalled hold cannot resurrect while digital controls and new holdSeq still forward', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let guestSocket = null;
  class ProbeDropHostSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.probeId) {
        return;
      }
      super.send(raw);
    }
  }
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: ProbeDropHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Engage holdSeq=1 while uncalibrated, then stall 650ms and deliver a stale held snapshot.
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.AIM_HOLD,
      aimX: 1,
      aimY: 0,
      aimHoldSeq: 1,
      sentAtMs: clockMs,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  received.length = 0;

  const staleSentAt = clockMs;
  clockMs += 650;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.AIM_HOLD | REMOTE_ACTION.MOVE_LEFT,
      aimX: 1,
      aimY: 0,
      aimHoldSeq: 1,
      sentAtMs: staleSentAt,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.MOVE_LEFT, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  // A genuinely new gesture (aimHoldSeq=2) forwards normally.
  received.length = 0;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.AIM_HOLD,
      aimX: 0,
      aimY: 1,
      aimHoldSeq: 2,
      sentAtMs: clockMs,
      sequence: 3,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
  ]);

  host.endRoom();
});

test('suppressed uncalibrated flick release replays on its echo once calibration succeeds', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let dropProbes = true;
  let guestSocket = null;
  class GatedProbeHostSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (dropProbes && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.probeId) {
        return;
      }
      super.send(raw);
    }
  }
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: GatedProbeHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Initial release arrives while uncalibrated: live neutral forwards, release waits.
  received.length = 0;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimReleases: [{ seq: 1, aimX: 0, aimY: 1, mask: 0, ageMs: 0 }],
      sentAtMs: clockMs,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [{ seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 }]);

  // Calibration completes before the 40ms echo; echo replays aimRelease seq=1.
  dropProbes = false;
  clockMs += 1_100;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      sentAtMs: clockMs,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  await flushMicrotasks();

  received.length = 0;
  clockMs += 40;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimReleases: [{ seq: 1, aimX: 0, aimY: 1, mask: 0, ageMs: 40 }],
      sentAtMs: clockMs,
      sequence: 3,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
});

test('uncalibrated aimHoldSeq switch emits release boundary with or without surviving release entry', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let guestSocket = null;
  class ProbeDropHostSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.probeId) {
        return;
      }
      super.send(raw);
    }
  }
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: ProbeDropHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Hold seq=1 upward while uncalibrated, drop its release packet, and switch to seq=2 rightward with release entry.
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.AIM_HOLD,
      aimX: 0,
      aimY: 1,
      aimHoldSeq: 1,
      sentAtMs: clockMs,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  received.length = 0;
  clockMs += 50;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.AIM_HOLD,
      aimX: 1,
      aimY: 0,
      aimHoldSeq: 2,
      aimReleases: [{ seq: 1, holdSeq: 1, aimX: 0, aimY: 1, mask: 0, ageMs: 20 }],
      sentAtMs: clockMs,
      sequence: 3,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 1, aimY: 0 },
  ]);

  // Switch from seq=2 to seq=3 without any historical release entry: host still injects a neutral boundary.
  received.length = 0;
  clockMs += 50;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.AIM_HOLD,
      aimX: -1,
      aimY: 0,
      aimHoldSeq: 3,
      sentAtMs: clockMs,
      sequence: 5,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: -1, aimY: 0 },
  ]);

  host.endRoom();
});

test('slow recalibration probe reply keeps prior calibration window so stale congestion stays rejected', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let delayHeartbeats = false;
  const scheduled = [];
  let hostSocket = null;
  let guestSocket = null;
  class TransitionHostSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      hostSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (delayHeartbeats && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: clockMs + 700, raw, target: 'guest' });
        return;
      }
      super.send(raw);
    }
  }
  class TransitionGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: TransitionHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: TransitionGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Transition into 700ms one-way congestion after healthy calibration.
  delayHeartbeats = true;
  const originalGuestSend = guestSocket.send.bind(guestSocket);
  guestSocket.send = (raw) => {
    const parsed = JSON.parse(raw);
    if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
      scheduled.push({ deliverAt: clockMs + 700, raw, target: 'host' });
      return;
    }
    originalGuestSend(raw);
  };
  const deliverDue = async () => {
    const due = scheduled.filter((item) => item.deliverAt <= clockMs);
    for (const item of due) {
      scheduled.splice(scheduled.indexOf(item), 1);
      if (item.target === 'guest') network.WebSocketCtor.prototype.send.call(hostSocket, item.raw);
      else originalGuestSend(item.raw);
      await flushMicrotasks();
    }
  };

  received.length = 0;
  const stale1Sent = clockMs;
  clockMs += 700;
  originalGuestSend(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.MOVE_RIGHT,
      sentAtMs: stale1Sent,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, []);

  // Deliver the matching 1400ms RTT probe reply; stale packets afterward must stay rejected.
  clockMs += 700;
  await deliverDue();
  clockMs += 700;
  await deliverDue();
  received.length = 0;
  const stale2Sent = clockMs;
  clockMs += 700;
  originalGuestSend(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD,
      aimX: 1,
      aimY: 0,
      aimHoldSeq: 2,
      sentAtMs: stale2Sent,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [], 'slow recalibration reply must keep prior calibration intact');

  host.endRoom();
});

test('forward guest clock jump requires RTT recalibration before accepting historical releases', async () => {
  const network = createSimulatedNetwork();
  let hostClockMs = 10_000;
  let guestSkewMs = 0;
  let guestSocket = null;
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => hostClockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => hostClockMs + guestSkewMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Guest clock steps forward +2000ms while a flick is delayed 700ms (ageMs: 0).
  guestSkewMs += 2_000;
  const sentAtMs = hostClockMs + guestSkewMs;
  hostClockMs += 700;
  received.length = 0;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimReleases: [{ seq: 1, aimX: 0, aimY: 1, mask: 0, ageMs: 0 }],
      sentAtMs,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  await flushMicrotasks();
  await flushMicrotasks();
  assert.deepEqual(received, [{ seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 }]);

  // After the recalibration probe completes cleanly, a fresh flick release replays.
  received.length = 0;
  const freshSentAt = hostClockMs + guestSkewMs;
  hostClockMs += 20;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimReleases: [{ seq: 2, aimX: 1, aimY: 0, mask: 0, ageMs: 0 }],
      sentAtMs: freshSentAt,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 1, aimY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
});

test('dropped Grip-release packet between two hold groups still emits a combined-hold release boundary', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let guestSocket = null;
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Group 1 holds Grip + stick (+Y), lifts stick while keeping Grip (packet seq=2), drops Grip release (seq=3),
  // then starts group 2 with a new stick hold (+X) carrying the old stick release with ACTION_1.
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD,
      aimX: 0,
      aimY: 1,
      aimHoldSeq: 1,
      holdGroupSeq: 1,
      sentAtMs: clockMs,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  clockMs += 20;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_1,
      holdGroupSeq: 1,
      aimReleases: [{ seq: 1, holdSeq: 1, aimX: 0, aimY: 1, mask: REMOTE_ACTION.ACTION_1, ageMs: 0 }],
      sentAtMs: clockMs,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  received.length = 0;
  clockMs += 20;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.AIM_HOLD,
      aimX: 1,
      aimY: 0,
      aimHoldSeq: 2,
      holdGroupSeq: 2,
      aimReleases: [{ seq: 1, holdSeq: 1, aimX: 0, aimY: 1, mask: REMOTE_ACTION.ACTION_1, ageMs: 20 }],
      sentAtMs: clockMs,
      sequence: 4,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 1, aimY: 0 },
  ]);

  // Also works when both intermediate packets (seq=2 stick lift and seq=3 Grip release) are dropped.
  received.length = 0;
  clockMs += 20;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.AIM_HOLD,
      aimX: -1,
      aimY: 0,
      aimHoldSeq: 3,
      holdGroupSeq: 3,
      aimReleases: [{ seq: 2, holdSeq: 2, aimX: 1, aimY: 0, mask: REMOTE_ACTION.ACTION_1, ageMs: 10 }],
      sentAtMs: clockMs,
      sequence: 7,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD | REMOTE_ACTION.ACTION_1, moveX: 0, moveY: 0, aimX: 1, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.ACTION_1, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: -1, aimY: 0 },
  ]);

  host.endRoom();
});

test('complete digital Grip tap during backward clock-step recalibration replays once probe succeeds', async () => {
  const network = createSimulatedNetwork();
  let hostClockMs = 10_000;
  let guestSkewMs = 0;
  let delayHeartbeats = false;
  const scheduled = [];
  let hostSocket = null;
  let guestSocket = null;
  class TapHostSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      hostSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (delayHeartbeats && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: hostClockMs + 20, raw, target: 'guest' });
        return;
      }
      super.send(raw);
    }
  }
  class TapGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: TapHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => hostClockMs,
    onRemoteInput(seat, mask, moveX, moveY) {
      received.push({ seat, mask, moveX, moveY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: TapGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => hostClockMs + guestSkewMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  delayHeartbeats = true;
  const originalGuestSend = guestSocket.send.bind(guestSocket);
  guestSocket.send = (raw) => {
    const parsed = JSON.parse(raw);
    if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
      scheduled.push({ deliverAt: hostClockMs + 20, raw, target: 'host' });
      return;
    }
    originalGuestSend(raw);
  };
  const deliverDue = async () => {
    const due = scheduled.filter((item) => item.deliverAt <= hostClockMs);
    for (const item of due) {
      scheduled.splice(scheduled.indexOf(item), 1);
      if (item.target === 'guest') network.WebSocketCtor.prototype.send.call(hostSocket, item.raw);
      else originalGuestSend(item.raw);
      await flushMicrotasks();
    }
  };

  // Guest clock falls behind by 2_000ms, then taps and releases Grip before the 40ms probe completes.
  guestSkewMs -= 2_000;
  received.length = 0;
  hostClockMs += 10;
  originalGuestSend(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_1,
      holdGroupSeq: 1,
      sentAtMs: hostClockMs + guestSkewMs - 10,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  hostClockMs += 10;
  originalGuestSend(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      sentAtMs: hostClockMs + guestSkewMs - 10,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, []);

  // Deliver probe to guest and reply back to host (40ms RTT < 500ms).
  hostClockMs += 20;
  await deliverDue();
  hostClockMs += 20;
  await deliverDue();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.ACTION_1, moveX: 0, moveY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0 },
  ]);

  host.endRoom();
});

test('calibration completing during a newer Grip hold never replays deferred release that clears Grip', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let dropProbes = true;
  let guestSocket = null;
  class GatedProbeHostSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (dropProbes && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.probeId) {
        return;
      }
      super.send(raw);
    }
  }
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: GatedProbeHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Dropped engagement release arrives while uncalibrated, followed by a fresh Grip hold.
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimReleases: [{ seq: 1, aimX: 0, aimY: 1, mask: 0, ageMs: 0 }],
      sentAtMs: clockMs,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  clockMs += 20;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_1,
      holdGroupSeq: 1,
      aimReleases: [{ seq: 1, aimX: 0, aimY: 1, mask: 0, ageMs: 20 }],
      sentAtMs: clockMs,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();

  // Now calibration completes and a Grip heartbeat arrives carrying the old release history.
  dropProbes = false;
  received.length = 0;
  clockMs += 1_100;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_1,
      holdGroupSeq: 1,
      aimReleases: [{ seq: 1, aimX: 0, aimY: 1, mask: 0, ageMs: 40 }],
      sentAtMs: clockMs,
      sequence: 3,
    }),
  }));
  await flushMicrotasks();
  await flushMicrotasks();
  clockMs += 20;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_1,
      holdGroupSeq: 1,
      aimReleases: [{ seq: 1, aimX: 0, aimY: 1, mask: 0, ageMs: 60 }],
      sentAtMs: clockMs,
      sequence: 4,
    }),
  }));
  await flushMicrotasks();
  let sawGrip = false;
  let clearedGripAfterHold = false;
  for (const entry of received) {
    if ((entry.mask & REMOTE_ACTION.ACTION_1) !== 0) {
      sawGrip = true;
    } else if (sawGrip) {
      clearedGripAfterHold = true;
    }
  }
  assert.equal(sawGrip, true, 'expected the newer Grip hold to be delivered');
  assert.equal(
    clearedGripAfterHold,
    false,
    'deferred release must never temporarily clear an already-held Grip'
  );

  host.endRoom();
});

test('lost engagement and Grip-release packets still preserve a Grip-to-stick upward throw', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 1_000;
  let guestSocket = null;
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Hold Grip (delivered to host).
  guest.setInputState({ actionMask: REMOTE_ACTION.ACTION_1, aimX: 0, aimY: 0 });
  await flushMicrotasks();
  assert.equal(received.at(-1).mask, REMOTE_ACTION.ACTION_1);

  // Drop engagement and Grip release; deliver only final neutral packet with release history.
  received.length = 0;
  const originalSend = guestSocket.send.bind(guestSocket);
  const dropped = [];
  guestSocket.send = (raw) => {
    const parsed = JSON.parse(raw);
    if (parsed.t === 'relay' && parsed.payload?.t === 'input') {
      dropped.push(raw);
      return;
    }
    originalSend(raw);
  };
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  clockMs += 20;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  assert.ok(dropped.length >= 3);
  originalSend(dropped.at(-1));
  await flushMicrotasks();

  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ], 'atSeq lets the upward release recover over the older delivered Grip');

  host.endRoom();
});

test('separated Grip release and upward flick under identical packet loss emit a neutral boundary first', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 1_000;
  let guestSocket = null;
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Hold Grip (delivered to host).
  guest.setInputState({ actionMask: REMOTE_ACTION.ACTION_1, aimX: 0, aimY: 0 });
  await flushMicrotasks();
  assert.equal(received.at(-1).mask, REMOTE_ACTION.ACTION_1);

  // Drop Grip release and new stick engagement; deliver only final neutral packet.
  received.length = 0;
  const originalSend = guestSocket.send.bind(guestSocket);
  const dropped = [];
  guestSocket.send = (raw) => {
    const parsed = JSON.parse(raw);
    if (parsed.t === 'relay' && parsed.payload?.t === 'input') {
      dropped.push(raw);
      return;
    }
    originalSend(raw);
  };
  clockMs += 20;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  clockMs += 20;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  assert.ok(dropped.length >= 3);
  originalSend(dropped.at(-1));
  await flushMicrotasks();

  assert.deepEqual(received, [
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ], 'groupSeq breaks the earlier Grip hold at neutral before replaying the upward flick');

  host.endRoom();
});

test('fractional millisecond floor quantization never triggers false clock recalibration', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 1_000.85;
  let guestSocket = null;
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  clockMs = 1_000.92;
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  clockMs = 1_000.95;
  await flushMicrotasks();

  received.length = 0;
  const originalSend = guestSocket.send.bind(guestSocket);
  const dropped = [];
  guestSocket.send = (raw) => {
    const parsed = JSON.parse(raw);
    if (parsed.t === 'relay' && parsed.payload?.t === 'input') {
      dropped.push(raw);
      return;
    }
    originalSend(raw);
  };
  clockMs = 1_020.02;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  clockMs = 1_020.04;
  originalSend(dropped.at(-1));
  await flushMicrotasks();

  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ], 'sub-millisecond timestamp flooring must keep Cristian bounds valid');

  host.endRoom();
});

test('delayed calibration echo never presses an already-released Grip a second time', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 1_000;
  let dropProbes = true;
  let guestSocket = null;
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (dropProbes && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.replyTo) {
        return;
      }
      super.send(raw);
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // While uncalibrated: release with ACTION_1 held arrives, then neutral arrives after Grip lift.
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_1,
      holdGroupSeq: 1,
      aimReleases: [{ seq: 1, holdSeq: 1, atSeq: 2, aimX: 0, aimY: 1, mask: REMOTE_ACTION.ACTION_1, ageMs: 0 }],
      sentAtMs: clockMs,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  clockMs += 20;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimReleases: [{ seq: 1, holdSeq: 1, atSeq: 2, aimX: 0, aimY: 1, mask: REMOTE_ACTION.ACTION_1, ageMs: 20 }],
      sentAtMs: clockMs,
      sequence: 3,
    }),
  }));
  await flushMicrotasks();

  // Calibration completes before a release echo arrives; Grip must not re-press.
  dropProbes = false;
  received.length = 0;
  clockMs += 1_100;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimReleases: [{ seq: 1, holdSeq: 1, atSeq: 2, aimX: 0, aimY: 1, mask: REMOTE_ACTION.ACTION_1, ageMs: 40 }],
      sentAtMs: clockMs,
      sequence: 4,
    }),
  }));
  await flushMicrotasks();
  await flushMicrotasks();
  clockMs += 20;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimReleases: [{ seq: 1, holdSeq: 1, atSeq: 2, aimX: 0, aimY: 1, mask: REMOTE_ACTION.ACTION_1, ageMs: 60 }],
      sentAtMs: clockMs,
      sequence: 5,
    }),
  }));
  await flushMicrotasks();

  assert.equal(
    received.some((entry) => (entry.mask & REMOTE_ACTION.ACTION_1) !== 0),
    false,
    'calibrated echo must never press an already-released Grip a second time'
  );

  host.endRoom();
});

test('recalibration never replays a packet older than timeout under nonzero probe RTT', async () => {
  const network = createSimulatedNetwork();
  let hostClockMs = 10_000;
  let delayHeartbeats = false;
  const scheduled = [];
  let hostSocket = null;
  let guestSocket = null;
  class DelayedHostSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      hostSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (delayHeartbeats && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: hostClockMs + 150, raw, target: 'guest' });
        return;
      }
      super.send(raw);
    }
  }
  class DelayedGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: DelayedHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => hostClockMs,
    onRemoteInput(seat, mask, moveX, moveY) {
      received.push({ seat, mask, moveX, moveY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: DelayedGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => hostClockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Calibrated link with unchanged clock offset: delay a packet 600ms and give the probe 300ms RTT.
  delayHeartbeats = true;
  const originalGuestSend = guestSocket.send.bind(guestSocket);
  guestSocket.send = (raw) => {
    const parsed = JSON.parse(raw);
    if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
      scheduled.push({ deliverAt: hostClockMs + 150, raw, target: 'host' });
      return;
    }
    originalGuestSend(raw);
  };
  const deliverDue = async () => {
    const due = scheduled.filter((item) => item.deliverAt <= hostClockMs);
    for (const item of due) {
      scheduled.splice(scheduled.indexOf(item), 1);
      if (item.target === 'guest') network.WebSocketCtor.prototype.send.call(hostSocket, item.raw);
      else originalGuestSend(item.raw);
      await flushMicrotasks();
    }
  };

  received.length = 0;
  const staleSentAtMs = hostClockMs;
  hostClockMs += 600;
  originalGuestSend(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_1,
      holdGroupSeq: 1,
      sentAtMs: staleSentAtMs,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, []);

  hostClockMs += 150;
  await deliverDue();
  hostClockMs += 150;
  await deliverDue();
  assert.deepEqual(
    received,
    [],
    'a 600ms-late packet re-evaluated after a 300ms probe must not replay past the 500ms timeout'
  );

  host.endRoom();
});

test('dropped recalibration probe retries automatically and replays a short tap while guest is idle', async () => {
  const network = createSimulatedNetwork();
  let hostClockMs = 10_000;
  let guestSkewMs = 0;
  let dropNextProbes = 0;
  let delayHeartbeats = false;
  let nextTimerId = 1;
  const timers = new Map();
  const scheduled = [];
  let hostSocket = null;
  let guestSocket = null;

  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    timers.set(id, { fireAt: hostClockMs + delayMs, callback });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };
  const advanceTimers = async () => {
    let fired = true;
    while (fired) {
      fired = false;
      for (const [id, entry] of [...timers.entries()]) {
        if (entry.fireAt <= hostClockMs) {
          timers.delete(id);
          entry.callback();
          fired = true;
          await flushMicrotasks();
        }
      }
    }
  };

  class RetryHostSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      hostSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.probeId) {
        if (dropNextProbes > 0) {
          dropNextProbes -= 1;
          return;
        }
        if (delayHeartbeats) {
          scheduled.push({ deliverAt: hostClockMs + 20, raw, target: 'guest' });
          return;
        }
      }
      super.send(raw);
    }
  }
  class RetryGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: RetryHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    setTimer,
    clearTimer,
    now: () => hostClockMs,
    onRemoteInput(seat, mask, moveX, moveY) {
      received.push({ seat, mask, moveX, moveY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: RetryGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => hostClockMs + guestSkewMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  const originalGuestSend = guestSocket.send.bind(guestSocket);
  guestSocket.send = (raw) => {
    const parsed = JSON.parse(raw);
    if (delayHeartbeats && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
      scheduled.push({ deliverAt: hostClockMs + 20, raw, target: 'host' });
      return;
    }
    originalGuestSend(raw);
  };
  const deliverDue = async () => {
    const due = scheduled.filter((item) => item.deliverAt <= hostClockMs);
    for (const item of due) {
      scheduled.splice(scheduled.indexOf(item), 1);
      if (item.target === 'guest') network.WebSocketCtor.prototype.send.call(hostSocket, item.raw);
      else originalGuestSend(item.raw);
      await flushMicrotasks();
    }
  };

  // Guest clock steps backward 2s, first recalibration probe is dropped, tap + echoes arrive, then guest goes silent.
  guestSkewMs -= 2_000;
  dropNextProbes = 1;
  delayHeartbeats = true;
  received.length = 0;

  hostClockMs += 10;
  originalGuestSend(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_1,
      holdGroupSeq: 1,
      sentAtMs: hostClockMs + guestSkewMs,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  hostClockMs += 20;
  originalGuestSend(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      sentAtMs: hostClockMs + guestSkewMs,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  hostClockMs += 40;
  originalGuestSend(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      sentAtMs: hostClockMs + guestSkewMs,
      sequence: 3,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, []);

  // Guest sends nothing else; retry timer fires at +100ms from first buffered packet and replays the tap.
  hostClockMs += 60;
  await advanceTimers();
  hostClockMs += 20;
  await deliverDue();
  hostClockMs += 20;
  await deliverDue();

  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.ACTION_1, moveX: 0, moveY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0 },
  ]);
  assert.equal(timers.size, 0, 'recalibration retry timer must clear after successful probe');

  host.endRoom();
});

test('backward clock step during active carry preserves fresh upward release after recalibration', async () => {
  const network = createSimulatedNetwork();
  let hostClockMs = 10_000;
  let guestSkewMs = 0;
  let delayHeartbeats = false;
  const scheduled = [];
  let hostSocket = null;
  let guestSocket = null;

  class CarryHostSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      hostSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (delayHeartbeats && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: hostClockMs + 20, raw, target: 'guest' });
        return;
      }
      super.send(raw);
    }
  }
  class CarryGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: CarryHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => hostClockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: CarryGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => hostClockMs + guestSkewMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  const originalGuestSend = guestSocket.send.bind(guestSocket);
  guestSocket.send = (raw) => {
    const parsed = JSON.parse(raw);
    if (delayHeartbeats && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
      scheduled.push({ deliverAt: hostClockMs + 20, raw, target: 'host' });
      return;
    }
    originalGuestSend(raw);
  };
  const deliverDue = async () => {
    const due = scheduled.filter((item) => item.deliverAt <= hostClockMs);
    for (const item of due) {
      scheduled.splice(scheduled.indexOf(item), 1);
      if (item.target === 'guest') network.WebSocketCtor.prototype.send.call(hostSocket, item.raw);
      else originalGuestSend(item.raw);
      await flushMicrotasks();
    }
  };

  // Start carrying while aiming right (+X) on calibrated link.
  originalGuestSend(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.AIM_HOLD,
      aimX: 1,
      aimY: 0,
      aimHoldSeq: 1,
      holdGroupSeq: 1,
      sentAtMs: hostClockMs,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();

  // Guest clock steps backward 2s; within 50ms guest flicks upward and releases (engagement packet lost).
  guestSkewMs -= 2_000;
  delayHeartbeats = true;
  received.length = 0;
  hostClockMs += 50;
  originalGuestSend(JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimReleases: [{ seq: 1, holdSeq: 1, groupSeq: 1, aimX: 0, aimY: 1, mask: 0, ageMs: 0 }],
      sentAtMs: hostClockMs + guestSkewMs,
      sequence: 3,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, []);

  // Recalibration probe succeeds with 40ms RTT; upward release endpoint must replay intact.
  hostClockMs += 20;
  await deliverDue();
  hostClockMs += 20;
  await deliverDue();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
});

test('dropped initial calibration probe retries and replays the first flick using real guest echoes', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let dropNextProbes = 1;
  let dropNextAimHoldInput = true;
  let nextTimerId = 1;
  const timers = new Map();
  let guestSocket = null;

  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    timers.set(id, { fireAt: clockMs + delayMs, callback });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };
  const advanceTo = async (targetMs) => {
    while (true) {
      let nextEntry = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.fireAt <= targetMs && (!nextEntry || entry.fireAt < nextEntry.fireAt)) {
          nextEntry = { id, ...entry };
        }
      }
      if (!nextEntry) break;
      timers.delete(nextEntry.id);
      clockMs = nextEntry.fireAt;
      nextEntry.callback();
      await flushMicrotasks();
      await flushMicrotasks();
    }
    clockMs = targetMs;
    await flushMicrotasks();
  };

  class InitialDropHostSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.probeId) {
        if (dropNextProbes > 0) {
          dropNextProbes -= 1;
          return;
        }
      }
      super.send(raw);
    }
  }
  class RealGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (
        dropNextAimHoldInput
        && parsed.t === 'relay'
        && parsed.payload?.t === 'input'
        && (parsed.payload.mask & REMOTE_ACTION.AIM_HOLD) !== 0
      ) {
        dropNextAimHoldInput = false;
        return;
      }
      super.send(raw);
    }
  }

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: InitialDropHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    setTimer,
    clearTimer,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: RealGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer,
    clearTimer,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();
  assert.ok(guestSocket);

  // Within 100ms of joining (initial probe dropped), perform an upward flick whose engagement packet is lost.
  received.length = 0;
  clockMs += 100;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  clockMs += 10;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  await flushMicrotasks();

  // Drive real guest release echoes (40ms, 100ms) and host retry probe while guest stays idle.
  await advanceTo(clockMs + 300);

  assert.deepEqual(received, [
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
});

test('uncalibrated live hold group delivers its release endpoint atomically without calibration replay', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 1000;
  let dropNextProbes = 1;
  let dropIntermediate = false;
  let nextTimerId = 1;
  const timers = new Map();
  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    timers.set(id, { callback, fireAt: clockMs + delayMs });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };
  const advanceTo = async (targetMs) => {
    while (true) {
      let nextEntry = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.fireAt <= targetMs && (!nextEntry || entry.fireAt < nextEntry.fireAt)) {
          nextEntry = { id, ...entry };
        }
      }
      if (!nextEntry) break;
      timers.delete(nextEntry.id);
      clockMs = nextEntry.fireAt;
      nextEntry.callback();
      await flushMicrotasks();
      await flushMicrotasks();
    }
    clockMs = targetMs;
    await flushMicrotasks();
  };

  class InitialDropHostSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.probeId) {
        if (dropNextProbes > 0) {
          dropNextProbes -= 1;
          return;
        }
      }
      super.send(raw);
    }
  }
  class DropIntermediateGuestSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (
        dropIntermediate
        && parsed.t === 'relay'
        && parsed.payload?.t === 'input'
        && (parsed.payload.mask & REMOTE_ACTION.AIM_HOLD) !== 0
      ) {
        return;
      }
      super.send(raw);
    }
  }

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: InitialDropHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    setTimer,
    clearTimer,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: DropIntermediateGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer,
    clearTimer,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Start holding Grip while aiming right before clock calibration succeeds.
  received.length = 0;
  clockMs += 50;
  guest.setInputState({ actionMask: REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_RIGHT, aimX: 0, aimY: 0 });
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_RIGHT, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  // Hand off to upward stick, release Grip, and lift stick with both intermediate AIM_HOLD packets dropped.
  dropIntermediate = true;
  clockMs += 10;
  guest.setInputState({ actionMask: REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  clockMs += 10;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  clockMs += 10;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  await flushMicrotasks();

  // Final neutral packet must deliver the live group's upward release endpoint immediately.
  assert.deepEqual(received.slice(1), [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  // Advancing timers through calibration retry must not replay a second upward gesture.
  received.length = 0;
  await advanceTo(clockMs + 300);
  assert.equal(
    received.some((entry) => (entry.mask & REMOTE_ACTION.AIM_HOLD) !== 0),
    false,
    'calibration recovery must not replay an already-delivered hold-group release',
  );

  host.endRoom();
});

test('uncalibrated lost flick followed immediately by held second gesture replays flick and restores hold', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 1000;
  let dropNextProbes = 1;
  let dropFirstFlick = true;
  let nextTimerId = 1;
  const timers = new Map();
  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    timers.set(id, { callback, fireAt: clockMs + delayMs });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };
  const advanceTo = async (targetMs) => {
    while (true) {
      let nextEntry = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.fireAt <= targetMs && (!nextEntry || entry.fireAt < nextEntry.fireAt)) {
          nextEntry = { id, ...entry };
        }
      }
      if (!nextEntry) break;
      timers.delete(nextEntry.id);
      clockMs = nextEntry.fireAt;
      nextEntry.callback();
      await flushMicrotasks();
      await flushMicrotasks();
    }
    clockMs = targetMs;
    await flushMicrotasks();
  };

  class InitialDropHostSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.probeId) {
        if (dropNextProbes > 0) {
          dropNextProbes -= 1;
          return;
        }
      }
      super.send(raw);
    }
  }
  class DropFirstFlickGuestSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (dropFirstFlick && parsed.t === 'relay' && parsed.payload?.t === 'input') {
        return;
      }
      super.send(raw);
    }
  }

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: InitialDropHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    setTimer,
    clearTimer,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: DropFirstFlickGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer,
    clearTimer,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Drop both packets of the upward flick while uncalibrated.
  received.length = 0;
  clockMs += 50;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  clockMs += 10;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  await flushMicrotasks();

  // Immediately start holding rightward; packet carries the lost upward flick release history.
  dropFirstFlick = false;
  clockMs += 10;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 1, aimY: 0 });
  await flushMicrotasks();
  assert.deepEqual(received, []);

  // Retry probe calibrates: replay upward flick once before delivering the buffered rightward hold and its surviving echoes.
  received.length = 0;
  await advanceTo(clockMs + 150);
  assert.deepEqual(received.slice(0, 3), [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 1, aimY: 0 },
  ]);
  for (const echo of received.slice(3)) {
    assert.deepEqual(echo, { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 1, aimY: 0 });
  }

  // Lifting the rightward stick emits its endpoint, release, and guest echoes with no duplicate upward flick.
  received.length = 0;
  clockMs += 20;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  await advanceTo(clockMs + 150);
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 1, aimY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
});

test('uncalibrated flick followed by Grip press before probe completion delivers flick throw before Grip hold', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 1000;
  let dropNextProbes = 1;
  let dropFirstFlick = true;
  let nextTimerId = 1;
  const timers = new Map();
  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    timers.set(id, { callback, fireAt: clockMs + delayMs });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };
  const advanceTo = async (targetMs) => {
    while (true) {
      let nextEntry = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.fireAt <= targetMs && (!nextEntry || entry.fireAt < nextEntry.fireAt)) {
          nextEntry = { id, ...entry };
        }
      }
      if (!nextEntry) break;
      timers.delete(nextEntry.id);
      clockMs = nextEntry.fireAt;
      nextEntry.callback();
      await flushMicrotasks();
      await flushMicrotasks();
    }
    clockMs = targetMs;
    await flushMicrotasks();
  };

  class InitialDropHostSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.probeId) {
        if (dropNextProbes > 0) {
          dropNextProbes -= 1;
          return;
        }
      }
      super.send(raw);
    }
  }
  class DropFirstFlickGuestSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (dropFirstFlick && parsed.t === 'relay' && parsed.payload?.t === 'input') {
        return;
      }
      super.send(raw);
    }
  }

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: InitialDropHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    setTimer,
    clearTimer,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: DropFirstFlickGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer,
    clearTimer,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Drop both packets of the upward flick while uncalibrated.
  received.length = 0;
  clockMs += 50;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  clockMs += 10;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  await flushMicrotasks();

  // Press Grip before clock calibration succeeds; Grip must wait behind the flick release.
  dropFirstFlick = false;
  clockMs += 10;
  guest.setInputState({ actionMask: REMOTE_ACTION.ACTION_1, aimX: 0, aimY: 0 });
  await flushMicrotasks();
  assert.deepEqual(received, []);

  // Once the retry probe completes, the flick throw precedes the Grip hold and its surviving echoes.
  received.length = 0;
  await advanceTo(clockMs + 150);
  assert.deepEqual(received.slice(0, 3), [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.ACTION_1, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);
  for (const echo of received.slice(3)) {
    assert.deepEqual(echo, { seat: 1, mask: REMOTE_ACTION.ACTION_1, moveX: 0, moveY: 0, aimX: 0, aimY: 0 });
  }

  host.endRoom();
});

test('releasing an earlier delivered non-aim action then flicking while uncalibrated replays flick on calibration', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let dropProbes = true;
  let guestSocket = null;
  let nextTimerId = 1;
  const timers = new Map();
  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    timers.set(id, { callback, fireAt: clockMs + delayMs });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };
  const advanceTo = async (targetMs) => {
    while (true) {
      let nextEntry = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.fireAt <= targetMs && (!nextEntry || entry.fireAt < nextEntry.fireAt)) {
          nextEntry = { id, ...entry };
        }
      }
      if (!nextEntry) break;
      timers.delete(nextEntry.id);
      clockMs = nextEntry.fireAt;
      nextEntry.callback();
      await flushMicrotasks();
      await flushMicrotasks();
    }
    clockMs = targetMs;
    await flushMicrotasks();
  };

  class GatedProbeHostSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (dropProbes && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.probeId) {
        return;
      }
      super.send(raw);
    }
  }
  class SpyGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
  }

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: GatedProbeHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    setTimer,
    clearTimer,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SpyGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer,
    clearTimer,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // seq=1 delivers ACTION_2 while uncalibrated.
  received.length = 0;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_2,
      sentAtMs: clockMs,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.ACTION_2, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  // ACTION_2 releases and the guest flicks upward (atSeq=2, mask=0); seq=3 buffers behind it.
  received.length = 0;
  clockMs += 20;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      aimReleases: [{ seq: 1, atSeq: 2, aimX: 0, aimY: 1, mask: 0, ageMs: 0 }],
      sentAtMs: clockMs,
      sequence: 3,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, []);

  // Once calibration completes, the flick replays cleanly before the buffered neutral packet.
  dropProbes = false;
  await advanceTo(clockMs + 150);
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
});

test('uncalibrated Grip hold plus upward flick released before Grip lift replays upward throw and Grip release on calibration', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let dropNextProbes = 1;
  let dropBeforeFinalNeutral = true;
  let nextTimerId = 1;
  const timers = new Map();
  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    timers.set(id, { callback, fireAt: clockMs + delayMs });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };
  const advanceTo = async (targetMs) => {
    while (true) {
      let nextEntry = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.fireAt <= targetMs && (!nextEntry || entry.fireAt < nextEntry.fireAt)) {
          nextEntry = { id, ...entry };
        }
      }
      if (!nextEntry) break;
      timers.delete(nextEntry.id);
      clockMs = nextEntry.fireAt;
      nextEntry.callback();
      await flushMicrotasks();
      await flushMicrotasks();
    }
    clockMs = targetMs;
    await flushMicrotasks();
  };

  class InitialDropHostSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.probeId) {
        if (dropNextProbes > 0) {
          dropNextProbes -= 1;
          return;
        }
      }
      super.send(raw);
    }
  }
  class DropUntilNeutralGuestSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (dropBeforeFinalNeutral && parsed.t === 'relay' && parsed.payload?.t === 'input') {
        return;
      }
      super.send(raw);
    }
  }

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: InitialDropHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    setTimer,
    clearTimer,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: DropUntilNeutralGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer,
    clearTimer,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  received.length = 0;
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.ACTION_1, aimX: 0, aimY: 0 });
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.ACTION_1, aimX: 0, aimY: 0 });
  await flushMicrotasks();

  // Only the final neutral packet reaches the host, carrying the ACTION_1 release history.
  dropBeforeFinalNeutral = false;
  clockMs += 20;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  await flushMicrotasks();
  assert.deepEqual(received, []);

  // Once the retry probe calibrates, the upward release with ACTION_1 replays before final neutral.
  await advanceTo(clockMs + 150);
  assert.deepEqual(received.slice(0, 3), [
    { seat: 1, mask: REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: REMOTE_ACTION.ACTION_1, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
});

test('analog coalescing preserves hysteretic menu cone transitions before subsequent diagonal sample', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 1_000;
  let nextTimerId = 1;
  const timers = new Map();
  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    timers.set(id, { callback, fireAt: clockMs + delayMs });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };
  const advanceTo = async (targetMs) => {
    while (true) {
      let nextEntry = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.fireAt <= targetMs && (!nextEntry || entry.fireAt < nextEntry.fireAt)) {
          nextEntry = { id, ...entry };
        }
      }
      if (!nextEntry) break;
      timers.delete(nextEntry.id);
      clockMs = nextEntry.fireAt;
      nextEntry.callback();
      await flushMicrotasks();
    }
    clockMs = targetMs;
    await flushMicrotasks();
  };

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    setTimer,
    clearTimer,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY) {
      received.push({ seat, mask, moveX, moveY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer,
    clearTimer,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  received.length = 0;
  guest.setInputState({ moveX: 0.68, moveY: 0.67 });
  await advanceTo(clockMs + 20);
  assert.deepEqual(received, [{ seat: 1, mask: 0, moveX: 0.68, moveY: 0.67 }]);

  // Within 16ms: (0.56, 0.82) crosses the 0.15 cone margin from Right to Up; (0.67, 0.68) stays Up.
  received.length = 0;
  clockMs += 5;
  guest.setInputState({ moveX: 0.56, moveY: 0.82 });
  clockMs += 5;
  guest.setInputState({ moveX: 0.67, moveY: 0.68 });
  await advanceTo(clockMs + 25);
  assert.deepEqual(received, [
    { seat: 1, mask: 0, moveX: 0.56, moveY: 0.82 },
    { seat: 1, mask: 0, moveX: 0.67, moveY: 0.68 },
  ]);

  host.endRoom();
});

test('transient slow probe reply clears congestion flag once link recovers so clock-step flick replays before Grip', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let guestSkewMs = 0;
  let delayNextProbeReplyMs = 0;
  let dropNextProbes = 0;
  let dropFirstFlick = false;
  const scheduled = [];
  let hostSocket = null;
  let guestSocket = null;
  let nextTimerId = 1;
  const timers = new Map();
  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    timers.set(id, { callback, fireAt: clockMs + delayMs });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };
  const advanceTo = async (targetMs) => {
    while (true) {
      let nextEntry = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.fireAt <= targetMs && (!nextEntry || entry.fireAt < nextEntry.fireAt)) {
          nextEntry = { id, ...entry };
        }
      }
      if (!nextEntry) break;
      timers.delete(nextEntry.id);
      clockMs = nextEntry.fireAt;
      nextEntry.callback();
      await flushMicrotasks();
      await flushMicrotasks();
    }
    clockMs = targetMs;
    await flushMicrotasks();
  };

  class SlowProbeHostSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      hostSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.probeId) {
        if (dropNextProbes > 0) {
          dropNextProbes -= 1;
          return;
        }
      }
      super.send(raw);
    }
  }
  class SlowProbeGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (parsed.t === 'relay' && parsed.payload?.t === 'heartbeat' && parsed.payload.replyTo) {
        if (delayNextProbeReplyMs > 0) {
          const delay = delayNextProbeReplyMs;
          delayNextProbeReplyMs = 0;
          scheduled.push({ deliverAt: clockMs + delay, raw });
          return;
        }
      }
      if (dropFirstFlick && parsed.t === 'relay' && parsed.payload?.t === 'input') {
        return;
      }
      super.send(raw);
    }
  }

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SlowProbeHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    setTimer,
    clearTimer,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SlowProbeGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer,
    clearTimer,
    now: () => clockMs + guestSkewMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Trigger a single 600ms slow probe reply after calibration.
  delayNextProbeReplyMs = 600;
  clockMs += 100;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      sentAtMs: clockMs + 50,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  clockMs += 600;
  while (scheduled.length > 0) {
    const item = scheduled.shift();
    network.WebSocketCtor.prototype.send.call(guestSocket, item.raw);
    await flushMicrotasks();
  }

  // Link recovers immediately: a healthy packet triggers a fresh probe that clears congestion.
  clockMs += 100;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      sentAtMs: clockMs,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();
  await flushMicrotasks();

  // Now jump guest clock forward, drop the initial probe and flick, then press Grip.
  guestSkewMs += 2_000;
  dropNextProbes = 1;
  dropFirstFlick = true;
  received.length = 0;
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  clockMs += 10;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  await flushMicrotasks();

  dropFirstFlick = false;
  clockMs += 10;
  guest.setInputState({ actionMask: REMOTE_ACTION.ACTION_1, aimX: 0, aimY: 0 });
  await flushMicrotasks();
  assert.deepEqual(received, []);

  await advanceTo(clockMs + 150);
  assert.deepEqual(received.slice(0, 3), [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.ACTION_1, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);
  for (const echo of received.slice(3)) {
    assert.deepEqual(echo, { seat: 1, mask: REMOTE_ACTION.ACTION_1, moveX: 0, moveY: 0, aimX: 0, aimY: 0 });
  }

  host.endRoom();
});

test('healthy-RTT superseded probe reply never recalibrates and exponential backoff calibrates 220ms links', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let guestSkewMs = 0;
  let delayHeartbeats = false;
  let oneWayMs = 45;
  const scheduled = [];
  const deliveredReplyIds = [];
  let hostSocket = null;
  let guestSocket = null;
  let nextTimerId = 1;
  const timers = new Map();
  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    timers.set(id, { callback, fireAt: clockMs + delayMs });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };
  const deliverDue = async () => {
    while (true) {
      const dueIndex = scheduled.findIndex((item) => item.deliverAt <= clockMs);
      if (dueIndex < 0) break;
      const [item] = scheduled.splice(dueIndex, 1);
      if (item.target === 'guest') {
        network.WebSocketCtor.prototype.send.call(hostSocket, item.raw);
      } else {
        const parsed = JSON.parse(item.raw);
        if (parsed.payload?.replyTo !== undefined) deliveredReplyIds.push(parsed.payload.replyTo);
        network.WebSocketCtor.prototype.send.call(guestSocket, item.raw);
      }
      await flushMicrotasks();
      await flushMicrotasks();
    }
  };
  const advanceTo = async (targetMs) => {
    while (true) {
      let nextTime = targetMs;
      let nextTimerEntry = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.fireAt <= nextTime) {
          nextTime = entry.fireAt;
          nextTimerEntry = { id, ...entry };
        }
      }
      for (const item of scheduled) {
        if (item.deliverAt < nextTime) {
          nextTime = item.deliverAt;
          nextTimerEntry = null;
        }
      }
      if (nextTime > targetMs) break;
      clockMs = nextTime;
      if (nextTimerEntry) {
        timers.delete(nextTimerEntry.id);
        nextTimerEntry.callback();
        await flushMicrotasks();
      }
      await deliverDue();
      if (nextTime === targetMs && !nextTimerEntry) break;
    }
    clockMs = targetMs;
    await deliverDue();
  };

  class SupersededHostSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      hostSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (delayHeartbeats && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: clockMs + oneWayMs, raw, target: 'guest' });
        return;
      }
      super.send(raw);
    }
  }
  class SupersededGuestSocket extends network.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (delayHeartbeats && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: clockMs + oneWayMs, raw, target: 'host' });
        return;
      }
      super.send(raw);
    }
  }

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SupersededHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    setTimer,
    clearTimer,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SupersededGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer,
    clearTimer,
    now: () => clockMs + guestSkewMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // First clock step triggers probe 2 (90ms healthy RTT).
  delayHeartbeats = true;
  received.length = 0;
  guestSkewMs = -2_000;
  clockMs += 10;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_1,
      sentAtMs: clockMs + guestSkewMs,
      sequence: 1,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, []);

  // Second clock step triggers probe 3 before probe 2's healthy reply lands.
  guestSkewMs = -4_000;
  clockMs += 50;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: 0,
      sentAtMs: clockMs + guestSkewMs,
      sequence: 2,
    }),
  }));
  await flushMicrotasks();

  // Deliver probe 2's reply (90ms RTT < 500ms); it must NOT recalibrate or replay stale/new inputs.
  await advanceTo(10_100);
  assert.deepEqual(deliveredReplyIds, [2]);
  assert.deepEqual(received, [], 'superseded healthy-RTT probe reply must not recalibrate');

  // A 600ms-old packet from before probe 3 stays ignored; once post-step probe finishes, valid tap replays.
  const validTapTime = clockMs;
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_2,
      sentAtMs: validTapTime + guestSkewMs - 600,
      sequence: 3,
    }),
  }));
  network.WebSocketCtor.prototype.send.call(guestSocket, JSON.stringify({
    v: 1,
    t: 'relay',
    targetPeerId: 'host',
    payload: createInputEnvelope({
      seat: 1,
      actionMask: REMOTE_ACTION.ACTION_3,
      sentAtMs: validTapTime + guestSkewMs,
      sequence: 4,
    }),
  }));
  await flushMicrotasks();
  assert.deepEqual(received, []);

  await advanceTo(10_400);
  assert.ok(deliveredReplyIds.includes(3), 'probe 3 reply must arrive');
  assert.equal(received.some((item) => item.mask === REMOTE_ACTION.ACTION_2), false, 'stale packet must not replay');
  assert.equal(received.some((item) => item.mask === REMOTE_ACTION.ACTION_3), true, 'fresh post-step tap must replay');

  host.endRoom();

  // Exponential retry backoff lets a 220ms-RTT (110ms one-way) link calibrate cleanly without livelocking.
  const backoffNetwork = createSimulatedNetwork();
  clockMs = 20_000;
  guestSkewMs = 0;
  oneWayMs = 110;
  scheduled.length = 0;
  timers.clear();
  const backoffReceived = [];
  class BackoffHostSocket extends backoffNetwork.WebSocketCtor {
    constructor(url) {
      super(url);
      hostSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (delayHeartbeats && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: clockMs + oneWayMs, raw, target: 'guest' });
        return;
      }
      super.send(raw);
    }
  }
  class BackoffGuestSocket extends backoffNetwork.WebSocketCtor {
    constructor(url) {
      super(url);
      guestSocket = this;
    }
    send(raw) {
      const parsed = JSON.parse(raw);
      if (delayHeartbeats && parsed.t === 'relay' && parsed.payload?.t === 'heartbeat') {
        scheduled.push({ deliverAt: clockMs + oneWayMs, raw, target: 'host' });
        return;
      }
      super.send(raw);
    }
  }
  const backoffHost = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: backoffNetwork.fetch,
    WebSocketCtor: BackoffHostSocket,
    PeerConnectionCtor: null,
    maxSeats: 2,
    setTimer,
    clearTimer,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      backoffReceived.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const backoffState = await backoffHost.open();
  const backoffGuest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: backoffNetwork.fetch,
    WebSocketCtor: BackoffGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer,
    clearTimer,
    now: () => clockMs,
  });
  await backoffGuest.connect(backoffState.roomCode);
  await flushMicrotasks();
  backoffGuest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  backoffGuest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  await advanceTo(20_600);
  assert.equal(backoffReceived.some((item) => item.aimY === 1), true, '220ms RTT link must calibrate and replay flick');
  backoffHost.endRoom();
});

test('rapid subsequent gesture preserves release echoes when both initial packets are dropped', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let dropPackets = false;
  let nextTimerId = 1;
  const timers = new Map();
  const setTimer = (callback, delayMs) => {
    const id = nextTimerId++;
    timers.set(id, { callback, fireAt: clockMs + delayMs });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };
  const advanceTo = async (targetMs) => {
    while (true) {
      let nextEntry = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.fireAt <= targetMs && (!nextEntry || entry.fireAt < nextEntry.fireAt)) {
          nextEntry = { id, ...entry };
        }
      }
      if (!nextEntry) break;
      timers.delete(nextEntry.id);
      clockMs = nextEntry.fireAt;
      nextEntry.callback();
      await flushMicrotasks();
      await flushMicrotasks();
    }
    clockMs = targetMs;
    await flushMicrotasks();
  };

  class SelectiveDropGuestSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (dropPackets && parsed.t === 'relay' && parsed.payload?.t === 'input') {
        return;
      }
      super.send(raw);
    }
  }

  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    setTimer,
    clearTimer,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SelectiveDropGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    setTimer,
    clearTimer,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Engage upward aim normally, then drop both the release packet and a rapid rightward re-engage 15ms later.
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  await flushMicrotasks();
  received.length = 0;

  dropPackets = true;
  clockMs += 10;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  clockMs += 15;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 1, aimY: 0 });
  await flushMicrotasks();
  assert.deepEqual(received, []);

  // Re-open delivery and advance past the 40ms release echo without sending any new user input.
  dropPackets = false;
  await advanceTo(clockMs + 120);
  assert.deepEqual(received.slice(0, 3), [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 1 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 1, aimY: 0 },
  ]);

  host.endRoom();
});

test('centered-stick release preserves active digital aim under clean and lossy delivery', async () => {
  const network = createSimulatedNetwork();
  let clockMs = 10_000;
  let dropPackets = false;
  class SelectiveDropGuestSocket extends network.WebSocketCtor {
    send(raw) {
      const parsed = JSON.parse(raw);
      if (dropPackets && parsed.t === 'relay' && parsed.payload?.t === 'input') {
        return;
      }
      super.send(raw);
    }
  }
  const received = [];
  const host = createHostRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: network.WebSocketCtor,
    PeerConnectionCtor: null,
    maxSeats: 2,
    now: () => clockMs,
    onRemoteInput(seat, mask, moveX, moveY, aimX, aimY) {
      received.push({ seat, mask, moveX, moveY, aimX, aimY });
    },
  });
  const hostState = await host.open();
  const guest = createGuestRoomSession({
    origin: 'https://beinsiculous.com',
    fetch: network.fetch,
    WebSocketCtor: SelectiveDropGuestSocket,
    PeerConnectionCtor: null,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  await guest.connect(hostState.roomCode);
  await flushMicrotasks();

  // Zero-loss: aim right, center without lifting, hold AIM_UP, lift -> never re-inject (1, 0).
  received.length = 0;
  clockMs += 10;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 1, aimY: 0 });
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 0 });
  clockMs += 10;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD | REMOTE_ACTION.AIM_UP, aimX: 0, aimY: 0 });
  clockMs += 10;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_UP, aimX: 0, aimY: 0 });
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 1, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD | REMOTE_ACTION.AIM_UP, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_UP, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  // Lossy: drop all hold/center/AIM_UP packets before release -> host seeds (1, 0), centers (0, 0), then releases.
  received.length = 0;
  dropPackets = true;
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 1, aimY: 0 });
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 0 });
  clockMs += 10;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD | REMOTE_ACTION.AIM_UP, aimX: 0, aimY: 0 });
  dropPackets = false;
  clockMs += 10;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_UP, aimX: 0, aimY: 0 });
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD | REMOTE_ACTION.AIM_UP, moveX: 0, moveY: 0, aimX: 1, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD | REMOTE_ACTION.AIM_UP, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_UP, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  // Only the last turn is lost: the host saw right, so the release still has to bring up.
  received.length = 0;
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 1, aimY: 0 });
  dropPackets = true;
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 1 });
  dropPackets = false;
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 0 });
  clockMs += 10;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  await flushMicrotasks();
  assert.deepEqual(received.map(({ mask, aimX, aimY }) => [mask, aimX, aimY]), [
    [REMOTE_ACTION.AIM_HOLD, 1, 0],
    [REMOTE_ACTION.AIM_HOLD, 0, 0],
    [REMOTE_ACTION.AIM_HOLD, 0, 1],
    [REMOTE_ACTION.AIM_HOLD, 0, 0],
    [0, 0, 0],
  ]);

  // Without digital aim held, centered release still carries the retained rightward gesture aim.
  received.length = 0;
  dropPackets = true;
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 1, aimY: 0 });
  clockMs += 20;
  guest.setInputState({ actionMask: REMOTE_ACTION.AIM_HOLD, aimX: 0, aimY: 0 });
  dropPackets = false;
  clockMs += 10;
  guest.setInputState({ actionMask: 0, aimX: 0, aimY: 0 });
  await flushMicrotasks();
  assert.deepEqual(received, [
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 1, aimY: 0 },
    { seat: 1, mask: REMOTE_ACTION.AIM_HOLD, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
    { seat: 1, mask: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0 },
  ]);

  host.endRoom();
});
