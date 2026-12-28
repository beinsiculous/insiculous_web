// Who the guests of a room are, and which of them may play. The host page keeps one per room.
//
// A guest is not in the game until their identity is accepted here. Nobody plays under letters that
// someone else in the room has: whoever comes second is asked for others, and their seat is let go
// when they take too long. A color someone has is swapped for the nearest free one.

import { PLAYER_COLORS } from '../shared/player-code.js';
import { ROOM_PROTOCOL_VERSION } from './protocol.js';

export const HOLD_MILLISECONDS = 60_000;
/** A page that has said nothing by now was loaded before guests said who they are. */
export const SILENCE_MILLISECONDS = 3_000;

const channels = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

/** `wanted`, or the free color that looks most like it, or the first free one when nothing is wanted. */
export function nearestFreeColor(wanted, taken) {
  const free = PLAYER_COLORS.filter(({ id }) => !taken.includes(id));
  const target = PLAYER_COLORS.find(({ id }) => id === wanted);
  if (!target) return free[0]?.id ?? PLAYER_COLORS[0].id;
  const goal = channels(target.hex);
  const distance = ({ hex }) => channels(hex).reduce((sum, channel, index) => sum + (channel - goal[index]) ** 2, 0);
  return free.reduce((best, color) => (distance(color) < distance(best) ? color : best), free[0] ?? target).id;
}

/**
 * @typedef {{ seat: number, label: string, color: string }} LocalPlayer
 * @typedef {'waiting' | 'code-taken' | 'accepted'} GuestStatus
 * @typedef {{ peerId: string, seat: number, status: GuestStatus, code: string | null, color: string | null, look: object | null }} Guest
 */

/**
 * `localPlayers` answers who plays at the host's own machine now. `send(guest, envelope)` answers a
 * guest. `remind(guest)` is for one who never says who they are. `release(guest)` gives up a seat held too long. `onChange` follows any change in who plays.
 */
export function createGuestRoster({
  localPlayers, send, release, remind = () => {}, onChange = () => {},
  setTimer = (callback, delayMs) => {
    const handle = setTimeout(callback, delayMs);
    handle?.unref?.();
    return handle;
  },
  clearTimer = (timerId) => clearTimeout(timerId),
}) {
  /** By peerId, which is new for every connection, so a seat's next guest never answers to its last. */
  const guests = new Map();
  const inSeatOrder = () => [...guests.values()].sort((first, second) => first.seat - second.seat);

  function answer(guest) {
    guest.revision += 1;
    send(guest, {
      v: ROOM_PROTOCOL_VERSION, t: 'identity-reply', seq: guest.seq, revision: guest.revision,
      result: guest.status, code: guest.code, color: guest.color,
    });
  }

  function hold(guest) {
    guest.holdTimer ??= setTimer(() => {
      guest.holdTimer = null;
      release(guest);
    }, HOLD_MILLISECONDS);
  }

  function stopTimer(guest, name) {
    if (guest[name] !== null) clearTimer(guest[name]);
    guest[name] = null;
  }

  /** Decide again who may play. Those who play already keep their place, then the lowest seat goes first. */
  function settle() {
    const known = inSeatOrder().filter((guest) => guest.code !== null);
    const before = new Map(known.map((guest) => [guest, [guest.status, guest.color].join()]));
    const playing = known.filter((guest) => guest.status === 'accepted');
    const asking = known.filter((guest) => guest.status !== 'accepted');
    // A guest who plays has taken the seat over from whoever plays in it here. One who waits has not.
    let here = localPlayers();
    const leaveTo = (guest) => { here = here.filter(({ seat }) => seat !== guest.seat); };
    playing.forEach(leaveTo);
    const accepted = [];
    for (const guest of [...playing, ...asking]) {
      const others = [...here.filter(({ seat }) => seat !== guest.seat).map(({ label }) => label), ...accepted.map(({ code }) => code)];
      if (others.includes(guest.code)) {
        guest.status = 'code-taken';
        hold(guest);
      } else {
        guest.status = 'accepted';
        accepted.push(guest);
        leaveTo(guest);
        stopTimer(guest, 'holdTimer');
      }
    }
    // Whoever can keep their color does, before anyone is given another.
    const colors = here.map(({ color }) => color);
    const clashing = accepted.filter((guest) => {
      const color = guest.color ?? guest.wantedColor;
      if (color === null || colors.includes(color)) return true;
      guest.color = color;
      colors.push(color);
      return false;
    });
    for (const guest of clashing) {
      guest.color = nearestFreeColor(guest.color ?? guest.wantedColor, colors);
      colors.push(guest.color);
    }
    let hasChanged = false;
    for (const guest of known) {
      if ([guest.status, guest.color].join() === before.get(guest) && !guest.isNew) continue;
      guest.isNew = false;
      hasChanged = true;
      answer(guest);
    }
    if (hasChanged) onChange();
  }

  return {
    /** The room's seats changed. A guest who is not named has gone, and their hold with them. */
    setSeats(seats) {
      const present = new Set(seats.map(({ peerId }) => peerId));
      for (const [peerId, guest] of guests) {
        if (present.has(peerId)) continue;
        stopTimer(guest, 'holdTimer');
        stopTimer(guest, 'silenceTimer');
        guests.delete(peerId);
      }
      for (const { peerId, seat } of seats) {
        if (guests.has(peerId)) continue;
        const guest = {
          peerId, seat, status: 'waiting', seq: -1, revision: 0, isNew: false,
          code: null, color: null, wantedColor: null, look: null, holdTimer: null, silenceTimer: null,
        };
        guests.set(peerId, guest);
        hold(guest);
        guest.silenceTimer = setTimer(() => {
          guest.silenceTimer = null;
          remind(guest);
        }, SILENCE_MILLISECONDS);
      }
      settle();
    },

    /** A guest said who they are. One sent again is answered again, and an older one is ignored. */
    identify(peerId, { seq, code, color, look }) {
      const guest = guests.get(peerId);
      if (!guest || seq < guest.seq) return;
      if (seq === guest.seq) {
        answer(guest);
        return;
      }
      stopTimer(guest, 'silenceTimer');
      Object.assign(guest, { seq, code, wantedColor: color, color: null, look, isNew: true });
      settle();
    },

    settle,

    /** @returns {Guest[]} */
    guests: inSeatOrder,
    isPlaying: (seat) => [...guests.values()].some((guest) => guest.seat === seat && guest.status === 'accepted'),
  };
}
