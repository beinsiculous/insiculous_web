// The host's side of the live view: the game's canvas and sound as WebRTC media, sent to every
// guest on the peer connection the room already opens. A game with local profiles decides when its picture can be shared.
//
// Both tracks are promised before they exist. A room can open while its game is still loading, and
// the sound only shows itself once the game plays some; a sender with no track negotiates all the
// same, so neither has to renegotiate later.

import { createPictureGuard } from './picture-guard.js';

const PICTURE_ATTEMPTS = 3;
const VIDEO_MAX_BITS_PER_SECOND = 2_500_000;
const VIDEO_MAX_FRAMES_PER_SECOND = 60;
/** Voice is tuned far lower than this by default, and the games play music. */
const AUDIO_MAX_BITS_PER_SECOND = 96_000;
/** A dense display doubles the canvas, and every guest's copy is encoded on the host's machine. */
const LONGEST_SIDE_PIXELS = 1280;
const CANVAS_RETRY_MILLISECONDS = 100;
/** A phone encodes while it plays, for a guest who mostly watches on a phone too. */
const PHONE_LONGEST_SIDE_PIXELS = 800;
/** What the engine dispatches after each frame whose canvas holds more than the picture: its
    on-screen controls. `detail` is the picture's [x, y, width, height] in canvas pixels. */
const PICTURE_EVENT = 'insiculous-picture';

/**
 * Hands `onTrack` a track of everything the page plays, once it plays something. The engine keeps
 * its AudioContext to itself but connects each buffer it plays to the speakers, so that call is the
 * one place to listen in. Returns the function that stops listening.
 */
export function tapPageSound(onTrack, AudioNodeCtor = globalThis.AudioNode) {
  if (!AudioNodeCtor) return () => {};
  const taps = new Map();
  const { connect } = AudioNodeCtor.prototype;
  AudioNodeCtor.prototype.connect = function (target, ...ports) {
    const connected = connect.call(this, target, ...ports);
    const { context } = this;
    if (target === context.destination && typeof context.createMediaStreamDestination === 'function') {
      let tap = taps.get(context);
      if (!tap) {
        tap = context.createMediaStreamDestination();
        taps.set(context, tap);
        onTrack(tap.stream.getAudioTracks()[0]);
      }
      connect.call(this, tap);
    }
    return connected;
  };
  return () => {
    AudioNodeCtor.prototype.connect = connect;
    for (const tap of taps.values()) {
      for (const track of tap.stream.getTracks()) track.stop();
    }
    taps.clear();
  };
}

/**
 * Copies the game's picture, without the host's own on-screen controls, into a canvas of its own
 * each time the engine draws. Return false from `onCanvas` to retry on the next public frame.
 * A game whose canvas is all picture never calls it. Returns the function that stops copying.
 */
export function copyPicture(findCanvas, onCanvas, {
  eventTarget = globalThis,
  createCanvas = () => globalThis.document.createElement('canvas'),
} = {}) {
  let copy = null;
  let surface = null;
  let handedOver = false;
  const draw = ({ detail: [x, y, width, height] }) => {
    const canvas = findCanvas();
    if (!canvas || !(width > 0 && height > 0)) return;
    if (copy === null) {
      copy = createCanvas();
      surface = copy.getContext('2d', { alpha: false });
    }
    const scale = Math.min(1, PHONE_LONGEST_SIDE_PIXELS / Math.max(width, height));
    const [copyWidth, copyHeight] = [Math.round(width * scale), Math.round(height * scale)];
    // Setting a size clears the canvas, so only a turned phone does.
    if (copy.width !== copyWidth || copy.height !== copyHeight) Object.assign(copy, { width: copyWidth, height: copyHeight });
    // Within the event: a WebGPU canvas is blank to a copy made any later.
    surface.drawImage(canvas, x, y, width, height, 0, 0, copyWidth, copyHeight);
    // Drawing the crop can succeed before a phone is ready to capture it.
    if (!handedOver) handedOver = onCanvas(copy) !== false;
  };
  eventTarget.addEventListener(PICTURE_EVENT, draw);
  return () => eventTarget.removeEventListener(PICTURE_EVENT, draw);
}

