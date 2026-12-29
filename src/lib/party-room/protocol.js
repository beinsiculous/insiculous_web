// Shared wire protocol, room-code rules, and envelope validators for browser party rooms.
//
// Imported by both the Cloudflare Worker (worker/) and the browser transport modules
// (src/lib/party-room/) so wire validation lives in one place.
//
// A guest says who they are with `identity`, again and again until the host answers with an
// `identity-reply` to that `seq`. A reply's `revision` grows, so a late one cannot undo a newer one.
//
// DRY twin with the insiculous_2d Rust engine:
//   - REMOTE_ACTION bitmasks and DEFAULT_REMOTE_INPUT_TIMEOUT_MS mirror
//     insiculous_2d/crates/input/src/remote.rs (REMOTE_ACTION_*, REMOTE_ACTION_KNOWN_MASK,
//     DEFAULT_REMOTE_INPUT_TIMEOUT_SECONDS).
//   - ROOM_PROTOCOL_VERSION, ROOM_CUE_EVENT, and cue payload fields mirror
//     insiculous_2d/crates/engine_core/src/room_cue.rs (ROOM_PROTOCOL_VERSION,
//     ROOM_CUE_EVENT, RoomCue, RoomCueKind).
// Change one side, change the other.

import { isPlayerColor, parseLook, parsePlayerCode } from '../shared/player-code.js';

export const ROOM_PROTOCOL_VERSION = 1;
export const ROOM_CUE_EVENT = 'insiculous-room-cue';

// Digital-only movement bits: senders must never set MOVE_* bits by thresholding
// analog axes (moveX / moveY), so analog sticks keep full granularity in the engine.
export const REMOTE_ACTION = Object.freeze({
  MOVE_UP: 1 << 0,
  MOVE_DOWN: 1 << 1,
  MOVE_LEFT: 1 << 2,
  MOVE_RIGHT: 1 << 3,
  ACTION_1: 1 << 4,
  ACTION_2: 1 << 5,
  ACTION_3: 1 << 6,
  ACTION_4: 1 << 7,
  MENU: 1 << 8,
  CANCEL: 1 << 9,
  SELECT: 1 << 10,
  // The engine's REMOTE_ACTION_CUSTOM: a game's own four directions beside movement.
  AIM_LEFT: 1 << 11,
  AIM_RIGHT: 1 << 12,
  AIM_DOWN: 1 << 13,
  AIM_UP: 1 << 14,
  // Held while a right aim stick is engaged past its dead zone, distinct from ACTION_1.
  AIM_HOLD: 1 << 15,
  KNOWN_MASK: (1 << 16) - 1,
});

export const DEFAULT_REMOTE_INPUT_TIMEOUT_MS = 500;
export const INPUT_HEARTBEAT_INTERVAL_MS = 200;

// 32 unambiguous uppercase symbols (excludes 0/O and 1/I) so random bytes map
// uniformly with `byte & 31` (modulo bias = 0).
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 5;
export const MIN_ROOM_CODE_LENGTH = 4;
export const MAX_ROOM_CODE_LENGTH = 6;

export const MIN_ROOM_SEATS = 2;
export const MAX_ROOM_SEATS = 8;
export const MAX_PEER_CONNECTIONS_PER_ROOM = 16;
export const MAX_PAYLOAD_BYTES = 16384;
export const MAX_ATTACHMENT_BYTES = 1800;

const MAX_GAME_SLUG_LENGTH = 48;
const MAX_TITLE_LENGTH = 48;
const MAX_LAYOUT_LENGTH = 32;
const MAX_ACTION_LABEL_LENGTH = 24;
const MAX_CONTROLLER_ACTIONS = 8;
const MAX_AIM_RELEASE_HISTORY = 4;
export const MAX_WIRE_AIM_RELEASES = 16;
// Two quick turns may each have a separate lift between snapshots.
export const MAX_RECENT_TURNS = 4;
export const TURN_HISTORY_MS = 350;
const MAX_CUE_PATTERN_LENGTH = 32;
const MAX_CUE_LABEL_LENGTH = 64;
const MAX_PEER_ID_LENGTH = 32;
const MAX_ERROR_MESSAGE_LENGTH = 160;

