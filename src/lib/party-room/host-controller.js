// Browser DOM controller for the Host Room panel inside GameEmbed.astro.
// Wires createHostRoomSession to the booted WASM remote-input bridge,
// forwards insiculous-room-cue CustomEvents back to guests, and manages
// accessible status announcements, QR rendering, copy-link, lock, kick, and end.

import {
  defaultSeatIdentity,
  legacyMaskFromAxes,
  resolveControllerLayout,
  transportModeLabel,
} from './controller-layouts.js';
import { createGameBroadcast } from './game-broadcast.js';
import { createGuestRoster } from './guest-roster.js';
import { createHostRoomSession } from './host-session.js';
import { PLAYER_COLORS } from '../shared/player-code.js';
import { ROOM_CUE_EVENT, ROOM_PROTOCOL_VERSION } from './protocol.js';
import { renderQrSvg } from './qr-svg.js';

/** How often the game is asked who plays at this machine, since it tells nobody when that changes. */
const LOCAL_PLAYERS_POLL_MILLISECONDS = 1000;

const hexOf = (colorId) => PLAYER_COLORS.find(({ id }) => id === colorId)?.hex;

export function buildInviteUrl(origin, roomCode) {
  const url = new URL('/join/', origin);
  url.searchParams.set('room', roomCode);
  return url.toString();
}

