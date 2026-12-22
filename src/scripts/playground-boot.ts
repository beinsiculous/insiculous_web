import { probeWebGpu, describeWebGpuFailure } from './webgpu-gate.ts';
import { createBootLock, type BootLock } from './playground-project-lock.ts';

/** The picker's view of one bundled compatibility relationship, as the engine returns it. */
export type MigrationStatus = {
  target: string;
  fresh: string;
  needs_migration: boolean;
  recovery_available: boolean;
  suppressed: boolean;
  unavailable_reason: string | null;
};

/** One project row: the manifest, its stored state and the migration relationship it carries. */
export type ProjectEntry = {
  manifest: {
    slug: string;
    title: string;
    bundle_version: string;
    content_hash: string;
    origin: string;
  };
  is_bundled: boolean;
  has_stored_files: boolean;
  differs_from_bundle: boolean;
  migration?: MigrationStatus;
};

/** The wasm-bindgen glue's exports the page reaches. */
export type PlaygroundModule = {
  default: () => Promise<unknown>;
  playground_list_projects: () => ProjectEntry[];
  playground_refresh_project_list: () => Promise<ProjectEntry[]>;
  playground_open_project: (slug: string) => Promise<unknown>;
  playground_reset_project: (slug: string) => Promise<unknown>;
  playground_recover_source: (target: string) => Promise<string>;
  playground_dispatch: (line: string) => boolean;
  playground_poll_responses: () => string[];
  playground_poll_file_changes: () => string[];
  playground_set_file_mutation_guard: (guard: (mutationJson: string) => string) => void;
  playground_is_dirty: () => boolean;
  playground_export_zip: () => Promise<Uint8Array>;
  playground_snapshot: (generation: bigint) => Promise<{ sceneEntry: string; bytes: Uint8Array }>;
  playground_set_preview_open: (open: boolean) => void;
  playground_import_zip: (bytes: Uint8Array) => Promise<string>;
  playground_archive_slug: (bytes: Uint8Array) => Promise<string>;
  playground_storage_persists: () => boolean;
  playground_read_file_bytes: (path: string) => Uint8Array;
  playground_conflicted_paths: () => string[];
  playground_save_state: () => string;
  playground_list_files: () => string[];
  playground_read_file: (path: string) => string;
  playground_write_file: (path: string, text: string) => void;
  playground_write_file_bytes: (name: string, bytes: Uint8Array, replace: boolean) => string;
  playground_aseprite_upload_limit?: () => number;
  playground_script_errors: () => string[];
  playground_status_text: () => string;
};

export async function startPlayground(
  src: string | null | undefined,
  wireControls: (wasm: PlaygroundModule, lock: BootLock) => void,
) {
  const status = document.getElementById('game-loading');
  const compatibilityPanel = document.getElementById('compatibility-panel');
  const compatibilityReason = document.getElementById('compatibility-reason');
  const compatibilityRetry = document.getElementById('compatibility-retry') as HTMLButtonElement | null;
  const stage = document.querySelector<HTMLElement>('.playground-embed .stage');
  const editorStatusControls = document.querySelector<HTMLElement>('.playground-embed .editor-status-controls');
  const firstRunHint = document.getElementById('playground-hint');

  // A boot whose `wasm.default()` RESOLVED started the engine's event loop, and a page
  // holding one cannot boot a second — so Try again is dead once that happens, and a
  // later failure says to reload instead. A `wasm.default()` that rejected (a chunked
  // download failing mid-stream is the common case) started no loop, so it can retry.
  let booting = false;
  let initResolved = false;
  let controlsWired = false;
  let bootAttempts = 0;

  // The panel takes the canvas's place: a black stage under it is the failure state the
  // panel exists to replace.
  function showCompatibility(message: string) {
    if (compatibilityReason) compatibilityReason.textContent = message;
    if (compatibilityPanel) compatibilityPanel.hidden = false;
    if (stage) stage.hidden = true;
    if (editorStatusControls) editorStatusControls.hidden = true;
    // An instruction to use the Hierarchy above a panel saying the editor
    // cannot run here would contradict it.
    if (firstRunHint) firstRunHint.hidden = true;
  }

  async function bootPlayground(source: string) {
    if (booting || initResolved) return;
    booting = true;
    const attempt = bootAttempts++;
    if (compatibilityPanel) compatibilityPanel.hidden = true;
    if (stage) stage.hidden = false;
    if (editorStatusControls) editorStatusControls.hidden = false;
    // A retry after a failed boot restores the hint the failure hid — unless
    // the visitor dismissed it, which the hint's own script records on it.
    if (firstRunHint) firstRunHint.hidden = firstRunHint.dataset.dismissed === 'true';
    try {
      const probe = await probeWebGpu();
      if (!probe.ok) {
        // The status is the live region, so the reason is announced there; the panel
        // repeats it beside what to do about it.
        const reason = describeWebGpuFailure(probe.reason);
        if (status) status.textContent = `The playground needs WebGPU. ${reason}`;
        showCompatibility(reason);
        return;
      }

      if (status) status.textContent = 'Loading playground…';
      if (!(await bootLock.ready())) return;
      const dynamicImport = new Function('u', 'return import(u)') as (
        u: string
      ) => Promise<PlaygroundModule>;

      const importUrl = new URL(source, window.location.href);
      if (attempt > 0) importUrl.searchParams.set('retry', String(attempt));
      const wasm = await dynamicImport(importUrl.href);

      if (!controlsWired) {
        // Marked before wiring: a wiring that threw halfway must not be retried into a
        // second set of listeners.
        controlsWired = true;
        wireControls(wasm, bootLock);
      }

      await wasm.default();
      initResolved = true;
      if (compatibilityRetry) compatibilityRetry.disabled = true;
    } catch (error) {
      if (status) status.textContent = 'Failed to start: ' + error;
      showCompatibility(
        initResolved
          ? 'The editor stopped after it started. Reload the page to try again.'
          : String(error)
      );
    } finally {
      booting = false;
    }
  }

  // The lock is named from the bundle's own project list, which sits beside its glue.
  const bootLock = createBootLock({
    listUrl: src ? new URL('assets/projects.json', new URL(src, window.location.href)).href : '',
    retry: () => {
      if (src) void bootPlayground(src);
    },
  });

  if (src) {
    compatibilityRetry?.addEventListener('click', () => {
      void bootPlayground(src);
    });
    // The stage is laid out before this runs, so winit finds a canvas with a real box.
    await bootPlayground(src);
  }
}
