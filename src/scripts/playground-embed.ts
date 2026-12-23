import { startPlayground, type PlaygroundModule } from './playground-boot.ts';
import { createCommandResponses } from './playground-command-responses.ts';
import { createProjectTransitions, downloadBytes } from './playground-project-transitions.ts';
import { createScriptsPanel } from './playground-scripts-panel.ts';
import { createFileImport } from './playground-import-file.ts';
import { createSaveStatus } from './playground-save-status.ts';
import { createEditorStatus } from './playground-editor-status.ts';
import { createPreviewLaunch } from './playground-preview-launch.ts';
import { withoutMove, type BootLock } from './playground-project-lock.ts';
import { commandBarrier, createWindowButton } from './playground-window.ts';

const src = document.querySelector('.playground-embed')?.getAttribute('data-wasm-src');
const status = document.getElementById('game-loading');
const editorStatusRegion = document.getElementById('editor-status');
const copyEditorStatusButton = document.getElementById('copy-editor-status') as HTMLButtonElement | null;
const copyEditorStatusFeedback = document.getElementById('copy-editor-status-feedback');
const banner = document.getElementById('playground-banner');
const conflictedActions = document.getElementById('conflicted-actions');
const playButton = document.getElementById('play-button') as HTMLButtonElement | null;
const previewBlocked = document.getElementById('preview-blocked');
const previewRetry = document.getElementById('preview-retry') as HTMLButtonElement | null;

function basename(path: string): string {
  const slashIndex = path.lastIndexOf('/');
  return slashIndex === -1 ? path : path.slice(slashIndex + 1);
}

/**
 * Every control listener, wired once per page. A `wasm.default()` that rejected leaves
 * the page holding this same (module-cached) glue, so a retry must not wire a second
 * set: one chosen ZIP would import twice, and two response pollers would race the
 * save queue.
 */
