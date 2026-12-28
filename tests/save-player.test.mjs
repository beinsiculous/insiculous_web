// A player's code, color and looks: the rules shared with the engine, the copy its games read, and
// saving one field without losing another tab's.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import { deleteProfileWithKeep } from '../src/lib/keeps/profile-keeps.js';
import { profileSaverFor, renamePlayer, savePlayer } from '../src/lib/save-player.js';
import { parsePlayerCode, playerOf, profilePictureOf, suggestPlayerCode } from '../src/lib/shared/player-code.js';
import { PLAYER_MIRROR_KEY, playerMirror } from '../src/lib/shared/player-mirror.js';
import {
  createProfile, deleteProfile, duplicateProfile, loadSettings, mergeImportedSettings, profileIds, renameProfile, saveSettings, switchProfile,
} from '../src/lib/shared/user-settings.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/player-identity-v1/${name}`, import.meta.url), 'utf8'));
const mirror = () => JSON.parse(localStorage.getItem(PLAYER_MIRROR_KEY));
const SETTINGS_KEY = 'fortknight.user-settings';

let items;
let refusesWrites;

beforeEach(() => {
  items = new Map();
  refusesWrites = false;
  globalThis.localStorage = {
    get length() { return items.size; },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem(key, value) {
      if (refusesWrites) throw new Error('The quota has been exceeded.');
      items.set(key, String(value));
    },
    removeItem: (key) => items.delete(key),
  };
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
});

/** Web Locks for one name: each holder runs after the one before it has finished. */
function installLocks() {
  let last = Promise.resolve();
  navigator.locks = {
    request(name, options, operation) {
      const granted = last.then(() => {
        options.signal.throwIfAborted();
        return operation();
      });
      last = granted.catch(() => {});
      return granted;
    },
  };
}

function saveProfiles(...entries) {
  const settings = loadSettings();
  for (const [name, player] of entries) createProfile(settings, name, player);
  switchProfile(settings, entries[0][0]);
  saveSettings(settings);
}

test('a code is read as the engine reads it', () => {
  for (const { typed, code } of fixture('codes.json')) assert.equal(parsePlayerCode(typed), code, JSON.stringify(typed));
});

test('a suggested code is the initials, and never one already taken', () => {
  assert.equal(suggestPlayerCode('brave-little-toaster'), 'BLT');
  assert.equal(suggestPlayerCode('brave-little-toaster', ['BLT']), 'B2');
  assert.equal(suggestPlayerCode(''), 'P2');
  assert.equal(suggestPlayerCode('日本'), 'P2');
});

test('the games are given exactly the document the engine reads', () => {
  const expected = fixture('player.json');
  const settings = { activeWeightsId: expected.active, weightsProfiles: {} };
  for (const { id, ...player } of expected.profiles) settings.weightsProfiles[id] = { id, player };
  const normal = (document) => ({ ...document, profiles: document.profiles.map((profile) => ({ looks: {}, ...profile })) });
  assert.deepEqual(normal(playerMirror(settings)), normal(expected));
});

test('every settings save refreshes the games\' copy, a switch, rename and delete included', () => {
  saveProfiles(['one', { code: 'ON' }], ['two', { code: 'TW' }]);
  assert.equal(mirror().active, 'one');
  saveSettings(switchProfile(loadSettings(), 'two'));
  assert.equal(mirror().active, 'two');
  saveSettings(renameProfile(loadSettings(), 'two', 'three'));
  assert.deepEqual(mirror().profiles.map(({ id, code }) => [id, code]), [['one', 'ON'], ['three', 'TW']]);
  saveSettings(deleteProfile(deleteProfile(loadSettings(), 'one'), 'three'));
  assert.deepEqual(mirror().profiles.map((profile) => profile.id), [loadSettings().activeWeightsId]);
});

test('a bad stored value is left out alone', () => {
  const player = playerOf({ player: { code: 'TOOLONG', color: 'sky', looks: { tong: { base: 'ice' }, bratdog: { base: 'no spaces' } } } });
  assert.deepEqual(player, { color: 'sky', looks: { tong: { base: 'ice', accessory: null } } });
});

