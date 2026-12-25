// The live view's two halves: what the host promises and sends, and when the guest shows it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyPicture, createGameBroadcast, tapPageSound } from '../src/lib/party-room/game-broadcast.js';
import { mountGameView } from '../src/lib/party-room/game-view.js';
import { PeerChannel } from '../src/lib/party-room/peer-channel.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));

class FakeStream {
  constructor(tracks = []) { this.tracks = tracks; }
  addTrack(track) { this.tracks.push(track); }
  getTracks() { return this.tracks; }
  getVideoTracks() { return this.tracks.filter((track) => track.kind === 'video'); }
  getAudioTracks() { return this.tracks.filter((track) => track.kind === 'audio'); }
}

function fakeTrack(kind, muted = false) {
  const track = new EventTarget();
  return Object.assign(track, { kind, muted, contentHint: '', stopped: false, stop() { track.stopped = true; } });
}

function fakeConnection() {
  const connection = { connectionState: 'new', senders: {} };
  connection.addTransceiver = (kind, init) => {
    const sender = {
      init,
      track: null,
      encodings: init.sendEncodings.map((encoding) => ({ ...encoding })),
      getParameters: () => ({ encodings: sender.encodings }),
      async setParameters(parameters) { sender.encodings = parameters.encodings; },
      async replaceTrack(track) { sender.track = track; },
    };
    connection.senders[kind] = sender;
    return { sender };
  };
  return connection;
}

function fakeCanvas(width = 800, height = 600) {
  const track = fakeTrack('video');
  return { width, height, track, captureStream: () => new FakeStream([track]) };
}

test('a local Players menu hides the picture from current and late guests until the next public frame', async () => {
  const canvas = fakeCanvas();
  let listener;
  const broadcast = createGameBroadcast({
    watchPicture: () => () => {},
    findCanvas: () => canvas,
    getPictureListener: () => callback => {
      if (callback) assert.equal(canvas.track.enabled, false, 'the last frame may contain a nickname');
      else assert.equal(canvas.track.stopped, true, 'stop sharing before restoring local names');
      listener = callback;
    },
    tapSound: () => () => {},
    MediaStreamCtor: FakeStream,
  });
  const early = fakeConnection();
  broadcast.addGuest(early);
  broadcast.start();
  await settle();
  assert.equal(early.senders.video.track.enabled, false);
  listener(true);
  assert.equal(early.senders.video.track.enabled, true);
  listener(false);
  const late = fakeConnection();
  broadcast.addGuest(late);
  await settle();
  assert.equal(early.senders.video.track.enabled, false);
  assert.equal(late.senders.video.track.enabled, false);
  listener(true);
  assert.equal(late.senders.video.track.enabled, true);
  broadcast.stop();
  assert.equal(listener, undefined);
});

test('a refused picture listener leaves guests without video', async () => {
  const canvas = fakeCanvas();
  const broadcast = createGameBroadcast({
    watchPicture: () => () => {},
    findCanvas: () => canvas,
    getPictureListener: () => () => { throw new Error('unavailable'); },
    tapSound: () => () => {},
    MediaStreamCtor: FakeStream,
  });
  const guest = fakeConnection();
  broadcast.addGuest(guest);
  broadcast.start();
  await settle();
  assert.equal(canvas.track.stopped, true);
  assert.equal(guest.senders.video.track, null);
  broadcast.stop();
});

test('a guest who joins before the game has booted gets the picture and sound once they exist', async () => {
  let canvas = null;
  let playSound = null;
  let untapped = false;
  const timers = [];
  const broadcast = createGameBroadcast({
    findCanvas: () => canvas,
    tapSound: (onTrack) => { playSound = onTrack; return () => { untapped = true; }; },
    watchPicture: () => () => {},
    MediaStreamCtor: FakeStream,
    setTimer: (callback) => timers.push(callback),
    clearTimer: () => {},
  });
  const early = fakeConnection();
  broadcast.addGuest(early);
  assert.equal(early.senders.video.init.direction, 'sendonly');
  assert.notEqual(early.senders.video.init.streams[0], early.senders.audio.init.streams[0], 'the picture never waits for the sound');

  broadcast.start();
  await settle();
  assert.equal(early.senders.video.track, null, 'the placeholder is never filmed');
  canvas = fakeCanvas();
  timers.shift()();
  const sound = fakeTrack('audio');
  playSound(sound);
  await settle();
  assert.equal(early.senders.video.track, canvas.track);
  assert.equal(early.senders.audio.track, sound);
  assert.equal(canvas.track.contentHint, 'detail');

  const late = fakeConnection();
  broadcast.addGuest(late);
  await settle();
  assert.equal(late.senders.video.track, canvas.track);
  assert.equal(late.senders.audio.track, sound);

  broadcast.stop();
  assert.equal(canvas.track.stopped, true);
  assert.equal(untapped, true);
});

