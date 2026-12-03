import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseFrontmatter } from 'astro/markdown';
import { chromium } from 'playwright';
import { parseBundlePath } from './bundle-versions.mjs';

const CONTENT_GAMES = resolve(import.meta.dirname, '../../src/content/games');
const BOOT_TIMEOUT_MILLISECONDS = 60_000;
const RESPONSE_TIMEOUT_MILLISECONDS = 15_000;

function gameBundleRoutes() {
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

async function waitForCanvas(page, minimumSubmissions) {
  await page.waitForFunction((minimum) => {
    const status = document.getElementById('game-loading')?.textContent;
    return (status === '' && window.renderSubmissions >= minimum) ||
      document.getElementById('compatibility-panel')?.hidden === false ||
      status?.startsWith('Graphics device lost') || status?.startsWith('Failed to ');
  }, minimumSubmissions, { timeout: BOOT_TIMEOUT_MILLISECONDS });
  const health = await page.evaluate(() => ({
    status: document.getElementById('game-loading')?.textContent,
    compatibilityHidden: document.getElementById('compatibility-panel')?.hidden,
    submissions: window.renderSubmissions,
  }));
  assert.equal(health.status, '', 'the loading status must clear');
  assert.equal(health.compatibilityHidden, true, 'the compatibility panel must stay hidden');
  assert.ok(health.submissions >= minimumSubmissions, 'the canvas must continue submitting frames');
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
    await page.addInitScript(() => {
      window.renderSubmissions = 0;
      if (!window.GPUQueue) return;
      const submit = GPUQueue.prototype.submit;
      GPUQueue.prototype.submit = function (...parameters) {
        submit.apply(this, parameters);
        window.renderSubmissions += 1;
      };
    });
    const navigation = await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' });
    assert.ok(navigation?.ok(), `the declared bundle page must load (HTTP ${navigation?.status()})`);
    const embeds = page.locator('[data-wasm-src]');
    assert.equal(await embeds.count(), 1, 'the declared bundle page must render exactly one embed');
    assert.equal(await embeds.getAttribute('data-wasm-src'), entrypoint, 'the embed must use the declared entrypoint');
    await waitForCanvas(page, 2);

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
    await waitForCanvas(page, submissionCount + 1);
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

export async function verifyGameBundles(origin) {
  const bundles = gameBundleRoutes();
  assert.ok(bundles.length > 0, 'the games collection must declare at least one bundle');
  const args = ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'];
  const env = { ...process.env };
  if (process.platform === 'linux') {
    // SwiftShader reaches initialization, then loses the device before the canvas can respond.
    // Mesa's software Vulkan driver submits real frames on a runner without a GPU.
    const architecture = { x64: 'x86_64', arm64: 'aarch64', ia32: 'i686' }[process.arch];
    const manifests = globSync('/usr/share/vulkan/icd.d/lvp_icd*.json');
    const driver = env.VK_DRIVER_FILES || env.VK_ICD_FILENAMES ||
      manifests.find((path) => path.endsWith(`/lvp_icd.${architecture}.json`)) ||
      manifests.find((path) => path.endsWith('/lvp_icd.json'));
    assert.ok(driver, 'Install Mesa Vulkan drivers (mesa-vulkan-drivers on Ubuntu) or set VK_DRIVER_FILES to their manifest.');
    env.VK_DRIVER_FILES = driver;
    env.VK_ICD_FILENAMES = driver;
    args.push('--use-angle=vulkan', '--use-vulkan=native', '--enable-features=Vulkan');
  }
  const browser = await chromium.launch({ channel: 'chromium', headless: true, args, env });
  try {
    for (const bundle of bundles) await verifyGameBundle(browser, origin, bundle);
  } finally {
    await browser.close();
  }
}
