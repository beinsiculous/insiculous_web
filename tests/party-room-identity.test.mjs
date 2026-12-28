// Who a guest is, from the join page through the real Worker code to the host's roster: letters that
// are taken, colors that clash, late and repeated messages, seats held and let go.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGuestSession, flush, joinPage, playerPanel, timers } from './party_room_identity_fixture.mjs';
import { createGuestRoster, HOLD_MILLISECONDS, nearestFreeColor, SILENCE_MILLISECONDS } from '../src/lib/party-room/guest-roster.js';
import { createHostRoomSession } from '../src/lib/party-room/host-session.js';
import { createIdentityEnvelope, validateEnvelopeObject } from '../src/lib/party-room/protocol.js';
import { createFakeRtcNetwork, createSimulatedNetwork } from './party_room_network.mjs';

function rosterOf(here = [{ seat: 0, label: 'HO', color: 'green' }]) {
  const clock = timers();
  const log = { sent: [], released: [], reminded: [], changes: 0 };
  const roster = createGuestRoster({
    ...clock.options,
    localPlayers: () => here,
    send: (guest, { result, code, color, revision }) => log.sent.push([guest.peerId, result, code, color, revision]),
    release: (guest) => log.released.push(guest.peerId),
    remind: (guest) => log.reminded.push(guest.peerId),
    onChange: () => { log.changes += 1; },
  });
  const say = (peerId, code, color = null, seq = 0) => roster.identify(peerId, { seq, code, color, look: null });
  const status = () => Object.fromEntries(roster.guests().map((guest) => [guest.peerId, guest.status]));
  return { roster, say, status, clock, here, ...log, log };
}
const seats = (...peerIds) => peerIds.map((peerId, index) => ({ peerId, seat: index + 1 }));

test('a guest plays once they say who they are, and not before', () => {
  const { roster, say, sent } = rosterOf();
  roster.setSeats(seats('a'));
  assert.equal(roster.isPlaying(1), false);
  say('a', 'JO', 'sky');
  assert.equal(roster.isPlaying(1), true);
  assert.deepEqual(sent, [['a', 'accepted', 'JO', 'sky', 1]]);
});

test('whoever has the letters keeps them, and the next one is asked for others', () => {
  const { roster, say, status } = rosterOf();
  roster.setSeats(seats('a', 'b', 'c'));
  say('c', 'JO');
  say('a', 'JO');
  say('b', 'HO');
  assert.deepEqual(status(), { a: 'code-taken', b: 'code-taken', c: 'accepted' }, 'a lower seat takes nothing from one who plays');
  say('b', 'BE', null, 1);
  assert.equal(status().b, 'accepted');
  roster.setSeats(seats('a', 'b'));
  assert.equal(status().a, 'accepted', 'the letters are free again');
});

test('letters are compared with the number a player here is shown as', () => {
  const { roster, say, status } = rosterOf([{ seat: 0, label: 'P1', color: null }]);
  roster.setSeats(seats('a'));
  say('a', 'P1');
  assert.deepEqual(status(), { a: 'code-taken' });
});

test('a player who sits down at the host keeps their letters and color', () => {
  const { roster, say, status, here, sent } = rosterOf();
  roster.setSeats(seats('a', 'b'));
  say('a', 'JO', 'sky');
  say('b', 'BE', 'pink');
  here.push({ seat: 1, label: 'JO', color: 'pink' });
  roster.settle();
  assert.deepEqual(status(), { a: 'accepted', b: 'accepted' }, 'the guest in that seat took it over from them');
  here[1].seat = 5;
  roster.settle();
  assert.deepEqual(status(), { a: 'code-taken', b: 'accepted' });
  const [, , , color] = sent.findLast(([peerId]) => peerId === 'b');
  assert.notEqual(color, 'pink');
});

test('a guest who waits has not taken the seat of whoever plays in it here', () => {
  const { roster, say, status } = rosterOf([{ seat: 0, label: 'HO', color: 'green' }, { seat: 1, label: 'JO', color: 'sky' }]);
  roster.setSeats(seats('a', 'b'));
  say('a', 'HO');
  say('b', 'JO');
  assert.deepEqual(status(), { a: 'code-taken', b: 'code-taken' });
  say('a', 'JO', null, 1);
  assert.deepEqual(status(), { a: 'accepted', b: 'code-taken' }, 'the seat is theirs, and so are the letters');
});