test('a dense display is scaled down before it is sent, and an ordinary one is not', async () => {
  for (const [canvas, scale] of [[fakeCanvas(1600, 1200), 1.25], [fakeCanvas(800, 600), undefined]]) {
    const broadcast = createGameBroadcast({ findCanvas: () => canvas, tapSound: () => () => {}, watchPicture: () => () => {}, MediaStreamCtor: FakeStream });
    const guest = fakeConnection();
    broadcast.addGuest(guest);
    broadcast.start();
    await settle();
    assert.equal(guest.senders.video.encodings[0].scaleResolutionDownBy, scale);
    broadcast.stop();
  }
});

test('a refused scale still sends the picture, and a canvas not yet drawn on is tried again', async () => {
  const canvas = fakeCanvas(1600, 1200);
  const { captureStream } = canvas;
  canvas.captureStream = () => { throw new Error('no context yet'); };
  const timers = [];
  const broadcast = createGameBroadcast({ findCanvas: () => canvas, tapSound: () => () => {}, watchPicture: () => () => {}, MediaStreamCtor: FakeStream,
    setTimer: (callback) => timers.push(callback), clearTimer: () => {} });
  const guest = fakeConnection();
  broadcast.addGuest(guest);
  guest.senders.video.setParameters = async () => { throw new Error('refused'); };
  broadcast.start();
  canvas.captureStream = captureStream;
  timers.shift()();
  await settle();
  assert.equal(guest.senders.video.track, canvas.track);
  broadcast.stop();
});

test('a browser without the media parts leaves the room a controller', () => {
  const noStream = createGameBroadcast({ MediaStreamCtor: null, tapSound: () => assert.fail('nothing to tap for') });
  noStream.addGuest(fakeConnection());
  noStream.start();
  noStream.stop();
  const noCapture = createGameBroadcast({ findCanvas: () => ({}), tapSound: () => () => {}, watchPicture: () => () => {}, MediaStreamCtor: FakeStream });
  noCapture.addGuest({});
  noCapture.start();
  noCapture.stop();
});

test('the sound tap copies only what reaches the speakers, and lets go afterwards', () => {
  const links = [];
  class FakeNode {
    constructor(context) { this.context = context; }
    connect(target) { links.push([this, target]); return target; }
  }
  const original = FakeNode.prototype.connect;
  const track = fakeTrack('audio');
  const context = {};
  context.destination = new FakeNode(context);
  const tap = Object.assign(new FakeNode(context), { stream: new FakeStream([track]) });
  context.createMediaStreamDestination = () => tap;
  const tracks = [];
  const untap = tapPageSound((heard) => tracks.push(heard), FakeNode);

  const [source, gain] = [new FakeNode(context), new FakeNode(context)];
  source.connect(gain);
  assert.equal(gain.connect(context.destination), context.destination);
  source.connect(context.destination);
  assert.deepEqual(tracks, [track], 'one track however much plays');
  assert.deepEqual(links.filter(([, target]) => target === tap).map(([from]) => from), [gain, source]);
  untap();
  assert.equal(FakeNode.prototype.connect, original);
  assert.equal(track.stopped, true);
});

function mountFakeView() {
  const element = (tag) => Object.assign(new EventTarget(), {
    tag, hidden: true, style: {}, dataset: {}, attributes: {}, textContent: '', scrolled: 0,
    setAttribute(name, value) { this.attributes[name] = value; },
    scrollIntoView() { this.scrolled += 1; },
    focus() { page.activeElement = this; },
  });
  const page = Object.assign(new EventTarget(), { activeElement: null, hidden: false });
  const ids = ['controller-panel', 'game-view', 'game-view-video', 'game-view-note', 'controller-sound', 'controller-picture', 'controller-pad'];
  const elements = Object.fromEntries(ids.map((id) => [id, element(id)]));
  const video = Object.assign(elements['game-view-video'], { muted: true, paused: true, plays: 0, srcObject: null,
    async play() { video.plays += 1; video.paused = false; } });
  const said = [];
  const timers = [];
  const repeats = [];
  const view = mountGameView({ querySelector: (selector) => elements[selector.slice(1)] },
    { announce: (text) => said.push(text), focusFallback: elements['controller-pad'], documentTarget: page, MediaStreamCtor: FakeStream,
      setTimer: (callback) => { timers.push(callback); return timers.length; },
      clearTimer: (id) => { timers[id - 1] = () => {}; },
      setRepeat: (callback) => repeats.push(callback), clearRepeat: () => repeats.pop() });
  const click = (id, detail = 1) => {
    elements[id].focus();
    elements[id].dispatchEvent(Object.assign(new Event('click'), { detail }));
  };
  return { view, elements, video, page, said, timers, repeats, click };
}