const ROOM_CODE_PATTERN = new RegExp(
  `^[${ROOM_CODE_ALPHABET}]{${MIN_ROOM_CODE_LENGTH},${MAX_ROOM_CODE_LENGTH}}$`
);
const GAME_SLUG_PATTERN = /^[a-z0-9-]{0,48}$/;
const LAYOUT_PATTERN = /^[a-z0-9-]{1,32}$/;
const COLOR_HEX_PATTERN = /^#[0-9A-Fa-f]{6}$/;
const PEER_ID_PATTERN = /^[a-zA-Z0-9_-]{1,32}$/;

export const SIGNAL_TYPES = Object.freeze(['offer', 'answer', 'ice']);
export const HOST_CONTROL_ACTIONS = Object.freeze(['lock', 'unlock', 'kick', 'end']);
export const ROOM_CLOSE_REASONS = Object.freeze(['host-left', 'host-ended', 'kicked']);
export const GUEST_TO_HOST_CHANNEL_TYPES = Object.freeze(['input', 'heartbeat', 'identity']);
export const HOST_TO_GUEST_CHANNEL_TYPES = Object.freeze(['cue', 'seat', 'heartbeat', 'frame', 'private', 'identity-reply']);
export const IDENTITY_RESULTS = Object.freeze(['accepted', 'code-taken']);

const TEXT_ENCODER = new TextEncoder();

export function utf8ByteLength(text) {
  return TEXT_ENCODER.encode(text).length;
}

export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampString(value, maxLength) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

export function sanitizeAxis(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value > 1) return 1;
  if (value < -1) return -1;
  return value === 0 ? 0 : value;
}

export function sanitizeActionMask(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return 0;
  return (value >>> 0) & REMOTE_ACTION.KNOWN_MASK;
}

export function isValidSeat(value, maxSeats = MAX_ROOM_SEATS) {
  return Number.isInteger(value) && value >= 0 && value < maxSeats;
}

export function clampMaxSeats(value) {
  if (typeof value !== 'number' || !Number.isInteger(value)) return MIN_ROOM_SEATS;
  if (value < MIN_ROOM_SEATS) return MIN_ROOM_SEATS;
  if (value > MAX_ROOM_SEATS) return MAX_ROOM_SEATS;
  return value;
}

export function normalizeRoomCode(rawCode) {
  if (typeof rawCode !== 'string') return null;
  const cleaned = rawCode.trim().toUpperCase().replace(/[\s-]+/g, '');
  if (!ROOM_CODE_PATTERN.test(cleaned)) return null;
  return cleaned;
}

export function generateRoomCode(getRandomBytes) {
  const randomBytes = new Uint8Array(ROOM_CODE_LENGTH);
  if (typeof getRandomBytes === 'function') {
    getRandomBytes(randomBytes);
  } else {
    crypto.getRandomValues(randomBytes);
  }
  let code = '';
  for (let index = 0; index < ROOM_CODE_LENGTH; index += 1) {
    code += ROOM_CODE_ALPHABET[randomBytes[index] & 31];
  }
  return code;
}

export function generatePeerId(getRandomBytes) {
  const randomBytes = new Uint8Array(6);
  if (typeof getRandomBytes === 'function') {
    getRandomBytes(randomBytes);
  } else {
    crypto.getRandomValues(randomBytes);
  }
  let hex = '';
  for (let index = 0; index < randomBytes.length; index += 1) {
    hex += randomBytes[index].toString(16).padStart(2, '0');
  }
  return `peer_${hex}`;
}

export function sanitizeGameSlug(rawGame) {
  if (typeof rawGame !== 'string') return '';
  const cleaned = rawGame.trim().toLowerCase().slice(0, MAX_GAME_SLUG_LENGTH);
  return GAME_SLUG_PATTERN.test(cleaned) ? cleaned : '';
}

export function sanitizeControllerDescriptor(rawController) {
  if (!isPlainObject(rawController)) return null;

  const rawLayout = clampString(rawController.layout, MAX_LAYOUT_LENGTH).toLowerCase();
  const layout = LAYOUT_PATTERN.test(rawLayout) ? rawLayout : 'dpad-action';
  const title = clampString(rawController.title, MAX_TITLE_LENGTH);
  const actions = [];

  if (Array.isArray(rawController.actions)) {
    for (const rawEntry of rawController.actions) {
      if (actions.length >= MAX_CONTROLLER_ACTIONS) break;
      if (!isPlainObject(rawEntry)) continue;
      const actionName = clampString(rawEntry.action, MAX_LAYOUT_LENGTH);
      const label = clampString(rawEntry.label, MAX_ACTION_LABEL_LENGTH);
      if (!actionName || !label) continue;
      actions.push({ action: actionName, label });
    }
  }

  return {
    layout,
    ...(title ? { title } : {}),
    ...(rawController.analogAim === true ? { analogAim: true } : {}),
    actions,
  };
}

