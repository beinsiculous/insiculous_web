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
    tag, hidden: true, dataset: {}, attributes: {}, textContent: '', scrolled: 0,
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