test('the picture shows when its first packet lands, silent until Sound is pressed', () => {
  const { view, elements, video, said, click } = mountFakeView();
  const track = fakeTrack('video', true);
  view.setStream(new FakeStream([track, fakeTrack('audio', true)]));
  assert.equal(elements['game-view'].hidden, true);
  assert.equal(elements['controller-sound'].hidden, true);

  track.dispatchEvent(new Event('unmute'));
  assert.equal(elements['game-view'].hidden, false);
  assert.equal(elements['game-view'].scrolled, 1);
  assert.equal(video.muted, true);
  assert.match(said.at(-1), /sound is off/i);

  click('controller-sound');
  assert.equal(video.muted, false);
  assert.equal(elements['controller-sound'].attributes['aria-pressed'], 'true');
  click('controller-picture');
  assert.equal(elements['game-view'].hidden, true);
  assert.equal(video.muted, false, 'hiding the picture keeps the sound');
});

test('losing the connection takes the view away without losing focus, and the relay says why', () => {
  const { view, elements, page } = mountFakeView();
  view.setStream(new FakeStream([fakeTrack('video')]));
  assert.equal(elements['game-view'].hidden, false);
  elements['controller-sound'].focus();
  view.setStream(null);
  view.setTransport('relay');
  assert.equal(elements['game-view'].hidden, true);
  assert.equal(elements['controller-sound'].hidden, true);
  assert.equal(page.activeElement, elements['controller-pad']);
  assert.equal(elements['game-view-note'].hidden, false);
  view.reset();
  assert.equal(elements['game-view-note'].hidden, true);
});

test('a click gives focus back to the pad, and the keyboard keeps its place', () => {
  const { view, elements, page, click } = mountFakeView();
  view.setStream(new FakeStream([fakeTrack('video')]));
  for (const id of ['controller-sound', 'controller-picture']) {
    click(id);
    assert.equal(page.activeElement, elements['controller-pad']);
    click(id, 0);
    assert.equal(page.activeElement, elements[id]);
  }
});

test('a direct guest whose picture never comes is told, and one whose picture comes is not', () => {
  const waiting = mountFakeView();
  waiting.view.setTransport('webrtc');
  assert.equal(waiting.elements['game-view-note'].hidden, true);
  for (const expire of waiting.timers) expire();
  assert.equal(waiting.elements['game-view-note'].hidden, false);
  waiting.view.setStream(new FakeStream([fakeTrack('video')]));
  assert.equal(waiting.elements['game-view-note'].hidden, true);

  const prompt = mountFakeView();
  prompt.view.setTransport('webrtc');
  prompt.view.setStream(new FakeStream([fakeTrack('video')]));
  for (const expire of prompt.timers) expire();
  assert.equal(prompt.elements['game-view-note'].hidden, true);
});

test('a picture the browser holds back says so, and any key starts it', async () => {
  const { view, elements, video, page } = mountFakeView();
  const { play } = video;
  video.play = async () => { throw Object.assign(new Error('blocked'), { name: 'NotAllowedError' }); };
  view.setStream(new FakeStream([fakeTrack('video')]));
  await settle();
  assert.match(elements['game-view-note'].textContent, /press any control/i);
  video.play = play;
  page.dispatchEvent(new Event('keydown'));
  await settle();
  assert.equal(video.paused, false);
  assert.equal(elements['game-view-note'].hidden, true);
});

test('a picture that stops is named until it moves again, but not while nobody is looking', () => {
  const { view, elements, video, page, repeats } = mountFakeView();
  let frame = null;
  video.requestVideoFrameCallback = (callback) => { frame = callback; };
  video.play = async () => { video.paused = false; };
  video.paused = false;
  view.setStream(new FakeStream([fakeTrack('video')]));
  const [check] = repeats;
  const note = elements['game-view-note'];
  frame(); check(); frame(); check();
  assert.equal(note.hidden, true);
  page.hidden = true; check(); check(); page.hidden = false; check();
  assert.equal(note.hidden, true, 'the first look after coming back proves nothing');
  check();
  assert.match(note.textContent, /picture has stopped/i);
  frame();
  assert.equal(note.hidden, true);
  check(); check();
  view.setStream(null);
  assert.equal(note.hidden, true);
  assert.equal(repeats.length, 0);
});