export function mountHostPartyRoom(root, options = {}) {
  if (!root) return null;

  const openButton = root.querySelector('#party-room-open');
  const panel = root.querySelector('#party-room-panel');
  const statusLine = root.querySelector('#party-room-status');
  const errorLine = root.querySelector('#party-room-error');
  const codeValue = root.querySelector('#party-room-code');
  const inviteLink = root.querySelector('#party-room-link');
  const copyButton = root.querySelector('#party-room-copy');
  const qrContainer = root.querySelector('#party-room-qr');
  const seatsHeading = root.querySelector('#party-room-seats-heading');
  const seatsList = root.querySelector('#party-room-seats');
  const lockButton = root.querySelector('#party-room-lock');
  const endButton = root.querySelector('#party-room-end');

  if (!openButton || !panel) return null;

  const getWasmBridge = options.getWasmBridge ?? (() => null);
  const createSession = options.createHostRoomSession ?? createHostRoomSession;
  // Who plays first here, for as long as the game has not said: { code, color }, either one missing.
  const readHostPlayer = options.readHostPlayer ?? (() => ({}));
  const setRepeatTimer = options.setInterval ?? ((callback, delayMs) => setInterval(callback, delayMs));
  const clearRepeatTimer = options.clearInterval ?? ((timerId) => clearInterval(timerId));
  const createBroadcast = options.createGameBroadcast ?? createGameBroadcast;
  const findCanvas = options.findCanvas ?? (() => null);
  const origin = options.origin ?? globalThis.location?.origin ?? 'https://beinsiculous.com';
  const clipboard = options.clipboard ?? globalThis.navigator?.clipboard ?? null;
  const eventTarget = options.eventTarget ?? globalThis.window ?? null;
  const documentTarget = options.documentTarget ?? globalThis.document ?? null;

  let config = null;
  try {
    config = JSON.parse(root.dataset.partyRoomConfig ?? 'null');
  } catch {
    config = null;
  }
  if (!config) return null;

  const layoutSupportsTwinSticks = Boolean(
    resolveControllerLayout({ layout: config.layout, actions: config.actions }).supportsTwinSticks
  );

  let session = null;
  let roster = null;
  let localPlayersTimer = null;
  let knownLocalPlayers = '';
  let shownGuests = new Map();
  let broadcast = null;
  let currentInviteUrl = '';
  let previousSeatIds = new Set();
  let publishedSeats = [];
  let openAnnouncementSent = false;
  let gameBootState = options.initialBootState ?? 'booting';
  let bootedBridge = null;

  function bridgeSupportsAnalogAim(bridge) {
    return typeof bridge?.set_remote_player_axes === 'function';
  }

  function shareAnalogAimCapability(seat) {
    if (!layoutSupportsTwinSticks) return;
    const bridge = resolveBridge();
    if (!session || typeof session.sendToSeat !== 'function' || !bridge) return;
    session.sendToSeat(
      seat,
      { v: ROOM_PROTOCOL_VERSION, t: 'private', seat, data: { analogAim: bridgeSupportsAnalogAim(bridge) } },
      { reliable: true }
    );
  }

  function shareAnalogAimToAll() {
    for (const entry of session?.getState()?.seats ?? []) {
      shareAnalogAimCapability(entry.seat);
    }
  }

  function resolveBridge() {
    return bootedBridge ?? getWasmBridge();
  }

  function bridgeSupportsRemoteInput(bridge) {
    return typeof bridge?.set_remote_player_input === 'function';
  }

  function announceStatus(text) {
    if (statusLine) statusLine.textContent = text;
  }

  let pictureError = '';
  function clearPictureError() {
    if (pictureError && errorLine?.textContent === pictureError) showError('');
    pictureError = '';
  }

  function showError(text) {
    if (!errorLine) return;
    if (!text) {
      errorLine.textContent = '';
      errorLine.hidden = true;
      return;
    }
    errorLine.textContent = text;
    errorLine.hidden = false;
  }

  function renderSeats(state) {
    if (!seatsList) return;
    const localCount = state.hostPlaysLocally ? 1 : 0;
    const totalConnected = localCount + state.seats.length;
    if (seatsHeading) {
      seatsHeading.textContent = `Players (${totalConnected} of ${state.maxSeats})`;
    }

    seatsList.replaceChildren();

    if (state.hostPlaysLocally) {
      const hostItem = documentTarget.createElement('li');
      hostItem.className = 'party-seat-item';
      const badge = documentTarget.createElement('span');
      badge.className = 'party-seat-badge';
      const [host] = localPlayers();
      badge.style.setProperty('--seat-color', hexOf(host.color) ?? defaultSeatIdentity(0).colorHex);
      badge.textContent = `${host.label} — Host (this device)`;
      hostItem.append(badge);
      seatsList.append(hostItem);
    }

    if (state.seats.length === 0) {
      const emptyItem = documentTarget.createElement('li');
      emptyItem.className = 'party-seat-empty';
      emptyItem.textContent = 'Waiting for friends to join with the code or QR link.';
      seatsList.append(emptyItem);
      return;
    }

    for (const entry of state.seats) {
      const item = documentTarget.createElement('li');
      item.className = 'party-seat-item';
      const guest = roster?.guests().find(({ peerId }) => peerId === entry.peerId);
      const identity = seatIdentity(entry.seat, guest);

      const badge = documentTarget.createElement('span');
      badge.className = 'party-seat-badge';
      badge.style.setProperty('--seat-color', identity.colorHex);
      badge.textContent = identity.label;

      const transport = documentTarget.createElement('span');
      transport.className = 'party-seat-transport';
      if (guest?.status === 'code-taken') transport.textContent = 'Same letters as someone here. Picking new ones…';
      else if (guest?.status === 'waiting') transport.textContent = 'Getting ready…';
      else if (entry.transport === 'relay') transport.textContent = `${transportModeLabel(entry.transport)} — controller only, no picture`;
      else transport.textContent = transportModeLabel(entry.transport);

      const kickButton = documentTarget.createElement('button');
      kickButton.type = 'button';
      kickButton.className = 'party-btn party-btn-quiet';
      kickButton.textContent = 'Kick';
      kickButton.setAttribute('aria-label', `Kick ${identity.label}`);
      kickButton.addEventListener('click', () => {
        session?.kickSeat(entry.seat, entry.peerId);
        announceStatus(`Removed ${identity.label}.`);
      });

      item.append(badge, transport, kickButton);
      seatsList.append(item);
    }
  }

  /** Everyone at this machine, as `{ seat, label, color }`. Only the game knows of a second player. */
  function localPlayers() {
    let players = [];
    try {
      players = JSON.parse(resolveBridge()?.local_players?.() ?? '[]');
    } catch {
      // A stopped game cannot say. The profile below still can.
    }
    if (players.length > 0 || !config.hostPlaysLocally) return players;
    const { code, color } = readHostPlayer();
    return [{ seat: 0, label: code ?? 'P1', color: color ?? null }];
  }

  function seatIdentity(seat, guest) {
    const fallback = defaultSeatIdentity(seat);
    return { label: guest?.code ?? fallback.label, colorHex: hexOf(guest?.color) ?? fallback.colorHex };
  }

  function watchLocalPlayers() {
    const players = JSON.stringify(localPlayers());
    if (players === knownLocalPlayers) return;
    knownLocalPlayers = players;
    roster?.settle();
    const state = session?.getState();
    if (state) renderSeats(state);
  }

  /** Say who has started playing, and who is kept waiting, once each. */
  function announceGuests() {
    const guests = roster?.guests() ?? [];
    for (const guest of guests) {
      if (shownGuests.get(guest.peerId) === guest.status || !openAnnouncementSent) continue;
      if (guest.status === 'accepted') announceStatus(`${guest.code} joined.`);
      if (guest.status === 'code-taken') {
        announceStatus(`Two players have the letters ${guest.code}. One of them is picking new ones. You can wait, or Kick them.`);
      }
    }
    shownGuests = new Map(guests.map(({ peerId, status }) => [peerId, status]));
  }

  function syncLockButton(locked) {
    if (!lockButton) return;
    lockButton.setAttribute('aria-pressed', locked ? 'true' : 'false');
    lockButton.textContent = locked ? 'Unlock room' : 'Lock room';
  }

  function handleRoomCue(event) {
    if (!session) return;
    const detail = event?.detail;
    if (typeof detail === 'string' || (detail && typeof detail === 'object')) {
      session.sendCue(detail);
    }
  }

  function attachCueListener() {
    eventTarget?.addEventListener?.(ROOM_CUE_EVENT, handleRoomCue);
  }

  function detachCueListener() {
    eventTarget?.removeEventListener?.(ROOM_CUE_EVENT, handleRoomCue);
  }

  // A controller only sends heartbeats while a button is held. Profiles and party
  // modes follow the assigned seats even during stretches of silence.
  // One the roster has not let in is not reported at all.
  function publishSeats(seats = [], teardown = false) {
    publishedSeats = seats;
    const playing = roster?.guests().filter(({ peerId, status }) => (
      status === 'accepted' && seats.some((entry) => entry.peerId === peerId)
    )) ?? [];
    try {
      const bridge = resolveBridge();
      bridge?.set_remote_seats?.(playing.reduce((seatMask, { seat }) => seatMask | (1 << seat), 0));
      // Bundles built before the party modes know only two seats.
      bridge?.set_room_guests?.(playing.some(({ seat }) => seat === 0), playing.some(({ seat }) => seat === 1));
      for (const { seat, code, color, look } of playing) {
        if (bridge?.set_guest_identity) bridge.set_guest_identity(seat, code, color, look ? JSON.stringify(look) : '');
        // Bundles built before outfits held more than one piece.
        else bridge?.set_seat_identity?.(seat, code, color, look?.base ?? '', look?.accessory ?? '');
      }
      return true;
    } catch {
      // An unusable game instance must not leave an active room or stop cleanup.
      if (!teardown) {
        session?.endRoom();
        showError('The game could not reserve the guest seat. Reload before hosting again.');
      }
      return false;
    }
  }

  function resetToIdle(statusMessage, returnFocus = false) {
    detachCueListener();
    clearPictureError();
    // Stopping can report a failed listener release before we retire its callbacks.
    broadcast?.stop();
    broadcast = null;
    publishSeats([], true);
    roster?.setSeats([]);
    roster = null;
    if (localPlayersTimer !== null) clearRepeatTimer(localPlayersTimer);
    localPlayersTimer = null;
    shownGuests = new Map();
    session = null;
    currentInviteUrl = '';
    previousSeatIds = new Set();
    openAnnouncementSent = false;
    panel.hidden = true;
    openButton.disabled = false;
    openButton.setAttribute('aria-expanded', 'false');
    openButton.textContent = 'Host party room';
    if (qrContainer) {
      qrContainer.replaceChildren();
      qrContainer.hidden = false;
    }
    if (statusMessage) announceStatus(statusMessage);
    if (returnFocus) openButton.focus();
  }

  function notifyGameBooted(bridge) {
    if (bootedBridge && bootedBridge !== bridge) publishSeats([], true);
    bootedBridge = bridge ?? null;
    if (bridgeSupportsRemoteInput(bootedBridge)) {
      gameBootState = 'ready';
      roster?.settle();
      if (session && !publishSeats(session.getState()?.seats)) return;
      broadcast?.start();
      shareAnalogAimToAll();
      if (session && openAnnouncementSent) {
        announceStatus('Game ready — controller input connected.');
      }
      return;
    }

    gameBootState = 'unsupported';
    if (session) {
      const activeSession = session;
      session = null;
      activeSession.endRoom();
      resetToIdle('', false);
      showError('This game build does not support party-room controllers yet.');
      announceStatus('Party room closed because this game build does not support remote controllers.');
    }
  }

  function notifyGameBootFailed() {
    if (bootedBridge) publishSeats([], true);
    bootedBridge = null;
    gameBootState = 'failed';
    if (session) {
      const activeSession = session;
      session = null;
      activeSession.endRoom();
      resetToIdle('', false);
      showError('The game could not start, so the party room was closed.');
      announceStatus('Party room closed.');
    }
  }

  async function startRoom() {
    if (session) return;

    const currentBridge = resolveBridge();
    if (gameBootState === 'unsupported' || (gameBootState === 'ready' && !bridgeSupportsRemoteInput(currentBridge))) {
      showError('This game build does not support party-room controllers yet.');
      announceStatus('Party room unavailable for this game build.');
      return;
    }
    if (gameBootState === 'failed') {
      showError('Start the game in a WebGPU-capable browser before hosting a party room.');
      announceStatus('Party room unavailable until the game starts.');
      return;
    }

    showError('');
    openButton.disabled = true;
    openButton.textContent = 'Starting room…';
    openAnnouncementSent = false;
    announceStatus('Creating party room…');

    // Disabled tracks may still deliver black frames. Tell direct guests why
    // the picture is held without sending anything about a profile.
    let pictureHeld = false;
    // A reliable relay delivery can arrive after a newer direct message.
    let pictureRevision = 0;
    function sharePictureState(seat) {
      session?.sendToSeat(seat, {
        v: ROOM_PROTOCOL_VERSION, t: 'private', seat, data: { pictureHeld, pictureRevision: ++pictureRevision },
      }, { reliable: true });
    }

    const activeBroadcast = createBroadcast({
      findCanvas,
      getPictureListener() {
        const bridge = resolveBridge();
        const keepsProfiles = bridge?.set_remote_seats || bridge?.set_room_guests;
        if (keepsProfiles && !bridge.set_room_picture_listener) {
          throw new Error('Missing picture permissions');
        }
        return bridge?.set_room_picture_listener;
      },
      onPictureError(text) {
        if (broadcast !== activeBroadcast) return;
        pictureError = text;
        showError(text);
      },
      onPictureHeld(held) {
        if (broadcast !== activeBroadcast) return;
        clearPictureError();
        if (pictureHeld === held) return;
        pictureHeld = held;
        for (const entry of session?.getState()?.seats ?? []) {
          if (entry.transport === 'webrtc') sharePictureState(entry.seat);
        }
      },
    });
    broadcast = activeBroadcast;
    if (gameBootState === 'ready') activeBroadcast.start();

    roster = createGuestRoster({
      localPlayers,
      send: (guest, envelope) => session?.sendToSeat(guest.seat, envelope, { reliable: true }),
      // The one thing a page from before guests said who they are can show.
      remind: ({ seat }) => session?.sendCue({
        v: ROOM_PROTOCOL_VERSION, t: 'cue', seat, cue: 'identity',
        label: 'Reload this page to play', color_hex: defaultSeatIdentity(seat).colorHex,
      }),
      release(guest) {
        session?.kickSeat(guest.seat, guest.peerId);
        announceStatus(`${seatIdentity(guest.seat, guest).label} took too long, so their seat is free again.`);
      },
      onChange() {
        try {
          for (const guest of roster.guests()) {
            // A seat that stops playing must not keep a button held down.
            if (guest.status !== 'accepted' && shownGuests.get(guest.peerId) === 'accepted') resolveBridge()?.clear_remote_player?.(guest.seat);
          }
        } catch {
          // A stopped game holds nothing down, and publishing the seats reports it.
        }
        if (!publishSeats(publishedSeats)) return;
        announceGuests();
        const state = session?.getState();
        if (state) renderSeats(state);
      },
    });

    const initialAnalogAim = layoutSupportsTwinSticks
      && (gameBootState === 'ready' ? bridgeSupportsAnalogAim(currentBridge) : true);
    const activeSession = createSession({
      origin,
      maxSeats: config.maxPlayers,
      hostPlaysLocally: config.hostPlaysLocally,
      game: config.game,
      controller: {
        layout: config.layout,
        title: config.title,
        analogAim: initialAnalogAim,
        actions: config.actions,
      },
      onRoomState(state) {
        if (broadcast !== activeBroadcast) return;
        publishedSeats = state.seats;
        roster.setSeats(state.seats);
        if (!publishSeats(state.seats)) return;
        const nextSeatIds = new Set(state.seats.map((entry) => entry.peerId));
        for (const entry of state.seats) {
          if (!previousSeatIds.has(entry.peerId)) {
            if (gameBootState === 'ready') {
              shareAnalogAimCapability(entry.seat);
            }
          }
        }
        previousSeatIds = nextSeatIds;
        syncLockButton(state.locked);
        renderSeats(state);
      },
      onGuestIdentity(peerId, identity) {
        if (broadcast === activeBroadcast) roster.identify(peerId, identity);
      },
      onRemoteInput(seat, actionMask, moveX, moveY, aimX = 0, aimY = 0) {
        if (broadcast !== activeBroadcast || !roster.isPlaying(seat)) return;
        const bridge = resolveBridge();
        if (bridgeSupportsAnalogAim(bridge)) {
          bridge.set_remote_player_axes(seat, actionMask, moveX, moveY, aimX, aimY);
        } else if (bridgeSupportsRemoteInput(bridge)) {
          bridge.set_remote_player_input(seat, legacyMaskFromAxes(actionMask, aimX, aimY), moveX, moveY);
        }
      },
      onInputInterrupted(seat) {
        // Waiting guests may already have controls, but the seat is still local.
        if (broadcast !== activeBroadcast || !roster.isPlaying(seat)) return;
        try {
          resolveBridge()?.cancel_remote_grip?.(seat);
        } catch {
          showError('The game could not cancel the grip. Reload before hosting again.');
        }
      },
      onSeatCleared(seat) {
        if (broadcast !== activeBroadcast) return;
        try {
          resolveBridge()?.clear_remote_player?.(seat);
        } catch {
          // A stopped game must not interrupt the rest of the room's teardown.
          showError('The game could not release the guest seat. Reload before hosting again.');
        }
        // Published at once, so a guest who takes over this seat is seen to be someone new.
        // Seats clear during teardown too, and a failure here must not end the room again.
        const seats = publishedSeats.filter((entry) => entry.seat !== seat);
        roster?.setSeats(seats);
        publishSeats(seats, true);
      },
      onTransportChange(seat, mode) {
        if (broadcast !== activeBroadcast) return;
        if (mode === 'webrtc') sharePictureState(seat);
        shareAnalogAimCapability(seat);
      },
      onPeerConnection(peerConnection) {
        if (broadcast !== activeBroadcast) return;
        activeBroadcast.addGuest(peerConnection);
      },
      onError(error) {
        if (broadcast !== activeBroadcast) return;
        showError(error?.message || 'Party room error.');
      },
      onClosed(reason) {
        if (session !== activeSession) return;
        const message = reason === 'host-ended'
          ? 'Party room ended.'
          : 'Party room disconnected.';
        resetToIdle(message, reason === 'host-ended');
      },
    });

    session = activeSession;
    knownLocalPlayers = JSON.stringify(localPlayers());
    localPlayersTimer = setRepeatTimer(watchLocalPlayers, LOCAL_PLAYERS_POLL_MILLISECONDS);
    localPlayersTimer?.unref?.();

    try {
      const opened = await activeSession.open();
      if (session !== activeSession) return;
      const initialState = activeSession.getState?.() ?? opened;
      roster.setSeats(initialState.seats);
      if (!publishSeats(initialState.seats)) return;
      currentInviteUrl = buildInviteUrl(origin, initialState.roomCode);

      if (codeValue) codeValue.textContent = initialState.roomCode;
      if (inviteLink) {
        inviteLink.textContent = currentInviteUrl;
        inviteLink.setAttribute('href', currentInviteUrl);
      }
      if (qrContainer) {
        try {
          qrContainer.innerHTML = renderQrSvg(currentInviteUrl, {
            label: `QR code to join room ${initialState.roomCode}`,
          });
          qrContainer.hidden = false;
        } catch {
          // Very long preview origins can exceed the Version 5-L byte cap; keep code and link usable.
          qrContainer.replaceChildren();
          qrContainer.hidden = true;
        }
      }

      previousSeatIds = new Set(initialState.seats.map((entry) => entry.peerId));
      syncLockButton(initialState.locked);
      renderSeats(initialState);
      panel.hidden = false;
      openButton.disabled = true;
      openButton.setAttribute('aria-expanded', 'true');
      openButton.textContent = 'Room active';
      openAnnouncementSent = true;
      attachCueListener();

      const seatCount = initialState.seats.length;
      const seatSummary = seatCount === 0
        ? 'Waiting for players.'
        : `${seatCount} ${seatCount === 1 ? 'player' : 'players'} connected.`;
      if (!bridgeSupportsRemoteInput(resolveBridge())) {
        announceStatus(`Party room ${initialState.roomCode} open. Waiting for the game to finish loading…`);
      } else {
        announceStatus(`Party room ${initialState.roomCode} open. ${seatSummary}`);
      }
    } catch (error) {
      if (session !== activeSession) return;
      session = null;
      activeSession.endRoom();
      resetToIdle('', false);
      showError(error?.message || 'Unable to start a party room right now.');
      announceStatus('Could not start party room.');
    }
  }

  openButton.addEventListener('click', () => {
    void startRoom();
  });

  copyButton?.addEventListener('click', async () => {
    if (!currentInviteUrl) return;
    if (typeof clipboard?.writeText !== 'function') {
      showError('Clipboard copy is unavailable in this browser. Copy the invite link directly.');
      return;
    }
    try {
      await clipboard.writeText(currentInviteUrl);
      showError('');
      announceStatus('Invite link copied.');
    } catch {
      showError('Clipboard copy failed. Copy the invite link directly.');
    }
  });

  lockButton?.addEventListener('click', () => {
    const state = session?.getState();
    if (!state) return;
    if (state.locked) {
      session.unlock();
      announceStatus('Room unlocked. New players can join.');
    } else {
      session.lock();
      announceStatus('Room locked. New players cannot join.');
    }
  });

  endButton?.addEventListener('click', () => {
    session?.endRoom();
  });

  const handlePageHide = () => {
    session?.endRoom();
  };
  eventTarget?.addEventListener?.('pagehide', handlePageHide);

  return {
    startRoom,
    notifyGameBooted,
    notifyGameBootFailed,
    destroy() {
      eventTarget?.removeEventListener?.('pagehide', handlePageHide);
      session?.endRoom();
      detachCueListener();
    },
  };
}
