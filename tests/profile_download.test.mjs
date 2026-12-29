// The profile file: one download with the profile, its slab, its keep, its moss and what this browser
// recorded, and the import that reads it back.
import assert from 'node:assert/strict';
import test from 'node:test';

// One storage for the download, handed over, and one standing in for the browser's, which the import
// writes to. The download must read only what it is handed.
const stored = new Map();
const storage = { getItem: (key) => (stored.has(key) ? stored.get(key) : null) };
const device = new Map();
globalThis.localStorage = {
  getItem: (key) => (device.has(key) ? device.get(key) : null),
  setItem: (key, value) => { device.set(key, String(value)); },
  removeItem: (key) => { device.delete(key); },
  key: (index) => [...device.keys()][index] ?? null,
  get length() { return device.size; },
};
const { profileDownload } = await import('../src/lib/profile-download.js');
const { importProfile, profileIsOnThisDevice, readProfileFile } = await import('../src/lib/profile-import.js');
const { keepKey } = await import('../src/lib/keeps/keep-store.js');
const { slabKey, slabOfText, slabText, storedSlab } = await import('../src/lib/keeps/slab-store.js');
const { MOSS_CHANGED_EVENT, mossKey, storedMoss } = await import('../src/lib/moss/moss-store.js');
const { emptyMoss, withTemporary } = await import('../src/lib/moss/moss.js');
const { loadSettings, profileIds } = await import('../src/lib/shared/user-settings.js');

const SLAB_BYTES = Uint8Array.from({ length: 70000 }, (unused, index) => index % 251);

const mossSaying = (description) => withTemporary(emptyMoss(), { kind: 'task', date: '2026-12-30', description }).moss;
const MOSS = mossSaying('Post the parcel');

function aDownload(parts = {}, mossText = JSON.stringify(MOSS)) {
  stored.clear();
  stored.set(keepKey('rowan'), JSON.stringify({ meta: { format: 'fort-knight-keep' }, stones: {} }));
  stored.set(keepKey('juniper'), JSON.stringify({ meta: { person: 'someone else' } }));
  stored.set(slabKey('rowan'), slabText('FortKnight.xlsx', SLAB_BYTES));
  if (mossText !== null) stored.set(mossKey('rowan'), mossText);
  stored.set('beinsiculous.achievements', JSON.stringify({ unlocks: { 'moved-in': { unlocked_at: 100 } } }));
  return profileDownload({ weightsProfiles: { rowan: { id: 'rowan', questionnaire: { answers: {} } } } }, 'rowan', storage, '{"format":"beinsiculous.game-progress"}\n', { downloadedAt: new Date('2026-12-26T00:00:00Z'), ...parts });
}

test('the download carries the profile, its slab, its keep, its moss, the achievements and the games\' backup', () => {
  const download = aDownload();
  assert.deepEqual(download.meta, { format: 'beinsiculous-profile', version: 3, downloadedAt: '2026-12-26T00:00:00.000Z' });
  assert.deepEqual(download.profile, { name: 'rowan', saved: { id: 'rowan', questionnaire: { answers: {} } } });
  assert.deepEqual(download.keep, { meta: { format: 'fort-knight-keep' }, stones: {} });
  assert.deepEqual(download.moss, MOSS);
  assert.equal(download.slab.name, 'FortKnight.xlsx');
  assert.deepEqual(slabOfText(JSON.stringify(download.slab)).bytes, SLAB_BYTES);
  assert.deepEqual(download.achievements, { unlocks: { 'moved-in': { unlocked_at: 100 } } });
  assert.equal(download.gameProgress, '{"format":"beinsiculous.game-progress"}\n');
});

test('a browser that refuses storage, or a profile with nothing stored, still gets a file', () => {
  const refused = profileDownload({ weightsProfiles: { rowan: { id: 'rowan' } } }, 'rowan', null);
  assert.deepEqual([refused.profile.saved, refused.slab, refused.keep, refused.moss, refused.achievements, refused.gameProgress], [{ id: 'rowan' }, null, null, null, null, null]);
  stored.clear();
  assert.deepEqual(profileDownload({}, 'ash', storage).profile, { name: 'ash', saved: null });
});