test('a clash of colors changes nobody but the one it is with', () => {
  const { roster, say, here } = rosterOf([{ seat: 0, label: 'HO', color: 'pink' }]);
  roster.setSeats(seats('a', 'b'));
  say('a', 'JO', 'green');
  say('b', 'BE', 'mint');
  here[0].color = 'green';
  roster.settle();
  const [first, second] = roster.guests();
  assert.equal(second.color, 'mint');
  assert.ok(!['green', 'mint'].includes(first.color));
});

test('a held seat is let go after a minute, and a guest who leaves or answers stops the clock', () => {
  const { roster, say, clock, released } = rosterOf();
  roster.setSeats(seats('silent', 'taken', 'answers', 'leaves'));
  for (const peerId of ['taken', 'answers', 'leaves']) say(peerId, 'HO');
  clock.advance(HOLD_MILLISECONDS - 1);
  say('answers', 'OK', null, 1);
  roster.setSeats(seats('silent', 'taken', 'answers'));
  assert.deepEqual(released, []);
  clock.advance(1);
  assert.deepEqual(released, ['silent', 'taken']);
  clock.advance(HOLD_MILLISECONDS * 2);
  assert.deepEqual(released, ['silent', 'taken']);
});

test('only a page that says nothing at all is told to reload', () => {
  const { roster, say, clock, reminded } = rosterOf();
  roster.setSeats(seats('old', 'new'));
  say('new', 'HO');
  clock.advance(SILENCE_MILLISECONDS);
  assert.deepEqual(reminded, ['old']);
});

test('a repeated message is answered again, an older one is not, and a stranger is ignored', () => {
  const { roster, say, sent, log } = rosterOf();
  roster.setSeats(seats('a'));
  say('a', 'JO', 'sky', 4);
  say('a', 'JO', 'sky', 4);
  say('a', 'NO', 'sky', 3);
  say('gone', 'XX');
  assert.deepEqual(sent, [['a', 'accepted', 'JO', 'sky', 1], ['a', 'accepted', 'JO', 'sky', 2]]);
  assert.equal(log.changes, 1);
});

test('a taken color becomes the one most like it, and nobody loses theirs to it', () => {
  assert.equal(nearestFreeColor('green', []), 'green');
  assert.equal(nearestFreeColor('green', ['green']), 'mint');
  assert.equal(nearestFreeColor('gold', ['gold']), 'lemon');
  assert.equal(nearestFreeColor(null, ['green']), 'gold');
  const { roster, say, sent } = rosterOf([{ seat: 0, label: 'HO', color: 'green' }]);
  const everyone = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  roster.setSeats(seats(...everyone));
  for (const peerId of everyone) say(peerId, peerId.toUpperCase(), 'green');
  const colors = everyone.map((peerId) => sent.filter(([to]) => to === peerId).at(-1)[3]);
  assert.equal(new Set(['green', ...colors]).size, 8);
});

test('an identity with a bad code is refused, and any other bad value is dropped alone', () => {
  assert.equal(validateEnvelopeObject(createIdentityEnvelope({ seq: 0, code: 'LONG' })).ok, false);
  assert.equal(validateEnvelopeObject(createIdentityEnvelope({ seq: -1, code: 'A' })).ok, false);
  const { message } = validateEnvelopeObject(createIdentityEnvelope({ seq: 0, code: 'jo', color: 'beige', look: { base: '../up' } }));
  assert.deepEqual(message, { v: 1, t: 'identity', seq: 0, code: 'JO', color: null, look: null });
});