test('a stream that was replaced cannot open the view late', () => {
  const { view, elements } = mountFakeView();
  const old = fakeTrack('video', true);
  view.setStream(new FakeStream([old]));
  view.setStream(null);
  old.dispatchEvent(new Event('unmute'));
  assert.equal(elements['game-view'].hidden, true);
});

test('a peer connection that refuses media still opens as a controller link, and its end clears the stream', () => {
  class Connection { close() {} }
  const streams = [];
  const modes = [];
  const channel = new PeerChannel({
    role: 'guest', peerId: 'host', PeerConnectionCtor: Connection, MediaStreamCtor: FakeStream, sendSignal() {}, sendRelay() {},
    onPeerConnection() { throw new Error('no media here'); },
    onStream: (stream) => streams.push(stream),
    onModeChange: (mode) => modes.push(mode),
    setTimer: () => 1, clearTimer() {},
  });
  const connection = channel.ensurePeerConnection();
  assert.ok(connection);
  const [receiver, soundReceiver] = [{ jitterBufferTarget: null }, { jitterBufferTarget: null }];
  const [picture, sound] = [fakeTrack('video'), fakeTrack('audio')];
  connection.ontrack({ track: sound, receiver: soundReceiver, streams: [] });
  assert.deepEqual(streams, [], 'sound alone is no picture');
  connection.ontrack({ track: picture, receiver, streams: [] });
  assert.equal(receiver.jitterBufferTarget, 0, 'nothing is held back to smooth it');
  assert.equal(soundReceiver.jitterBufferTarget, null, 'sound with no buffer crackles');
  assert.deepEqual(streams[0].getTracks(), [sound, picture]);
  channel.fallbackToRelay();
  assert.equal(streams.length, 2);
  assert.equal(streams[1], null);
  assert.deepEqual(modes, ['relay']);
});

test('a partial registration is retired before a bounded retry with a fresh track', async () => {
  const timers = [];
  const tracks = [];
  const registrations = [];
  const failures = [];
  let reject = true;
  const broadcast = createGameBroadcast({
    watchPicture: () => () => {},
    findCanvas() {
      const canvas = fakeCanvas();
      tracks.push(canvas.track);
      return canvas;
    },
    getPictureListener: () => listener => {
      registrations.push(listener);
      if (reject && listener) throw new Error('unavailable');
    },
    setTimer: run => timers.push(run),
    clearTimer: () => {},
    onPictureError: text => failures.push(text),
    MediaStreamCtor: FakeStream,
    tapSound: () => () => {},
  });
  const guest = fakeConnection();
  broadcast.addGuest(guest);
  broadcast.start();
  assert.equal(tracks[0].stopped, true);
  assert.equal(registrations.at(-1), undefined);
  assert.equal(guest.senders.video.track, null);
  reject = false;
  timers.shift()();
  await settle();
  assert.equal(guest.senders.video.track, tracks[1]);
  assert.equal(tracks[1].enabled, false);
  registrations[0](true);
  assert.equal(tracks[0].enabled, false);
  registrations.at(-1)(true);
  assert.equal(tracks[1].enabled, true);
  assert.deepEqual(failures, []);
  broadcast.stop();
});

test('a failed bridge lookup never shares a frame and reports a permanent failure', () => {
  const timers = [];
  const errors = [];
  const tracks = [];
  const broadcast = createGameBroadcast({
    watchPicture: () => () => {},
    findCanvas() {
      const canvas = fakeCanvas();
      tracks.push(canvas.track);
      return canvas;
    },
    getPictureListener() { throw new Error('stale bridge'); },
    onPictureError: message => errors.push(message),
    setTimer: run => timers.push(run),
    clearTimer: () => {},
    MediaStreamCtor: FakeStream,
    tapSound: () => () => {},
  });
  const guest = fakeConnection();
  broadcast.addGuest(guest);
  broadcast.start();
  timers.shift()();
  timers.shift()();
  assert.deepEqual(timers, []);
  assert.equal(tracks.length, 3);
  assert.ok(tracks.every(track => track.stopped));
  assert.equal(guest.senders.video.track, null);
  assert.match(errors[0], /picture is off/);
  broadcast.stop();
});

