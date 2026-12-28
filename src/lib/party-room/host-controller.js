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
import { createHostRoomSession } from './host-session.js';
import { ROOM_CUE_EVENT, ROOM_PROTOCOL_VERSION } from './protocol.js';
import { renderQrSvg } from './qr-svg.js';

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
      const identity = defaultSeatIdentity(0);

      const badge = documentTarget.createElement('span');
      badge.className = 'party-seat-badge';
      badge.style.setProperty('--seat-color', identity.colorHex);
      badge.textContent = `${identity.label} — Host (this device)`;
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
      const identity = defaultSeatIdentity(entry.seat);

      const badge = documentTarget.createElement('span');
      badge.className = 'party-seat-badge';
      badge.style.setProperty('--seat-color', identity.colorHex);
      badge.textContent = identity.label;

      const transport = documentTarget.createElement('span');
      transport.className = 'party-seat-transport';
      transport.textContent = entry.transport === 'relay'
        ? `${transportModeLabel(entry.transport)} — controller only, no picture`
        : transportModeLabel(entry.transport);

      const kickButton = documentTarget.createElement('button');
      kickButton.type = 'button';
      kickButton.className = 'party-btn party-btn-quiet';
      kickButton.textContent = 'Kick';
      kickButton.setAttribute('aria-label', `Kick ${identity.label}`);
      kickButton.addEventListener('click', () => {
        session?.kickSeat(entry.seat);
        announceStatus(`Removed ${identity.label}.`);
      });

      item.append(badge, transport, kickButton);
      seatsList.append(item);
    }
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
  function publishSeats(seats = [], teardown = false) {
    publishedSeats = seats;
    try {
      const bridge = resolveBridge();
      bridge?.set_remote_seats?.(seats.reduce((seatMask, entry) => seatMask | (1 << entry.seat), 0));
      // Bundles built before the party modes know only two seats.
      bridge?.set_room_guests?.(
        seats.some((entry) => entry.seat === 0),
        seats.some((entry) => entry.seat === 1),
      );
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
        if (broadcast !== activeBroadcast || !publishSeats(state.seats)) return;
        const nextSeatIds = new Set(state.seats.map((entry) => entry.peerId));
        for (const entry of state.seats) {
          if (!previousSeatIds.has(entry.peerId)) {
            if (gameBootState === 'ready') {
              shareAnalogAimCapability(entry.seat);
            }
            if (openAnnouncementSent) {
              const identity = defaultSeatIdentity(entry.seat);
              announceStatus(`${identity.label} joined.`);
            }
          }
        }
        previousSeatIds = nextSeatIds;
        syncLockButton(state.locked);
        renderSeats(state);
      },
      onRemoteInput(seat, actionMask, moveX, moveY, aimX = 0, aimY = 0) {
        if (broadcast !== activeBroadcast) return;
        const bridge = resolveBridge();
        if (bridgeSupportsAnalogAim(bridge)) {
          bridge.set_remote_player_axes(seat, actionMask, moveX, moveY, aimX, aimY);
        } else if (bridgeSupportsRemoteInput(bridge)) {
          bridge.set_remote_player_input(seat, legacyMaskFromAxes(actionMask, aimX, aimY), moveX, moveY);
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
        publishSeats(publishedSeats.filter((entry) => entry.seat !== seat), true);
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

    try {
      const opened = await activeSession.open();
      if (session !== activeSession) return;
      const initialState = activeSession.getState?.() ?? opened;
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
