// Play every game on the built site with fingers alone, on a phone held each way: start a match,
// pause, resume, try and cancel gear, visit Settings, restart, and hold two controls at once. Each step is
// judged by the canvas's own pixels, because the page has no other view of a game; that a direction
// moves the player and a restart resets the match is each game's own src/touch_tests.rs.
// SCREENSHOTS=<dir> keeps a picture of each step for a person to look at.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { serveDist } from './lib/serve-dist.mjs';
import { gameBundleRoutes } from './lib/game-bundle-boot.mjs';
import { gearRow, verifyPlayerRotation } from './lib/players-boot.mjs';
import { observeWebGpuSubmissions, waitForWebGpuFrames } from './lib/webgpu-browser.mjs';
import { controlsOn, gearOnPause, pauseRow, PHONES } from './lib/touch-layout.mjs';

const DIST = resolve(import.meta.dirname, '..', 'dist');
const BOOT_TIMEOUT_MILLISECONDS = 60_000;
/** The two startup cards, which a finger must not touch: a tap there is spent on skipping them. */
const STARTUP_CARDS_MILLISECONDS = 6_000;
const SCREENSHOTS = process.env.SCREENSHOTS;
/** Two pictures this different are two screens; a screen's own animation moves far less. */
const ANOTHER_SCREEN = 0.03;
/** Between an idle control's plate and a held one's. */
const LIT = 150;

/** The share of the canvas's pixels that differ visibly between two PNGs. */
function difference(page, first, second) {
  return page.evaluate(async (images) => {
    const [before, after] = await Promise.all(images.map(async (image) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob());
      const surface = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      surface.drawImage(bitmap, 0, 0);
      return surface.getImageData(0, 0, bitmap.width, bitmap.height).data;
    }));
    let changed = 0;
    for (let index = 0; index < before.length; index += 4) {
      const distance = Math.abs(before[index] - after[index]) + Math.abs(before[index + 1] - after[index + 1])
        + Math.abs(before[index + 2] - after[index + 2]);
      if (distance > 60) changed += 1;
    }
    return changed / (before.length / 4);
  }, [first.toString('base64'), second.toString('base64')]);
}

/** How bright the page is `beside` pixels left of `point`, clear of its label, 0 to 255: a held
    control's plate is light. */
async function brightness(page, point, beside) {
  const clip = { x: point.x - beside, y: point.y - 3, width: 4, height: 4 };
  const picture = await page.screenshot({ clip });
  return page.evaluate(async (image) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob());
    const surface = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    surface.drawImage(bitmap, 0, 0);
    const { data } = surface.getImageData(0, 0, bitmap.width, bitmap.height);
    return data.reduce((total, value, index) => (index % 4 === 3 ? total : total + value), 0) / (data.length * 0.75);
  }, picture.toString('base64'));
}

