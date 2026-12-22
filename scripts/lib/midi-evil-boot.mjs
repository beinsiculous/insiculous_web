// Starts MIDI Evil on the built /midi-evil/play/ in headless Chromium, with the flags its WebGL2
// needs there, and waits for its start to end: started passes; failed is a failure in the page's
// own words, never a pass; neither within the deadline fails as such. Any page error fails it too.
// It hears nothing: CI has no sound, and Play is the site rows' to prove. Every id comes from the
// shell.json the page carries, as the page's own loader reads it.
import { chromium } from 'playwright';

const PAGE = '/midi-evil/play/';
// Longer than the page's own deadline, so a start the page gives up is read as the page says it.
const START_DEADLINE_MS = 90_000;

export async function verifyMidiEvilPage(origin) {
  const browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`${origin}${PAGE}`);
    const describe = () => page.evaluate(() => {
      const described = JSON.parse(document.querySelector('.midi-evil-play')?.dataset.shell ?? '{}');
      const canvas = document.getElementById(described.canvas);
      return {
        state: canvas?.getAttribute(described.startAttribute) ?? null,
        current: document.getElementById(described.current)?.textContent ?? null,
      };
    });
    try {
      await page.waitForFunction(() => {
        const described = JSON.parse(document.querySelector('.midi-evil-play')?.dataset.shell ?? '{}');
        const state = document.getElementById(described.canvas)?.getAttribute(described.startAttribute);
        return state === 'started' || state === 'failed';
      }, null, { timeout: START_DEADLINE_MS });
    } catch (error) {
      throw new Error(`MIDI Evil did not end its start within ${START_DEADLINE_MS / 1000} s on ${PAGE}: ${JSON.stringify(await describe())}`, { cause: error });
    }
    const { state, current } = await describe();
    if (state !== 'started') {
      throw new Error(`MIDI Evil failed to start on ${PAGE}, and said: ${current}`);
    }
    if (pageErrors.length > 0) {
      throw new Error(`MIDI Evil started on ${PAGE} with page errors: ${pageErrors.join('; ')}`);
    }
    console.log(`boot-check: OK — MIDI Evil started on ${PAGE}`);
  } finally {
    await browser.close();
  }
}
