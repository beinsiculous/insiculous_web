import assert from 'node:assert/strict';
import { globSync } from 'node:fs';
import { chromium } from 'playwright';

export function launchWebGpuChromium() {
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
  return chromium.launch({ channel: 'chromium', headless: true, args, env });
}

/** Installed before the page loads so tests can observe real canvas submissions. */
export function observeWebGpuSubmissions() {
  window.renderSubmissions = 0;
  if (!window.GPUQueue) return;
  const submit = GPUQueue.prototype.submit;
  GPUQueue.prototype.submit = function (...parameters) {
    submit.apply(this, parameters);
    window.renderSubmissions += 1;
  };
}

/**
 * Installed before the page loads, in any check that keeps two editors open. The engine asks for
 * a frame every 100 ms at rest whether or not the GPU has finished the last one, and Mesa's
 * software driver finishes about three a second on a small runner. The queue grows for as long as
 * the page is open, and another page's `requestAdapter` waits behind all of it. Here the engine's
 * next frame waits until its earlier submissions are done, so the queue stays one frame long.
 */
export function paceFramesToGpu() {
  if (!window.GPUQueue) return;
  const engineIdleTimerMilliseconds = 100;
  const setTimer = window.setTimeout.bind(window);
  let unfinishedSubmissions = 0;
  const waiting = [];
  const whenGpuIsDone = (callback) => {
    if (unfinishedSubmissions === 0) callback();
    else waiting.push(callback);
  };
  const submit = GPUQueue.prototype.submit;
  GPUQueue.prototype.submit = function (...parameters) {
    submit.apply(this, parameters);
    unfinishedSubmissions += 1;
    const finished = () => {
      unfinishedSubmissions -= 1;
      // Each on its own task, so one that throws is reported and cannot take the others with it.
      if (unfinishedSubmissions === 0) for (const callback of waiting.splice(0)) setTimer(callback, 0);
    };
    this.onSubmittedWorkDone().then(finished, finished);
  };
  const requestFrame = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => requestFrame((time) => whenGpuIsDone(() => callback(time)));
  window.setTimeout = (callback, milliseconds, ...parameters) =>
    setTimer(
      milliseconds === engineIdleTimerMilliseconds && typeof callback === 'function'
        ? () => whenGpuIsDone(() => callback(...parameters))
        : callback,
      milliseconds,
      ...parameters
    );
}

export async function waitForWebGpuFrames(page, minimumSubmissions, timeout) {
  await page.waitForFunction((minimum) => {
    const status = document.getElementById('game-loading')?.textContent;
    return (status === '' && window.renderSubmissions >= minimum) ||
      document.getElementById('compatibility-panel')?.hidden === false ||
      status?.startsWith('Graphics device lost') || status?.startsWith('Failed to ');
  }, minimumSubmissions, { polling: 100, timeout });
  const health = await page.evaluate(() => ({
    status: document.getElementById('game-loading')?.textContent,
    compatibilityHidden: document.getElementById('compatibility-panel')?.hidden,
    submissions: window.renderSubmissions,
  }));
  assert.equal(health.status, '', 'the loading status must clear');
  assert.equal(health.compatibilityHidden, true, 'the compatibility panel must stay hidden');
  assert.ok(health.submissions >= minimumSubmissions, 'the canvas must continue submitting frames');
}
