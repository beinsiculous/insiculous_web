// The guest's side of the live view: the host's picture and sound above the /join/ controller.
//
// The view shows itself only while a picture is arriving. When there is none the page says so,
// because the controller beside it still works.

const PICTURE_WAIT_MILLISECONDS = 6000;
const STILL_CHECK_MILLISECONDS = 2000;
const RELAY_NOTE = 'Your network only lets the controller through, so there is no live picture here. Watch the host’s screen instead.';
const PRIVATE_NOTE = 'Picture paused. The host may be using Players or another tab. The picture returns automatically.';
const WAITING_NOTE = 'No live picture from the host yet. It appears here once their game is running and their browser can send it. Until then, watch the host’s screen.';
const BLOCKED_NOTE = 'Your browser is holding the picture back. Press any control to start it.';
const STILL_NOTE = 'The picture has stopped. The game pauses while the host’s tab is hidden, so ask the host to bring it to the front.';

/**
 * Wires the view inside `root`. `focusFallback` takes focus when a focused button goes away.
 * Returns { setStream, setTransport, setPictureHeld, reset }.
 */
export function mountGameView(root, {
  announce = () => {},
  focusFallback = null,
  documentTarget = globalThis.document,
  setTimer = (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimer = (timerId) => clearTimeout(timerId),
  setRepeat = (callback, intervalMs) => setInterval(callback, intervalMs),
  clearRepeat = (timerId) => clearInterval(timerId),
} = {}) {
  const panel = root.querySelector('#controller-panel');
  const frame = root.querySelector('#game-view');
  const video = root.querySelector('#game-view-video');
  const note = root.querySelector('#game-view-note');
  const soundButton = root.querySelector('#controller-sound');
  const pictureButton = root.querySelector('#controller-picture');
  if (!panel || !frame || !video || !soundButton || !pictureButton) {
    return { setStream() {}, setTransport() {}, setPictureHeld() {}, reset() {} };
  }

  let stream = null;
  let live = false;
  let audioReady = false;
  let pictureHeld = false;
  let waitingForFrame = false;
  let transport = null;
  let pictureOn = true;
  let soundOn = false;
  let waitTimerId = null;
  let stillTimerId = null;
  let framesSinceCheck = 0;

  function render() {
    const focused = documentTarget?.activeElement;
    const pictureShown = live && pictureOn;
    frame.hidden = !pictureShown;
    panel.dataset.picture = pictureShown ? 'on' : 'off';
    soundButton.hidden = !live && !audioReady;
    pictureButton.hidden = !live;
    soundButton.setAttribute('aria-pressed', String(soundOn));
    soundButton.textContent = `Sound: ${soundOn ? 'On' : 'Off'}`;
    pictureButton.setAttribute('aria-pressed', String(pictureOn));
    pictureButton.textContent = `Picture: ${pictureOn ? 'On' : 'Off'}`;
    // A held track can freeze the last decoded frame. Keep the controller
    // in place and let the audio continue while the image is covered.
    video.style.opacity = pictureHeld || waitingForFrame ? '0' : '';
    video.muted = !soundOn;
    if ((soundButton.hidden && focused === soundButton) || (pictureButton.hidden && focused === pictureButton)) {
      focusFallback?.focus();
    }
  }

  function showNote(text) {
    if (waitTimerId !== null) clearTimer(waitTimerId);
    waitTimerId = null;
    if (!note) return;
    if (pictureHeld && transport !== 'relay' && text !== BLOCKED_NOTE) text = PRIVATE_NOTE;
    note.textContent = text;
    note.hidden = !text;
  }

  /** A mouse or finger leaves focus on the button it pressed, where the game's keys go unheard. */
  function returnFocus(event) {
    if (event.detail > 0) focusFallback?.focus({ preventScroll: true });
  }

  /** A phone saving power, or a browser told to, refuses even a silent video until a key or touch. */
  async function play() {
    const source = stream;
    try {
      await video.play();
      if (source !== stream) return;
      if (note?.textContent === BLOCKED_NOTE) showNote('');
    } catch (error) {
      if (source === stream && (live || audioReady) && error?.name === 'NotAllowedError') showNote(BLOCKED_NOTE);
    }
  }

  function playIfHeldBack() {
    if ((live || audioReady) && video.paused) void play();
  }

  /** The game draws all the time it runs, so a picture with no new frames is a game that stopped. */
  function watchFrames() {
    if (stillTimerId !== null || typeof video.requestVideoFrameCallback !== 'function') return;
    const watched = stream;
    const countFrame = () => {
      if (watched !== stream) return;
      if (waitingForFrame && !pictureHeld) {
        waitingForFrame = false;
        render();
      }
      framesSinceCheck += 1;
      if (note?.textContent === STILL_NOTE) showNote('');
      if (stillTimerId !== null) video.requestVideoFrameCallback(countFrame);
    };
    let watching = false;
    stillTimerId = setRepeat(() => {
      // An unwatched page or a hidden picture gets no frames either, and that says nothing.
      const watchable = !pictureHeld && pictureOn && !video.paused && !documentTarget?.hidden;
      if (watchable && watching && framesSinceCheck === 0 && !note?.textContent) showNote(STILL_NOTE);
      watching = watchable;
      framesSinceCheck = 0;
    }, STILL_CHECK_MILLISECONDS);
    video.requestVideoFrameCallback(countFrame);
  }

  function stopWatchingFrames() {
    if (stillTimerId !== null) clearRepeat(stillTimerId);
    stillTimerId = null;
  }

  function goLive(arrived) {
    if (stream !== arrived || live) return;
    live = true;
    showNote('');
    render();
    void play();
    watchFrames();
    frame.scrollIntoView?.({ block: 'start' });
    if (!pictureHeld) {
      announce(soundOn ? 'Live picture connected.' : 'Live picture connected. Sound is off until you turn it on.');
    }
  }

  function setStream(nextStream) {
    if (nextStream === stream) return;
    stream = nextStream;
    waitingForFrame = false;
    if (live) showNote('');
    live = false;
    audioReady = false;
    stopWatchingFrames();
    soundOn = false;
    video.srcObject = stream;
    render();
    // The host can send sound before the first public image arrives.
    const audio = stream?.getAudioTracks()[0];
    if (audio) {
      const ready = () => {
        if (stream !== nextStream) return;
        audioReady = true;
        render();
      };
      if (audio.muted) audio.addEventListener('unmute', ready, { once: true });
      else ready();
    }
    const track = stream?.getVideoTracks()[0];
    if (!track) return;
    // A track is muted until its first packet: the host's game may still be loading.
    if (track.muted) track.addEventListener('unmute', () => goLive(nextStream), { once: true });
    else goLive(nextStream);
  }

  function setPictureHeld(held) {
    if (pictureHeld === held || transport === 'relay') return;
    pictureHeld = held;
    waitingForFrame = !held && live && stillTimerId !== null;
    framesSinceCheck = 0;
    setTransport(transport);
    if (!held) playIfHeldBack();
  }

  function setTransport(mode) {
    transport = mode;
    if (mode === 'relay') {
      pictureHeld = false;
      waitingForFrame = false;
    }
    render();
    const blocked = video.paused && (live || audioReady) && note?.textContent === BLOCKED_NOTE;
    showNote(mode === 'relay' ? RELAY_NOTE : blocked ? BLOCKED_NOTE : '');
    if (mode === 'webrtc' && !live && !pictureHeld && !blocked) waitTimerId = setTimer(() => showNote(WAITING_NOTE), PICTURE_WAIT_MILLISECONDS);
  }

  soundButton.addEventListener('click', (event) => {
    soundOn = !soundOn;
    render();
    void play();
    announce(soundOn ? 'Game sound on.' : 'Game sound off.');
    returnFocus(event);
  });
  pictureButton.addEventListener('click', (event) => {
    pictureOn = !pictureOn;
    render();
    void play();
    announce(pictureOn ? 'Live picture shown.' : 'Live picture hidden.');
    returnFocus(event);
  });
  panel.addEventListener('pointerup', playIfHeldBack);
  documentTarget?.addEventListener?.('keydown', playIfHeldBack);

  return {
    setStream,
    setTransport,
    setPictureHeld,
    reset() {
      pictureHeld = false;
      pictureOn = true;
      setStream(null);
      setTransport(null);
    },
  };
}