test('a broken listener cannot leave the host track live or prevent sound cleanup', () => {
  let detached = 0;
  let toggle;
  const held = [];
  const errors = [];
  const canvas = fakeCanvas();
  const broadcast = createGameBroadcast({
    watchPicture: () => () => {},
    findCanvas: () => canvas,
    getPictureListener: () => listener => {
      if (!listener) throw new Error('unregister failed');
      toggle = listener;
      toggle(false);
    },
    tapSound: () => () => { detached += 1; },
    MediaStreamCtor: FakeStream,
    onPictureHeld: value => held.push(value),
    onPictureError: text => errors.push(text),
  });
  broadcast.start();
  toggle(true);
  assert.deepEqual(held, [true, false]);
  Object.defineProperty(canvas.track, 'enabled', { set() { throw new Error('setter failed'); } });
  toggle(false);
  assert.equal(canvas.track.stopped, true);
  broadcast.stop();
  broadcast.stop();
  assert.equal(detached, 1);
  assert.equal(errors.length, 2);
});

test('sound works on a private screen before video and remains available through a long hold', () => {
  const { view, video, elements, repeats, timers, click, page } = mountFakeView();
  const note = elements['game-view-note'];
  const sound = fakeTrack('audio', true);
  const picture = fakeTrack('video', true);
  view.setTransport('webrtc');
  view.setPictureHeld(true);
  view.setStream(new FakeStream([picture, sound]));
  sound.dispatchEvent(new Event('unmute'));
  assert.equal(elements['controller-sound'].hidden, false);
  click('controller-sound', 0);
  assert.equal(video.muted, false);
  assert.deepEqual(video.srcObject.getTracks(), [sound], 'only audio can start before the picture is laid out');
  for (const expire of timers) expire();
  assert.match(note.textContent, /Players/);
  video.requestVideoFrameCallback = () => {};
  picture.dispatchEvent(new Event('unmute'));
  assert.deepEqual(video.srcObject.getTracks(), [picture, sound]);
  repeats[0]();
  repeats[0]();
  assert.match(note.textContent, /Players/);
  assert.equal(video.muted, false);
  assert.equal(page.activeElement, elements['controller-sound']);
  view.setPictureHeld(false);
  assert.equal(note.hidden, true);
  view.setPictureHeld(true);
  view.setTransport('relay');
  assert.match(note.textContent, /network/);
  view.reset();
  assert.equal(note.hidden, true);
});

test('the video stream is attached only once its container has been shown and laid out', () => {
  const { view, video, elements } = mountFakeView();
  let source = null;
  Object.defineProperty(video, 'srcObject', {
    get: () => source,
    set(next) {
      if (next?.getVideoTracks().length) {
        assert.equal(elements['game-view'].hidden, false);
        assert.equal(elements['game-view'].scrolled, 1);
      }
      source = next;
    },
  });
  const stream = new FakeStream([fakeTrack('video', true)]);
  view.setStream(stream);
  assert.equal(source, null);
  stream.getVideoTracks()[0].dispatchEvent(new Event('unmute'));
  assert.equal(source, stream);
});

test('a guest arriving during Players hears the connection once when a fresh frame appears', () => {
  const { view, video, said, timers, repeats, elements } = mountFakeView();
  video.requestVideoFrameCallback = () => {};
  const quality = { totalVideoFrames: 10, droppedVideoFrames: 0 };
  video.getVideoPlaybackQuality = () => quality;
  view.setPictureHeld(true);
  view.setStream(new FakeStream([fakeTrack('video')]));
  quality.totalVideoFrames += 1;
  view.setPictureHeld(false);
  timers.at(-1)();
  assert.deepEqual(said, []);
  quality.totalVideoFrames += 1;
  quality.droppedVideoFrames += 1;
  timers.at(-1)();
  assert.equal(video.style.opacity, '0', 'dropped frames keep the picture covered');
  view.setPictureHeld(true);
  quality.totalVideoFrames += 1;
  timers.at(-1)();
  assert.equal(video.style.opacity, '0');
  view.setPictureHeld(false);
  quality.totalVideoFrames += 1;
  timers.at(-1)();
  assert.equal(video.style.opacity, '');
  assert.match(said[0], /Live picture connected/);
  for (let check = 0; check < 3; check += 1) {
    quality.totalVideoFrames += 1;
    repeats[0]();
  }
  assert.equal(elements['game-view-note'].hidden, true, 'ongoing frames prevent a false stall notice');
  view.setPictureHeld(true);
  view.setPictureHeld(false);
  quality.totalVideoFrames += 1;
  timers.at(-1)();
  assert.equal(said.length, 1);
  view.setPictureHeld(true);
  view.setPictureHeld(false);
  view.reset();
  quality.totalVideoFrames += 1;
  timers.at(-1)();
  assert.equal(said.length, 1);
  assert.equal(repeats.length, 0);
});

