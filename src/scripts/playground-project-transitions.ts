import type { PlaygroundModule, ProjectEntry } from './playground-boot.ts';
import { browserLocks, runFencedImport, withProject } from './playground-project-lock.ts';
import {
  BARRIER_DEADLINE_MS,
  NOTE_IN_FLIGHT,
  NOTE_PREVIEW_OPEN,
  type BarrierAnswer,
} from './playground-window.ts';

type ProjectBridge = Pick<PlaygroundModule,
  | 'playground_list_projects'
  | 'playground_refresh_project_list'
  | 'playground_open_project'
  | 'playground_reset_project'
  | 'playground_recover_source'
  | 'playground_export_zip'
  | 'playground_import_zip'
  | 'playground_archive_slug'
>;

export function downloadBytes(data: Uint8Array | Blob, filename: string) {
  const isZip = filename.endsWith('.zip');
  const mimeType = isZip ? 'application/zip' : 'application/octet-stream';
  const blob =
    data instanceof Blob ? data : new Blob([data as unknown as BlobPart], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Firefox can drop a download whose blob URL is revoked before the navigation commits.
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}

// Mirrors MAX_ARCHIVE_BYTES in the engine's crates/playground/src/archive.rs (refused when
// larger); checking here spares the tab from buffering a multi-gigabyte pick before the
// refusal. The engine also caps the decompressed bytes as it reads them.
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const ARCHIVE_SLUG_DEADLINE_MS = 10_000;

function renderImportRejectionDownload(file: File, importRejectionActions: HTMLElement | null) {
  if (!importRejectionActions) return;
  importRejectionActions.innerHTML = '';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn-banner-action';
  button.textContent = `Download ${file.name}`;
  button.addEventListener('click', () => {
    downloadBytes(file, file.name);
  });
  importRejectionActions.appendChild(button);
}

export function createProjectTransitions(
  wasm: ProjectBridge,
  {
    banner,
    isDirty,
    holdsLock,
    barrier,
    previewOpen,
  }: {
    banner: HTMLElement | null;
    isDirty: () => boolean;
    holdsLock: () => boolean;
    barrier: () => Promise<BarrierAnswer>;
    previewOpen: () => boolean;
  },
) {
  const importRejectionActions = document.getElementById('import-rejection-actions');
  const projectSelect = document.getElementById('project-select') as HTMLSelectElement | null;
  const resetButton = document.getElementById('reset-button') as HTMLButtonElement | null;
  const resetNote = document.getElementById('reset-note');
  const exportButton = document.getElementById('export-button') as HTMLButtonElement | null;
  const importInput = document.getElementById('import-input') as HTMLInputElement | null;
  const recoverButton = document.getElementById('recover-button') as HTMLButtonElement | null;
  const migrationNote = document.getElementById('migration-note');

  let currentSlug = new URLSearchParams(window.location.search).get('project') || '';
  // The entry the picker last rendered for the open project; a switch, reset or recovery
  // navigates away, so the refresh is the one place it changes.
  let currentEntry: ProjectEntry | undefined;
  let firstBundledSlug = '';
  // Whether the real picker rows have arrived. Picker-derived controls stay disabled until
  // they have, and a failed transition must not enable what the scan never proved.
  let pickerReady = false;
  // Whether the editor has answered its first command. Recovery asks it one, so before then the
  // button could only fail.
  let editorAnswers = false;
  // A confirmed transition should not prompt again in beforeunload.
  let leavingByChoice = false;
  // A successful transition navigates away, so only a failure gives its count back.
  let inFlight = 0;
  // Active project-bar transitions (tracked separately from `inFlight` because `fileImport`
  // increments `inFlight` without owning the project-bar controls).
  let activeTransitions = 0;

  // One store mutation at a time: a switch, reset, import, export or recovery during the
  // drain-and-replace window would race it.
  const transitionControls = [importInput, projectSelect, resetButton, exportButton, recoverButton];
  const pickerDerivedControls = [projectSelect, resetButton, recoverButton];
  const setTransitionControlsDisabled = (disabled: boolean) => {
    for (const control of transitionControls) {
      if (control) control.disabled = disabled;
    }
  };
  // Restoration is picker-aware: before a real read, the picker, reset and recovery are
  // still unproven, so a failed operation leaves them disabled.
  const restoreTransitionControls = () => {
    setTransitionControlsDisabled(false);
    if (!pickerReady) {
      for (const control of pickerDerivedControls) {
        if (control) control.disabled = true;
      }
      return;
    }
    // A control the scan left hidden is not an available action: keep it disabled.
    if (resetButton) resetButton.disabled = resetButton.hidden;
    if (recoverButton) recoverButton.disabled = recoverButton.hidden || !editorAnswers;
  };
  const beginTransitionControls = () => {
    activeTransitions += 1;
    setTransitionControlsDisabled(true);
  };
  const endTransitionControls = () => {
    activeTransitions = Math.max(0, activeTransitions - 1);
    if (activeTransitions === 0) {
      restoreTransitionControls();
    }
  };

  function renderOptionLabel(entry: ProjectEntry): string {
    // Only the stored-less target row is the migrate-on-open action. The fresh project
    // carries the same relationship status and must keep its own simple name.
    const targetLabel =
      entry.migration?.needs_migration && entry.manifest.slug === entry.migration.target;
    return targetLabel ? `${entry.manifest.title} — migrate your saved Pong` : entry.manifest.title;
  }

  function renderMigrationNote() {
    if (!migrationNote) return;
    const reason = currentEntry?.migration?.unavailable_reason;
    migrationNote.textContent = reason ? `Automatic recovery unavailable: ${reason}` : '';
  }

  const setPlaceholderText = (text: string) => {
    const placeholder = projectSelect?.querySelector(':scope > option[value=""]') as HTMLOptionElement | null;
    if (placeholder) placeholder.textContent = text;
  };

  async function refreshProjectList(): Promise<boolean> {
    let entries: ProjectEntry[];
    try {
      entries = await wasm.playground_refresh_project_list();
    } catch (error) {
      // The editor behind the picker is the visitor's work; a failed list read keeps it
      // usable and leaves the picker disabled rather than presenting placeholder rows.
      setPlaceholderText('Projects unavailable');
      if (banner) banner.textContent = String(error);
      return false;
    }
    if (!Array.isArray(entries) || entries.length === 0) {
      setPlaceholderText('Projects unavailable');
      if (banner) banner.textContent = 'The project list did not load. Reload the page to try again.';
      return false;
    }

    if (!currentSlug || !entries.some((entry) => entry.manifest.slug === currentSlug)) {
      currentSlug = entries[0].manifest.slug;
    }

    // Only the DATA optgroup is rebuilt: the Rust-games group beside it is
    // static markup from the page, and clearing the whole select would drop it.
    const dataGroup = document.getElementById('project-select-data');
    if (projectSelect && dataGroup) {
      dataGroup.innerHTML = '';
      for (const entry of entries) {
        const option = document.createElement('option');
        option.value = entry.manifest.slug;
        option.textContent = renderOptionLabel(entry);
        if (entry.manifest.slug === currentSlug) {
          option.selected = true;
        }
        dataGroup.appendChild(option);
      }
      projectSelect.querySelector(':scope > option[value=""]')?.remove();
      projectSelect.value = currentSlug;
    }

    currentEntry = entries.find((entry) => entry.manifest.slug === currentSlug);
    firstBundledSlug = entries.find((entry) => entry.is_bundled)?.manifest.slug ?? '';
    const migration = currentEntry?.migration;

    if (resetButton && resetNote) {
      // A stored-only project — Pong Classic, a recovery copy, an import — is deleted the
      // same way; an ordinary removal erases it, a Classic's writes the suppression marker.
      if (currentEntry?.has_stored_files) {
        resetButton.hidden = false;
        resetButton.textContent = currentEntry.is_bundled ? 'Reset to bundled' : 'Delete project';
        if (currentEntry.is_bundled && currentEntry.differs_from_bundle) {
          resetNote.hidden = false;
          resetNote.textContent =
            currentEntry.manifest.origin === 'imported'
              ? 'you imported over the bundled project'
              : 'the bundled project changed since you saved';
        } else {
          resetNote.hidden = true;
          resetNote.textContent = '';
        }
      } else {
        resetButton.hidden = true;
        resetNote.hidden = true;
        resetNote.textContent = '';
      }
    }

    if (recoverButton) {
      recoverButton.hidden = !migration?.recovery_available;
    }
    renderMigrationNote();

    // Export and import are independent of the picker and were enabled before this read.
    // If a transition is already active, leave controls disabled until it settles.
    pickerReady = true;
    if (activeTransitions === 0) {
      restoreTransitionControls();
    }
    return true;
  }

  // Export and import act on the active project, whose slug the URL already names; they do
  // not need the picker's store scan, and enabling them here is what keeps a rescue path
  // open while that scan runs or fails.
  function enableActiveProjectActions() {
    if (activeTransitions > 0) return;
    if (exportButton) exportButton.disabled = false;
    if (importInput) importInput.disabled = false;
  }

  function enableRecovery() {
    editorAnswers = true;
    if (activeTransitions === 0) restoreTransitionControls();
  }

  // Recovery copies the source while the active project stays live. Freezing the stable stage
  // and dock containers (rather than a canvas element Winit replaces at boot) plus Save and
  // asset import stops edits or writes from landing after confirmation without altering dock
  // child disabled states.
  const frozenContainers: Array<{ element: HTMLElement; wasInert: boolean }> = [];
  const frozenControls: Array<{ element: HTMLButtonElement | HTMLInputElement; wasDisabled: boolean }> = [];
  function freezeEditorInput() {
    const containers = [
      document.querySelector('.playground-embed .stage') as HTMLElement | null,
      document.getElementById('dock') as HTMLElement | null,
    ];
    const active = document.activeElement;
    for (const element of containers) {
      if (!element) continue;
      frozenContainers.push({ element, wasInert: element.inert });
      element.inert = true;
      if (active instanceof HTMLElement && element.contains(active)) {
        active.blur();
      }
    }
    const controls = [
      document.getElementById('save-button') as HTMLButtonElement | null,
      document.getElementById('play-button') as HTMLButtonElement | null,
      document.getElementById('import-file-input') as HTMLInputElement | null,
    ];
    for (const element of controls) {
      if (!element) continue;
      frozenControls.push({ element, wasDisabled: element.disabled });
      element.disabled = true;
    }
  }
  function thawEditorInput() {
    for (const { element, wasInert } of frozenContainers) {
      element.inert = wasInert;
    }
    frozenContainers.length = 0;
    for (const { element, wasDisabled } of frozenControls) {
      element.disabled = wasDisabled;
    }
    frozenControls.length = 0;
  }

  if (projectSelect) {
    projectSelect.addEventListener('change', async () => {
      const targetSlug = projectSelect.value;
      if (targetSlug === currentSlug) return;

      if (inFlight > 0) {
        projectSelect.value = currentSlug;
        if (banner) banner.textContent = NOTE_IN_FLIGHT;
        return;
      }

      if (isDirty()) {
        const confirmed = window.confirm(
          'You have unsaved changes. Discard them and switch projects?'
        );
        if (!confirmed) {
          // The browser has already moved the value; without this reset the
          // cancelled option can never fire `change` again.
          projectSelect.value = currentSlug;
          return;
        }
      }

      // A value that is a path is one of the Rust games' editor pages, not a
      // project this bundle can open.
      if (targetSlug.startsWith('/')) {
        leavingByChoice = true;
        window.location.href = targetSlug;
        return;
      }

      try {
        beginTransitionControls();
        inFlight += 1;
        await wasm.playground_open_project(targetSlug);
        leavingByChoice = true;
        window.location.search = '?project=' + encodeURIComponent(targetSlug);
      } catch (error) {
        inFlight -= 1;
        leavingByChoice = false;
        endTransitionControls();
        projectSelect.value = currentSlug;
        if (banner) banner.textContent = String(error);
      }
    });
  }

  if (resetButton) {
    resetButton.addEventListener('click', async () => {
      if (inFlight > 0) {
        if (banner) banner.textContent = NOTE_IN_FLIGHT;
        return;
      }
      // A stored-only project has no bundled content to return to: deleting it removes what
      // this browser holds (a Classic's keeps the old data it was migrated from).
      const bundledReset = currentEntry?.is_bundled ?? true;
      const dirtyPrefix = isDirty() ? 'You have unsaved changes. ' : '';
      let message: string;
      if (bundledReset) {
        message = `${dirtyPrefix}Reset this project to bundled content? All stored edits in this browser will be discarded.`;
      } else if (currentEntry?.migration?.target === currentSlug) {
        message = `${dirtyPrefix}Delete this stored project from this browser? All edits in it will be lost; your original saved Pong data stays untouched and will not auto-migrate again.`;
      } else {
        message = `${dirtyPrefix}Permanently delete this project from this browser? It has no bundled copy to return to and all of its stored files will be lost.`;
      }
      const confirmed = window.confirm(message);
      if (!confirmed) return;

      try {
        beginTransitionControls();
        inFlight += 1;
        await wasm.playground_reset_project(currentSlug);
        leavingByChoice = true;
        if (bundledReset) {
          window.location.search = '?project=' + encodeURIComponent(currentSlug);
        } else {
          const fallbackSlug = currentEntry?.migration?.fresh || firstBundledSlug;
          window.location.search = fallbackSlug ? '?project=' + encodeURIComponent(fallbackSlug) : '';
        }
      } catch (error) {
        inFlight -= 1;
        leavingByChoice = false;
        endTransitionControls();
        if (banner) banner.textContent = String(error);
      }
    });
  }

  if (exportButton) {
    // The export is answered on a later frame, so the controls stay disabled from the
    // click until it settles: a second click would file a second archive of the same
    // world, and a switch would drain the project under it.
    exportButton.addEventListener('click', async () => {
      beginTransitionControls();
      inFlight += 1;
      try {
        const bytes = await wasm.playground_export_zip();
        downloadBytes(bytes, `${currentSlug}.zip`);
      } catch (error) {
        if (banner) banner.textContent = String(error);
      } finally {
        inFlight -= 1;
        endTransitionControls();
      }
    });
  }

  if (importInput) {
    importInput.addEventListener('change', async () => {
      const file = importInput.files?.[0];
      if (!file) return;

      if (inFlight > 0) {
        if (banner) banner.textContent = NOTE_IN_FLIGHT;
        importInput.value = '';
        return;
      }

      if (file.size > MAX_ARCHIVE_BYTES) {
        if (banner) banner.textContent = `${file.name} is over the 64 MiB import limit`;
        importInput.value = '';
        return;
      }

      // One store mutation at a time: a switch, reset or second import during the
      // drain-and-replace window would race it.
      try {
        if (isDirty()) {
          const confirmed = window.confirm(
            'You have unsaved changes. Discard them and import project?'
          );
          if (!confirmed) {
            return;
          }
        }

        if (importRejectionActions) {
          importRejectionActions.innerHTML = '';
        }

        beginTransitionControls();
        inFlight += 1;
        const bytes = new Uint8Array(await file.arrayBuffer());
        // The engine reads the store to name the destination, so the page awaits that
        // read-only answer before any lock is asked for or any write happens.
        let slugTimerId = 0;
        const targetSlug = await Promise.race([
          wasm.playground_archive_slug(bytes),
          new Promise<never>((_, reject) => {
            slugTimerId = window.setTimeout(
              () => reject(new Error('Timed out reading stored projects for import. Try again or reload the page.')),
              ARCHIVE_SLUG_DEADLINE_MS
            );
          }),
        ]).finally(() => {
          window.clearTimeout(slugTimerId);
        });
        const slug = await runFencedImport({
          locks: holdsLock() ? browserLocks() : null,
          targetSlug,
          openSlug: currentSlug,
          importArchive: () => wasm.playground_import_zip(bytes),
        });
        leavingByChoice = true;
        window.location.search = '?project=' + encodeURIComponent(slug);
      } catch (error) {
        inFlight -= 1;
        endTransitionControls();
        if (banner) banner.textContent = String(error);
        renderImportRejectionDownload(file, importRejectionActions);
      } finally {
        importInput.value = '';
      }
    });
  }

  if (recoverButton) {
    recoverButton.addEventListener('click', async () => {
      const target = currentEntry?.migration?.target;
      if (!target) return;

      if (inFlight > 0) {
        if (banner) banner.textContent = NOTE_IN_FLIGHT;
        return;
      }

      if (previewOpen()) {
        if (banner) banner.textContent = NOTE_PREVIEW_OPEN;
        return;
      }

      const restoreAfterAbort = () => {
        inFlight -= 1;
        thawEditorInput();
        endTransitionControls();
        renderMigrationNote();
        if (recoverButton && !recoverButton.hidden && !recoverButton.disabled) {
          recoverButton.focus();
        }
      };

      // Freeze input first, then settle queued command-API edits before checking dirty state.
      beginTransitionControls();
      freezeEditorInput();
      inFlight += 1;
      const answer = await Promise.race([
        barrier(),
        new Promise<'silent'>((resolve) =>
          window.setTimeout(() => resolve('silent'), BARRIER_DEADLINE_MS)
        ),
      ]);
      if (answer !== 'answered') {
        restoreAfterAbort();
        if (banner) {
          banner.textContent =
            answer === 'refused'
              ? 'The editor is busy — try recovering again.'
              : 'The editor did not answer — try recovering again.';
        }
        return;
      }

      if (isDirty()) {
        const confirmed = window.confirm(
          'You have unsaved changes. Discard them and recover the latest old Pong data as a copy?'
        );
        if (!confirmed) {
          restoreAfterAbort();
          return;
        }
      }

      // The button is disabled while the copy is made, so the live region is how the
      // visitor hears that the read-only copy is under way.
      if (migrationNote) {
        migrationNote.textContent = 'Recovering the latest old Pong data as a copy…';
      }
      try {
        // playground_recover_source drains the active persistence epoch before copying
        // (restoring it only on error), so on success the page always navigates to the copy.
        const slug = await wasm.playground_recover_source(target);
        leavingByChoice = true;
        window.location.href = withProject(window.location.href, slug);
      } catch (error) {
        restoreAfterAbort();
        if (banner) banner.textContent = String(error);
      }
    });
  }

  window.addEventListener('beforeunload', (event) => {
    if (leavingByChoice) return;
    if (isDirty()) {
      event.preventDefault();
      event.returnValue = 'Changes you made may not be saved.';
      return 'Changes you made may not be saved.';
    }
  });
  return {
    refreshProjectList,
    enableActiveProjectActions,
    enableRecovery,
    slug: () => currentSlug,
    // Until the real rows arrive the Project select still holds no project option, and
    // the URL is the only truthful identity. Afterward the entry's own title is.
    title: () => currentEntry?.manifest.title ?? (currentSlug || 'Preview'),
    inFlight: () => inFlight,
    begin: () => { inFlight += 1; },
    end: () => { inFlight -= 1; },
    leaving: () => { leavingByChoice = true; },
  };
}
