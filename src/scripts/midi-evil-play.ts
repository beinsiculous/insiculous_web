/**
 * The loader of /midi-evil/play/: what happens before MIDI Evil runs, and a start that never ends.
 *
 * The start is one state on the editor's canvas, in the attribute shell.json names: loading as the
 * page is served, then started or failed, each final. The application sets started when its first
 * frame is up, and writes its own failures in words; this loader sets failed when the page names
 * no bundle, when the browser gives no WebGL2, when the application cannot be imported, and when
 * neither has happened by the deadline. Whichever ends the start says so, in the current element
 * and the live region; the application, finding failed, does not start and says nothing more. The
 * shell's own script hides the editor in the failed state; this page shows its desktop panel.
 *
 * The deadline counts only while the page is visible (visible-deadline.ts): a background tab draws
 * no frame, so the application cannot draw its first one there.
 *
 * Every id is read from shell.json, carried on the page's wrapper, and the bundle's base from the
 * page's midi-evil-bundle meta: the site names none of the application's ids. A page without its
 * shell has no editor to say anything in: it says so in a paragraph of its own, beside the desktop
 * panel, and on the console.
 */
import { visibleDeadline, type VisibleDeadline } from './visible-deadline.ts';

/** What shell.json says the site needs outside the shell. */
interface ShellDescription {
  canvas: string;
  current: string;
  live: string;
  startAttribute: string;
}

/** Longer than a slow connection takes to download and start the bundle, which is several MiB. */
const START_DEADLINE_MILLISECONDS = 60_000;

export const NO_WEBGL2 = 'MIDI Evil needs WebGL2, which this browser did not give.';
export const NOT_STARTED = 'MIDI Evil did not start.';

function browserGivesWebGL2(): boolean {
  const context = document.createElement('canvas').getContext('webgl2');
  context?.getExtension('WEBGL_lose_context')?.loseContext();
  return context !== null;
}

function describedShell(wrapper: HTMLElement): ShellDescription | null {
  try {
    return JSON.parse(wrapper.dataset.shell ?? '') as ShellDescription;
  } catch {
    return null;
  }
}

export async function startMidiEvil(): Promise<void> {
  const wrapper = document.querySelector<HTMLElement>('.midi-evil-play');
  if (!wrapper) {
    console.error('MIDI Evil did not start: the page holds no MIDI Evil wrapper');
    return;
  }
  const desktop = wrapper.querySelector<HTMLElement>('.midi-evil-desktop');
  const described = describedShell(wrapper);
  const canvas = described && document.getElementById(described.canvas);
  if (!described || !canvas) {
    console.error('MIDI Evil did not start: the page holds no MIDI Evil shell');
    const said = document.createElement('p');
    said.setAttribute('role', 'status');
    said.textContent = NOT_STARTED;
    wrapper.prepend(said);
    if (desktop) desktop.hidden = false;
    return;
  }
  const state = () => canvas.getAttribute(described.startAttribute);

  const fail = (sentence: string) => {
    if (state() !== 'loading') return;
    canvas.setAttribute(described.startAttribute, 'failed');
    for (const id of [described.current, described.live]) {
      const element = document.getElementById(id);
      if (element) element.textContent = sentence;
    }
  };

  let deadline: VisibleDeadline | undefined;
  const ended = new MutationObserver(() => {
    if (state() === 'loading') return;
    deadline?.cancel();
    ended.disconnect();
    if (state() === 'failed' && desktop) desktop.hidden = false;
  });
  ended.observe(canvas, { attributes: true, attributeFilter: [described.startAttribute] });

  const base = document.querySelector<HTMLMetaElement>('meta[name="midi-evil-bundle"]')?.content;
  if (!base) {
    console.error('MIDI Evil did not start: the page names no bundle in its midi-evil-bundle meta');
    fail(NOT_STARTED);
    return;
  }
  if (!browserGivesWebGL2()) {
    fail(NO_WEBGL2);
    return;
  }
  deadline = visibleDeadline(document, START_DEADLINE_MILLISECONDS, () => fail(NOT_STARTED));
  try {
    // Out of the bundler's sight, as the playground's loader does it: a dynamic import the bundler
    // sees is wrapped in its preload helper, which a page script without its own chunks lacks.
    const importModule = new Function('address', 'return import(address)') as (
      address: string
    ) => Promise<{ default: () => Promise<unknown> }>;
    const application = await importModule(`${base}evil_web.js`);
    await application.default();
  } catch (error) {
    console.error(`MIDI Evil did not start: ${error}`);
    fail(NOT_STARTED);
  }
}
