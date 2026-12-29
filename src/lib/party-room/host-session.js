// Host-side party room session: allocates an ephemeral room code, manages one
// PeerChannel per connected guest, gates input packets by sequence number, and
// relays outbound cues (haptics, seat identity) back to each seat.

import { PeerChannel } from './peer-channel.js';
import {
  MIN_ROOM_SEATS,
  TURN_HISTORY_MS,
  TURN_MASK,
  REMOTE_ACTION,
  ROOM_PROTOCOL_VERSION,
  clampMaxSeats,
  createHeartbeatEnvelope,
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

const COMBINED_HOLD_MASK = REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD;
const MAX_PENDING_RECALIBRATION_INPUTS = 16;
const MAX_IN_FLIGHT_PROBES = 8;
// Guest envelope timestamps are floored to integer milliseconds while host reads float ms.
const CLOCK_QUANTIZATION_MS = 1;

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

export function createHostRoomSession(options = {}) {
  const maxSeats = clampMaxSeats(options.maxSeats ?? MIN_ROOM_SEATS);
  const hostPlaysLocally = options.hostPlaysLocally !== false;
  const game = sanitizeGameSlug(options.game ?? '');
  const controller = sanitizeControllerDescriptor(
    options.controller
      ? {
          ...options.controller,
          analogAim: options.controller.analogAim ?? options.controller.layout === 'move-aim-action',
        }
      : null
  );
  const fetchImpl = options.fetch ?? globalThis.fetch?.bind(globalThis);
  const WebSocketCtor = options.WebSocketCtor ?? globalThis.WebSocket;
  const PeerConnectionCtor = options.PeerConnectionCtor ?? globalThis.RTCPeerConnection ?? null;
  const iceServers = options.iceServers;
  const iceTimeoutMs = options.iceTimeoutMs;
  const setTimer = options.setTimer ?? ((callback, delayMs) => {
    const handle = setTimeout(callback, delayMs);
    handle?.unref?.();
    return handle;
  });
  const clearTimer = options.clearTimer ?? ((timerId) => clearTimeout(timerId));
  const now = options.now ?? defaultNow;
  const remoteInputTimeoutMs = options.remoteInputTimeoutMs ?? 500;
  const probeRetryIntervalMs = Math.max(25, Math.min(100, Math.floor(remoteInputTimeoutMs / 4)));

  const onRoomState = options.onRoomState ?? (() => {});
  const onRemoteInput = options.onRemoteInput ?? (() => {});
  const onGuestIdentity = options.onGuestIdentity ?? (() => {});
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

  function clearRecalibrationTimer(peerEntry) {
    if (peerEntry.recalibrationTimerId !== null) {
      clearTimer(peerEntry.recalibrationTimerId);
      peerEntry.recalibrationTimerId = null;
    }
  }

  function sendClockProbe(
    peerEntry,
    sentAtMs,
    { isRetry = false, triggerOffsetMs = peerEntry.probeTriggerOffsetMs } = {}
  ) {
    peerEntry.nextProbeId += 1;
    const probeId = peerEntry.nextProbeId;
    peerEntry.pendingProbeId = probeId;
    peerEntry.probeSentAtMs = sentAtMs;
    peerEntry.probeTriggerOffsetMs = triggerOffsetMs;
    peerEntry.probeRetryDelayMs = isRetry
      ? Math.min(remoteInputTimeoutMs, peerEntry.probeRetryDelayMs * 2)
      : probeRetryIntervalMs;
    peerEntry.inFlightProbes.set(probeId, sentAtMs);
    while (peerEntry.inFlightProbes.size > MAX_IN_FLIGHT_PROBES) {
      const oldestProbeId = peerEntry.inFlightProbes.keys().next().value;
      peerEntry.inFlightProbes.delete(oldestProbeId);
    }
    peerEntry.channel?.send(
      createHeartbeatEnvelope(Math.max(0, Math.floor(sentAtMs)), {
        probeId,
      }),
      { reliable: false }
    );
  }

  function noteClockAnomaly(peerEntry, arrivedAtMs, offsetMs) {
    if (
      peerEntry.probeTriggerOffsetMs === null
      || Math.abs(offsetMs - peerEntry.probeTriggerOffsetMs) >= probeRetryIntervalMs
    ) {
      peerEntry.calibrationAnomalyAtMs = arrivedAtMs;
      peerEntry.probeTriggerOffsetMs = offsetMs;
    }
  }

  function recordEmission(peerEntry, mask, moveX, moveY, nextAimX, nextAimY) {
    onRemoteInput(peerEntry.seat, mask, moveX, moveY, nextAimX, nextAimY);
    peerEntry.lastEmittedMask = mask;
    peerEntry.lastEmittedMoveX = moveX;
    peerEntry.lastEmittedMoveY = moveY;
    peerEntry.lastEmittedAimX = nextAimX;
    peerEntry.lastEmittedAimY = nextAimY;
    if ((mask & REMOTE_ACTION.AIM_HOLD) === 0) {
      peerEntry.activeAimHoldSawDeflection = false;
    } else if (nextAimX !== 0 || nextAimY !== 0) {
      peerEntry.activeAimHoldSawDeflection = true;
      peerEntry.lastDeflectedAimX = nextAimX;
      peerEntry.lastDeflectedAimY = nextAimY;
    }
  }

  function isNetworkCongested(peerEntry, currentMs = now()) {
    return peerEntry.lastProbeRttMs !== null
      && peerEntry.lastProbeRttMs >= remoteInputTimeoutMs
      && peerEntry.lastProbeRttAtMs !== null
      && (currentMs - peerEntry.lastProbeRttAtMs) < remoteInputTimeoutMs * 2;
  }

  function hasPendingReleaseMaskMismatch(peerEntry, incomingNonAimMask) {
    for (const item of peerEntry.pendingCalibrationReleases.values()) {
      const releaseCleanMask = (item.release.mask ?? 0) & ~REMOTE_ACTION.AIM_HOLD;
      if (releaseCleanMask !== incomingNonAimMask) {
        return true;
      }
    }
    return false;
  }

  function bufferPostReleaseInput(peerEntry, envelope, arrivedAtMs, hasSentAtMs) {
    peerEntry.pendingPostReleaseInputs.push({ envelope, arrivedAtMs, hasSentAtMs });
    if (peerEntry.pendingPostReleaseInputs.length > MAX_PENDING_RECALIBRATION_INPUTS) {
      peerEntry.pendingPostReleaseInputs.splice(
        0,
        peerEntry.pendingPostReleaseInputs.length - MAX_PENDING_RECALIBRATION_INPUTS
      );
    }
  }

  function interruptGrip(peerEntry, sequence) {
    peerEntry.lastInterruption = sequence;
    expireActiveAimHold(peerEntry);
    peerEntry.activeHoldGroupSeq = 0;
    peerEntry.lastEmittedMask = 0;
    peerEntry.lastNonAimMask = 0;
    options.onInputInterrupted?.(peerEntry.seat);
  }

  function expireStalePendingCalibration(peerEntry, currentMs) {
    peerEntry.pendingRecalibrationInputs = peerEntry.pendingRecalibrationInputs.filter(
      (item) => (currentMs - item.arrivedAtMs) < remoteInputTimeoutMs
    );
    let expiredReleaseSeqs = null;
    for (const [seq, item] of peerEntry.pendingCalibrationReleases.entries()) {
      if ((currentMs - item.arrivedAtMs) >= remoteInputTimeoutMs) {
        peerEntry.pendingCalibrationReleases.delete(seq);
        if (expiredReleaseSeqs === null) expiredReleaseSeqs = new Set();
        expiredReleaseSeqs.add(seq);
      }
    }
    const keptPostReleaseInputs = [];
    let simulatedNonAimMask = peerEntry.lastNonAimMask;
    for (const item of peerEntry.pendingPostReleaseInputs) {
      if ((currentMs - item.arrivedAtMs) >= remoteInputTimeoutMs) {
        // Stale movement must expire, but a cancellation is a boundary. A neutral
        // guest sends no more heartbeats to correct a missed one.
        if ((item.envelope.interruptedAtSeq ?? 0) > peerEntry.lastInterruption) {
          interruptGrip(peerEntry, item.envelope.interruptedAtSeq);
          recordEmission(peerEntry, 0, 0, 0, 0, 0);
        }
        const expiredNonAimMask = item.envelope.mask & ~REMOTE_ACTION.AIM_HOLD;
        if (expiredNonAimMask !== simulatedNonAimMask) {
          simulatedNonAimMask = expiredNonAimMask;
          peerEntry.lastNonAimTransitionSeq = Math.max(
            peerEntry.lastNonAimTransitionSeq,
            item.envelope.seq
          );
        }
        peerEntry.lastAcceptedInputSeq = Math.max(
          peerEntry.lastAcceptedInputSeq,
          item.envelope.seq
        );
        peerEntry.lastDeliveredLiveSeq = Math.max(
          peerEntry.lastDeliveredLiveSeq,
          item.envelope.seq
        );
      } else {
        keptPostReleaseInputs.push(item);
      }
    }
    peerEntry.pendingPostReleaseInputs = keptPostReleaseInputs;
    if (
      expiredReleaseSeqs !== null
      && peerEntry.pendingCalibrationReleases.size === 0
      && peerEntry.pendingPostReleaseInputs.length > 0
    ) {
      replayPendingPostReleaseInputs(peerEntry, currentMs, expiredReleaseSeqs);
    }
  }

  function scheduleRecalibrationRetry(peerEntry) {
    if (peerEntry.recalibrationTimerId !== null) return;
    if (
      peerEntry.pendingRecalibrationInputs.length === 0
      && peerEntry.pendingCalibrationReleases.size === 0
      && peerEntry.pendingPostReleaseInputs.length === 0
    ) {
      return;
    }
    if (!peers.has(peerEntry.peerId) || status === 'closed') return;
    peerEntry.recalibrationTimerId = setTimer(() => {
      peerEntry.recalibrationTimerId = null;
      if (!peers.has(peerEntry.peerId) || status === 'closed') return;
      const currentMs = now();
      if (
        peerEntry.aimHoldActive
        && peerEntry.lastInputAtMs !== null
        && (currentMs - peerEntry.lastInputAtMs) >= remoteInputTimeoutMs
      ) {
        expireActiveAimHold(peerEntry);
      }
      expireStalePendingCalibration(peerEntry, currentMs);
      if (
        peerEntry.pendingRecalibrationInputs.length === 0
        && peerEntry.pendingCalibrationReleases.size === 0
        && peerEntry.pendingPostReleaseInputs.length === 0
      ) {
        return;
      }
      if (
        peerEntry.probeSentAtMs === null
        || (currentMs - peerEntry.probeSentAtMs) >= peerEntry.probeRetryDelayMs
      ) {
        const isSameEpochRetry = peerEntry.pendingProbeId !== null
          && peerEntry.probeSentAtMs >= peerEntry.calibrationAnomalyAtMs;
        sendClockProbe(peerEntry, currentMs, { isRetry: isSameEpochRetry });
      }
      scheduleRecalibrationRetry(peerEntry);
    }, peerEntry.probeRetryDelayMs);
  }

  function recordGuestTimestamp(peerEntry, arrivedAtMs, guestTimestampMs, hasPendingReleases = false) {
    const baseCooldownMs = (
      hasPendingReleases
      || peerEntry.pendingRecalibrationInputs.length > 0
      || peerEntry.pendingCalibrationReleases.size > 0
    )
      ? probeRetryIntervalMs
      : remoteInputTimeoutMs * 2;
    if (!peerEntry.clockCalibrated) {
      const cooldownMs = Math.max(
        baseCooldownMs,
        peerEntry.pendingProbeId !== null ? peerEntry.probeRetryDelayMs : 0
      );
      if (
        peerEntry.probeSentAtMs === null
        || (arrivedAtMs - peerEntry.probeSentAtMs) >= cooldownMs
      ) {
        sendClockProbe(peerEntry, arrivedAtMs, { isRetry: peerEntry.pendingProbeId !== null });
      }
      return { minTransitMs: null, maxTransitMs: null };
    }
    const observedOffset = arrivedAtMs - guestTimestampMs;
    if (observedOffset < peerEntry.minClockOffsetMs) {
      // A forward guest-clock step can lower the observed offset; recalibrate with an RTT
      // probe before trusting it for historical release freshness or hold reacceptance.
      noteClockAnomaly(peerEntry, arrivedAtMs, observedOffset);
      const cooldownMs = Math.max(
        baseCooldownMs,
        peerEntry.pendingProbeId !== null ? peerEntry.probeRetryDelayMs : 0
      );
      if (
        peerEntry.probeSentAtMs === null
        || (arrivedAtMs - peerEntry.probeSentAtMs) >= cooldownMs
      ) {
        const isSameEpochRetry = peerEntry.pendingProbeId !== null
          && peerEntry.probeSentAtMs >= peerEntry.calibrationAnomalyAtMs;
        sendClockProbe(peerEntry, arrivedAtMs, {
          isRetry: isSameEpochRetry,
          triggerOffsetMs: observedOffset,
        });
      }
      return { minTransitMs: 0, maxTransitMs: null };
    }
    // Cristian's window bounds packet age from below (expiry) and above (freshness).
    const maxTransitMs = Math.max(0, observedOffset - peerEntry.minClockOffsetMs);
    const minTransitMs = Math.max(0, observedOffset - peerEntry.maxClockOffsetMs);
    if (minTransitMs >= remoteInputTimeoutMs) {
      noteClockAnomaly(peerEntry, arrivedAtMs, observedOffset);
    }
    if (maxTransitMs >= remoteInputTimeoutMs || isNetworkCongested(peerEntry, arrivedAtMs)) {
      const cooldownMs = Math.max(
        probeRetryIntervalMs,
        peerEntry.pendingProbeId !== null ? peerEntry.probeRetryDelayMs : 0
      );
      if (
        peerEntry.probeSentAtMs === null
        || (arrivedAtMs - peerEntry.probeSentAtMs) >= cooldownMs
      ) {
        const isSameEpochRetry = peerEntry.pendingProbeId !== null
          && peerEntry.probeSentAtMs >= peerEntry.calibrationAnomalyAtMs;
        sendClockProbe(peerEntry, arrivedAtMs, {
          isRetry: isSameEpochRetry,
          triggerOffsetMs: observedOffset,
        });
      }
    }
    return { minTransitMs, maxTransitMs };
  }

  function isTimedOutHoldSeq(peerEntry, sequence) {
    return sequence > 0
      && sequence <= peerEntry.timedOutAimHoldSeq
      && sequence !== peerEntry.reacceptedAimHoldSeq;
  }

  function expireActiveAimHold(peerEntry) {
    peerEntry.aimHoldActive = false;
    peerEntry.activeAimHoldSawDeflection = false;
    if (peerEntry.activeAimHoldSeq > 0) {
      peerEntry.timedOutAimHoldSeq = Math.max(
        peerEntry.timedOutAimHoldSeq,
        peerEntry.activeAimHoldSeq
      );
    }
    if (peerEntry.reacceptedAimHoldSeq <= peerEntry.timedOutAimHoldSeq) {
      peerEntry.reacceptedAimHoldSeq = 0;
    }
    peerEntry.activeAimHoldSeq = 0;
  }

  function applyAcceptedInput(
    peerEntry,
    envelope,
    arrivedAtMs,
    hasSentAtMs,
    maxTransitMs,
    suppressedReleaseSeqs = null,
    originArrivedAtMs = arrivedAtMs
  ) {
    if (envelope.seq <= peerEntry.lastAcceptedInputSeq) return;
    const previousAcceptedSeq = peerEntry.lastAcceptedInputSeq;
    const interrupted = (envelope.interruptedAtSeq ?? 0) > peerEntry.lastInterruption;
    const networkCongested = isNetworkCongested(peerEntry, arrivedAtMs);
    const incomingAimHold = (envelope.mask & REMOTE_ACTION.AIM_HOLD) !== 0;
    const incomingNonAimMask = envelope.mask & ~REMOTE_ACTION.AIM_HOLD;
    if (
      peerEntry.pendingCalibrationReleases.size > 0
      && !networkCongested
      && (
        interrupted
        || incomingAimHold
        || incomingNonAimMask !== peerEntry.lastNonAimMask
        || hasPendingReleaseMaskMismatch(peerEntry, incomingNonAimMask)
        || peerEntry.pendingPostReleaseInputs.length > 0
      )
    ) {
      // Keep newer holds and actions behind queued uncalibrated releases so replay cannot break a live carry.
      bufferPostReleaseInput(peerEntry, envelope, originArrivedAtMs, hasSentAtMs);
      scheduleRecalibrationRetry(peerEntry);
      return;
    }
    if (interrupted) {
      interruptGrip(peerEntry, envelope.interruptedAtSeq);
      peerEntry.pendingCalibrationReleases.clear();
      peerEntry.pendingPostReleaseInputs.length = 0;
      peerEntry.pendingRecalibrationInputs.length = 0;
      clearRecalibrationTimer(peerEntry);
    }
    peerEntry.lastAcceptedInputSeq = envelope.seq;
    const holdTimedOut = peerEntry.aimHoldActive
      && peerEntry.lastInputAtMs !== null
      && (arrivedAtMs - peerEntry.lastInputAtMs) >= remoteInputTimeoutMs;
    const holdGroupTimedOut = (peerEntry.lastEmittedMask & COMBINED_HOLD_MASK) !== 0
      && peerEntry.lastInputAtMs !== null
      && (arrivedAtMs - peerEntry.lastInputAtMs) >= remoteInputTimeoutMs;
    const fallbackExpired = (arrivedAtMs - (peerEntry.lastInputAtMs ?? peerEntry.connectedAtMs))
      >= remoteInputTimeoutMs;
    if (holdTimedOut) {
      expireActiveAimHold(peerEntry);
    }
    const aimX = envelope.aimX ?? 0;
    const aimY = envelope.aimY ?? 0;
    const releases = Array.isArray(envelope.aimReleases) && envelope.aimReleases.length > 0
      ? envelope.aimReleases
      : ((envelope.aimReleaseSeq ?? 0) > 0
          ? [{
              seq: envelope.aimReleaseSeq,
              aimX: envelope.releaseAimX ?? 0,
              aimY: envelope.releaseAimY ?? 0,
              ...(envelope.releaseCentered === true ? { centered: true } : {}),
              mask: envelope.mask & ~REMOTE_ACTION.AIM_HOLD,
              ageMs: envelope.releaseAgeMs ?? 0,
            }]
          : []);

    let lastEmitted = null;
    let deferredAwaitingCalibration = false;
    const emitInput = (mask, moveX, moveY, nextAimX, nextAimY) => {
      recordEmission(peerEntry, mask, moveX, moveY, nextAimX, nextAimY);
      lastEmitted = { mask, moveX, moveY, aimX: nextAimX, aimY: nextAimY };
    };

    const incomingAimHoldSeq = incomingAimHold ? (envelope.aimHoldSeq ?? 0) : 0;
    const incomingCombinedHold = (envelope.mask & COMBINED_HOLD_MASK) !== 0;
    const incomingEnvelopeGroupSeq = incomingCombinedHold ? (envelope.holdGroupSeq ?? 0) : 0;
    const liveHoldEnding = peerEntry.aimHoldActive
      && !holdTimedOut
      && (
        !incomingAimHold
        || (
          peerEntry.activeAimHoldSeq > 0
          && incomingAimHoldSeq > 0
          && incomingAimHoldSeq !== peerEntry.activeAimHoldSeq
        )
      );
    const switchedLiveHoldSeq = liveHoldEnding && incomingAimHold;
    let emittedLiveHoldBoundary = false;

    // Stamp the seat owned by this peer so a remote client cannot spoof another seat.
    for (const release of releases) {
      if (suppressedReleaseSeqs?.has(release.seq)) continue;
      if (peerEntry.pendingCalibrationReleases.has(release.seq)) continue;
      if (release.seq <= peerEntry.lastAimReleaseSeq) continue;
      const releaseCleanMask = (release.mask ?? 0) & ~REMOTE_ACTION.AIM_HOLD;
      const liveGroupEnding = (peerEntry.lastEmittedMask & COMBINED_HOLD_MASK) !== 0
        && !holdGroupTimedOut
        && peerEntry.activeHoldGroupSeq > 0
        && incomingEnvelopeGroupSeq !== peerEntry.activeHoldGroupSeq;
      const endsCurrentLiveHold = (
        liveHoldEnding && (
          peerEntry.activeAimHoldSeq > 0
            ? release.holdSeq === peerEntry.activeAimHoldSeq
            : !release.holdSeq
        )
      ) || (
        liveGroupEnding
        && (release.groupSeq ?? 0) === peerEntry.activeHoldGroupSeq
        && (release.ageMs ?? 0) < remoteInputTimeoutMs
      );
      const hasAtSeq = Number.isSafeInteger(release.atSeq) && release.atSeq > 0;
      const predatesDeliveredLive = hasAtSeq
        ? release.atSeq <= peerEntry.lastDeliveredLiveSeq
        : peerEntry.lastDeliveredLiveSeq >= 0;
      const currentDeliveredNonAim = peerEntry.lastEmittedMask & ~REMOTE_ACTION.AIM_HOLD;
      const supersededByDeliveredActions = predatesDeliveredLive && (
        hasAtSeq
          ? (
              release.atSeq < peerEntry.lastNonAimTransitionSeq
              || releaseCleanMask !== currentDeliveredNonAim
            )
          : ((currentDeliveredNonAim & ~releaseCleanMask) !== 0)
      );
      if (!endsCurrentLiveHold && supersededByDeliveredActions) {
        // Never let deferred release history overwrite or replay past newer live actions.
        peerEntry.lastAimReleaseSeq = Math.max(peerEntry.lastAimReleaseSeq, release.seq);
        continue;
      }
      const belongsToTimedOutHold = release.holdSeq
        ? isTimedOutHoldSeq(peerEntry, release.holdSeq)
        : holdTimedOut;
      const releaseExpired = !endsCurrentLiveHold && (belongsToTimedOutHold || (hasSentAtMs
        ? (maxTransitMs === null || ((release.ageMs ?? 0) + maxTransitMs) >= remoteInputTimeoutMs)
        : fallbackExpired));
      if (releaseExpired) {
        const effectiveReleaseAgeMs = (release.ageMs ?? 0) + Math.max(0, arrivedAtMs - originArrivedAtMs);
        if (
          belongsToTimedOutHold
          || effectiveReleaseAgeMs >= remoteInputTimeoutMs
          || !hasSentAtMs
          || maxTransitMs !== null
          || networkCongested
        ) {
          peerEntry.lastAimReleaseSeq = Math.max(peerEntry.lastAimReleaseSeq, release.seq);
        } else {
          peerEntry.pendingCalibrationReleases.set(release.seq, {
            release,
            sentAtMs: envelope.sentAtMs,
            arrivedAtMs: originArrivedAtMs,
          });
          while (peerEntry.pendingCalibrationReleases.size > MAX_PENDING_RECALIBRATION_INPUTS) {
            const oldestSeq = peerEntry.pendingCalibrationReleases.keys().next().value;
            peerEntry.pendingCalibrationReleases.delete(oldestSeq);
          }
          deferredAwaitingCalibration = true;
        }
        continue;
      }
      peerEntry.lastAimReleaseSeq = Math.max(peerEntry.lastAimReleaseSeq, release.seq);
      const releaseGroupSeq = release.groupSeq ?? 0;
      if (
        releaseGroupSeq > 0
        && peerEntry.activeHoldGroupSeq > 0
        && releaseGroupSeq !== peerEntry.activeHoldGroupSeq
        && (peerEntry.lastEmittedMask & COMBINED_HOLD_MASK) !== 0
      ) {
        // Separate hold groups prove an intervening combined-hold release packet was lost.
        emitInput(
          releaseCleanMask & ~COMBINED_HOLD_MASK,
          envelope.moveX,
          envelope.moveY,
          0,
          0
        );
      }
      if (release.centered === true) {
        // A lost packet can hide the hold's last turn, so having seen some deflection is not enough.
        const alreadySeededLiveHold = endsCurrentLiveHold
          && peerEntry.activeAimHoldSawDeflection
          && release.aimX === peerEntry.lastDeflectedAimX
          && release.aimY === peerEntry.lastDeflectedAimY;
        let seededDeflection = false;
        if ((release.aimX !== 0 || release.aimY !== 0) && !alreadySeededLiveHold) {
          emitInput(
            releaseCleanMask | REMOTE_ACTION.AIM_HOLD,
            envelope.moveX,
            envelope.moveY,
            release.aimX,
            release.aimY
          );
          seededDeflection = true;
        }
        if (
          seededDeflection
          || (endsCurrentLiveHold && (peerEntry.lastEmittedAimX !== 0 || peerEntry.lastEmittedAimY !== 0))
        ) {
          // Restore the centered hold state so active digital aim keeps precedence on release.
          emitInput(
            releaseCleanMask | REMOTE_ACTION.AIM_HOLD,
            envelope.moveX,
            envelope.moveY,
            0,
            0
          );
        }
        emitInput(releaseCleanMask, envelope.moveX, envelope.moveY, 0, 0);
      } else {
        if (release.aimX !== 0 || release.aimY !== 0) {
          emitInput(
            releaseCleanMask | REMOTE_ACTION.AIM_HOLD,
            envelope.moveX,
            envelope.moveY,
            release.aimX,
            release.aimY
          );
        }
        emitInput(releaseCleanMask, envelope.moveX, envelope.moveY, 0, 0);
      }
      if ((releaseCleanMask & COMBINED_HOLD_MASK) === 0) {
        peerEntry.activeHoldGroupSeq = 0;
      } else if (releaseGroupSeq > 0) {
        peerEntry.activeHoldGroupSeq = releaseGroupSeq;
      }
      emittedLiveHoldBoundary = true;
    }

    if (
      (deferredAwaitingCalibration || peerEntry.pendingCalibrationReleases.size > 0)
      && !networkCongested
      && (
        incomingAimHold
        || incomingNonAimMask !== peerEntry.lastNonAimMask
        || hasPendingReleaseMaskMismatch(peerEntry, incomingNonAimMask)
        || peerEntry.pendingPostReleaseInputs.length > 0
      )
    ) {
      // Restore accepted sequence so the buffered live state replays once calibration settles.
      bufferPostReleaseInput(peerEntry, envelope, originArrivedAtMs, hasSentAtMs);
      peerEntry.lastAcceptedInputSeq = previousAcceptedSeq;
      scheduleRecalibrationRetry(peerEntry);
      return;
    }

    if (game === 'bratdog' && envelope.turns) {
      // Recover only missing direction edges. Never synthesize a Menu or Start press.
      const lifetime = Math.min(remoteInputTimeoutMs, TURN_HISTORY_MS);
      for (const turn of envelope.turns) {
        if (turn.seq <= previousAcceptedSeq || turn.ageMs + (maxTransitMs ?? 0) >= lifetime) continue;
        const mask = (peerEntry.lastEmittedMask & ~TURN_MASK) | turn.mask;
        if (mask !== peerEntry.lastEmittedMask) emitInput(mask, 0, 0, 0, 0);
      }
    }
    peerEntry.lastInputAtMs = arrivedAtMs;

    if (switchedLiveHoldSeq && !emittedLiveHoldBoundary) {
      // Never merge two distinct aim-hold sequences when the intervening release packet was lost.
      emitInput(
        envelope.mask & ~REMOTE_ACTION.AIM_HOLD,
        envelope.moveX,
        envelope.moveY,
        0,
        0
      );
    }

    if (
      maxTransitMs !== null
      && maxTransitMs < remoteInputTimeoutMs
      && (envelope.mask & REMOTE_ACTION.AIM_HOLD) !== 0
      && (envelope.aimHoldSeq ?? 0) > 0
      && envelope.aimHoldSeq <= peerEntry.timedOutAimHoldSeq
    ) {
      // Verified fresh transit proves the player is still holding this stick across an earlier silence.
      peerEntry.reacceptedAimHoldSeq = envelope.aimHoldSeq;
    }
    const holdExpired = isTimedOutHoldSeq(peerEntry, envelope.aimHoldSeq ?? 0);
    const effectiveMask = holdExpired
      ? (envelope.mask & ~REMOTE_ACTION.AIM_HOLD)
      : envelope.mask;
    const effectiveAimX = holdExpired ? 0 : aimX;
    const effectiveAimY = holdExpired ? 0 : aimY;
    peerEntry.aimHoldActive = (effectiveMask & REMOTE_ACTION.AIM_HOLD) !== 0;
    peerEntry.activeAimHoldSeq = peerEntry.aimHoldActive ? (envelope.aimHoldSeq ?? 0) : 0;

    const incomingHoldGroupSeq = (effectiveMask & COMBINED_HOLD_MASK) !== 0
      ? (envelope.holdGroupSeq ?? 0)
      : 0;
    if (
      incomingHoldGroupSeq > 0
      && peerEntry.activeHoldGroupSeq > 0
      && incomingHoldGroupSeq !== peerEntry.activeHoldGroupSeq
      && (peerEntry.lastEmittedMask & COMBINED_HOLD_MASK) !== 0
    ) {
      // Preserve a broken combined-hold boundary even when the intervening Grip release was dropped.
      emitInput(
        effectiveMask & ~COMBINED_HOLD_MASK,
        envelope.moveX,
        envelope.moveY,
        0,
        0
      );
    }
    const matchesLast = lastEmitted !== null
      && lastEmitted.mask === effectiveMask
      && lastEmitted.moveX === envelope.moveX
      && lastEmitted.moveY === envelope.moveY
      && lastEmitted.aimX === effectiveAimX
      && lastEmitted.aimY === effectiveAimY;
    if (!matchesLast) {
      emitInput(effectiveMask, envelope.moveX, envelope.moveY, effectiveAimX, effectiveAimY);
    }
    const nextNonAimMask = effectiveMask & ~REMOTE_ACTION.AIM_HOLD;
    const nonAimChanged = nextNonAimMask !== peerEntry.lastNonAimMask;
    if (nonAimChanged) {
      peerEntry.lastNonAimMask = nextNonAimMask;
      peerEntry.lastNonAimTransitionSeq = envelope.seq;
    }
    peerEntry.lastDeliveredLiveSeq = envelope.seq;
    peerEntry.activeHoldGroupSeq = incomingHoldGroupSeq;
    for (const [seq, item] of peerEntry.pendingCalibrationReleases.entries()) {
      const releaseCleanMask = (item.release.mask ?? 0) & ~REMOTE_ACTION.AIM_HOLD;
      if ((arrivedAtMs - item.arrivedAtMs) >= remoteInputTimeoutMs) {
        peerEntry.pendingCalibrationReleases.delete(seq);
      } else if (nonAimChanged && releaseCleanMask !== nextNonAimMask) {
        peerEntry.pendingCalibrationReleases.delete(seq);
        peerEntry.lastAimReleaseSeq = Math.max(peerEntry.lastAimReleaseSeq, seq);
      }
    }
    if (deferredAwaitingCalibration || peerEntry.pendingCalibrationReleases.size > 0) {
      scheduleRecalibrationRetry(peerEntry);
    }
  }

  function replayPendingCalibrationReleases(peerEntry, probeArrivedAtMs) {
    const pendingEntries = [...peerEntry.pendingCalibrationReleases.entries()]
      .sort((first, second) => first[0] - second[0]);
    peerEntry.pendingCalibrationReleases.clear();
    for (const [seq, item] of pendingEntries) {
      if (seq <= peerEntry.lastAimReleaseSeq) continue;
      peerEntry.lastAimReleaseSeq = Math.max(peerEntry.lastAimReleaseSeq, seq);
      const waitMs = Math.max(0, probeArrivedAtMs - item.arrivedAtMs);
      if (waitMs >= remoteInputTimeoutMs) continue;
      const candidateOffset = item.arrivedAtMs - item.sentAtMs;
      if (candidateOffset < peerEntry.minClockOffsetMs) continue;
      const totalMaxAgeMs = Math.max(0, candidateOffset - peerEntry.minClockOffsetMs) + waitMs;
      if (totalMaxAgeMs >= remoteInputTimeoutMs) continue;
      const { release } = item;
      const releaseCleanMask = (release.mask ?? 0) & ~REMOTE_ACTION.AIM_HOLD;
      const hasAtSeq = Number.isSafeInteger(release.atSeq) && release.atSeq > 0;
      const predatesDeliveredLive = hasAtSeq
        ? release.atSeq <= peerEntry.lastDeliveredLiveSeq
        : peerEntry.lastDeliveredLiveSeq >= 0;
      const currentDeliveredNonAim = peerEntry.lastEmittedMask & ~REMOTE_ACTION.AIM_HOLD;
      const supersededByDeliveredActions = predatesDeliveredLive && (
        hasAtSeq
          ? (
              release.atSeq < peerEntry.lastNonAimTransitionSeq
              || releaseCleanMask !== currentDeliveredNonAim
            )
          : ((currentDeliveredNonAim & ~releaseCleanMask) !== 0)
      );
      if (supersededByDeliveredActions) continue;
      const belongsToTimedOutHold = release.holdSeq
        ? isTimedOutHoldSeq(peerEntry, release.holdSeq)
        : false;
      if (
        belongsToTimedOutHold
        || ((release.ageMs ?? 0) + totalMaxAgeMs) >= remoteInputTimeoutMs
        || (!hasAtSeq && peerEntry.lastDeliveredLiveSeq >= 0 && currentDeliveredNonAim !== releaseCleanMask)
      ) {
        continue;
      }
      const releaseGroupSeq = release.groupSeq ?? 0;
      if (
        releaseGroupSeq > 0
        && peerEntry.activeHoldGroupSeq > 0
        && releaseGroupSeq !== peerEntry.activeHoldGroupSeq
        && (peerEntry.lastEmittedMask & COMBINED_HOLD_MASK) !== 0
      ) {
        const neutralMask = releaseCleanMask & ~COMBINED_HOLD_MASK;
        recordEmission(
          peerEntry,
          neutralMask,
          peerEntry.lastEmittedMoveX,
          peerEntry.lastEmittedMoveY,
          0,
          0
        );
      }
      if (release.aimX !== 0 || release.aimY !== 0) {
        recordEmission(
          peerEntry,
          releaseCleanMask | REMOTE_ACTION.AIM_HOLD,
          peerEntry.lastEmittedMoveX,
          peerEntry.lastEmittedMoveY,
          release.aimX,
          release.aimY
        );
      }
      if (release.centered === true) {
        recordEmission(
          peerEntry,
          releaseCleanMask | REMOTE_ACTION.AIM_HOLD,
          peerEntry.lastEmittedMoveX,
          peerEntry.lastEmittedMoveY,
          0,
          0
        );
      }
      recordEmission(
        peerEntry,
        releaseCleanMask,
        peerEntry.lastEmittedMoveX,
        peerEntry.lastEmittedMoveY,
        0,
        0
      );
      peerEntry.lastInputAtMs = probeArrivedAtMs;
      if (releaseCleanMask !== peerEntry.lastNonAimMask) {
        peerEntry.lastNonAimMask = releaseCleanMask;
        if (hasAtSeq) {
          peerEntry.lastNonAimTransitionSeq = Math.max(
            peerEntry.lastNonAimTransitionSeq,
            release.atSeq
          );
        }
      }
      if ((releaseCleanMask & COMBINED_HOLD_MASK) === 0) {
        peerEntry.activeHoldGroupSeq = 0;
      } else if (releaseGroupSeq > 0) {
        peerEntry.activeHoldGroupSeq = releaseGroupSeq;
      }
    }
  }

  function replayPendingPostReleaseInputs(peerEntry, replayAtMs, suppressedReleaseSeqs = null) {
    const buffered = peerEntry.pendingPostReleaseInputs.splice(0);
    for (const item of buffered) {
      if (item.envelope.seq <= peerEntry.lastAcceptedInputSeq) continue;
      const waitMs = Math.max(0, replayAtMs - item.arrivedAtMs);
      if (waitMs >= remoteInputTimeoutMs) continue;
      if (peerEntry.clockCalibrated && item.hasSentAtMs) {
        const candidateOffset = item.arrivedAtMs - item.envelope.sentAtMs;
        if (candidateOffset < peerEntry.minClockOffsetMs) continue;
        const totalMaxAgeMs = Math.max(0, candidateOffset - peerEntry.minClockOffsetMs) + waitMs;
        if (totalMaxAgeMs < remoteInputTimeoutMs) {
          applyAcceptedInput(
            peerEntry,
            item.envelope,
            replayAtMs,
            true,
            totalMaxAgeMs,
            suppressedReleaseSeqs,
            item.arrivedAtMs
          );
        }
      } else {
        applyAcceptedInput(
          peerEntry,
          item.envelope,
          replayAtMs,
          item.hasSentAtMs,
          null,
          suppressedReleaseSeqs,
          item.arrivedAtMs
        );
      }
    }
  }

  function replayPendingRecalibrationInputs(peerEntry, probeArrivedAtMs) {
    const buffered = peerEntry.pendingRecalibrationInputs.splice(0);
    for (const item of buffered) {
      if (item.envelope.seq <= peerEntry.lastAcceptedInputSeq) continue;
      const waitMs = Math.max(0, probeArrivedAtMs - item.arrivedAtMs);
      if (waitMs >= remoteInputTimeoutMs) continue;
      const candidateOffset = item.arrivedAtMs - item.envelope.sentAtMs;
      if (candidateOffset < peerEntry.minClockOffsetMs) continue;
      const candidateMaxTransit = Math.max(0, candidateOffset - peerEntry.minClockOffsetMs);
      // Verify conservative total age at replay time, including RTT uncertainty and wait.
      const totalMaxAgeMs = candidateMaxTransit + waitMs;
      if (totalMaxAgeMs < remoteInputTimeoutMs) {
        applyAcceptedInput(peerEntry, item.envelope, probeArrivedAtMs, true, totalMaxAgeMs);
      }
    }
  }

  function handlePeerChannelMessage(peerEntry, envelope) {
    if (peers.get(peerEntry.peerId) !== peerEntry) return;
    if (envelope.t === 'heartbeat') {
      const arrivedAtMs = now();
      if (Number.isSafeInteger(envelope.timestamp) && envelope.timestamp >= 0) {
        const repliedProbeId = Number.isSafeInteger(envelope.replyTo) ? envelope.replyTo : null;
        if (repliedProbeId !== null) {
          const sentAtMs = peerEntry.inFlightProbes.get(repliedProbeId);
          if (sentAtMs === undefined) {
            return;
          }
          for (const id of [...peerEntry.inFlightProbes.keys()]) {
            if (id <= repliedProbeId) {
              peerEntry.inFlightProbes.delete(id);
            }
          }
          const rttMs = arrivedAtMs - sentAtMs;
          if (repliedProbeId !== peerEntry.pendingProbeId) {
            if (rttMs >= remoteInputTimeoutMs) {
              peerEntry.lastProbeRttMs = rttMs;
              peerEntry.lastProbeRttAtMs = arrivedAtMs;
            }
            return;
          }
          peerEntry.pendingProbeId = null;
          peerEntry.probeSentAtMs = null;
          if (sentAtMs < peerEntry.calibrationAnomalyAtMs) {
            // A newer clock anomaly arrived after this probe left; sample the new epoch first.
            peerEntry.probeRetryDelayMs = probeRetryIntervalMs;
            sendClockProbe(peerEntry, arrivedAtMs, { isRetry: false });
            scheduleRecalibrationRetry(peerEntry);
            return;
          }
          peerEntry.probeRetryDelayMs = probeRetryIntervalMs;
          peerEntry.probeTriggerOffsetMs = null;
          if (rttMs >= 0) {
            peerEntry.lastProbeRttMs = rttMs;
            peerEntry.lastProbeRttAtMs = arrivedAtMs;
          }
          if (rttMs >= 0 && rttMs < remoteInputTimeoutMs) {
            // Cristian's bounds: RTT < timeout proves one-way transit < timeout,
            // separating a guest clock step from sustained network congestion.
            peerEntry.minClockOffsetMs =
              (arrivedAtMs - rttMs) - envelope.timestamp - CLOCK_QUANTIZATION_MS;
            peerEntry.maxClockOffsetMs =
              arrivedAtMs - envelope.timestamp + CLOCK_QUANTIZATION_MS;
            peerEntry.clockCalibrated = true;
            clearRecalibrationTimer(peerEntry);
            replayPendingCalibrationReleases(peerEntry, arrivedAtMs);
            replayPendingPostReleaseInputs(peerEntry, arrivedAtMs);
            replayPendingRecalibrationInputs(peerEntry, arrivedAtMs);
          }
          return;
        }
        recordGuestTimestamp(peerEntry, arrivedAtMs, envelope.timestamp);
      }
      return;
    }
    if (envelope.t === 'identity') {
      onGuestIdentity(peerEntry.peerId, envelope);
      return;
    }
    if (envelope.t !== 'input') return;
    if (envelope.seq <= peerEntry.lastInputSeq) return;
    peerEntry.lastInputSeq = envelope.seq;
    const arrivedAtMs = now();
    expireStalePendingCalibration(peerEntry, arrivedAtMs);
    const hasSentAtMs = Number.isSafeInteger(envelope.sentAtMs) && envelope.sentAtMs >= 0;
    const hasPendingReleases = (Array.isArray(envelope.aimReleases) && envelope.aimReleases.length > 0)
      || (envelope.aimReleaseSeq ?? 0) > peerEntry.lastAimReleaseSeq;
    let maxTransitMs = null;
    let packetTransitExpired = false;
    if (hasSentAtMs) {
      const transit = recordGuestTimestamp(peerEntry, arrivedAtMs, envelope.sentAtMs, hasPendingReleases);
      maxTransitMs = transit.maxTransitMs;
      packetTransitExpired = transit.minTransitMs !== null && transit.minTransitMs >= remoteInputTimeoutMs;
    }
    if (packetTransitExpired) {
      // Buffer briefly so a digital tap sent during a backward clock-step recalibration
      // can replay once a healthy replacement RTT probe succeeds.
      peerEntry.pendingRecalibrationInputs = peerEntry.pendingRecalibrationInputs.filter(
        (item) => (arrivedAtMs - item.arrivedAtMs) < remoteInputTimeoutMs
      );
      peerEntry.pendingRecalibrationInputs.push({ envelope, arrivedAtMs });
      if (peerEntry.pendingRecalibrationInputs.length > MAX_PENDING_RECALIBRATION_INPUTS) {
        peerEntry.pendingRecalibrationInputs.splice(
          0,
          peerEntry.pendingRecalibrationInputs.length - MAX_PENDING_RECALIBRATION_INPUTS
        );
      }
      if (
        peerEntry.aimHoldActive
        && peerEntry.lastInputAtMs !== null
        && (arrivedAtMs - peerEntry.lastInputAtMs) >= remoteInputTimeoutMs
      ) {
        expireActiveAimHold(peerEntry);
      }
      scheduleRecalibrationRetry(peerEntry);
      return;
    }
    peerEntry.pendingRecalibrationInputs.length = 0;
    if (peerEntry.pendingCalibrationReleases.size === 0) {
      clearRecalibrationTimer(peerEntry);
    }
    applyAcceptedInput(peerEntry, envelope, arrivedAtMs, hasSentAtMs, maxTransitMs);
  }

  function syncPeers(seatEntries) {
    const activePeerIds = new Set(seatEntries.map((entry) => entry.peerId));

    for (const [peerId, peerEntry] of peers.entries()) {
      if (activePeerIds.has(peerId)) continue;
      clearRecalibrationTimer(peerEntry);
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
        lastAcceptedInputSeq: -1,
        lastInterruption: 0,
        lastAimReleaseSeq: 0,
        lastEmittedMask: 0,
        lastEmittedMoveX: 0,
        lastEmittedMoveY: 0,
        lastEmittedAimX: 0,
        lastEmittedAimY: 0,
        lastDeliveredLiveSeq: -1,
        lastNonAimMask: 0,
        lastNonAimTransitionSeq: -1,
        activeHoldGroupSeq: 0,
        pendingRecalibrationInputs: [],
        pendingCalibrationReleases: new Map(),
        pendingPostReleaseInputs: [],
        lastProbeRttMs: null,
        lastProbeRttAtMs: null,
        recalibrationTimerId: null,
        lastInputAtMs: null,
        connectedAtMs: now(),
        clockCalibrated: false,
        minClockOffsetMs: null,
        maxClockOffsetMs: null,
        nextProbeId: 0,
        pendingProbeId: null,
        probeSentAtMs: null,
        inFlightProbes: new Map(),
        probeRetryDelayMs: probeRetryIntervalMs,
        probeTriggerOffsetMs: null,
        calibrationAnomalyAtMs: 0,
        aimHoldActive: false,
        activeAimHoldSawDeflection: false,
        lastDeflectedAimX: 0,
        lastDeflectedAimY: 0,
        activeAimHoldSeq: 0,
        timedOutAimHoldSeq: 0,
        reacceptedAimHoldSeq: 0,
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
          if (
            (mode === 'webrtc' || mode === 'relay')
            && !peerEntry.clockCalibrated
            && peerEntry.pendingProbeId === null
          ) {
            sendClockProbe(peerEntry, now());
          }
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
      clearRecalibrationTimer(peerEntry);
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

  function kickSeat(seat, peerId) {
    return sendSocketEnvelope(createHostControlEnvelope('kick', seat, peerId));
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