test('a late sound packet from a departed room cannot reveal a stale control', () => {
  const { view, elements } = mountFakeView();
  const audio = fakeTrack('audio', true);
  view.setStream(new FakeStream([audio]));
  view.reset();
  audio.dispatchEvent(new Event('unmute'));
  assert.equal(elements['controller-sound'].hidden, true);
});

test('a hold covers frozen pixels without stopping sound and waits for a new frame', () => {
  const { view, elements, video, click } = mountFakeView();
  let nextFrame;
  video.requestVideoFrameCallback = (callback) => { nextFrame = callback; };
  view.setTransport('webrtc');
  view.setStream(new FakeStream([fakeTrack('video'), fakeTrack('audio')]));
  click('controller-sound');
  view.setPictureHeld(true);
  nextFrame();
  assert.equal(video.style.opacity, '0');
  assert.equal(elements['game-view'].hidden, false);
  assert.equal(video.muted, false);
  view.setPictureHeld(false);
  assert.equal(video.style.opacity, '0');
  nextFrame();
  assert.equal(video.style.opacity, '');
  assert.equal(video.muted, false);
  view.setPictureHeld(true);
  view.reset();
  assert.equal(video.style.opacity, '');
  assert.equal(elements['game-view'].hidden, true);
});

test('a hold preserves the play prompt and a release retries blocked playback', async () => {
  const { view, elements, video } = mountFakeView();
  const note = elements['game-view-note'];
  const { play } = video;
  video.play = async () => { throw Object.assign(new Error('blocked'), { name: 'NotAllowedError' }); };
  view.setTransport('webrtc');
  view.setStream(new FakeStream([fakeTrack('video')]));
  await settle();
  view.setPictureHeld(true);
  assert.match(note.textContent, /press any control/i);
  view.setPictureHeld(false);
  await settle();
  assert.match(note.textContent, /press any control/i);
  view.setPictureHeld(true);
  video.play = play;
  view.setPictureHeld(false);
  await settle();
  assert.equal(video.paused, false);
  assert.equal(note.hidden, true);
});

test("a phone host's guests get the picture alone, small, and still get it once the phone is turned", async () => {
  const page = new EventTarget();
  const drawn = [];
  const whole = fakeCanvas(780, 970);
  const copy = Object.assign(fakeCanvas(0, 0), {
    getContext: () => ({ drawImage: (...sent) => drawn.push(sent) }),
  });
  const broadcast = createGameBroadcast({
    findCanvas: () => whole,
    tapSound: () => () => {},
    watchPicture: (findCanvas, onCanvas) => copyPicture(findCanvas, onCanvas, { eventTarget: page, createCanvas: () => copy }),
    MediaStreamCtor: FakeStream,
  });
  const guest = fakeConnection();
  broadcast.addGuest(guest);
  broadcast.start();
  await settle();
  assert.equal(guest.senders.video.track, whole.track, 'a canvas that is all picture is sent as it is');

  const draw = (detail) => page.dispatchEvent(Object.assign(new Event('insiculous-picture'), { detail }));
  draw([0, 40, 780, 585]);
  await settle();
  assert.equal(guest.senders.video.track, copy.track);
  assert.equal(whole.track.stopped, true);
  assert.deepEqual(drawn.at(-1), [whole, 0, 40, 780, 585, 0, 0, 780, 585]);

  draw([300, 0, 1200, 900]);
  await settle();
  assert.deepEqual([copy.width, copy.height], [800, 600]);
  assert.equal(guest.senders.video.track, copy.track, 'turning the phone keeps the same track');

  broadcast.stop();
  const before = drawn.length;
  draw([0, 40, 780, 585]);
  assert.equal(drawn.length, before, 'an ended room copies nothing');
});

test('a first copy the phone refuses does not leave its guests with the whole canvas', () => {
  const whole = fakeCanvas(780, 970);
  let refuse = true;
  const copy = Object.assign(fakeCanvas(0, 0), {
    getContext: () => ({ drawImage() { if (refuse) throw new Error('refused'); } }),
  });
  const handedOver = [];
  // Called directly: an EventTarget would report the refusal as uncaught and fail the run.
  let draw = null;
  const eventTarget = { addEventListener: (name, listener) => { draw = listener; }, removeEventListener() {} };
  let refuseHandover = true;
  const onCanvas = (canvas) => {
    if (refuseHandover) throw new Error('nothing to film yet');
    handedOver.push(canvas);
  };
  copyPicture(() => whole, onCanvas, { eventTarget, createCanvas: () => copy });
  const frame = { detail: [0, 40, 780, 585] };
  assert.throws(() => draw(frame));
  assert.deepEqual(handedOver, []);
  refuse = false;
  assert.throws(() => draw(frame));
  refuseHandover = false;
  draw(frame);
  draw(frame);
  assert.deepEqual(handedOver, [copy], 'handed over once, by the first copy that was taken');
});