function wireControls(wasm: PlaygroundModule, bootLock: BootLock) {
  let fileChangeHook: ((paths: string[]) => void) | undefined;
  const scriptsPanel = createScriptsPanel(wasm, (hook) => { fileChangeHook = hook; });
  const saveStatus = createSaveStatus(
    wasm,
    document.getElementById('save-status'),
    document.getElementById('save-status-announcement'),
    () => scriptsPanel.isDirty()
  );
  const editorStatus = createEditorStatus(wasm, {
    region: editorStatusRegion,
    copyButton: copyEditorStatusButton,
    feedbackRegion: copyEditorStatusFeedback,
  });
  const isDirty = (): boolean => wasm.playground_is_dirty() || scriptsPanel.isDirty();


  const commands = createCommandResponses(wasm, banner);
  const barrier = () => commandBarrier(wasm.playground_dispatch, commands.addSink);
  let isPreviewOpen = () => false;
  const transitions = createProjectTransitions(wasm, {
    banner,
    isDirty,
    holdsLock: bootLock.holdsLock,
    barrier,
    previewOpen: () => isPreviewOpen(),
  });
  const fileImport = createFileImport(wasm, transitions);
  let pollIntervalId = 0;
  let lastConflictedPaths: string[] = [];

  const previewLaunch = createPreviewLaunch({
    wasm,
    playButton,
    blockedAlert: previewBlocked,
    retryButton: previewRetry,
    banner,
    canvas: () => document.getElementById('game-canvas'),
    title: transitions.title,
  });
  isPreviewOpen = () => previewLaunch.isOpen();
  const windowButton = createWindowButton({
    slug: transitions.slug,
    isDirty,
    inFlight: transitions.inFlight,
    previewOpen: () => previewLaunch.isOpen(),
    barrier,
    drain: (slug) => wasm.playground_open_project(slug),
    banner,
    leaving: transitions.leaving,
  });

  // A bundle from before the drain existed lacks the export, and a throw here would stop
  // the rest of the tick (the save status, the conflict buttons): the feed degrades alone.
  const pollFileChanges = () => {
    if (typeof wasm.playground_poll_file_changes !== 'function') return;
    try {
      const paths = wasm.playground_poll_file_changes();
      if (paths.length > 0) fileChangeHook?.(paths);
    } catch {
      // The next tick retries; nothing else on the tick depends on this feed.
    }
  };

  const pollEditor = () => {
    commands.poll();
    pollFileChanges();
    editorStatus.poll();
    saveStatus.poll();

    const conflicted = wasm.playground_conflicted_paths();
    const pathsChanged =
      conflicted.length !== lastConflictedPaths.length ||
      conflicted.some((path, index) => path !== lastConflictedPaths[index]);
    if (pathsChanged) {
      lastConflictedPaths = [...conflicted];
      if (conflictedActions) {
        conflictedActions.innerHTML = '';
        for (const path of conflicted) {
          const filename = basename(path);
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'btn-banner-action';
          // Two conflicted files can share a basename; the label carries the whole path.
          button.textContent = `Download ${path}`;
          button.addEventListener('click', () => {
            try {
              const bytes = wasm.playground_read_file_bytes(path);
              downloadBytes(bytes, filename);
            } catch (error) {
              if (banner) banner.textContent = String(error);
            }
          });
          conflictedActions.appendChild(button);
        }
      }
    }
  };

  // Register playground-ready listener on window BEFORE awaiting init()
  window.addEventListener('playground-ready', async () => {
    // Not earlier: the engine reads `move` once, at its boot, and a reload is an ordinary one.
    history.replaceState(history.state, '', withoutMove(window.location.href));
    // Every glue export dereferences the module, which init() assigns: a registration
    // made in wireControls, before `await wasm.default()`, threw and took the boot with
    // it. The engine dispatches this event from inside its start, so the module is live
    // here and the editor has not yet run a frame that could mutate a file. An older
    // bundle without the export simply gets no guard.
    if (typeof wasm.playground_set_file_mutation_guard === 'function') {
      wasm.playground_set_file_mutation_guard(scriptsPanel.fileMutationGuard);
    }
    // Only the picker, reset and recovery need the store's real rows. Everything that
    // acts on the active project — whose slug the URL already names — starts now, so a
    // slow or failed scan can never take Save, Export, Play, the window or the scripts
    // away from the visitor.
    previewLaunch.enable();
    fileImport.enable();
    commands.enable();
    scriptsPanel.enable();
    transitions.enableActiveProjectActions();
    // Every glue export dereferences the module; before init resolves a poll throws.
    if (!pollIntervalId) pollIntervalId = window.setInterval(pollEditor, 100);

    // This event comes before the renderer exists, and the engine reads no command until it
    // does, which on a busy machine is many seconds later. A move or a recovery started before
    // then could only run out its deadline, so both wait for the editor's first answer.
    let answering = false;
    const windowState = { holdsLock: bootLock.holdsLock(), storagePersists: wasm.playground_storage_persists() };
    windowButton.explain(windowState);
    const firstAnswer = (async () => {
      // Refused is not answered: the bridge took nothing, so it is asked again.
      while ((await barrier()) !== 'answered') await new Promise((resolve) => setTimeout(resolve, 100));
      answering = true;
      windowButton.enable(windowState);
      transitions.enableRecovery();
    })();

    // The picker and its notice come from the store. The status says the scan is under
    // way — the engine's renderer-init clear can land after this listener, so it is held
    // until the read settles — and then that the editor is still starting, until it answers.
    const readingProjects = 'Reading projects…';
    const startingEditor = 'Starting the editor…';
    const keepReading = () => {
      // The engine's renderer-init clear writes "", which would wipe the message once;
      // restore it only then, so the live region is not re-announced every tick.
      if (status && status.textContent === '') status.textContent = readingProjects;
    };
    if (status) status.textContent = readingProjects;
    const readingIntervalId = window.setInterval(keepReading, 100);
    try {
      await transitions.refreshProjectList();
    } finally {
      window.clearInterval(readingIntervalId);
      // A renderer that failed has written its own reason here, which stays.
      if (status && status.textContent === readingProjects) status.textContent = answering ? '' : startingEditor;
    }
    await firstAnswer;
    if (status && status.textContent === startingEditor) status.textContent = '';
  });
}

await startPlayground(src, wireControls);
