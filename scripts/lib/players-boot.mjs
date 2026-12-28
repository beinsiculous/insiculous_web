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

const button = (dialog, name) => dialog.getByRole('button', { name, exact: true });

/** The first row of gear. A game whose players wear one piece calls it Gear; one that has a row for
 *  each place names the place. */
export const gearRow = (dialog) => dialog.getByRole('button', { name: /^(Gear|Costume|Head) / }).first();

/** The first of the pictures not chosen yet, by name: which one that is changes once it is. */
async function choosePicture(page, dialog) {
  const names = await dialog.locator('button[aria-pressed="false"]').allTextContents();
  const tabs = new Set(['Player', 'Letters', 'Color', 'Look', 'Gear', 'Lid', 'Topping', 'Hat', 'Neckwear', 'Clothes', 'Costume', 'Collar', 'Ears']);
  const choice = button(dialog, names.find((name) => !tabs.has(name)));
  await choice.click();
  await advance(page);
  assert.equal(await choice.getAttribute('aria-pressed'), 'true', 'a chosen picture says so');
  return choice;
}

/** The creator opens on the letters, in a box laid over the one it draws, and holds the focus. */
async function checkLetters(page, dialog) {
  const letters = dialog.getByRole('textbox');
  await letters.waitFor({ state: 'attached' });
  const isTyping = () => letters.evaluate((element) => document.activeElement === element);
  assert.ok(await isTyping(), 'the letters are ready to be typed');
  const [box, picture] = [await letters.boundingBox(), await page.locator('#game-canvas').boundingBox()];
  assert.ok(box.x >= picture.x - 1 && box.x + box.width <= picture.x + picture.width + 1
    && box.y >= picture.y - 1 && box.y + box.height <= picture.y + picture.height + 1, `the box lies on the canvas: ${JSON.stringify({ box, picture })}`);
  await press(page, 'Shift+Tab');
  assert.ok(!await isTyping(), 'the keyboard can leave the box');
  await press(page, 'Tab');
  assert.ok(await isTyping(), 'the focus goes round inside the dialog');
  assert.equal(await dialog.getByRole('button').evaluateAll((controls) => controls.every((control) => control.hidden || control.textContent.trim())), true);
}

/** The first match asks for a player. Enter goes on from the letters, a picture is chosen, and the
 *  big button saves what the screens hold onto the site's profile. */
async function verifyCreatorSaves(page, dialog, slug) {
  await page.locator('#game-canvas').focus();
  await chooseOnTitle(page, /^(single|one|1)\b/i);
  const deadline = Date.now() + 10_000;
  while (await dialog.count() === 0 && Date.now() < deadline) await press(page, 'Enter');
  await checkLetters(page, dialog);
  const letters = dialog.getByRole('textbox');
  await letters.fill('zap');
  await advance(page);
  await press(page, 'Enter');
  await letters.waitFor({ state: 'hidden' });
  await choosePicture(page, dialog);
  const play = button(dialog, 'Play');
  for (let step = 0; step < 8 && await play.count() === 0; step += 1) {
    await button(dialog, 'Next').click();
    await advance(page);
  }
  await play.click();
  await dialog.waitFor({ state: 'detached' });
  const saved = await page.evaluate(() => {
    const settings = JSON.parse(localStorage.getItem('fortknight.user-settings'));
    return settings.weightsProfiles[settings.activeWeightsId]?.player;
  });
  assert.equal(saved?.code, 'ZAP', 'the creator saves the letters');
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

/** A phone shows the picture screens on the canvas alone. The big button works however it is held. */
async function turnPictures(page, dialog, landscape) {
  const canvas = page.locator('#game-canvas');
  const heading = dialog.getByRole('heading');
  for (const size of [{ width: landscape.height, height: landscape.width }, landscape]) {
    await page.setViewportSize(size);
    await advance(page);
    await waitForLayout(page);
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= size.width + 1, `the canvas fits ${size.width} px across`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const before = await heading.textContent();
    await page.touchscreen.tap(box.x + box.width * 0.75, box.y + box.height - 40);
    await advance(page);
    assert.notEqual(await heading.textContent(), before, 'the big button is where it was drawn');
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
  if (wearsProfile) {
    await turnPictures(page, dialog, landscape);
    return;
  }
  const gear = gearRow(dialog);
  await gear.tap();
  await advance(page);
  await turnWithFocus(page, gear, landscape);
}

/** The dialog of a game that keeps its own players: a list of rows to step through. */
async function checkRows(page, dialog, portrait) {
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
  await checkPlayerInput(page, dialog, seat);
  const gear = gearRow(dialog);
  await pressPartlyVisibleGear(page, gear);
  await turnWithFocus(page, gear, portrait);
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
  if (wearsProfile) {
    await checkLetters(page, dialog);
    await button(dialog, 'Color').click();
    await advance(page);
    await turnWithFocus(page, button(dialog, 'Color'), portrait);
    // Escape goes back a screen, then out. Nothing was changed, so nothing is saved.
    await press(page, 'Escape');
    await checkLetters(page, dialog);
  } else {
    await checkRows(page, dialog, portrait);
  }
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await press(page, 'Escape');
  await dialog.waitFor({ state: 'detached' });
  await checkFocus(page, canvas);
  await press(page, 'Tab');
  await page.locator('dialog[open] .name-dialog-cancel').click();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), achievementKey), achievement);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), 'beinsiculous.games.' + slug + '.players'), null);
  if (wearsProfile) await verifyCreatorSaves(page, dialog, slug);
}