test('a picture that changes while a guest is still being set up ends on the newer one, at its own size', async () => {
  const [whole, copy] = [fakeCanvas(1600, 1200), fakeCanvas(800, 600)];
  let onPicture = null;
  const broadcast = createGameBroadcast({ findCanvas: () => whole, tapSound: () => () => {}, MediaStreamCtor: FakeStream,
    watchPicture: (findCanvas, onCanvas) => { onPicture = onCanvas; return () => {}; } });
  const guest = fakeConnection();
  broadcast.addGuest(guest);
  const { video } = guest.senders;
  const { setParameters } = video;
  let finish = null;
  video.setParameters = async (parameters) => {
    video.setParameters = setParameters;
    await new Promise((resolve) => { finish = resolve; });
    return setParameters(parameters);
  };
  broadcast.start();
  await settle();
  onPicture(copy);
  finish();
  await settle();
  assert.equal(video.track, copy.track);
  assert.equal(video.encodings[0].scaleResolutionDownBy, 1);
  broadcast.stop();
});

test('a guest whose browser refuses the new picture keeps the old one until the room ends', async () => {
  const [whole, copy] = [fakeCanvas(780, 970), fakeCanvas(780, 585)];
  let onPicture = null;
  const broadcast = createGameBroadcast({ findCanvas: () => whole, tapSound: () => () => {}, MediaStreamCtor: FakeStream,
    watchPicture: (findCanvas, onCanvas) => { onPicture = onCanvas; return () => {}; } });
  const guest = fakeConnection();
  broadcast.addGuest(guest);
  broadcast.start();
  await settle();
  guest.senders.video.replaceTrack = async () => { throw new Error('refused'); };
  onPicture(copy);
  await settle();
  assert.equal(guest.senders.video.track, whole.track);
  assert.equal(whole.track.stopped, false);
  broadcast.stop();
  assert.equal(whole.track.stopped, true);
});

for (const failure of ['exception', 'empty stream', 'permission setter']) {
  test(`a failed first crop (${failure}) retries on a public frame`, async () => {
    const page = new EventTarget();
    const pending = [];
    const refused = fakeTrack('video');
    Object.defineProperty(refused, 'enabled', { set() { throw new Error('cannot disable'); } });
    let whole = fakeCanvas(800, 1360);
    const crop = Object.assign(fakeCanvas(), { getContext: () => ({ drawImage() {} }) });
    const capture = crop.captureStream;
    let attempts = 0;
    crop.captureStream = () => {
      if (++attempts > 1) return capture();
      if (failure === 'exception') throw new Error('not ready');
      return new FakeStream(failure === 'empty stream' ? [] : [refused]);
    };
    let allow;
    const broadcast = createGameBroadcast({
      findCanvas: () => whole,
      getPictureListener: () => listener => { allow = listener; },
      watchPicture: (source, onCanvas) => copyPicture(source, onCanvas, { eventTarget: page, createCanvas: () => crop }),
      MediaStreamCtor: FakeStream,
      tapSound: () => () => {},
      setTimer: callback => pending.push(callback),
      clearTimer: () => {},
    });
    const guest = fakeConnection();
    broadcast.addGuest(guest);
    broadcast.start();
    allow(true);
    const draw = () => page.dispatchEvent(Object.assign(new Event('insiculous-picture'), { detail: [0, 40, 800, 600] }));
    draw();
    await settle();
    if (failure === 'permission setter') {
      assert.equal(whole.track.stopped, true);
      assert.equal(refused.stopped, true);
      assert.equal(allow, undefined);
      assert.equal(pending.length, 1);
      whole = fakeCanvas(800, 1360);
      pending.shift()();
      await settle();
    } else {
      assert.equal(guest.senders.video.track, whole.track);
      allow(false);
    }
    draw();
    assert.equal(whole.track.enabled, false);
    assert.equal(attempts, 1);
    allow(true);
    draw();
    draw();
    await settle();
    assert.equal(attempts, 2);
    assert.equal(guest.senders.video.track, crop.track);
    assert.equal(whole.track.stopped, true);
    allow(false);
    assert.equal(crop.track.enabled, false);
    broadcast.stop();
    assert.equal(crop.track.stopped, true);
  });
}