function sanitizeAimReleases(rawReleases) {
  if (!Array.isArray(rawReleases) || rawReleases.length > MAX_WIRE_AIM_RELEASES) return [];
  const entries = [];
  for (const rawEntry of rawReleases) {
    if (!isPlainObject(rawEntry)) continue;
    if (!Number.isSafeInteger(rawEntry.seq) || rawEntry.seq <= 0) continue;
    const entry = {
      seq: rawEntry.seq,
      aimX: sanitizeAxis(rawEntry.aimX),
      aimY: sanitizeAxis(rawEntry.aimY),
      mask: sanitizeActionMask(rawEntry.mask ?? 0) & ~REMOTE_ACTION.AIM_HOLD,
    };
    if (rawEntry.centered === true) {
      entry.centered = true;
    }
    if (Number.isSafeInteger(rawEntry.ageMs) && rawEntry.ageMs >= 0) {
      entry.ageMs = rawEntry.ageMs;
    }
    if (Number.isSafeInteger(rawEntry.holdSeq) && rawEntry.holdSeq > 0) {
      entry.holdSeq = rawEntry.holdSeq;
    }
    if (Number.isSafeInteger(rawEntry.groupSeq) && rawEntry.groupSeq > 0) {
      entry.groupSeq = rawEntry.groupSeq;
    }
    if (Number.isSafeInteger(rawEntry.atSeq) && rawEntry.atSeq > 0) {
      entry.atSeq = rawEntry.atSeq;
    }
    entries.push(entry);
  }
  entries.sort((first, second) => first.seq - second.seq);
  const unique = [];
  for (const entry of entries) {
    const previous = unique.at(-1);
    if (previous && previous.seq === entry.seq) {
      unique[unique.length - 1] = entry;
    } else {
      unique.push(entry);
    }
  }
  return unique.length > MAX_AIM_RELEASE_HISTORY
    ? unique.slice(unique.length - MAX_AIM_RELEASE_HISTORY)
    : unique;
}

export const TURN_MASK = REMOTE_ACTION.MOVE_UP | REMOTE_ACTION.MOVE_DOWN
  | REMOTE_ACTION.MOVE_LEFT | REMOTE_ACTION.MOVE_RIGHT;

function recentTurns(raw) {
  if (!Array.isArray(raw.turns) || raw.turns.length > MAX_RECENT_TURNS) return [];
  const turns = [];
  for (const entry of raw.turns) {
    if (!Number.isSafeInteger(entry?.seq) || entry.seq <= (turns.at(-1)?.seq ?? 0) || entry.seq >= raw.seq
      || !Number.isSafeInteger(entry.mask) || (entry.mask & TURN_MASK) !== entry.mask
      || !Number.isSafeInteger(entry.ageMs) || entry.ageMs < 0 || entry.ageMs >= TURN_HISTORY_MS
      || entry.ageMs > (turns.at(-1)?.ageMs ?? TURN_HISTORY_MS)) return [];
    turns.push({ seq: entry.seq, mask: entry.mask, ageMs: entry.ageMs });
  }
  return turns;
}

