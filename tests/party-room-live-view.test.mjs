// The live view's two halves: what the host promises and sends, and when the guest shows it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGameBroadcast, tapPageSound } from '../src/lib/party-room/game-broadcast.js';
import { mountGameView } from '../src/lib/party-room/game-view.js';
import { PeerChannel } from '../src/lib/party-room/peer-channel.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));

class FakeStream {
  constructor(tracks = []) { this.tracks = tracks; }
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
    MediaStreamCtor: FakeStream,
    setTimer: (callback) => timers.push(callback),
    clearTimer: () => {},
  });
  const early = fakeConnection();
  broadcast.addGuest(early);
  assert.equal(early.senders.video.init.direction, 'sendonly');
  assert.equal(early.senders.video.init.streams[0], early.senders.audio.init.streams[0], 'one stream, so they stay in step');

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
    const broadcast = createGameBroadcast({ findCanvas: () => canvas, tapSound: () => () => {}, MediaStreamCtor: FakeStream });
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
  const broadcast = createGameBroadcast({ findCanvas: () => canvas, tapSound: () => () => {}, MediaStreamCtor: FakeStream,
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
  const noCapture = createGameBroadcast({ findCanvas: () => ({}), tapSound: () => () => {}, MediaStreamCtor: FakeStream });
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
    { announce: (text) => said.push(text), focusFallback: elements['controller-pad'], documentTarget: page,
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
    role: 'guest', peerId: 'host', PeerConnectionCtor: Connection, sendSignal() {}, sendRelay() {},
    onPeerConnection() { throw new Error('no media here'); },
    onStream: (stream) => streams.push(stream),
    onModeChange: (mode) => modes.push(mode),
    setTimer: () => 1, clearTimer() {},
  });
  const connection = channel.ensurePeerConnection();
  assert.ok(connection);
  const stream = new FakeStream();
  connection.ontrack({ streams: [stream] });
  channel.fallbackToRelay();
  assert.deepEqual(streams, [stream, null]);
  assert.deepEqual(modes, ['relay']);
});

test('a partial registration is retired before a bounded retry with a fresh track', async () => {
  const timers = [];
  const tracks = [];
  const registrations = [];
  const failures = [];
  let reject = true;
  const broadcast = createGameBroadcast({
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
  for (const expire of timers) expire();
  assert.match(note.textContent, /Players/);
  video.requestVideoFrameCallback = () => {};
  picture.dispatchEvent(new Event('unmute'));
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
