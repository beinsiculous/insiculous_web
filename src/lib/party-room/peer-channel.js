// Dual-transport peer link: negotiates DTLS-encrypted WebRTC DataChannels first,
// while transparently using the RAM-only WebSocket relay before P2P opens or
// whenever ICE fails (for example behind strict corporate VPNs or symmetric NATs).

import { parseChannelEnvelope } from './protocol.js';

export const DEFAULT_ICE_SERVERS = Object.freeze([
  Object.freeze({
    urls: Object.freeze([
      'stun:stun.l.google.com:19302',
      'stun:stun.cloudflare.com:3478',
    ]),
  }),
]);

export const DEFAULT_ICE_TIMEOUT_MS = 4000;
/** With TURN to fall back on, a blocked network takes longer to find its way and is worth the wait. */
export const TURN_ICE_TIMEOUT_MS = 10000;
export const INPUT_CHANNEL_LABEL = 'party-room-input';
export const RELIABLE_CHANNEL_LABEL = 'party-room-reliable';

export class PeerChannel {
  constructor(options) {
    this.role = options.role;
    this.peerId = options.peerId;
    this.sendSignal = options.sendSignal;
    this.sendRelay = options.sendRelay;
    this.onMessage = options.onMessage ?? (() => {});
    this.onModeChange = options.onModeChange ?? (() => {});
    // The host adds its media here, before the offer that has to describe it.
    this.onPeerConnection = options.onPeerConnection ?? (() => {});
    // The guest's incoming media stream, and null once the connection carrying it is gone.
    this.onStream = options.onStream ?? (() => {});
    this.MediaStreamCtor = options.MediaStreamCtor ?? globalThis.MediaStream;
    this.remoteStream = null;
    this.PeerConnectionCtor = options.PeerConnectionCtor ?? globalThis.RTCPeerConnection ?? null;
    const turnServers = options.turnServers ?? [];
    this.iceServers = [...(options.iceServers ?? DEFAULT_ICE_SERVERS), ...turnServers];
    this.iceTimeoutMs = options.iceTimeoutMs ?? (turnServers.length > 0 ? TURN_ICE_TIMEOUT_MS : DEFAULT_ICE_TIMEOUT_MS);
    this.setTimer = options.setTimer ?? ((callback, delayMs) => setTimeout(callback, delayMs));
    this.clearTimer = options.clearTimer ?? ((timerId) => clearTimeout(timerId));

    this.mode = 'connecting';
    this.closed = false;
    this.peerConnection = null;
    this.inputChannel = null;
    this.reliableChannel = null;
    this.remoteDescriptionSet = false;
    this.pendingIceCandidates = [];
    this.iceTimerId = null;
  }

  getMode() {
    return this.mode;
  }

  setMode(nextMode) {
    if (this.mode === nextMode) return;
    this.mode = nextMode;
    this.onModeChange(nextMode, this.peerId);
  }

  clearIceTimer() {
    if (this.iceTimerId !== null) {
      this.clearTimer(this.iceTimerId);
      this.iceTimerId = null;
    }
  }

  armIceTimer() {
    this.clearIceTimer();
    if (this.iceTimeoutMs <= 0) return;
    this.iceTimerId = this.setTimer(() => {
      this.iceTimerId = null;
      if (!this.closed && this.mode !== 'webrtc') {
        this.fallbackToRelay();
      }
    }, this.iceTimeoutMs);
  }

  async start() {
    if (this.closed) return;
    if (typeof this.PeerConnectionCtor !== 'function') {
      this.setMode('relay');
      return;
    }

    this.ensurePeerConnection();
    this.armIceTimer();

    if (this.role !== 'host') return;

    try {
      this.bindChannel(
        this.peerConnection.createDataChannel(INPUT_CHANNEL_LABEL, {
          ordered: false,
          maxRetransmits: 0,
        })
      );
      this.bindChannel(
        this.peerConnection.createDataChannel(RELIABLE_CHANNEL_LABEL, {
          ordered: true,
        })
      );

      const offer = await this.peerConnection.createOffer();
      if (this.closed || !this.peerConnection) return;
      await this.peerConnection.setLocalDescription(offer);
      if (this.closed) return;
      this.sendSignal('offer', { type: offer.type, sdp: offer.sdp });
    } catch {
      this.fallbackToRelay();
    }
  }

  ensurePeerConnection() {
    if (this.peerConnection || this.closed) return this.peerConnection;
    if (typeof this.PeerConnectionCtor !== 'function') {
      this.setMode('relay');
      return null;
    }

    const peerConnection = new this.PeerConnectionCtor({
      iceServers: this.iceServers,
    });
    this.peerConnection = peerConnection;

    peerConnection.onicecandidate = (event) => {
      if (this.closed || !event?.candidate) return;
      const candidate = typeof event.candidate.toJSON === 'function'
        ? event.candidate.toJSON()
        : event.candidate;
      this.sendSignal('ice', candidate);
    };

    peerConnection.oniceconnectionstatechange = () => {
      const state = peerConnection.iceConnectionState;
      if (state === 'failed' || state === 'closed') {
        this.fallbackToRelay();
      }
    };

    peerConnection.onconnectionstatechange = () => {
      const state = peerConnection.connectionState;
      if (state === 'failed' || state === 'closed') {
        this.fallbackToRelay();
      }
    };

    peerConnection.ondatachannel = (event) => {
      if (this.closed || !event?.channel) return;
      this.bindChannel(event.channel);
    };

    peerConnection.ontrack = (event) => {
      if (this.closed || !event?.track || typeof this.MediaStreamCtor !== 'function') return;
      // Play each frame as it comes: smoothing holds a picture back, and this one is answered.
      if (event.track.kind === 'video' && event.receiver && 'jitterBufferTarget' in event.receiver) event.receiver.jitterBufferTarget = 0;
      // The host sends picture and sound apart; the page plays them as one.
      this.remoteStream ??= new this.MediaStreamCtor();
      this.remoteStream.addTrack(event.track);
      if (this.remoteStream.getVideoTracks().length > 0) this.onStream(this.remoteStream);
    };

    try {
      this.onPeerConnection(peerConnection);
    } catch {
      // Media is an extra: a browser that refuses it still gets the controller link.
    }

    return peerConnection;
  }