export function createInputEnvelope({
  seat,
  actionMask,
  moveX = 0,
  moveY = 0,
  aimX = 0,
  aimY = 0,
  aimHoldSeq = 0,
  holdGroupSeq = 0,
  interruptedAtSeq = 0,
  aimReleaseSeq = 0,
  releaseAimX = 0,
  releaseAimY = 0,
  releaseCentered = false,
  aimReleases,
  sentAtMs,
  releaseAgeMs,
  sequence = 0,
}) {
  const sanitizedMask = sanitizeActionMask(actionMask);
  const envelope = {
    v: ROOM_PROTOCOL_VERSION,
    t: 'input',
    seat: isValidSeat(seat) ? seat : 0,
    mask: sanitizedMask,
    moveX: sanitizeAxis(moveX),
    moveY: sanitizeAxis(moveY),
    aimX: sanitizeAxis(aimX),
    aimY: sanitizeAxis(aimY),
    seq: Number.isInteger(sequence) && sequence >= 0 ? sequence : 0,
  };
  if (
    (sanitizedMask & REMOTE_ACTION.AIM_HOLD) !== 0
    && Number.isSafeInteger(aimHoldSeq)
    && aimHoldSeq > 0
  ) {
    envelope.aimHoldSeq = aimHoldSeq;
  }
  if (
    (sanitizedMask & (REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD)) !== 0
    && Number.isSafeInteger(holdGroupSeq)
    && holdGroupSeq > 0
  ) {
    envelope.holdGroupSeq = holdGroupSeq;
  }
  if (Number.isSafeInteger(interruptedAtSeq) && interruptedAtSeq > 0 && interruptedAtSeq <= envelope.seq) {
    envelope.interruptedAtSeq = interruptedAtSeq;
  }
  if (Number.isSafeInteger(sentAtMs) && sentAtMs >= 0) {
    envelope.sentAtMs = sentAtMs;
  }
  if (Number.isInteger(aimReleaseSeq) && aimReleaseSeq > 0) {
    envelope.aimReleaseSeq = aimReleaseSeq;
    envelope.releaseAimX = sanitizeAxis(releaseAimX);
    envelope.releaseAimY = sanitizeAxis(releaseAimY);
    if (releaseCentered === true) {
      envelope.releaseCentered = true;
    }
    if (Number.isSafeInteger(releaseAgeMs) && releaseAgeMs >= 0) {
      envelope.releaseAgeMs = releaseAgeMs;
    }
  }
  const sanitizedReleases = sanitizeAimReleases(aimReleases);
  if (sanitizedReleases.length > 0) {
    envelope.aimReleases = sanitizedReleases;
  }
  return envelope;
}

export function createHeartbeatEnvelope(timestamp = Date.now(), options = {}) {
  const envelope = {
    v: ROOM_PROTOCOL_VERSION,
    t: 'heartbeat',
    timestamp: Number.isFinite(timestamp) && timestamp >= 0 ? Math.floor(timestamp) : 0,
  };
  if (Number.isSafeInteger(options?.probeId) && options.probeId > 0) {
    envelope.probeId = options.probeId;
  }
  if (Number.isSafeInteger(options?.replyTo) && options.replyTo > 0) {
    envelope.replyTo = options.replyTo;
  }
  return envelope;
}

/** Who a guest is: their code, and the color id and look they saved, or null for either. */
export function createIdentityEnvelope({ seq, code, color, look }) {
  return { v: ROOM_PROTOCOL_VERSION, t: 'identity', seq, code, color: color ?? null, look: look ?? null };
}

export function createHostInitEnvelope({ maxSeats = MIN_ROOM_SEATS, hostPlaysLocally = true, game = '', controller = null }) {
  return {
    v: ROOM_PROTOCOL_VERSION,
    t: 'host-init',
    maxSeats: clampMaxSeats(maxSeats),
    hostPlaysLocally: Boolean(hostPlaysLocally),
    game: sanitizeGameSlug(game),
    controller: sanitizeControllerDescriptor(controller),
  };
}

/** A kick names the guest too, so it cannot reach someone who has just taken the seat. */
export function createHostControlEnvelope(action, seat, peerId) {
  const envelope = {
    v: ROOM_PROTOCOL_VERSION,
    t: 'host-control',
    action,
  };
  if (action === 'kick') {
    envelope.seat = seat;
    if (peerId !== undefined) envelope.peerId = peerId;
  }
  return envelope;
}

export function createSignalEnvelope({ targetPeerId, signalType, payload, fromPeerId, fromSeat }) {
  const envelope = {
    v: ROOM_PROTOCOL_VERSION,
    t: 'signal',
    targetPeerId,
    signalType,
    payload,
  };
  if (fromPeerId !== undefined) envelope.fromPeerId = fromPeerId;
  if (fromSeat !== undefined) envelope.fromSeat = fromSeat;
  return envelope;
}