test('a downloaded profile is imported whole and becomes the active profile', () => {
  device.clear();
  device.set(keepKey('rowan'), 'an older keep');
  device.set('beinsiculous.achievements', JSON.stringify({ unlocks: { 'moved-in': { unlocked_at: 50 }, player: { unlocked_at: 60 } } }));
  const file = readProfileFile(JSON.stringify(aDownload()));
  assert.equal(file.ok, true, file.reason);
  assert.equal(profileIsOnThisDevice('rowan'), true);
  assert.equal(importProfile(file), 'rowan');
  const settings = loadSettings();
  assert.equal(settings.activeWeightsId, 'rowan');
  assert.deepEqual(profileIds(settings), ['rowan']);
  assert.deepEqual(JSON.parse(device.get(keepKey('rowan'))), { meta: { format: 'fort-knight-keep' }, stones: {} });
  assert.deepEqual(storedSlab('rowan'), { name: 'FortKnight.xlsx', bytes: SLAB_BYTES });
  // Achievements are added to, and an id in both keeps its earlier date.
  assert.deepEqual(JSON.parse(device.get('beinsiculous.achievements')), { unlocks: { 'moved-in': { unlocked_at: 50 }, player: { unlocked_at: 60 } } });
  assert.equal(file.gameProgressText, '{"format":"beinsiculous.game-progress"}\n');
});

test('a profile is downloaded with or without its slab and its keep', () => {
  assert.deepEqual([Object.hasOwn(aDownload({ withSlab: false }), 'slab'), Object.hasOwn(aDownload({ withSlab: false }), 'keep')], [false, true]);
  assert.deepEqual([Object.hasOwn(aDownload({ withKeep: false }), 'slab'), Object.hasOwn(aDownload({ withKeep: false }), 'keep')], [true, false]);
  const bare = aDownload({ withSlab: false, withKeep: false, withMoss: false });
  assert.deepEqual(Object.keys(bare), ['meta', 'profile', 'achievements', 'gameProgress']);
});

test('a part the file was downloaded without, or that is turned away, leaves this device’s as it is', () => {
  const keptAfter = (document, options) => {
    device.clear();
    device.set(keepKey('rowan'), 'the keep here');
    device.set(slabKey('rowan'), slabText('here.xlsx', SLAB_BYTES));
    const file = readProfileFile(JSON.stringify(document), options);
    assert.equal(importProfile(file), 'rowan');
    return [device.get(keepKey('rowan')) === 'the keep here', storedSlab('rowan').name];
  };
  assert.deepEqual(keptAfter(aDownload({ withSlab: false, withKeep: false })), [true, 'here.xlsx']);
  assert.deepEqual(keptAfter(aDownload({ withSlab: false })), [false, 'here.xlsx']);
  assert.deepEqual(keptAfter(aDownload(), { withKeep: false }), [true, 'FortKnight.xlsx']);
  assert.deepEqual(keptAfter(aDownload(), { withSlab: false, withKeep: false }), [true, 'here.xlsx']);
  assert.deepEqual(loadSettings().activeWeightsId, 'rowan');
});

test('a file that says the profile has no keep or slab removes the ones stored under its name', () => {
  device.clear();
  device.set(keepKey('ash'), '{}');
  device.set(slabKey('ash'), slabText('old.xlsx', SLAB_BYTES));
  const file = readProfileFile(JSON.stringify({ meta: { format: 'beinsiculous-profile', version: 1 }, profile: { name: 'Ash' }, keep: null, slab: null }));
  assert.equal(file.ok, true, file.reason);
  assert.equal(importProfile(file), 'ash');
  assert.equal(device.has(keepKey('ash')), false);
  assert.equal(device.has(slabKey('ash')), false);
  assert.equal(profileIsOnThisDevice('ash'), true);
});

test('a moss alone under a name counts as something on this device', () => {
  device.clear();
  assert.equal(profileIsOnThisDevice('ash'), false);
  device.set(mossKey('ash'), 'not even readable');
  assert.equal(profileIsOnThisDevice('ash'), true);
});

test('a file’s moss replaces, removes or leaves the one here, as the file and the tick box say', () => {
  const before = JSON.stringify(mossSaying('What is here'));
  const mossAfter = (document, options) => {
    device.clear();
    device.set(mossKey('rowan'), before);
    const file = readProfileFile(JSON.stringify(document), options);
    assert.equal(file.ok, true, file.reason);
    assert.equal(importProfile(file), 'rowan');
    return storedMoss('rowan').moss?.temporary[0].description ?? null;
  };
  assert.equal(mossAfter(aDownload()), 'Post the parcel');
  assert.equal(aDownload({}, null).moss, null);
  assert.equal(mossAfter(aDownload({}, null)), null, 'null says the profile has none');
  assert.equal(Object.hasOwn(aDownload({ withMoss: false }), 'moss'), false);
  assert.equal(mossAfter(aDownload({ withMoss: false })), 'What is here');
  assert.equal(mossAfter(aDownload(), { withMoss: false }), 'What is here');
  assert.equal(mossAfter({ ...aDownload(), moss: 'damp' }, { withMoss: false }), 'What is here', 'one turned away is not read');
  // A file from before the moss says nothing of one, whatever it holds under that name.
  const meta = { format: 'beinsiculous-profile', version: 2 };
  assert.equal(mossAfter({ ...aDownload({ withMoss: false }), meta }), 'What is here');
  assert.equal(mossAfter({ ...aDownload(), meta, moss: null }), 'What is here');
  assert.deepEqual(JSON.parse(device.get(keepKey('rowan'))), { meta: { format: 'fort-knight-keep' }, stones: {} }, 'and the rest of it is read as before');
});

