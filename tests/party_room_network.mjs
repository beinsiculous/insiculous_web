// A room service, its sockets and WebRTC, all in memory: the real Worker code between real sessions.
import { PartyRoomCore, handleWorkerFetch } from '../worker/party-room-core.js';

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

export function createSimulatedNetwork() {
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

export function createFakeRtcNetwork({ mode = 'succeed' } = {}) {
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
