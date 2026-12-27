import assert from 'node:assert/strict';

async function waitForLayout(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

async function advance(page) {
  const initial = await page.evaluate(() => window.renderSubmissions);
  await page.waitForFunction((start) => window.renderSubmissions >= start + 2, initial);
}

/** The title is announced after the splash. A press fully between frames can miss the game's input poll. */
async function press(page, key) {
  const chord = key.split('+');
  for (const part of chord) await page.keyboard.down(part);
  try {
    await advance(page);
  } finally {
    for (const part of chord.reverse()) await page.keyboard.up(part);
  }
  await advance(page);
}

/** A game that wears the site's profiles has their name and code to edit, and no list of its own. */
async function checkCodeInput(page, dialog) {
  assert.equal(await dialog.getByRole('button', { name: /^New player/ }).count(), 0);
  await dialog.getByRole('button', { name: /^Code / }).click();
  const field = dialog.getByRole('textbox');
  await checkFocus(page, field);
  await field.fill('zap');
  await advance(page);
  await press(page, 'Enter');
  await dialog.getByRole('button', { name: /^Code\s+ZAP$/ }).waitFor({ state: 'attached' });
}

/** The first match opens the creator, and Play saves what it holds onto the site's profile. */
async function verifyCreatorSaves(page, dialog, slug) {
  const play = dialog.getByRole('button', { name: 'Play', exact: true });
  await page.locator('#game-canvas').focus();
  await chooseOnTitle(page, /^(single|one|1)\b/i);
  const deadline = Date.now() + 10_000;
  while (await play.count() === 0 && Date.now() < deadline) await press(page, 'Enter');
  await play.click();
  await dialog.waitFor({ state: 'detached' });
  const saved = await page.evaluate(() => {
    const settings = JSON.parse(localStorage.getItem('fortknight.user-settings'));
    return settings.weightsProfiles[settings.activeWeightsId]?.player;
  });
  assert.match(saved?.code ?? '', /^.{1,3}$/u, 'the creator saves a code');
  assert.ok(saved.color && saved.looks?.[slug]?.base, `the creator saves a color and a look: ${JSON.stringify(saved)}`);
}

async function checkPlayerInput(page, dialog, seat) {
  const second = dialog.getByRole('button', { name: 'Seat P2' });
  await page.keyboard.down('Enter');
  try {
    await second.waitFor({ state: 'attached' });
    await page.keyboard.down('Enter');
    await advance(page);
  } finally {
    await page.keyboard.up('Enter');
  }
  assert.equal(await second.count(), 1, 'Key repeat must leave P2 selected');
  await press(page, 'Enter');
  await press(page, 'Control+d');
  await checkFocus(page, seat);
  await dialog.getByRole('button', { name: /^New player/ }).click();
  const field = dialog.getByRole('textbox');
  await checkFocus(page, field);
  const session = await page.context().newCDPSession(page);
  try {
    // A phone keyboard can start the next word before the game presents the previous edit.
    await Promise.all([
      session.send('Input.insertText', { text: 'Sun ' }),
      session.send('Input.imeSetComposition', { text: 'Wok', selectionStart: 3, selectionEnd: 3 }),
    ]);
    await advance(page);
    assert.equal(await field.inputValue(), 'Sun Wok');
    await session.send('Input.insertText', { text: 'Wok' });
  } finally {
    await session.detach();
  }
  await press(page, 'Enter');
  await dialog.getByRole('button', { name: 'P1 Sun Wok (1)' }).waitFor({ state: 'attached' });
}

async function pressPartlyVisibleGear(page, gear) {
  const original = await gear.textContent();
  const point = await gear.evaluate(button => {
    window.scrollBy({ top: button.getBoundingClientRect().top + 20 - innerHeight, behavior: 'instant' });
    const box = button.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + 8, scroll: window.scrollY, clipped: box.bottom > innerHeight };
  });
  assert.ok(point.clipped);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  try {
    await advance(page);
    assert.ok(await gear.evaluate(button => document.activeElement === button));
    assert.equal(await page.evaluate(() => window.scrollY), point.scroll, 'mouse focus must not move a held button');
  } finally {
    await page.mouse.up();
  }
  await advance(page);
  const first = await gear.textContent();
  assert.notEqual(first, original, 'releasing the pressed button changes Gear');
  await page.mouse.click(point.x, point.y);
  await advance(page);
  assert.notEqual(await gear.textContent(), first, 'another click at the same point changes Gear again');
  await press(page, 'ArrowRight');
}

async function checkFocus(page, element) {
  await element.waitFor({ state: 'attached' });
  const layout = await element.evaluate(async (control) => {
    await new Promise(requestAnimationFrame);
    const canvas = document.getElementById('game-canvas');
    const bounds = control.getBoundingClientRect();
    const header = document.querySelector('body > header').getBoundingClientRect();
    const preview = canvas.getBoundingClientRect();
    const previewBottom = control === canvas || preview.right <= bounds.left ? 0 : preview.bottom;
    const center = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
    return {
      focused: document.activeElement === control,
      visible: control.contains(center) && bounds.top >= Math.max(0, header.bottom, previewBottom) && bounds.bottom <= innerHeight,
      readable: bounds.height >= 44 && bounds.width >= 44,
      fits: document.documentElement.scrollWidth <= innerWidth,
    };
  });
  assert.deepEqual(layout, { focused: true, visible: true, readable: true, fits: true });
}