test('a save changes only what it was given', async () => {
  saveProfiles(['one', { code: 'ON', color: 'sky', looks: { tong: { base: 'ice', accessory: null } } }]);
  await savePlayer({ profileId: 'one', gameSlug: 'bratdog', look: { base: 'grill', accessory: 'bow' } });
  assert.deepEqual(mirror().profiles[0], {
    id: 'one', code: 'ON', color: 'sky', looks: { tong: { base: 'ice', accessory: null }, bratdog: { base: 'grill', accessory: 'bow' } },
  });
});

test('a profile picture is saved, kept out of what the games read, and taken off again', async () => {
  saveProfiles(['one', { code: 'ON' }]);
  await savePlayer({ profileId: 'one', picture: 'tong' });
  assert.equal(profilePictureOf(loadSettings().weightsProfiles.one), 'tong');
  assert.deepEqual(mirror().profiles[0], { id: 'one', code: 'ON', looks: {} });
  await savePlayer({ profileId: 'one', color: 'sky' });
  assert.equal(profilePictureOf(loadSettings().weightsProfiles.one), 'tong', 'another save leaves the picture');
  await assert.rejects(savePlayer({ profileId: 'one', picture: 'Not A Game' }), /cannot be saved/);
  await savePlayer({ profileId: 'one', picture: null });
  assert.equal('picture' in loadSettings().weightsProfiles.one, false);
});

test('two tabs saving at once both keep their change', async () => {
  installLocks();
  saveProfiles(['one', {}]);
  await Promise.all([
    savePlayer({ profileId: 'one', code: 'em' }),
    savePlayer({ profileId: 'one', color: 'pink' }),
    savePlayer({ profileId: 'one', gameSlug: 'tong', look: { base: 'ice', accessory: null } }),
  ]);
  assert.deepEqual(playerOf(loadSettings().weightsProfiles.one), { code: 'EM', color: 'pink', looks: { tong: { base: 'ice', accessory: null } } });
});

test('a save lands on the profile it named, not on the active one', async () => {
  saveProfiles(['one', {}], ['two', {}]);
  await savePlayer({ profileId: 'two', code: 'TW' });
  assert.equal(loadSettings().activeWeightsId, 'one');
  assert.equal(playerOf(loadSettings().weightsProfiles.one).code, undefined);
  assert.equal(playerOf(loadSettings().weightsProfiles.two).code, 'TW');
});

test('the active profile is saved by its first choice, and a new one stays inactive', async () => {
  const active = loadSettings().activeWeightsId;
  assert.equal(await savePlayer({ profileId: active, code: 'EM' }), active);
  assert.deepEqual(profileIds(loadSettings()), [active]);
  const second = await savePlayer({ profileId: null, code: 'JO' });
  assert.notEqual(second, active);
  assert.equal(loadSettings().activeWeightsId, active);
  assert.equal(playerOf(loadSettings().weightsProfiles[second]).code, 'JO');
});

test('a game is told when its profile has gone, storage is full or it asked for nonsense', async () => {
  saveProfiles(['one', { code: 'ON' }]);
  const saver = profileSaverFor('tong');
  const answer = async (request) => JSON.parse(await saver(JSON.stringify(request)));
  assert.deepEqual(await answer({ profile: 'one', color: 'mint' }), { profile: 'one' });
  assert.match((await answer({ profile: 'gone', code: 'GO' })).error, /no profile called gone/);
  assert.match((await answer({ profile: 'one', code: 'LONG' })).error, /1 to 3/);
  assert.match((await answer({ code: 'EM' })).error, /did not name/);
  refusesWrites = true;
  assert.match((await answer({ profile: 'one', code: 'EM' })).error, /quota/);
  refusesWrites = false;
  assert.deepEqual(profileIds(loadSettings()), ['one']);
  assert.equal(playerOf(loadSettings().weightsProfiles.one).code, 'ON');
});

test('a migration with no room for its backup never costs the profiles already there', async () => {
  const text = JSON.stringify({ schemaVersion: 2, weights: { id: 'family', questionnaire: { answers: {} } } });
  items.set(SETTINGS_KEY, text);
  const { setItem } = localStorage;
  localStorage.setItem = (key, value) => {
    if (key.includes('backup')) throw new Error('The quota has been exceeded.');
    setItem(key, value);
  };
  await assert.rejects(savePlayer({ profileId: null, code: 'EM' }), /nothing was changed/);
  assert.equal(items.get(SETTINGS_KEY), text);
});