for (const mode of ['succeed', 'ice-fail']) {
  test(`an identity and its answer cross the real room, ${mode === 'succeed' ? 'directly' : 'over the relay'}`, async () => {
    const network = createSimulatedNetwork();
    const { PeerConnectionCtor } = createFakeRtcNetwork({ mode });
    const options = { origin: 'https://beinsiculous.com', fetch: network.fetch, WebSocketCtor: network.WebSocketCtor, PeerConnectionCtor };
    const told = [];
    const host = createHostRoomSession({ ...options, maxSeats: 4, onGuestIdentity: (peerId, identity) => told.push([peerId, identity]) });
    const { roomCode } = await host.open();
    const replies = [];
    let unanswered = 0;
    const clock = timers();
    const guest = createGuestSession({
      ...options, ...clock.options, onIdentityReply: (reply) => replies.push(reply), onIdentityUnanswered: () => { unanswered += 1; },
    });
    const look = { base: 'classic', accessory: null, neck: 'bow', head: 'chef' };
    guest.identify({ code: 'JO', color: 'sky', look });
    await guest.connect(roomCode);
    await flush();
    assert.equal(guest.getState().transport, mode === 'succeed' ? 'webrtc' : 'relay');
    const [peerId, first] = told[0];
    assert.equal(peerId, host.getState().seats[0].peerId);
    assert.deepEqual([first.code, first.color, first.look], ['JO', 'sky', look]);

    // Nobody answers, so it is sent again and again, and the page is told once.
    for (let second = 0; second < 12; second += 1) clock.advance(1000);
    await flush();
    assert.ok(told.length >= 5, `sent ${told.length} times`);
    assert.equal(unanswered, 1);

    const answer = (seq, revision, result) => host.sendToSeat(1, { v: 1, t: 'identity-reply', seq, revision, result, code: 'JO', color: 'sky' }, { reliable: true });
    assert.ok(answer(0, 2, 'code-taken') && answer(0, 1, 'accepted') && answer(7, 9, 'accepted'));
    await flush();
    assert.deepEqual(replies.map(({ result }) => result), ['code-taken'], 'a late answer undoes nothing, nor one to something never said');
    const sent = told.length;
    clock.advance(20_000);
    await flush();
    assert.equal(told.length, sent, 'an answer ends the asking');
    guest.disconnect();
    host.endRoom();
  });
}

test('the join page asks first, then plays as the host answers', async () => {
  const page = joinPage();
  const joining = page.join();
  await flush();
  assert.equal(page.sessions.length, 0, 'no seat is taken while they choose');
  page.answer({ code: 'JO', color: 'green', look: null });
  await joining;
  assert.deepEqual(page.identified, ['JO']);
  page.cue('Reload this page to play');
  page.reply('accepted', 'JO', 'mint');
  assert.equal(page.elements.label.textContent, 'JO');
  assert.equal(page.elements.status.textContent, 'You are JO.');
  assert.match(page.elements.seatNote.textContent, /Someone has your color, so you are Mint/);
  page.cue('JO — Top Tong');
  page.reply('accepted', 'JO', 'sky');
  assert.equal(page.elements.label.textContent, 'JO — Top Tong', 'the game says more than the room does');
});

test('letters picked in a room are kept once it lets them in, on the profile that joined', async () => {
  const { player, press, saves, settings, input } = playerPanel({ active: 'Bramble', code: 'B' });
  const identity = await player.introduce('tong');
  settings.activeWeightsId = 'Someone Else';
  let refused = identity;
  const offered = [];
  for (let turn = 0; turn < 3; turn += 1) {
    const asked = player.askForOtherCode(refused);
    offered.push(input.value);
    press();
    refused = await asked;
  }
  assert.equal(new Set(['B', ...offered]).size, 4, 'letters turned down are never offered again');
  assert.deepEqual(saves, []);
  player.letIn(refused);
  player.letIn(refused);
  assert.deepEqual(saves, [{ profileId: 'Bramble', code: offered[2] }]);
});

test('going back before joining takes no seat', async () => {
  const page = joinPage();
  const joining = page.join();
  await flush();
  page.answer(null);
  await joining;
  assert.equal(page.sessions.length, 0);
  assert.equal(page.elements.join.hidden, false);
});

test('taken letters are asked for once, sent again, and the pad waits', async () => {
  const page = joinPage();
  const joining = page.join();
  await flush();
  page.answer({ code: 'JO' });
  await joining;
  page.reply('code-taken', 'JO');
  page.reply('code-taken', 'JO');
  await flush();
  assert.equal(page.elements.controller.hidden, true);
  assert.equal(page.questions.length, 2, 'one before joining and one now');
  page.answer({ code: 'JOE' });
  await flush();
  assert.deepEqual(page.identified, ['JO', 'JOE']);
  assert.equal(page.elements.controller.hidden, false);
  page.reply('code-taken', 'JOE');
  await flush();
  assert.equal(page.questions.length, 3, 'those were taken too');
  page.reply('accepted', 'JOE', 'sky');
  await flush();
  assert.equal(page.elements.controller.hidden, false, 'the letters came free while they were choosing');
  assert.equal(page.left, 0);
});

test('a seat let go while choosing says so, and going back leaves', async () => {
  for (const leave of [(page) => page.close('kicked'), (page) => page.answer(null)]) {
    const page = joinPage();
    const joining = page.join();
    await flush();
    page.answer({ code: 'JO' });
    await joining;
    page.reply('code-taken', 'JO');
    await flush();
    leave(page);
    await flush();
    assert.equal(page.elements.join.hidden, false);
    if (page.left === 0) assert.match(page.elements.status.textContent, /Your seat was let go/);
  }
});