test('a file with a moss that cannot be read is refused whole', () => {
  device.clear();
  device.set(mossKey('rowan'), JSON.stringify(MOSS));
  device.set(keepKey('rowan'), 'the keep here');
  const before = new Map(device);
  for (const moss of ['damp', 7, false, [], {}, { ...MOSS, temporary: null }, { ...MOSS, meta: { ...MOSS.meta, version: 99 } }]) {
    const file = readProfileFile(JSON.stringify({ ...aDownload(), moss }));
    assert.equal(file.ok, false, JSON.stringify(moss));
    assert.match(file.reason, /^Nothing was imported, because of the moss in that file\. .+\.$/);
  }
  assert.deepEqual(device, before);
});

test('a stored moss that cannot be read is left out of the download, not called none', () => {
  assert.equal(Object.hasOwn(aDownload({}, 'damp'), 'moss'), false);
  assert.equal(readProfileFile(JSON.stringify(aDownload({}, 'damp'))).mossText, undefined);
});

test('a refused import puts the moss back, or takes away the one it brought, and announces neither', () => {
  const file = readProfileFile(JSON.stringify(aDownload()));
  const { setItem } = globalThis.localStorage;
  const announced = [];
  globalThis.document = { dispatchEvent: (event) => { announced.push(event.type); } };
  globalThis.localStorage.setItem = (key, value) => {
    if (key === 'fortknight.user-settings') throw new Error('QuotaExceededError');
    setItem(key, value);
  };
  try {
    for (const before of ['the moss here, readable or not', null]) {
      device.clear();
      if (before !== null) device.set(mossKey('rowan'), before);
      assert.throws(() => importProfile(file), /QuotaExceededError/);
      assert.equal(device.get(mossKey('rowan')) ?? null, before);
    }
    assert.deepEqual(announced, []);
    globalThis.localStorage.setItem = setItem;
    importProfile(file);
    assert.equal(announced.includes(MOSS_CHANGED_EVENT), true);
  } finally {
    globalThis.localStorage.setItem = setItem;
    delete globalThis.document;
  }
});

test('a refused write puts back the keep and the slab that were there', () => {
  device.clear();
  device.set(keepKey('rowan'), 'the keep before');
  const file = readProfileFile(JSON.stringify(aDownload()));
  const setItem = globalThis.localStorage.setItem;
  // The settings are the last write, and the browser refuses it: storage is full of the new slab.
  globalThis.localStorage.setItem = (key, value) => {
    if (key === 'fortknight.user-settings' || (key === keepKey('rowan') && device.has(slabKey('rowan')) && value === 'the keep before')) throw new Error('QuotaExceededError');
    setItem(key, value);
  };
  try {
    assert.throws(() => importProfile(file), /QuotaExceededError/);
  } finally {
    globalThis.localStorage.setItem = setItem;
  }
  assert.equal(device.get(keepKey('rowan')), 'the keep before', 'the keep is put back once the slab that filled storage is gone');
  assert.equal(device.has(slabKey('rowan')), false);
});

test('a refused write leaves alone the parts the import was not taking', () => {
  device.clear();
  device.set(keepKey('rowan'), 'the keep here');
  device.set(slabKey('rowan'), slabText('here.xlsx', SLAB_BYTES));
  const file = readProfileFile(JSON.stringify(aDownload()), { withSlab: false, withKeep: false, withMoss: false });
  const { setItem, removeItem } = globalThis.localStorage;
  const removed = [];
  globalThis.localStorage.setItem = (key, value) => {
    // Storage is full: nothing more can be written, not even what was there before.
    throw new Error(`QuotaExceededError ${key} ${String(value).length}`);
  };
  globalThis.localStorage.removeItem = (key) => { removed.push(key); removeItem(key); };
  try {
    assert.throws(() => importProfile(file), /QuotaExceededError/);
  } finally {
    globalThis.localStorage.setItem = setItem;
    globalThis.localStorage.removeItem = removeItem;
  }
  assert.deepEqual(removed, []);
  assert.equal(device.get(keepKey('rowan')), 'the keep here');
  assert.equal(storedSlab('rowan').name, 'here.xlsx');
});

