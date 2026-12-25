// Browser DOM controller for the Host Room panel inside GameEmbed.astro.
// Wires createHostRoomSession to the booted WASM remote-input bridge,
// forwards insiculous-room-cue CustomEvents back to guests, and manages
// accessible status announcements, QR rendering, copy-link, lock, kick, and end.

import { defaultSeatIdentity, transportModeLabel } from './controller-layouts.js';
import { createGameBroadcast } from './game-broadcast.js';
import { createHostRoomSession } from './host-session.js';
import { ROOM_CUE_EVENT } from './protocol.js';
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

  let session = null;
  let broadcast = null;
  let currentInviteUrl = '';
  let previousSeatIds = new Set();
  let connectedSeats = new Set();
  let openAnnouncementSent = false;
  let gameBootState = options.initialBootState ?? 'booting';
  let bootedBridge = null;

  function resolveBridge() {
    return bootedBridge ?? getWasmBridge();
  }

  function bridgeSupportsRemoteInput(bridge) {
    return typeof bridge?.set_remote_player_input === 'function';
  }

  /**
   * Tell the game which seats guests hold, one bit each. Input cannot say it: a guest who presses
   * nothing sends nothing. Bundles built before the party modes have no such function.
   */
  function reportSeats() {
    const bridge = resolveBridge();
    if (typeof bridge?.set_remote_seats !== 'function') return;
    let seatMask = 0;
    for (const seat of connectedSeats) seatMask |= 1 << seat;
    bridge.set_remote_seats(seatMask);
  }

  function announceStatus(text) {
    if (statusLine) statusLine.textContent = text;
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

  function resetToIdle(statusMessage, returnFocus = false) {
    detachCueListener();
    broadcast?.stop();
    broadcast = null;
    session = null;
    currentInviteUrl = '';
    previousSeatIds = new Set();
    connectedSeats = new Set();
    reportSeats();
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
    bootedBridge = bridge ?? null;
    if (bridgeSupportsRemoteInput(bootedBridge)) {
      gameBootState = 'ready';
      reportSeats();
      broadcast?.start();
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

    const activeBroadcast = createBroadcast({ findCanvas });
    broadcast = activeBroadcast;
    if (gameBootState === 'ready') activeBroadcast.start();

    const activeSession = createSession({
      origin,
      maxSeats: config.maxPlayers,
      hostPlaysLocally: config.hostPlaysLocally,
      game: config.game,
      controller: {
        layout: config.layout,
        title: config.title,
        actions: config.actions,
      },
      onRoomState(state) {
        const nextSeatIds = new Set(state.seats.map((entry) => entry.peerId));
        if (openAnnouncementSent) {
          for (const entry of state.seats) {
            if (!previousSeatIds.has(entry.peerId)) {
              const identity = defaultSeatIdentity(entry.seat);
              announceStatus(`${identity.label} joined.`);
            }
          }
        }
        previousSeatIds = nextSeatIds;
        connectedSeats = new Set(state.seats.map((entry) => entry.seat));
        reportSeats();
        syncLockButton(state.locked);
        renderSeats(state);
      },
      onRemoteInput(seat, actionMask, moveX, moveY) {
        const bridge = resolveBridge();
        if (bridgeSupportsRemoteInput(bridge)) {
          bridge.set_remote_player_input(seat, actionMask, moveX, moveY);
        }
      },
      onSeatCleared(seat) {
        const bridge = resolveBridge();
        if (typeof bridge?.clear_remote_player === 'function') {
          bridge.clear_remote_player(seat);
        }
        // Reported at once, so a guest who takes over this seat is seen to be someone new.
        connectedSeats.delete(seat);
        reportSeats();
      },
      onPeerConnection(peerConnection) {
        activeBroadcast.addGuest(peerConnection);
      },
      onError(error) {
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
      const initialState = await activeSession.open();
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
      if (session === activeSession) {
        session = null;
      }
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