export function createRelayEnvelope({ targetPeerId, targetSeat, payload, fromPeerId, fromSeat }) {
  const envelope = {
    v: ROOM_PROTOCOL_VERSION,
    t: 'relay',
    payload,
  };
  if (targetPeerId !== undefined) envelope.targetPeerId = targetPeerId;
  if (targetSeat !== undefined) envelope.targetSeat = targetSeat;
  if (fromPeerId !== undefined) envelope.fromPeerId = fromPeerId;
  if (fromSeat !== undefined) envelope.fromSeat = fromSeat;
  return envelope;
}

/** TURN servers for the connection to one peer, with the pass that only its two ends may hold. */
export function createIceServersEnvelope(peerId, iceServers) {
  return {
    v: ROOM_PROTOCOL_VERSION,
    t: 'ice-servers',
    peerId,
    iceServers,
  };
}

function isTurnServer(server) {
  return isPlainObject(server)
    && typeof server.username === 'string'
    && typeof server.credential === 'string'
    && Array.isArray(server.urls)
    && server.urls.length > 0
    && server.urls.every((url) => typeof url === 'string' && /^turns?:/.test(url));
}

export function createErrorEnvelope(code, message) {
  return {
    v: ROOM_PROTOCOL_VERSION,
    t: 'error',
    code: clampString(code, MAX_LAYOUT_LENGTH) || 'invalid-message',
    message: clampString(message, MAX_ERROR_MESSAGE_LENGTH) || 'Invalid room message.',
  };
}

function validateCueEnvelope(raw) {
  if (!isValidSeat(raw.seat)) {
    return { ok: false, error: 'Cue seat must be an integer between 0 and 7.' };
  }
  if (raw.cue === 'haptic') {
    const pattern = clampString(raw.pattern, MAX_CUE_PATTERN_LENGTH);
    if (!pattern) return { ok: false, error: 'Haptic cue requires a non-empty pattern.' };
    return {
      ok: true,
      message: {
        v: ROOM_PROTOCOL_VERSION,
        t: 'cue',
        seat: raw.seat,
        cue: 'haptic',
        pattern,
      },
    };
  }
  if (raw.cue === 'identity') {
    const label = clampString(raw.label, MAX_CUE_LABEL_LENGTH);
    if (!label) return { ok: false, error: 'Identity cue requires a non-empty label.' };
    if (typeof raw.color_hex !== 'string' || !COLOR_HEX_PATTERN.test(raw.color_hex)) {
      return { ok: false, error: 'Identity cue requires a #RRGGBB color_hex.' };
    }
    return {
      ok: true,
      message: {
        v: ROOM_PROTOCOL_VERSION,
        t: 'cue',
        seat: raw.seat,
        cue: 'identity',
        label,
        color_hex: raw.color_hex,
      },
    };
  }
  return { ok: false, error: 'Unsupported cue kind.' };
}