/** Move the title to the row `label` matches and return its text. */
async function chooseOnTitle(page, label) {
  // Startup suppresses the first presses until enough simulation time has elapsed, and a game
  // with a party mode has one more row above Players.
  const choice = page.locator('#arcade-menu-choice');
  const deadline = Date.now() + 5000;
  const row = async () => (await choice.textContent()).trim();
  while (!label.test(await row()) && Date.now() < deadline) await press(page, 'ArrowDown');
  assert.match(await row(), label, 'the title offers the row');
  return row();
}

/** Open Players, or Profile in a game that wears the site's profiles. Resolves to whether it does. */
async function openPlayers(page) {
  const row = await chooseOnTitle(page, /^(players|profile)\b/i);
  await press(page, 'Enter');
  return /^profile/i.test(row);
}

async function turnWithFocus(page, gear, initial) {
  await checkFocus(page, gear);
  for (const size of [{ width: initial.height, height: initial.width }, initial]) {
    await page.setViewportSize(size);
    await advance(page);
    await waitForLayout(page);
    await checkFocus(page, gear);
  }
}

/** A named player adds Rename and Delete, moving Gear onto another row on a phone. */
export async function verifyPlayerRotation(page, landscape) {
  await page.waitForFunction(() => document.getElementById('arcade-menu-choice')?.textContent.trim());
  await page.locator('#game-canvas').focus();
  const wearsProfile = await openPlayers(page);
  const dialog = page.getByRole('dialog');
  if (!wearsProfile) {
    await dialog.getByRole('button', { name: /^New player/ }).tap();
    await dialog.getByRole('textbox').fill('Mallow');
    await advance(page);
    await press(page, 'Enter');
    await dialog.getByRole('button', { name: 'P1 Mallow (1)' }).waitFor();
  }
  const gear = dialog.getByRole('button', { name: /^Gear / });
  await gear.tap();
  await advance(page);
  await turnWithFocus(page, gear, landscape);
}

/** One fresh context per game. Leave the shared scores and player slot separate. */
export async function verifyPlayers(page, slug) {
  const stage = page.getByRole('application');
  const canvas = stage.locator('#game-canvas');
  const dialog = stage.getByRole('dialog');
  assert.ok((await stage.getAttribute('aria-label'))?.trim());
  await page.waitForFunction(() => document.getElementById('arcade-menu-choice')?.textContent.trim());
  const pictures = page.locator('.screenshots img');
  assert.equal(await pictures.evaluateAll(images => images.length > 0 && images.every(image =>
    image.alt.trim() && Number(image.getAttribute('width')) > 0 && Number(image.getAttribute('height')) > 0
      && image.closest('a')?.getBoundingClientRect().height >= 24
  )), true, 'The gallery links need a description and room to focus before the images load');

  // A partly visible game stays put through a pointer press. The next keyboard
  // action must reveal the whole scene, including the selected menu row.
  const scroll = await canvas.evaluate(element => {
    element.blur();
    window.scrollTo({ top: window.scrollY + element.getBoundingClientRect().top + 128, behavior: 'instant' });
    return window.scrollY;
  });
  const rectangle = await canvas.boundingBox();
  await page.mouse.move(rectangle.x + 12, rectangle.y + 312);
  await page.mouse.down();
  try {
    await waitForLayout(page);
    assert.equal(await page.evaluate(() => window.scrollY), scroll);
    assert.equal(await canvas.evaluate(element => element === document.activeElement), true);
  } finally {
    await page.mouse.up();
  }
  await press(page, 'ArrowRight');
  await checkFocus(page, canvas);

  const portrait = { width: 320, height: 568 };
  await page.setViewportSize(portrait);
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await canvas.focus();
  await press(page, 'Tab');
  assert.equal(await canvas.evaluate(node => document.activeElement === node), false);
  await press(page, 'Shift+Tab');
  await checkFocus(page, canvas);
  assert.notEqual(await canvas.evaluate(node => getComputedStyle(node).outlineStyle), 'none');

  // The site's offer to create a device profile must wait for both the canvas and Players.
  const achievementKey = 'beinsiculous.games.' + slug + '.achievements';
  const achievement = await page.evaluate(async (key) => {
    const source = document.querySelector('[data-wasm-src]').getAttribute('data-wasm-src');
    const catalog = await (await fetch(new URL('achievements.json', new URL(source, location.href)))).json();
    const award = JSON.stringify({ unlocks: { [catalog[0].id]: { unlocked_at: 1756252800 } } });
    localStorage.setItem(key, award);
    window.dispatchEvent(new CustomEvent('insiculous-save', { detail: key }));
    return award;
  }, achievementKey);
  const wearsProfile = await openPlayers(page);
  const seat = dialog.getByRole('button', { name: 'Seat P1' });
  await checkFocus(page, seat);
  await press(page, 'Shift+Tab');
  await checkFocus(page, dialog.getByRole('button').last());
  await press(page, 'Tab');
  await checkFocus(page, seat);
  const notice = dialog.locator('#player-menu-notice');
  assert.equal(await notice.evaluate(element => {
    const style = getComputedStyle(element);
    return style.display !== 'grid' && parseFloat(style.marginBlockStart) > 0;
  }), true, 'Messages need space away from the controls');
  if (wearsProfile) await checkCodeInput(page, dialog);
  else await checkPlayerInput(page, dialog, seat);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  const gear = dialog.getByRole('button', { name: /^Gear / });
  await pressPartlyVisibleGear(page, gear);
  await turnWithFocus(page, gear, portrait);
  await press(page, 'Escape');
  await dialog.waitFor({ state: 'detached' });
  await checkFocus(page, canvas);
  await press(page, 'Tab');
  await page.locator('dialog[open] .name-dialog-cancel').click();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), achievementKey), achievement);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), 'beinsiculous.games.' + slug + '.players'), null);
  if (wearsProfile) await verifyCreatorSaves(page, dialog, slug);
}