test('achievements merge by date, whatever the store held', async () => {
  const { mergeSiteAchievements } = await import('../src/lib/achievements.js');
  const unlocksAfter = (before, incoming) => {
    device.clear();
    if (before !== null) device.set('beinsiculous.achievements', before);
    const added = mergeSiteAchievements({ unlocks: incoming });
    return [added, JSON.parse(device.get('beinsiculous.achievements')).unlocks];
  };
  // A date supersedes no date, the earlier of two dates wins, and nothing is ever removed.
  assert.deepEqual(unlocksAfter(JSON.stringify({ unlocks: { player: { unlocked_at: null }, 'moved-in': { unlocked_at: 500 }, 'bump-in-the-road': { unlocked_at: 9 } } }), { player: { unlocked_at: 1756252800 }, 'moved-in': { unlocked_at: 1756252800 } }),
    [0, { player: { unlocked_at: 1756252800 }, 'moved-in': { unlocked_at: 500 }, 'bump-in-the-road': { unlocked_at: 9 } }]);
  // A store that cannot be read is read as empty, and an id such as __proto__ is an id like any other.
  const [added, unlocks] = unlocksAfter('not json', JSON.parse('{"__proto__": {"unlocked_at": 1756252800}, "player": {"unlocked_at": 1756252800}}'));
  assert.equal(added, 2);
  assert.deepEqual(Object.keys(unlocks).sort(), ['__proto__', 'player']);
});

test('a file that is not a profile is refused in one sentence', () => {
  const refusal = (document) => readProfileFile(typeof document === 'string' ? document : JSON.stringify(document)).reason;
  assert.equal(refusal('not json'), 'That file is not a profile downloaded from this site.');
  assert.equal(refusal({ meta: { format: 'fort-knight-keep' } }), 'That file is not a profile downloaded from this site.');
  assert.equal(refusal(null), 'That file is not a profile downloaded from this site.');
  // A game progress backup from before is not a profile, and is handed back as the text it was.
  const backupText = '{"format":"beinsiculous.game-progress","version":1,"saves":{"a":{"score":1.0}}}';
  assert.deepEqual(readProfileFile(backupText), { ok: true, onlyGameProgress: true, gameProgressText: backupText, hasUnreadGameSaves: false });
  assert.match(refusal({ meta: { format: 'beinsiculous-profile', version: 4 }, profile: { name: 'a' } }), /newer version of this site/);
  for (const version of [null, undefined, 0, -1, 1.5, '1', false]) {
    assert.equal(refusal({ meta: { format: 'beinsiculous-profile', version }, profile: { name: 'a' } }), 'That file is not a profile downloaded from this site.', String(version));
  }
  // A name with nothing to make an id from is refused, not given the default name.
  for (const name of [' ', '---', 7]) {
    assert.equal(refusal({ meta: { format: 'beinsiculous-profile', version: 1 }, profile: { name } }), 'That profile file names no profile.', String(name));
  }
  // A version 1 file carried the games' saves in a form nothing restores, and says that it does.
  const first = readProfileFile(JSON.stringify({ meta: { format: 'beinsiculous-profile', version: 1 }, profile: { name: 'a' }, games: { 'beinsiculous.games.tong.scores': {} } }));
  assert.deepEqual([first.ok, first.gameProgressText, first.hasUnreadGameSaves], [true, null, true]);
  // Parts that are not what they should be are left out, and the rest is still read.
  const partial = readProfileFile(JSON.stringify({ meta: { format: 'beinsiculous-profile', version: 1 }, profile: { name: 'a', saved: [] }, keep: 'x', slab: { name: 1 }, achievements: [], gameProgress: {} }));
  assert.deepEqual([partial.saved, partial.keepText, partial.slabText, partial.achievements, partial.gameProgressText], [null, null, null, null, null]);
});

test('a player travels in the file, and a file without one leaves the player here alone', () => {
  const savedIn = (player) => ({ profileId: 'rowan', saved: { questionnaire: { answers: {} }, ...(player ? { player } : {}) } });
  const playerHere = () => loadSettings().weightsProfiles.rowan.player;
  const grape = { base: 'grape', accessory: 'crown' };
  device.clear();
  importProfile(savedIn({ code: 'ROW', color: 'violet', looks: { 'toast-busters': grape } }));
  assert.deepEqual(playerHere(), { code: 'ROW', color: 'violet', looks: { 'toast-busters': grape } });
  importProfile(savedIn(null));
  assert.deepEqual(playerHere(), { code: 'ROW', color: 'violet', looks: { 'toast-busters': grape } });
  // A handed-over file can hold anything: what is not a code or a look is left out.
  importProfile(savedIn({ code: '<b>', color: 'gold', looks: { tong: { base: 'candy' }, bratdog: { base: '../x' } } }));
  assert.deepEqual(playerHere(), { code: 'ROW', color: 'gold', looks: { 'toast-busters': grape, tong: { base: 'candy', accessory: null } } });
  importProfile(savedIn('not a player'));
  assert.equal(playerHere().code, 'ROW');
});