async function turnWithGear(browser, url) {
  const { viewport } = PHONES.find(phone => phone.orientation === 'landscape');
  const page = await browser.newPage({ viewport, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  try {
    await page.addInitScript(observeWebGpuSubmissions);
    await page.addInitScript(() => localStorage.setItem('beinsiculous.a11y', JSON.stringify({ fontScale: 1.25 })));
    await page.goto(url);
    await waitForWebGpuFrames(page, 2, BOOT_TIMEOUT_MILLISECONDS);
    await verifyPlayerRotation(page, viewport);
  } finally {
    await page.close();
  }
}

// A saved player skips the first letters screen. At 360 px its labels can
// start below the usual minimum font size, even when wider phones fit them.
async function firstBratdogMatch(browser, url) {
  const page = await browser.newPage({
    viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3,
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.addInitScript(observeWebGpuSubmissions);
    await page.goto(url);
    await waitForWebGpuFrames(page, 2, BOOT_TIMEOUT_MILLISECONDS);
    const canvas = page.locator('#game-canvas');
    await canvas.evaluate((element) => element.scrollIntoView({ block: 'end' }));
    await page.waitForTimeout(STARTUP_CARDS_MILLISECONDS);
    const { controls: { action } } = await canvasControls(canvas, 'bratdog');
    const start = () => page.touchscreen.tap(action.x, action.y);
    await start();
    await page.locator('#arcade-menu-choice', { hasText: 'Normal' }).waitFor({ state: 'attached', timeout: 5000 });
    await start();
    const creator = page.getByRole('dialog');
    await creator.waitFor({ state: 'attached', timeout: 5000 });
    const frames = await page.evaluate(() => window.renderSubmissions);
    await waitForWebGpuFrames(page, frames + 3, 5000);
    if (SCREENSHOTS) await page.screenshot({ path: join(SCREENSHOTS, 'bratdog-first-player.png') });
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function canvasControls(canvas, slug) {
  const box = await canvas.boundingBox();
  assert.ok(box, 'the canvas has a box');
  const design = await canvas.evaluate((element) => {
    const [width, height] = getComputedStyle(element).getPropertyValue('--game-aspect').split('/').map(Number);
    return { width, height };
  });
  return { box, design, controls: controlsOn(box, design, slug) };
}

async function playByTouch(browser, origin, route, { orientation, viewport }) {
  const slug = route.split('/')[2];
  const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const errors = [];
  try {
    await context.addInitScript(observeWebGpuSubmissions);
    await context.addInitScript(() => localStorage.setItem('beinsiculous.achievements.profile-prompt', 'dismissed'));
    // A player who has been here before: a game that wears profiles asks a new one for a look first.
    await context.addInitScript((game) => localStorage.setItem('fortknight.user-settings', JSON.stringify({
      schemaVersion: 3,
      activeWeightsId: 'bramble',
      weightsProfiles: { bramble: { id: 'bramble', player: { code: 'BRA', color: 'gold', looks: { [game]: { base: 'default', accessory: null } } } } },
    })), slug);
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}${route}`);
    await waitForWebGpuFrames(page, 2, BOOT_TIMEOUT_MILLISECONDS);
    const canvas = page.locator('#game-canvas');
    await canvas.evaluate((element) => element.scrollIntoView({ block: 'end' }));
    const devtools = await context.newCDPSession(page);
    const { box, design, controls } = await canvasControls(canvas, slug);

    let shot = 0;
    const look = async (name) => {
      const picture = await canvas.screenshot();
      shot += 1;
      if (SCREENSHOTS) {
        const file = `${slug}-${orientation}-${shot}-${name}.png`;
        await page.screenshot({ path: join(SCREENSHOTS, file) });
      }
      return picture;
    };
    const touch = (type, points) => devtools.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    const settle = (milliseconds = 350) => page.waitForTimeout(milliseconds);
    const drag = async (start, end, wait = 120) => {
      await touch('touchStart', [start]);
      await settle(40);
      await touch('touchMove', [end]);
      await settle(80);
      await touch('touchEnd', []);
      await settle(wait);
    };
    const tap = async (point, wait) => {
      await touch('touchStart', [point]);
      await settle(80);
      await touch('touchEnd', []);
      await settle(wait);
    };
    const pressDirection = (point) => ((controls.sticks || slug === 'bratdog') ? drag(controls.moveCenter, point, 200) : tap(point));
    // The engine lights the selected row: which row is where is seen, not assumed.
    const expectSelected = async (expected, step) => {
      const plates = {};
      for (const row of ['resume', 'players', 'settings', 'restart']) {
        plates[row] = await brightness(page, pauseRow(box, design, slug, row), 60);
      }
      const lit = Object.keys(plates).reduce((first, second) => (plates[first] >= plates[second] ? first : second));
      assert.equal(lit, expected, `${step}: ${JSON.stringify(plates)}`);
    };
    const expectAnotherScreen = async (before, name, step) => {
      const after = await look(name);
      const changed = await difference(page, before, after);
      assert.ok(changed > ANOTHER_SCREEN, `${step}: only ${(changed * 100).toFixed(1)}% of the canvas changed`);
      return after;
    };

    // A game with rows to step through: Gear changes on the canvas and on the page, and Menu discards it.
    const useRows = async (dialog, beforePlayers) => {
      const gear = gearRow(dialog);
      await gear.waitFor({ state: 'attached', timeout: 5_000 });
      const originalGear = await gear.textContent();
      const row = await gear.evaluate(button =>
        Array.from(button.closest('[role="dialog"]').querySelectorAll('button')).indexOf(button)
      );
      // The label changes on the game's next frame, however long a busy machine takes over it.
      const gearChangesFrom = async (label, step) => {
        const deadline = Date.now() + 5_000;
        while (await gear.textContent() === label && Date.now() < deadline) await settle(50);
        assert.notEqual(await gear.textContent(), label, step);
      };
      await tap(gearOnPause(controls.picture, row));
      await gearChangesFrom(originalGear, 'a tap changes Gear');
      await look('equipped');
      assert.deepEqual(await place(), beforePlayers, 'the canvas stays in place while choosing gear');
      await tap(controls.menu);
      await dialog.waitFor({ state: 'detached', timeout: 5_000 });
      await expectSelected('players', 'Menu returns to Players on the pause menu');
      await tap(pauseRow(box, design, slug, 'players'));
      assert.equal(await gear.textContent(), originalGear, 'Menu discarded the previous Gear change');
      await look('discarded');
      if (orientation === 'landscape') {
        // A collapsing address bar changes the height as the player reads below Gear.
        const heldGear = await gear.textContent();
        await gear.tap();
        // The page brings Gear into view once its label changes, so the reader scrolls away after that.
        await gearChangesFrom(heldGear, 'the page button changes Gear');
        await page.waitForFunction(button => {
          const bounds = button.getBoundingClientRect();
          return button === document.activeElement && bounds.top >= 0 && bounds.bottom <= innerHeight;
        }, await gear.elementHandle(), { timeout: 5_000 });
        // The label observer schedules scrollIntoView for the next frame. Even an
        // already-visible button must finish that callback before the reader moves.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await gear.evaluate(button => window.scrollBy({
          top: button.getBoundingClientRect().bottom + 120, behavior: 'instant',
        }));
        await settle();
        const reading = await gear.boundingBox();
        assert.ok(reading.y + reading.height < 0, 'the reader has scrolled below Gear');
        await page.setViewportSize({ ...viewport, height: viewport.height + 50 });
        await settle();
        const after = await gear.boundingBox();
        assert.ok(await gear.evaluate(button => button === document.activeElement));
        assert.ok(after.y + after.height < 0, 'changing only height keeps the reading position');
        await page.setViewportSize(viewport);
        await settle();
        await page.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), beforePlayers.scroll);
        await settle();
      }
      await tap(controls.menu);
      await dialog.waitFor({ state: 'detached', timeout: 5_000 });
    };
    // A game with pictures to tap. They have the whole canvas, the on-screen controls' room included.
    const usePictures = async (dialog, beforePlayers) => {
      const heading = dialog.getByRole('heading');
      const onCanvas = (across, down) => ({ x: box.x + across, y: box.y + down });
      const next = onCanvas(box.width * 0.75, box.height - 40);
      const headingChangesFrom = async (text, step) => {
        const deadline = Date.now() + 5_000;
        while (await heading.textContent() === text && Date.now() < deadline) await settle(50);
        assert.notEqual(await heading.textContent(), text, step);
      };
      const letters = dialog.getByRole('textbox');
      const drawn = await letters.boundingBox();
      assert.ok(drawn.x >= box.x && drawn.x + drawn.width <= box.x + box.width + 1, 'the box for letters lies on the canvas');
      assert.ok(drawn.y >= box.y && drawn.y + drawn.height <= box.y + box.height + 1 && drawn.height >= 44, 'the box for letters is a finger tall');
      await tap({ x: drawn.x + drawn.width / 2, y: drawn.y + drawn.height / 2 });
      assert.ok(await letters.evaluate((element) => document.activeElement === element), "a finger lands on the real box, which opens a phone's keyboard");
      await letters.fill('ZIP');
      await look('letters');
      const seen = new Set();
      for (let step = 0; step < 8; step += 1) {
        const text = await heading.textContent();
        const last = dialog.getByRole('button', { name: 'Done', exact: true });
        if (await last.count() > 0) break;
        seen.add(text);
        await tap(next);
        await headingChangesFrom(text, `the big button leaves "${text}"`);
        await look(`step-${step + 1}`);
      }
      assert.ok(seen.size >= 3, `the big button walks through the screens: ${[...seen].join(', ')}`);
      const gear = dialog.locator('button[aria-pressed="false"]').first();
      const name = await gear.textContent();
      await gear.evaluate((button) => button.click());
      await settle();
      assert.equal(await dialog.getByRole('button', { name, exact: true }).getAttribute('aria-pressed'), 'true', `${name} goes on`);
      await look('equipped');
      assert.deepEqual(await place(), beforePlayers, 'the canvas stays in place while choosing');
      await tap(next);
    };

    // The page: the canvas is the phone's width, leaves page to scroll by, and moves nothing.
    assert.ok(Math.abs(box.width - viewport.width) < 1, `the canvas is ${box.width}px wide on a ${viewport.width}px phone`);
    assert.ok(box.height <= viewport.height - 60, 'some page stays in view to scroll by');
    assert.ok(box.y >= -1 && box.y + box.height <= viewport.height + 1, 'the canvas fits the screen');
    const place = () => page.evaluate(() => ({ scroll: window.scrollY, zoom: window.visualViewport.scale }));
    const dragAndPinch = async (point) => {
      const before = await place();
      await touch('touchStart', [point]);
      for (let step = 1; step <= 8; step += 1) await touch('touchMove', [{ x: point.x, y: point.y - step * 12 }]);
      await touch('touchEnd', []);
      await settle();
      const dragged = await place();
      // Wide and slow enough for the browser to take it for a pinch.
      const apart = (distance) => [-1, 1].map((side, id) => ({ x: viewport.width / 2 + (side * distance) / 2, y: point.y, id }));
      await touch('touchStart', apart(40));
      for (let step = 1; step <= 20; step += 1) {
        await touch('touchMove', apart(40 + step * 13));
        await settle(16);
      }
      await touch('touchEnd', []);
      await settle();
      return { before, dragged, pinched: await place() };
    };
    const touchAction = await canvas.evaluate((element) => getComputedStyle(element).touchAction);
    assert.equal(touchAction, 'none');
    const onTheGame = await dragAndPinch({ x: box.x + box.width / 2, y: box.y + box.height / 3 });
    assert.deepEqual(onTheGame.dragged, onTheGame.before, 'a drag on the canvas does not scroll the page');
    assert.deepEqual(onTheGame.pinched, onTheGame.before, 'a pinch on the canvas does not zoom the page');

    await page.waitForTimeout(STARTUP_CARDS_MILLISECONDS);
    // The drag above crossed the title and highlighted a row under it. Which one differs by game.
    const choice = page.locator('#arcade-menu-choice');
    const isFirstRow = async () => /^(single|one|1)\b/i.test((await choice.textContent()).trim());
    if (controls.down) {
      for (let press = 0; press < 10 && !await isFirstRow(); press += 1) await pressDirection(controls.down);
    } else {
      // No Down on this pad: a finger sliding across a row highlights it and, unlike a tap, does not
      // choose it. Off the first row and back, so a slide that highlights nothing cannot pass.
      const { picture } = controls;
      const middle = picture.x + picture.width / 2;
      const slideUntil = async (first) => {
        for (let y = picture.y + 20; y < picture.y + picture.height && await isFirstRow() !== first; y += 12) {
          await touch('touchStart', [{ x: middle - 40, y }]);
          for (let step = 1; step <= 5; step += 1) await touch('touchMove', [{ x: middle - 40 + step * 16, y }]);
          await touch('touchEnd', []);
          const deadline = Date.now() + 300;
          while (await isFirstRow() !== first && Date.now() < deadline) await settle(30);
        }
        assert.equal(await isFirstRow(), first, `a sliding finger moves the title's highlight (on "${await choice.textContent()}")`);
      };
      await slideUntil(false);
      await slideUntil(true);
    }
    assert.ok(await isFirstRow(), `the title's first row is reached (stopped on "${await choice.textContent()}")`);
    // The menus, by the action button: the first row of each leads to a match.
    const title = await look('title');
    let screen = title;
    for (let menu = 1; menu < controls.menusToAMatch; menu += 1) {
      await tap(controls.action);
      screen = await expectAnotherScreen(screen, `menu-${menu}`, `menu ${menu} opens`);
    }

    // The match, and Menu at once: some matches are lost in seconds by whoever stands still, so
    // nothing is looked at while one runs that can be looked at while it waits.
    await tap(controls.action, 120);
    await tap(controls.menu);
    const paused = await expectAnotherScreen(screen, 'paused', 'the last menu starts a match, and Menu pauses it');
    await tap(controls.menu, 0);
    const resumedAt = await page.evaluate(() => window.renderSubmissions);
    await waitForWebGpuFrames(page, resumedAt + 2, 5_000);
    const match = await canvas.screenshot();
    await tap(controls.menu);
    const pausedAgain = await expectAnotherScreen(match, 'paused-again', 'Menu resumes, and pauses again');
    assert.ok(await difference(page, match, title) > ANOTHER_SCREEN, 'Menu resumes the match and does not leave it');
    assert.ok(
      await difference(page, pausedAgain, paused) < await difference(page, pausedAgain, title),
      'Menu pauses again: this is the title, so the match was lost meanwhile',
    );
    await expectSelected('resume', 'the pause menu opens on Resume');
    // A canvas tap focuses the corresponding page control without scrolling it
    // over the player's fingers. Menu cancels this edit and stays paused.
    const beforePlayers = await place();
    await tap(pauseRow(box, design, slug, 'players'));
    const dialog = page.getByRole('dialog');
    await dialog.waitFor({ state: 'attached', timeout: 5_000 });
    if (await dialog.locator('.arcade-player-controls').count() > 0) await usePictures(dialog, beforePlayers);
    else await useRows(dialog, beforePlayers);
    await expectSelected('players', 'the match is still paused after reopening');
    await tap(pauseRow(box, design, slug, 'settings'));
    const settings = await expectAnotherScreen(pausedAgain, 'settings', 'a tap opens Settings');
    await tap(controls.menu);
    const back = await expectAnotherScreen(settings, 'back-from-settings', 'Menu leaves Settings');
    await expectSelected('settings', 'the tap opened Settings, so leaving it lands there');
    if (controls.down) {
      await pressDirection(controls.down);
      await expectSelected('restart', 'the pad moves to Restart');
    }
    await tap(pauseRow(box, design, slug, 'restart'));
    const restarted = await expectAnotherScreen(back, 'restarted', 'a tap restarts');
    const unlikeTheMatch = await difference(page, restarted, match);
    for (const [name, other] of [['title', title], ['pause menu', paused]]) {
      assert.ok(unlikeTheMatch < await difference(page, restarted, other), `a tap restarts: this is the ${name}`);
    }

    // Two fingers at once: the engine lights each control for as long as its action is held.
    const left = { ...controls.left, id: 0 };
    const action = { ...controls.action, id: 1 };
    if (controls.sticks) {
      const start = { ...controls.moveCenter, id: 0 };
      const puck = { x: start.x - 27, y: start.y, id: 0 };
      await touch('touchStart', [start]);
      await settle(60);
      await touch('touchMove', [puck]);
      await settle(80);
      await touch('touchStart', [puck, action]);
      await settle(100);
      await look('two-fingers');
      const lit = [await brightness(page, puck, 2), await brightness(page, action, 40)].map((value) => value > LIT);
      assert.deepEqual(lit, [true, true], 'two fingers hold stick and Grip');
      await touch('touchEnd', []);
      await settle(100);
      const released = [await brightness(page, puck, 2), await brightness(page, action, 40)].map((value) => value > LIT);
      assert.deepEqual(released, [false, false], 'lifting both lets go of both');

      const move = { ...controls.moveCenter, id: 1 };
      const aim = { x: box.x + box.width - (move.x - box.x), y: move.y, id: 2 };
      const right = { ...move, x: move.x + 27 };
      const up = { ...aim, y: aim.y - 40 };
      await touch('touchStart', [move, aim]);
      await touch('touchMove', [right, up]);
      await settle(200);
      await look('move-right-aim-up');
      const puckLit = async point => (await brightness(page, point, 2)) > LIT;
      assert.ok(await puckLit(right) && await puckLit({ ...aim, y: aim.y - 27 }), 'both sticks engaged');
      await touch('touchMove', [right, aim]);
      await settle(150);
      await look('center-aim');
      assert.ok(await puckLit(right) && await puckLit(aim), 'move and grip stay engaged');
      await touch('touchEnd', []);
      await settle(200);
      await look('released');
      assert.ok(!await puckLit(right) && !await puckLit(aim), 'both released');
      await touch('touchStart', [move, aim]);
      await touch('touchMove', [right, up]);
      await settle(150);
      await touch('touchCancel', []);
      await settle(200);
      await look('cancelled');
      assert.ok(!await puckLit(right) && !await puckLit({ ...aim, y: aim.y - 27 }), 'cancel releases both');
    } else {
      let steeringContact = left;
      const expectLit = async (expected, step) => {
        const lit = [await brightness(page, left, 13), await brightness(page, action, 40)].map((value) => value > LIT);
        assert.deepEqual(lit, expected, `${step}: [left, action] lit`);
      };
      if (slug === 'bratdog') {
        const { x, y, width, height } = controls.picture;
        const board = { x: x + width / 2, y: y + height / 2, id: 0 };
        await touch('touchStart', [board]);
        steeringContact = { ...board, y: board.y - 40 };
        await touch('touchMove', [steeringContact]);
        // Turn back across the board before taking screenshots so the dog has room to run.
        await settle(80);
        steeringContact = { ...steeringContact, x: board.x - 40 };
        await touch('touchMove', [steeringContact]);
      } else {
        await touch('touchStart', [steeringContact]);
      }
      await settle(100);
      await touch('touchStart', [steeringContact, action]);
      await settle(100);
      await expectLit([true, true], 'two fingers hold two controls');
      await look('two-fingers');
      // DevTools lifts every finger at once; lifting one alone is the engine's own test.
      await touch('touchEnd', []);
      await settle(100);
      await expectLit([false, false], 'lifting both lets go of both');
    }

    // The same fingers beside the game do move the page, or the check above would show nothing.
    await page.evaluate(() => window.scrollTo(0, 0));
    const heading = await page.locator('h1').first().boundingBox();
    const beside = await dragAndPinch({ x: heading.x + 40, y: heading.y + heading.height / 2 });
    assert.ok(beside.dragged.scroll > beside.before.scroll, `a drag beside the game scrolls: ${JSON.stringify(beside)}`);
    assert.ok(beside.pinched.zoom > beside.before.zoom, `a pinch beside the game zooms: ${JSON.stringify(beside)}`);
    const told = ({ before, dragged, pinched }) => `scroll ${before.scroll} -> ${dragged.scroll}, zoom ${before.zoom} -> ${pinched.zoom.toFixed(2)}`;
    console.log(`     touch-action ${touchAction}; on the game: ${told(onTheGame)}; beside it: ${told(beside)}`);
    assert.deepEqual(errors, [], 'the page throws nothing');
  } finally {
    await context.close();
  }
}

/** The site's bar scrolls away with the page, and its menu still opens under it. */
async function menuOpensUnderTheBar(browser, origin, route) {
  const context = await browser.newContext({ viewport: PHONES[0].viewport, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.route('**/*.wasm', () => {});
  // The bar's blur also places what is inside it, but not in every browser.
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    document.head.insertAdjacentHTML('beforeend', '<style>* { backdrop-filter: none !important; }</style>');
  }));
  await page.goto(`${origin}${route}`);
  const bar = page.locator('body > header');
  const { y, height } = await bar.boundingBox();
  const menus = await bar.locator('details').all();
  assert.equal(menus.length, 2, 'the bar holds the site menu and the text controls');
  for (const menu of menus) {
    await menu.locator('summary').tap();
    const box = await menu.locator('summary + *').boundingBox();
    assert.ok(box && box.height > 100 && Math.abs(box.y - y - height) < 16, `a menu of the bar: ${JSON.stringify(box)}`);
    await menu.locator('summary').tap();
  }
  await page.evaluate(() => window.scrollTo(0, 400));
  assert.ok((await bar.boundingBox()).y < 0, 'the bar scrolls away');
  await context.close();
}

/** The canvas is wholly on a tablet's screen, whichever side of the page's two-column width the
    reader's text size puts it. */
async function fitsATablet(browser, origin, route) {
  for (const fontScale of [0.875, 1, 1.25]) {
    const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, hasTouch: true, isMobile: true });
    await context.addInitScript((scale) => {
      localStorage.setItem('beinsiculous.a11y', JSON.stringify({ fontScale: scale }));
      // Hold WebGPU probing pending so software drivers cannot hide the canvas mid-check.
      Object.defineProperty(navigator, 'gpu', {
        configurable: true,
        value: { requestAdapter: () => new Promise(() => {}) },
      });
    }, fontScale);
    const page = await context.newPage();
    // Only the layout is asked about, and a game that starts replaces the canvas meanwhile.
    await page.route('**/*.wasm', () => {});
    for (let width = 1100; width <= 1340; width += 20) {
      await page.setViewportSize({ width, height: 800 });
      if (width === 1100) await page.goto(`${origin}${route}`);
      const box = await page.locator('.game-embed canvas').first().boundingBox();
      assert.ok(box && box.x >= -1 && box.x + box.width <= width + 1, `${width}px at ${fontScale}: ${JSON.stringify(box)}`);
    }
    await context.close();
  }
}