  bindChannel(channel) {
    if (channel.label === INPUT_CHANNEL_LABEL) {
      this.inputChannel = channel;
    } else if (channel.label === RELIABLE_CHANNEL_LABEL) {
      this.reliableChannel = channel;
    } else if (!this.inputChannel) {
      this.inputChannel = channel;
    }

    channel.onopen = () => {
      if (this.closed) return;
      if (this.inputChannel?.readyState === 'open') {
        this.clearIceTimer();
        this.setMode('webrtc');
      }
    };

    channel.onclose = () => {
      if (this.closed) return;
      if (channel === this.inputChannel && this.mode === 'webrtc') {
        this.fallbackToRelay();
      }
    };

    channel.onerror = () => {
      if (this.closed) return;
      if (this.inputChannel?.readyState !== 'open') {
        this.fallbackToRelay();
      }
    };

    channel.onmessage = (event) => {
      if (this.closed || typeof event?.data !== 'string') return;
      const parsed = parseChannelEnvelope(event.data);
      if (parsed.ok) {
        this.onMessage(parsed.message, 'webrtc');
      }
    };
  }

  async flushPendingIceCandidates() {
    if (!this.peerConnection || !this.remoteDescriptionSet) return;
    while (this.pendingIceCandidates.length > 0 && !this.closed && this.peerConnection) {
      const candidate = this.pendingIceCandidates.shift();
      try {
        await this.peerConnection.addIceCandidate(candidate);
      } catch {
        // Ignore stale or late candidates during teardown.
      }
    }
  }

  async handleSignal(signalType, payload) {
    if (this.closed || this.mode === 'relay') return;

    const peerConnection = this.ensurePeerConnection();
    if (!peerConnection) return;

    try {
      if (signalType === 'offer' && this.role === 'guest') {
        this.armIceTimer();
        await peerConnection.setRemoteDescription(payload);
        if (this.closed || this.peerConnection !== peerConnection) return;
        this.remoteDescriptionSet = true;
        await this.flushPendingIceCandidates();

        const answer = await peerConnection.createAnswer();
        if (this.closed || this.peerConnection !== peerConnection) return;
        await peerConnection.setLocalDescription(answer);
        if (this.closed) return;
        this.sendSignal('answer', { type: answer.type, sdp: answer.sdp });
        return;
      }

      if (signalType === 'answer' && this.role === 'host') {
        await peerConnection.setRemoteDescription(payload);
        if (this.closed || this.peerConnection !== peerConnection) return;
        this.remoteDescriptionSet = true;
        await this.flushPendingIceCandidates();
        return;
      }

      if (signalType === 'ice') {
        if (!this.remoteDescriptionSet) {
          this.pendingIceCandidates.push(payload);
        } else {
          await peerConnection.addIceCandidate(payload);
        }
      }
    } catch {
      this.fallbackToRelay();
    }
  }

  handleRelayMessage(envelope) {
    if (this.closed) return;
    this.onMessage(envelope, 'relay');
  }

  send(envelope, options = {}) {
    if (this.closed) return 'closed';
    const reliable = Boolean(options.reliable);
    const preferredChannel = reliable ? this.reliableChannel : this.inputChannel;

    if (preferredChannel && preferredChannel.readyState === 'open') {
      try {
        preferredChannel.send(JSON.stringify(envelope));
        return 'webrtc';
      } catch {
        // Fall through to the RAM-only WebSocket relay if DataChannel send fails.
      }
    }

    this.sendRelay(envelope);
    return 'relay';
  }

  teardownPeerConnection() {
    this.clearIceTimer();
    this.pendingIceCandidates.length = 0;
    this.remoteDescriptionSet = false;

    for (const channel of [this.inputChannel, this.reliableChannel]) {
      if (!channel) continue;
      channel.onopen = null;
      channel.onclose = null;
      channel.onerror = null;
      channel.onmessage = null;
      try {
        channel.close();
      } catch {
        // Channel may already be closed.
      }
    }
    this.inputChannel = null;
    this.reliableChannel = null;

    if (this.peerConnection) {
      this.peerConnection.onicecandidate = null;
      this.peerConnection.oniceconnectionstatechange = null;
      this.peerConnection.onconnectionstatechange = null;
      this.peerConnection.ondatachannel = null;
      this.peerConnection.ontrack = null;
      try {
        this.peerConnection.close();
      } catch {
        // Connection may already be closed.
      }
      this.peerConnection = null;
      this.remoteStream = null;
      this.onStream(null);
    }
  }

  fallbackToRelay() {
    if (this.closed) return;
    this.teardownPeerConnection();
    this.setMode('relay');
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.teardownPeerConnection();
  }
}
