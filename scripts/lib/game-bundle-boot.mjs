import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseFrontmatter } from 'astro/markdown';
import { parseBundlePath } from './bundle-versions.mjs';
import { verifyPlayers } from './players-boot.mjs';
import { launchWebGpuChromium, observeWebGpuSubmissions, waitForWebGpuFrames } from './webgpu-browser.mjs';

const CONTENT_GAMES = resolve(import.meta.dirname, '../../src/content/games');
const BOOT_TIMEOUT_MILLISECONDS = 60_000;
const RESPONSE_TIMEOUT_MILLISECONDS = 15_000;

export function gameBundleRoutes() {
  const bundles = [];
  for (const file of globSync('**/*.md', { cwd: CONTENT_GAMES }).sort()) {
    const { frontmatter } = parseFrontmatter(readFileSync(join(CONTENT_GAMES, file), 'utf8'));
    const slug = frontmatter.slug ?? file.slice(0, -'.md'.length);
    for (const [section, entrypoint] of [['games', frontmatter.wasm], ['playground', frontmatter.editor]]) {
      if (!entrypoint) continue;
      const route = `/${section}/${slug}/`;
      assert.ok(entrypoint.startsWith(`/${section}/`) && entrypoint.endsWith('/game.js'),
        `${route} must declare a versioned ${section} bundle's game.js`);
      const directory = entrypoint.slice(1, -'/game.js'.length);
      parseBundlePath(directory);
      bundles.push({ route, entrypoint, directory });
    }
  }
  return bundles;
}

async function verifyGameBundle(browser, origin, { route, entrypoint, directory }) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const responses = new Map();
  const errors = [];
  page.on('response', (response) => {
    responses.set(response.url(), response);
    if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`);
  });
  page.on('requestfailed', (request) => errors.push(`${request.failure()?.errorText} ${request.url()}`));
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  const bundleBase = new URL(`/${directory}/`, origin);
  async function readResponse(file) {
    const url = new URL(file, bundleBase).href;
    const response = responses.get(url) ?? await page.waitForResponse(url, { timeout: RESPONSE_TIMEOUT_MILLISECONDS });
    assert.ok(response.ok(), `the bundle must load ${file}`);
    assert.equal(await response.finished(), null, `${file} must finish downloading`);
    return response;
  }

  try {
    await page.addInitScript(observeWebGpuSubmissions);
    const navigation = await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' });
    assert.ok(navigation?.ok(), `the declared bundle page must load (HTTP ${navigation?.status()})`);
    const embeds = page.locator('[data-wasm-src]');
    assert.equal(await embeds.count(), 1, 'the declared bundle page must render exactly one embed');
    assert.equal(await embeds.getAttribute('data-wasm-src'), entrypoint, 'the embed must use the declared entrypoint');
    await waitForWebGpuFrames(page, 2, BOOT_TIMEOUT_MILLISECONDS);

    const manifest = await readResponse('assets/manifest.json');
    const assets = await manifest.json();
    assert.ok(Array.isArray(assets) && assets.every((asset) => typeof asset === 'string' && asset && !asset.startsWith('/')),
      'the asset manifest must list relative paths');
    await Promise.all(['game.js', 'game_bg.wasm', ...assets.map((asset) => `assets/${asset}`)].map(readResponse));

    const canvas = page.locator('#game-canvas');
    assert.equal(await canvas.isVisible(), true, 'the bundle canvas must be visible');
    const submissionCount = await page.evaluate(() => window.renderSubmissions);
    await canvas.focus();
    assert.equal(await canvas.evaluate((element) => document.activeElement === element), true, 'the canvas must accept focus');
    await canvas.press('ArrowRight');
    await waitForWebGpuFrames(page, submissionCount + 1, BOOT_TIMEOUT_MILLISECONDS);
    if (route.startsWith('/games/')) await verifyPlayers(page, route.split('/')[2]);
    assert.deepEqual(errors, [], 'no page, console or request errors');
    console.log(`boot-check: OK ${route} ${entrypoint} (${assets.length} manifest assets)`);
  } catch (error) {
    const [status, compatibilityReason] = await Promise.all(['#game-loading', '#compatibility-reason'].map((selector) =>
      page.locator(selector).textContent({ timeout: 1000 }).catch(() => null)));
    const diagnostics = [error.message, status, compatibilityReason, ...errors].filter(Boolean).join('\n');
    throw new Error(`Bundle boot failed for ${route} (${entrypoint})\n${diagnostics}`, { cause: error });
  } finally {
    await page.close();
  }
}

// An immediate failure never gives the browser time to drop focus on a hidden button.
async function verifyRetryFocus(browser, url) {
  const page = await browser.newPage();
  try {
    await page.addInitScript(() => {
      let first = true;
      Object.defineProperty(navigator, 'gpu', {
        value: {
          requestAdapter: async () => {
            await new Promise(requestAnimationFrame);
            if (!first) return { requestDevice: async () => null };
            first = false;
            return null;
          },
        },
      });
    });
    await page.goto(url);
    const retry = page.locator('#compatibility-retry');
    const status = page.locator('#game-loading');
    await retry.waitFor();
    assert.match(await status.textContent(), /no graphics adapter/);
    assert.equal(await status.getAttribute('aria-live'), 'polite');
    await retry.press('Enter');
    await page.waitForFunction(() => document.getElementById('game-loading')?.textContent.includes('graphics device'));
    assert.equal((await page.locator('body').ariaSnapshot()).split('graphics device').length, 2,
      'announce the new failure once');
    assert.equal(await retry.evaluate(button => button === document.activeElement), true, 'a failed retry keeps focus');
  } finally {
    await page.close();
  }
}

export async function verifyGameBundles(origin) {
  const bundles = gameBundleRoutes();
  assert.ok(bundles.length > 0, 'the games collection must declare at least one bundle');
  const browser = await launchWebGpuChromium();
  try {
    await verifyRetryFocus(browser, origin + bundles[0].route);
    for (const bundle of bundles) await verifyGameBundle(browser, origin, bundle);
  } finally {
    await browser.close();
  }
}