if (SCREENSHOTS) mkdirSync(SCREENSHOTS, { recursive: true });
const rawArgs = process.argv.slice(2);
const layoutOnly = rawArgs.includes('--layout-only') || process.env.TOUCH_LAYOUT_ONLY === '1';
const only = rawArgs.filter((arg) => arg !== '--layout-only');
const routes = gameBundleRoutes().map(({ route }) => route)
  .filter((route) => route.startsWith('/games/') && (only.length === 0 || only.includes(route.split('/')[2])));
const { server, port } = await serveDist(DIST);
// A picture of a WebGPU canvas comes back blank from the software driver the bundle check uses.
// Some Linux drivers also return a black frame with SwiftShader. Let those
// machines select the hardware adapter for the very same pixel checks.
const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: [
    '--enable-unsafe-webgpu', '--ignore-gpu-blocklist',
    ...(process.env.TOUCH_NATIVE_GPU === '1' ? ['--enable-gpu'] : ['--enable-features=Vulkan', '--use-angle=swiftshader']),
  ],
});
const origin = `http://localhost:${port}`;
let failures = 0;
const attempt = async (name, check) => {
  try {
    await check();
    console.log(`PASS ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name}: ${error.message}`);
  }
};
try {
  for (const route of routes) {
    await attempt(`${route} fits a tablet at every text size`, () => fitsATablet(browser, origin, route));
    await attempt(`${route} site menu on a phone`, () => menuOpensUnderTheBar(browser, origin, route));
    if (!layoutOnly) {
      if (route === '/games/bratdog/') {
        await attempt('Bratdog draws the first player at 360 px', () => firstBratdogMatch(browser, origin + route));
      }
      await attempt(`${route} keeps Gear in view after rotation`, () => turnWithGear(browser, origin + route));
      for (const phone of PHONES) {
        await attempt(`${route} ${phone.orientation}`, () => playByTouch(browser, origin, route, phone));
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}
assert.ok(routes.length > 0, 'the site declares at least one game');
const scope = layoutOnly
  ? `${routes.length} games (layout and phone menu)`
  : `${routes.length} games, on a tablet and on a phone held each way`;
console.log(failures === 0 ? `Touch check passed: ${scope}.` : `Touch check failed: ${failures}.`);
process.exitCode = failures === 0 ? 0 : 1;