export function createGameBroadcast({
  findCanvas = () => null,
  getPictureListener = () => null,
  onPictureHeld = () => {},
  onPictureError = () => {},
  tapSound = tapPageSound,
  watchPicture = copyPicture,
  MediaStreamCtor = globalThis.MediaStream,
  setTimer = (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimer = (timerId) => clearTimeout(timerId),
} = {}) {
  /** One each: a browser holds the picture back to match the sound of the same stream, and in a
      game a late picture is worse than a sound a moment out of step. */
  const streams = MediaStreamCtor ? { video: new MediaStreamCtor(), audio: new MediaStreamCtor() } : null;
  const guests = new Set();
  const picture = createPictureGuard({ getPictureListener, onPictureHeld, onPictureError });
  let pictureAttempts = 0;
  let videoTrack = null;
  let audioTrack = null;
  let videoScale = 1;
  let untapSound = null;
  let unwatchPicture = null;
  let canvasTimerId = null;

  /** What each sender has still to finish. Two changes at once would refuse each other's
      settings, and the slower could put a stopped track back. */
  const sending = new WeakMap();

  /** Sends whatever `kind` has to send once this sender's turn comes. */
  function updateSender(sender, kind) {
    sending.set(sender, (sending.get(sender) ?? Promise.resolve()).then(() => setSenderTrack(sender, kind)));
  }

  async function setSenderTrack(sender, kind) {
    try {
      const parameters = sender.getParameters();
      const resized = kind === 'video'
        ? (parameters.encodings ?? []).filter((encoding) => (encoding.scaleResolutionDownBy ?? 1) !== videoScale) : [];
      for (const encoding of resized) encoding.scaleResolutionDownBy = videoScale;
      if (resized.length > 0) await sender.setParameters(parameters);
    } catch {
      // Full size costs the host more work, and is still better than no picture.
    }
    try {
      const track = kind === 'video' ? videoTrack : audioTrack;
      if (track) await sender.replaceTrack(track);
    } catch {
      // The guest left, or this browser refused the track. The room still works as a controller.
    }
  }

  function setVideoTrack(track) {
    videoTrack = track;
    for (const guest of guests) updateSender(guest.video, 'video');
  }

  function setAudioTrack(track) {
    if ('contentHint' in track) track.contentHint = 'music';
    audioTrack = track;
    for (const guest of guests) updateSender(guest.audio, 'audio');
  }

  /** Promise the two tracks to a guest. Call before the connection's offer is made. */
  function addGuest(peerConnection) {
    if (!streams || typeof peerConnection.addTransceiver !== 'function') return;
    for (const guest of guests) {
      if (guest.peerConnection.connectionState === 'closed') guests.delete(guest);
    }
    const send = (kind, encoding) => peerConnection.addTransceiver(kind, {
      direction: 'sendonly',
      streams: [streams[kind]],
      sendEncodings: [encoding],
    }).sender;
    const guest = {
      peerConnection,
      video: send('video', { maxBitrate: VIDEO_MAX_BITS_PER_SECOND, maxFramerate: VIDEO_MAX_FRAMES_PER_SECOND }),
      audio: send('audio', { maxBitrate: AUDIO_MAX_BITS_PER_SECOND }),
    };
    guests.add(guest);
    if (videoTrack) updateSender(guest.video, 'video');
    if (audioTrack) updateSender(guest.audio, 'audio');
  }

  /** Return true once a protected track is ready to replace the previous picture. */
  function film(canvas) {
    const [track] = canvas?.captureStream().getVideoTracks() ?? [];
    if (!track) throw new Error('nothing to film yet');
    if (!picture.protect(track)) {
      pictureAttempts += 1;
      if (pictureAttempts < PICTURE_ATTEMPTS) {
        canvasTimerId = setTimer(filmGameCanvas, CANVAS_RETRY_MILLISECONDS);
      } else {
        onPictureError('Guests can use their controllers, but the picture is off. End the room and try again.');
      }
      return false;
    }
    // Under 'motion' the encoder shrank the picture to 300 pixels wide as the connection warmed
    // up and never grew it back. Pixel art and score text need every pixel.
    if ('contentHint' in track) track.contentHint = 'detail';
    videoScale = Math.max(1, canvas.width / LONGEST_SIDE_PIXELS, canvas.height / LONGEST_SIDE_PIXELS);
    const previous = videoTrack;
    setVideoTrack(track);
    if (previous) void stopOnceUnsent(previous);
    return true;
  }

  /** A guest whose browser refused the new track keeps the old one, and still has a picture. */
  async function stopOnceUnsent(track) {
    await Promise.all([...guests].map((guest) => sending.get(guest.video)));
    if ([...guests].some((guest) => guest.video.track === track)) return;
    picture.retire(track);
  }

  function filmGameCanvas() {
    canvasTimerId = null;
    if (!untapSound) return;
    const canvas = findCanvas();
    if (canvas && typeof canvas.captureStream !== 'function') return;
    try {
      film(canvas);
    } catch {
      // The game has not drawn yet, and Firefox throws on a canvas nothing has drawn on.
      canvasTimerId = setTimer(filmGameCanvas, CANVAS_RETRY_MILLISECONDS);
    }
  }

  function filmPicture(copy) {
    if (!picture.allowed || typeof copy.captureStream !== 'function') return false;
    if (canvasTimerId !== null) clearTimer(canvasTimerId);
    canvasTimerId = null;
    try {
      return film(copy);
    } catch {
      // Keep protecting the previous track while waiting for another public frame.
      return false;
    }
  }

  /** Start sending, as soon as `findCanvas` has the canvas the game draws on. */
  function start() {
    if (!streams || untapSound) return;
    pictureAttempts = 0;
    untapSound = tapSound(setAudioTrack);
    unwatchPicture = watchPicture(() => picture.allowed ? findCanvas() : null, filmPicture);
    filmGameCanvas();
  }

  function stop() {
    if (canvasTimerId !== null) clearTimer(canvasTimerId);
    canvasTimerId = null;
    videoTrack = null;
    audioTrack = null;
    guests.clear();
    try {
      picture.stop();
    } finally {
      unwatchPicture?.();
      unwatchPicture = null;
      untapSound?.();
      untapSound = null;
    }
  }

  return { addGuest, start, stop };
}