test('a game still open on a deleted profile cannot save it back into being', async () => {
  const first = await savePlayer({ profileId: loadSettings().activeWeightsId, code: 'EM' });
  deleteProfileWithKeep(first);
  assert.notEqual(loadSettings().activeWeightsId, first);
  await assert.rejects(savePlayer({ profileId: first, color: 'sky' }), /no profile called/);
  assert.deepEqual(profileIds(loadSettings()), []);
});

test('a browser that stores nothing keeps one default name for the page', () => {
  const { setItem } = localStorage;
  localStorage.setItem = () => { throw new Error('The quota has been exceeded.'); };
  try {
    const first = loadSettings().activeWeightsId;
    assert.equal(loadSettings().activeWeightsId, first);
  } finally {
    localStorage.setItem = setItem;
  }
});

test('a save that names no profile makes a new one', async () => {
  const id = await savePlayer({ code: 'EM' });
  assert.equal(playerOf(loadSettings().weightsProfiles[id]).code, 'EM');
});

test('settings this page cannot read whole are never written over', async () => {
  for (const text of ['{', JSON.stringify({ schemaVersion: 99, weightsProfiles: {}, later: true })]) {
    items.set(SETTINGS_KEY, text);
    await assert.rejects(savePlayer({ profileId: null, code: 'EM' }), /nothing was changed/);
    assert.equal(items.get(SETTINGS_KEY), text);
  }
});

test('a copied profile gets a code of its own, and an old file takes none away', () => {
  saveProfiles(['one', { code: 'ON', color: 'sky' }]);
  const settings = duplicateProfile(loadSettings(), 'one', 'two', 'TW');
  assert.deepEqual(playerOf(settings.weightsProfiles.two), { code: 'TW', color: 'sky', looks: {} });
  const merged = mergeImportedSettings(loadSettings(), { weightsProfiles: { one: { id: 'one', questionnaire: { answers: {} } } } });
  assert.equal(playerOf(merged.weightsProfiles.one).code, 'ON');
});

test('a new name and the player are saved together, and the keep follows', async () => {
  saveProfiles(['sam', { looks: { tong: { base: 'candy', accessory: null } } }], ['other', {}]);
  items.set('beinsiculous.fort-knight-keep.sam', 'a keep');
  assert.equal(await renamePlayer({ profileId: 'sam', name: 'Jam Fan', code: 'jf' }), 'jam-fan');
  const settings = loadSettings();
  assert.deepEqual(profileIds(settings).sort(), ['jam-fan', 'other']);
  assert.deepEqual(playerOf(settings.weightsProfiles['jam-fan']), { code: 'JF', looks: { tong: { base: 'candy', accessory: null } } });
  assert.equal(items.get('beinsiculous.fort-knight-keep.jam-fan'), 'a keep');
  assert.equal(items.has('beinsiculous.fort-knight-keep.sam'), false);
  assert.equal(mirror().active, 'jam-fan');
});

test('a refused rename changes neither the name, the player nor the keep', async () => {
  saveProfiles(['sam', { code: 'SAM' }], ['other', {}]);
  items.set('beinsiculous.fort-knight-keep.sam', 'a keep');
  const before = new Map(items);
  for (const name of ['other', 'constructor', ' ']) {
    await assert.rejects(renamePlayer({ profileId: 'sam', name, code: 'new' }), undefined, name);
    assert.deepEqual(items, before);
  }
  const setItem = localStorage.setItem;
  localStorage.setItem = (key, value) => {
    if (key === SETTINGS_KEY) throw new Error('The quota has been exceeded.');
    setItem(key, value);
  };
  await assert.rejects(renamePlayer({ profileId: 'sam', name: 'jam', code: 'new' }), /quota/);
  assert.deepEqual(items, before);
});

test('naming a profile nobody has saved yet saves it', async () => {
  const profileId = loadSettings().activeWeightsId;
  await renamePlayer({ profileId, name: 'first', code: 'one' });
  assert.deepEqual(profileIds(loadSettings()), ['first']);
  assert.equal(loadSettings().activeWeightsId, 'first');
});