function validateChannelEnvelopeObject(raw) {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Envelope must be a JSON object.' };
  }
  if (raw.v !== ROOM_PROTOCOL_VERSION) {
    return { ok: false, error: `Unsupported protocol version: ${String(raw.v)}.` };
  }

  switch (raw.t) {
    case 'input': {
      if (!isValidSeat(raw.seat)) {
        return { ok: false, error: 'Input seat must be an integer between 0 and 7.' };
      }
      if (!Number.isInteger(raw.seq) || raw.seq < 0) {
        return { ok: false, error: 'Input seq must be a non-negative integer.' };
      }
      if (typeof raw.mask !== 'number' || !Number.isInteger(raw.mask) || raw.mask < 0) {
        return { ok: false, error: 'Input mask must be a non-negative integer.' };
      }
      const message = {
        v: ROOM_PROTOCOL_VERSION,
        t: 'input',
        seat: raw.seat,
        mask: sanitizeActionMask(raw.mask),
        moveX: sanitizeAxis(raw.moveX),
        moveY: sanitizeAxis(raw.moveY),
        aimX: sanitizeAxis(raw.aimX),
        aimY: sanitizeAxis(raw.aimY),
        seq: raw.seq,
      };
      if (
        (message.mask & REMOTE_ACTION.AIM_HOLD) !== 0
        && Number.isSafeInteger(raw.aimHoldSeq)
        && raw.aimHoldSeq > 0
      ) {
        message.aimHoldSeq = raw.aimHoldSeq;
      }
      if (
        (message.mask & (REMOTE_ACTION.ACTION_1 | REMOTE_ACTION.AIM_HOLD)) !== 0
        && Number.isSafeInteger(raw.holdGroupSeq)
        && raw.holdGroupSeq > 0
      ) {
        message.holdGroupSeq = raw.holdGroupSeq;
      }
      if (Number.isSafeInteger(raw.interruptedAtSeq) && raw.interruptedAtSeq > 0 && raw.interruptedAtSeq <= raw.seq) {
        message.interruptedAtSeq = raw.interruptedAtSeq;
      }
      if (Number.isSafeInteger(raw.sentAtMs) && raw.sentAtMs >= 0) {
        message.sentAtMs = raw.sentAtMs;
        const turns = recentTurns(raw);
        if (turns.length) message.turns = turns;
      }
      if (Number.isInteger(raw.aimReleaseSeq) && raw.aimReleaseSeq > 0) {
        message.aimReleaseSeq = raw.aimReleaseSeq;
        message.releaseAimX = sanitizeAxis(raw.releaseAimX);
        message.releaseAimY = sanitizeAxis(raw.releaseAimY);
        if (raw.releaseCentered === true) {
          message.releaseCentered = true;
        }
        if (Number.isSafeInteger(raw.releaseAgeMs) && raw.releaseAgeMs >= 0) {
          message.releaseAgeMs = raw.releaseAgeMs;
        }
      }
      if (Array.isArray(raw.aimReleases) && raw.aimReleases.length > MAX_WIRE_AIM_RELEASES) {
        return { ok: false, error: `Input aimReleases exceeds ${MAX_WIRE_AIM_RELEASES} entry limit.` };
      }
      const sanitizedReleases = sanitizeAimReleases(raw.aimReleases);
      if (sanitizedReleases.length > 0) {
        message.aimReleases = sanitizedReleases;
      }
      return { ok: true, message };
    }

    case 'cue':
      return validateCueEnvelope(raw);

    case 'identity': {
      const code = parsePlayerCode(raw.code);
      if (!Number.isSafeInteger(raw.seq) || raw.seq < 0 || code === null) {
        return { ok: false, error: 'Identity requires a non-negative integer seq and a player code.' };
      }
      const color = isPlayerColor(raw.color) ? raw.color : null;
      return { ok: true, message: createIdentityEnvelope({ seq: raw.seq, code, color, look: parseLook(raw.look) }) };
    }

    case 'identity-reply': {
      const code = parsePlayerCode(raw.code);
      const isCounted = [raw.seq, raw.revision].every((number) => Number.isSafeInteger(number) && number >= 0);
      if (!isCounted || code === null || !IDENTITY_RESULTS.includes(raw.result)) {
        return { ok: false, error: 'Identity reply requires a seq, a revision, a result and a player code.' };
      }
      return {
        ok: true,
        message: {
          v: ROOM_PROTOCOL_VERSION,
          t: 'identity-reply',
          seq: raw.seq,
          revision: raw.revision,
          result: raw.result,
          code,
          color: isPlayerColor(raw.color) ? raw.color : null,
        },
      };
    }

    case 'heartbeat': {
      const timestamp = typeof raw.timestamp === 'number' && Number.isFinite(raw.timestamp) && raw.timestamp >= 0
        ? Math.floor(raw.timestamp)
        : 0;
      const message = {
        v: ROOM_PROTOCOL_VERSION,
        t: 'heartbeat',
        timestamp,
      };
      if (Number.isSafeInteger(raw.probeId) && raw.probeId > 0) {
        message.probeId = raw.probeId;
      }
      if (Number.isSafeInteger(raw.replyTo) && raw.replyTo > 0) {
        message.replyTo = raw.replyTo;
      }
      return {
        ok: true,
        message,
      };
    }

    case 'seat': {
      if (raw.seat !== null && !isValidSeat(raw.seat)) {
        return { ok: false, error: 'Seat announcement must carry a valid seat or null.' };
      }
      return {
        ok: true,
        message: {
          v: ROOM_PROTOCOL_VERSION,
          t: 'seat',
          seat: raw.seat,
          locked: Boolean(raw.locked),
          maxSeats: clampMaxSeats(raw.maxSeats),
          hostPlaysLocally: raw.hostPlaysLocally !== false,
          game: sanitizeGameSlug(raw.game),
          controller: sanitizeControllerDescriptor(raw.controller),
        },
      };
    }

    // Stage 2 forward-compatible types: accepted on the same versioned pipe.
    case 'frame': {
      if (!Number.isInteger(raw.seq) || raw.seq < 0) {
        return { ok: false, error: 'Frame seq must be a non-negative integer.' };
      }
      if (!isPlainObject(raw.snapshot)) {
        return { ok: false, error: 'Frame envelope requires a snapshot object.' };
      }
      return {
        ok: true,
        message: {
          v: ROOM_PROTOCOL_VERSION,
          t: 'frame',
          seq: raw.seq,
          snapshot: raw.snapshot,
        },
      };
    }

    case 'private': {
      if (!isValidSeat(raw.seat)) {
        return { ok: false, error: 'Private envelope requires a valid target seat.' };
      }
      if (!isPlainObject(raw.data)) {
        return { ok: false, error: 'Private envelope requires a data object.' };
      }
      return {
        ok: true,
        message: {
          v: ROOM_PROTOCOL_VERSION,
          t: 'private',
          seat: raw.seat,
          data: raw.data,
        },
      };
    }

    default:
      return null;
  }
}

