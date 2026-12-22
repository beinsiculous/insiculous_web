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