test('switching to touch protects the crop, a guest still on the whole canvas and a late guest', async () => {
  const page = new EventTarget();
  const whole = fakeCanvas(800, 600);
  const frames = [];
  const crop = Object.assign(fakeCanvas(), {
    getContext: () => ({ drawImage: (...args) => frames.push(args) }),
  });
  const subscriptions = [];
  const held = [];
  const broadcast = createGameBroadcast({
    findCanvas: () => whole,
    getPictureListener: () => listener => subscriptions.push(listener),
    onPictureHeld: value => held.push(value),
    tapSound: () => () => {},
    watchPicture: (findCanvas, onCanvas) => copyPicture(findCanvas, onCanvas, { eventTarget: page, createCanvas: () => crop }),
    MediaStreamCtor: FakeStream,
  });
  const [first, second, late] = [fakeConnection(), fakeConnection(), fakeConnection()];
  broadcast.addGuest(first);
  broadcast.addGuest(second);
  broadcast.start();
  await settle();
  const draw = () => page.dispatchEvent(Object.assign(new Event('insiculous-picture'), { detail: [0, 40, 640, 480] }));
  draw();
  assert.equal(frames.length, 0, 'the previous HUD may still contain a local name');
  assert.equal(first.senders.video.track.enabled, false);
  second.senders.video.replaceTrack = async () => { throw new Error('refused'); };
  const [allow] = subscriptions;
  allow(true);
  draw();
  await settle();
  assert.equal(subscriptions.length, 1, 'both sources share a single listener');
  assert.equal(first.senders.video.track, crop.track);
  assert.equal(second.senders.video.track, whole.track);
  allow(false);
  draw();
  broadcast.addGuest(late);
  await settle();
  assert.equal(frames.length, 1, 'a private frame never reaches the copy');
  assert.equal(late.senders.video.track, crop.track);
  for (const guest of [first, second, late]) assert.equal(guest.senders.video.track.enabled, false);
  allow(true);
  draw();
  assert.equal(frames.length, 2);
  for (const guest of [first, second, late]) assert.equal(guest.senders.video.track.enabled, true);
  assert.deepEqual(held, [false, true, false]);
  broadcast.stop();
  assert.equal(whole.track.stopped, true);
  assert.equal(crop.track.stopped, true);
  assert.deepEqual(subscriptions, [allow, undefined]);
  allow(true);
  draw();
  assert.equal(frames.length, 2, 'the old listener and the crop have both been retired');
});

test('a sound track added to the same stream during Players works before the first picture', () => {
  const { view, elements, click, video } = mountFakeView();
  const stream = new FakeStream([fakeTrack('video', true)]);
  view.setTransport('webrtc');
  view.setPictureHeld(true);
  view.setStream(stream);
  const sound = fakeTrack('audio', true);
  stream.addTrack(sound);
  view.setStream(stream);
  sound.dispatchEvent(new Event('unmute'));
  assert.equal(elements['controller-sound'].hidden, false);
  click('controller-sound');
  view.setStream(stream);
  assert.equal(video.muted, false);
  assert.match(elements['game-view-note'].textContent, /Players/);
});

test('a phone that draws while permission registration retries still sends its crop', async () => {
  const page = new EventTarget();
  const timers = [];
  let attempts = 0;
  let allow;
  const local = [fakeCanvas(), fakeCanvas()];
  let current = local[0];
  const frames = [];
  const copy = Object.assign(fakeCanvas(), { getContext: () => ({ drawImage: (...args) => frames.push(args) }) });
  const host = createGameBroadcast({
    findCanvas: () => current,
    getPictureListener: () => listener => {
      if (listener && ++attempts === 1) throw new Error('first attempt');
      allow = listener;
    },
    setTimer: callback => timers.push(callback),
    clearTimer: () => {},
    tapSound: () => () => {},
    watchPicture: (source, onCanvas) => copyPicture(source, onCanvas, { eventTarget: page, createCanvas: () => copy }),
    MediaStreamCtor: FakeStream,
  });
  const guest = fakeConnection();
  host.addGuest(guest);
  host.start();
  await settle();
  const draw = () => page.dispatchEvent(Object.assign(new Event('insiculous-picture'), { detail: [0, 20, 640, 480] }));
  draw();
  assert.equal(guest.senders.video.track, null);
  assert.equal(frames.length, 0);
  current = local[1];
  timers.shift()();
  await settle();
  draw();
  assert.equal(frames.length, 0);
  assert.equal(guest.senders.video.track.enabled, false);
  allow(true);
  draw();
  await settle();
  assert.equal(frames.length, 1);
  assert.equal(guest.senders.video.track, copy.track);
  assert.equal(attempts, 2);
  host.stop();
});