export function validateEnvelopeObject(raw) {
  const channelResult = validateChannelEnvelopeObject(raw);
  if (channelResult !== null) return channelResult;

  if (!isPlainObject(raw) || raw.v !== ROOM_PROTOCOL_VERSION) {
    return { ok: false, error: 'Envelope must be a version 1 JSON object.' };
  }

  switch (raw.t) {
    case 'host-init':
      return {
        ok: true,
        message: createHostInitEnvelope({
          maxSeats: raw.maxSeats,
          hostPlaysLocally: raw.hostPlaysLocally !== false,
          game: raw.game,
          controller: raw.controller,
        }),
      };

    case 'host-control': {
      if (!HOST_CONTROL_ACTIONS.includes(raw.action)) {
        return { ok: false, error: 'Unsupported host-control action.' };
      }
      if (raw.action === 'kick') {
        if (!isValidSeat(raw.seat)) {
          return { ok: false, error: 'Kick requires a valid integer seat.' };
        }
        if (raw.peerId !== undefined && !(typeof raw.peerId === 'string' && PEER_ID_PATTERN.test(raw.peerId))) {
          return { ok: false, error: 'Kick peerId is invalid.' };
        }
        return { ok: true, message: createHostControlEnvelope('kick', raw.seat, raw.peerId) };
      }
      return {
        ok: true,
        message: { v: ROOM_PROTOCOL_VERSION, t: 'host-control', action: raw.action },
      };
    }

    case 'signal': {
      if (!SIGNAL_TYPES.includes(raw.signalType)) {
        return { ok: false, error: 'Unsupported WebRTC signalType.' };
      }
      if (typeof raw.targetPeerId !== 'string' || !PEER_ID_PATTERN.test(raw.targetPeerId)) {
        return { ok: false, error: 'Signal targetPeerId is invalid.' };
      }
      if (!isPlainObject(raw.payload)) {
        return { ok: false, error: 'Signal payload must be an object.' };
      }
      const message = {
        v: ROOM_PROTOCOL_VERSION,
        t: 'signal',
        targetPeerId: raw.targetPeerId,
        signalType: raw.signalType,
        payload: raw.payload,
      };
      if (typeof raw.fromPeerId === 'string' && PEER_ID_PATTERN.test(raw.fromPeerId)) {
        message.fromPeerId = raw.fromPeerId;
      }
      if (isValidSeat(raw.fromSeat)) {
        message.fromSeat = raw.fromSeat;
      }
      return { ok: true, message };
    }

    case 'relay': {
      const hasTargetPeer = typeof raw.targetPeerId === 'string' && PEER_ID_PATTERN.test(raw.targetPeerId);
      const hasTargetSeat = isValidSeat(raw.targetSeat);
      if (!hasTargetPeer && !hasTargetSeat) {
        return { ok: false, error: 'Relay requires a valid targetPeerId or targetSeat.' };
      }
      const innerResult = validateChannelEnvelopeObject(raw.payload);
      if (innerResult === null || !innerResult.ok) {
        return { ok: false, error: innerResult?.error ?? 'Relay payload is not a valid channel envelope.' };
      }
      const message = {
        v: ROOM_PROTOCOL_VERSION,
        t: 'relay',
        payload: innerResult.message,
      };
      if (hasTargetPeer) message.targetPeerId = raw.targetPeerId;
      if (hasTargetSeat) message.targetSeat = raw.targetSeat;
      if (typeof raw.fromPeerId === 'string' && PEER_ID_PATTERN.test(raw.fromPeerId)) {
        message.fromPeerId = raw.fromPeerId;
      }
      if (isValidSeat(raw.fromSeat)) {
        message.fromSeat = raw.fromSeat;
      }
      return { ok: true, message };
    }

    case 'room-state': {
      const normalizedCode = normalizeRoomCode(raw.roomCode);
      if (!normalizedCode) {
        return { ok: false, error: 'Room state requires a valid roomCode.' };
      }
      if (raw.role !== 'host' && raw.role !== 'guest') {
        return { ok: false, error: 'Room state role must be host or guest.' };
      }
      if (typeof raw.peerId !== 'string' || !PEER_ID_PATTERN.test(raw.peerId)) {
        return { ok: false, error: 'Room state peerId is invalid.' };
      }
      const seats = [];
      if (Array.isArray(raw.seats)) {
        for (const entry of raw.seats) {
          if (!isPlainObject(entry)) continue;
          if (!isValidSeat(entry.seat)) continue;
          if (typeof entry.peerId !== 'string' || !PEER_ID_PATTERN.test(entry.peerId)) continue;
          seats.push({ seat: entry.seat, peerId: entry.peerId });
        }
      }
      return {
        ok: true,
        message: {
          v: ROOM_PROTOCOL_VERSION,
          t: 'room-state',
          roomCode: normalizedCode,
          role: raw.role,
          peerId: raw.peerId,
          seat: raw.seat === null ? null : (isValidSeat(raw.seat) ? raw.seat : null),
          locked: Boolean(raw.locked),
          maxSeats: clampMaxSeats(raw.maxSeats),
          hostPlaysLocally: raw.hostPlaysLocally !== false,
          game: sanitizeGameSlug(raw.game),
          controller: sanitizeControllerDescriptor(raw.controller),
          seats,
        },
      };
    }

    case 'ice-servers': {
      if (typeof raw.peerId !== 'string' || !PEER_ID_PATTERN.test(raw.peerId)) {
        return { ok: false, error: 'ICE servers require a valid peerId.' };
      }
      if (!Array.isArray(raw.iceServers) || !raw.iceServers.every(isTurnServer)) {
        return { ok: false, error: 'ICE servers must be TURN entries with a username and credential.' };
      }
      return {
        ok: true,
        message: createIceServersEnvelope(raw.peerId, raw.iceServers.map(
          ({ urls, username, credential }) => ({ urls, username, credential })
        )),
      };
    }

    case 'room-closed': {
      if (!ROOM_CLOSE_REASONS.includes(raw.reason)) {
        return { ok: false, error: 'Unsupported room-closed reason.' };
      }
      return {
        ok: true,
        message: {
          v: ROOM_PROTOCOL_VERSION,
          t: 'room-closed',
          reason: raw.reason,
        },
      };
    }

    case 'error':
      return {
        ok: true,
        message: createErrorEnvelope(raw.code, raw.message),
      };

    default:
      return { ok: false, error: `Unknown room envelope type: ${String(raw.t)}.` };
  }
}

export function parseEnvelope(rawText) {
  if (typeof rawText !== 'string') {
    return { ok: false, error: 'Room envelope must be a UTF-8 text frame.' };
  }
  if (utf8ByteLength(rawText) > MAX_PAYLOAD_BYTES) {
    return { ok: false, error: `Room envelope exceeds ${MAX_PAYLOAD_BYTES} byte limit.` };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Room envelope is not valid JSON.' };
  }
  return validateEnvelopeObject(parsed);
}

export function parseChannelEnvelope(rawText) {
  if (typeof rawText !== 'string') {
    return { ok: false, error: 'Channel envelope must be a UTF-8 text frame.' };
  }
  if (utf8ByteLength(rawText) > MAX_PAYLOAD_BYTES) {
    return { ok: false, error: `Channel envelope exceeds ${MAX_PAYLOAD_BYTES} byte limit.` };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Channel envelope is not valid JSON.' };
  }
  const result = validateChannelEnvelopeObject(parsed);
  if (result === null) {
    return { ok: false, error: `Message type is not allowed on the game channel: ${String(parsed?.t)}.` };
  }
  return result;
}
