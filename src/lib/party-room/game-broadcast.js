// The host's side of the live view: the game's canvas and sound as WebRTC media, sent to every
// guest on the peer connection the room already opens. The game itself knows nothing about it.
//
// Both tracks are promised before they exist. A room can open while its game is still loading, and
// the sound only shows itself once the game plays some; a sender with no track negotiates all the
// same, so neither has to renegotiate later.

const VIDEO_MAX_BITS_PER_SECOND = 2_500_000;
const VIDEO_MAX_FRAMES_PER_SECOND = 60;
/** Voice is tuned far lower than this by default, and the games play music. */
const AUDIO_MAX_BITS_PER_SECOND = 96_000;
/** A dense display doubles the canvas, and every guest's copy is encoded on the host's machine. */
const LONGEST_SIDE_PIXELS = 1280;
const CANVAS_RETRY_MILLISECONDS = 100;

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

export function createGameBroadcast({
  findCanvas = () => null,
  tapSound = tapPageSound,
  MediaStreamCtor = globalThis.MediaStream,
  setTimer = (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimer = (timerId) => clearTimeout(timerId),
} = {}) {
  /** Groups the two tracks for the guest, so sound and picture stay together. */
  const stream = MediaStreamCtor ? new MediaStreamCtor() : null;
  const guests = new Set();
  let videoTrack = null;
  let audioTrack = null;
  let videoScale = 1;
  let untapSound = null;
  let canvasTimerId = null;

  async function setSenderTrack(sender, track, scale) {
    if (scale > 1) {
      try {
        const parameters = sender.getParameters();
        for (const encoding of parameters.encodings ?? []) encoding.scaleResolutionDownBy = scale;
        await sender.setParameters(parameters);
      } catch {
        // Full size costs the host more work, and is still better than no picture.
      }
    }
    try {
      await sender.replaceTrack(track);
    } catch {
      // The guest left, or this browser refused the track. The room still works as a controller.
    }
  }

  function setVideoTrack(track) {
    videoTrack = track;
    for (const guest of guests) void setSenderTrack(guest.video, track, videoScale);
  }

  function setAudioTrack(track) {
    if ('contentHint' in track) track.contentHint = 'music';
    audioTrack = track;
    for (const guest of guests) void setSenderTrack(guest.audio, track, 1);
  }

  /** Promise the two tracks to a guest. Call before the connection's offer is made. */
  function addGuest(peerConnection) {
    if (!stream || typeof peerConnection.addTransceiver !== 'function') return;
    for (const guest of guests) {
      if (guest.peerConnection.connectionState === 'closed') guests.delete(guest);
    }
    const send = (kind, encoding) => peerConnection.addTransceiver(kind, {
      direction: 'sendonly',
      streams: [stream],
      sendEncodings: [encoding],
    }).sender;
    const guest = {
      peerConnection,
      video: send('video', { maxBitrate: VIDEO_MAX_BITS_PER_SECOND, maxFramerate: VIDEO_MAX_FRAMES_PER_SECOND }),
      audio: send('audio', { maxBitrate: AUDIO_MAX_BITS_PER_SECOND }),
    };
    guests.add(guest);
    if (videoTrack) void setSenderTrack(guest.video, videoTrack, videoScale);
    if (audioTrack) void setSenderTrack(guest.audio, audioTrack, 1);
  }

  function filmCanvas() {
    canvasTimerId = null;
    const canvas = findCanvas();
    if (canvas && typeof canvas.captureStream !== 'function') return;
    try {
      const [track] = canvas?.captureStream().getVideoTracks() ?? [];
      if (!track) throw new Error('nothing to film yet');
      // Under 'motion' the encoder shrank the picture to 300 pixels wide as the connection warmed
      // up and never grew it back. Pixel art and score text need every pixel.
      if ('contentHint' in track) track.contentHint = 'detail';
      videoScale = Math.max(1, canvas.width / LONGEST_SIDE_PIXELS, canvas.height / LONGEST_SIDE_PIXELS);
      setVideoTrack(track);
    } catch {
      // The game has not drawn yet, and Firefox throws on a canvas nothing has drawn on.
      canvasTimerId = setTimer(filmCanvas, CANVAS_RETRY_MILLISECONDS);
    }
  }

  /** Start sending, as soon as `findCanvas` has the canvas the game draws on. */
  function start() {
    if (!stream || untapSound) return;
    untapSound = tapSound(setAudioTrack);
    filmCanvas();
  }

  function stop() {
    if (canvasTimerId !== null) clearTimer(canvasTimerId);
    canvasTimerId = null;
    untapSound?.();
    untapSound = null;
    videoTrack?.stop();
    videoTrack = null;
    audioTrack = null;
    guests.clear();
  }

  return { addGuest, start, stop };
}
