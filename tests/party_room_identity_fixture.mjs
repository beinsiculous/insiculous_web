// A join page over a room that only records, and timers that a test moves by hand.
import { createGuestRoomSession } from '../src/lib/party-room/guest-session.js';
import { mountJoinPlayer } from '../src/lib/party-room/join-player.js';
import { mountJoinController } from '../src/lib/party-room/join-controller.js';
import { FakeElement } from './fake_element.mjs';

export const createGuestSession = createGuestRoomSession;

export async function flush() {
  for (let turn = 0; turn < 6; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

export function timers() {
  let elapsed = 0;
  let nextId = 1;
  const waiting = new Map();
  return {
    options: {
      setTimer(callback, delayMs) {
        waiting.set(nextId, { callback, at: elapsed + delayMs });
        return nextId++;
      },
      clearTimer: (id) => waiting.delete(id),
    },
    advance(milliseconds) {
      elapsed += milliseconds;
      for (const [id, { callback, at }] of [...waiting]) {
        if (at > elapsed || !waiting.delete(id)) continue;
        callback();
      }
    },
  };
}

export function joinPage() {
  const root = new FakeElement('div', 'join-root');
  const element = (tag, id) => {
    const created = new FakeElement(tag, id);
    root.append(created);
    return created;
  };
  const elements = {
    join: element('section', 'join-panel'), form: element('form', 'join-form'), code: element('input', 'room-code-input'),
    status: element('p', 'join-status'), error: element('p', 'join-error'), controller: element('section', 'controller-panel'),
    label: element('p', 'seat-label'), seatNote: element('p', 'seat-note'), banner: element('div', 'seat-banner'), pad: element('div', 'controller-pad'),
    view: element('div', 'game-view'), video: element('video', 'game-view-video'), note: element('p', 'game-view-note'),
  };
  elements.controller.hidden = true;
  const page = { elements, sessions: [], identified: [], questions: [], kept: [], left: 0 };
  let settle = null;
  let revision = 0;
  const ask = (question) => new Promise((resolve) => {
    page.questions.push(question);
    settle = resolve;
  });
  const documentTarget = new FakeElement('document');
  documentTarget.createElement = (tag) => new FakeElement(tag);
  const state = { roomCode: 'K9M4P', seat: 2, transport: 'relay', game: 'tong', controller: { layout: 'dpad-action', title: 'Tong', actions: [] } };
  const controller = mountJoinController(root, {
    origin: 'https://beinsiculous.com', search: '', storage: null, vibrate: null, documentTarget,
    windowTarget: new FakeElement('window'),
    fetchRoom: async () => ({ game: 'tong' }),
    player: { introduce: ask, askForOtherCode: ask, letIn: ({ code }) => page.kept.push(code), cancel: () => settle?.(null) },
    createGuestRoomSession(events) {
      page.sessions.push(events);
      return {
        connect: async () => state,
        getState: () => state,
        identify: ({ code }) => page.identified.push(code),
        setInputState: () => true,
        releaseAllInputs() {},
        disconnect() {
          page.left += 1;
          events.onClosed('guest-left');
        },
      };
    },
  });
  return Object.assign(page, {
    join: () => controller.joinRoom('K9M4P'),
    answer: (value) => settle(value),
    reply: (result, code, color = null) => page.sessions[0].onIdentityReply({ seq: 0, revision: (revision += 1), result, code, color }),
    cue: (label) => page.sessions[0].onCue({ cue: 'identity', label, color_hex: '#FFFFFF' }),
    close: (reason) => page.sessions[0].onClosed(reason),
  });
}

/** The "Who are you?" panel over one saved player, who has all that a game asks for. */
export function playerPanel({ active, code }) {
  const root = new FakeElement('div', 'join-root');
  root.querySelectorAll = () => [];
  const [, form, , , , , input] = ['panel', 'form', 'heading', 'message', 'problem', 'code-field', 'code', 'colors', 'back'].map((name) => {
    const element = new FakeElement('div', `player-${name}`);
    root.append(element);
    return element;
  });
  const settings = {
    activeWeightsId: active,
    weightsProfiles: { [active]: { id: active, player: { code, color: 'sky', looks: { tong: { base: 'candy', accessory: null } } } } },
  };
  const saves = [];
  const player = mountJoinPlayer(root, { gameSlugs: ['tong'], load: () => settings, save: async (fields) => { saves.push(fields); } });
  return { player, settings, saves, input, press: () => form.dispatch('submit') };
}
