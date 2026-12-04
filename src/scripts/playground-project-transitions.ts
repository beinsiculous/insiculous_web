import type { PlaygroundModule } from './playground-boot.ts';
import { browserLocks, runFencedImport } from './playground-project-lock.ts';

type ProjectBridge = Pick<PlaygroundModule,
  | 'playground_list_projects'
  | 'playground_open_project'
  | 'playground_reset_project'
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
  { banner, isDirty, holdsLock }: { banner: HTMLElement | null; isDirty: () => boolean; holdsLock: () => boolean },
) {
  const importRejectionActions = document.getElementById('import-rejection-actions');
  const projectSelect = document.getElementById('project-select') as HTMLSelectElement | null;
  const resetButton = document.getElementById('reset-button') as HTMLButtonElement | null;
  const resetNote = document.getElementById('reset-note');
  const exportButton = document.getElementById('export-button') as HTMLButtonElement | null;
  const importInput = document.getElementById('import-input') as HTMLInputElement | null;

  let currentSlug = new URLSearchParams(window.location.search).get('project') || '';
  // A confirmed transition should not prompt again in beforeunload.
  let leavingByChoice = false;
  // A successful transition navigates away, so only a failure gives its count back.
  let inFlight = 0;

  function refreshProjectList(): boolean {
    const entries = wasm.playground_list_projects();
    if (!entries || entries.length === 0) return false;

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
        option.textContent = entry.manifest.title;
        if (entry.manifest.slug === currentSlug) {
          option.selected = true;
        }
        dataGroup.appendChild(option);
      }
      projectSelect.value = currentSlug;
      projectSelect.disabled = false;
    }

    const currentEntry = entries.find((entry) => entry.manifest.slug === currentSlug);
    if (resetButton && resetNote) {
      if (currentEntry && currentEntry.is_bundled && currentEntry.has_stored_files) {
        resetButton.hidden = false;
        resetButton.disabled = false;
        if (currentEntry.differs_from_bundle) {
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
        resetButton.disabled = true;
        resetNote.hidden = true;
        resetNote.textContent = '';
      }
    }

    if (exportButton) exportButton.disabled = false;
    if (importInput) importInput.disabled = false;
    return true;
  }

  if (projectSelect) {
    projectSelect.addEventListener('change', async () => {
      const targetSlug = projectSelect.value;
      if (targetSlug === currentSlug) return;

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
        projectSelect.disabled = true;
        inFlight += 1;
        await wasm.playground_open_project(targetSlug);
        leavingByChoice = true;
        window.location.search = '?project=' + encodeURIComponent(targetSlug);
      } catch (error) {
        inFlight -= 1;
        leavingByChoice = false;
        projectSelect.disabled = false;
        projectSelect.value = currentSlug;
        if (banner) banner.textContent = String(error);
      }
    });
  }

  if (resetButton) {
    resetButton.addEventListener('click', async () => {
      const message = isDirty()
        ? 'You have unsaved changes. Reset this project to bundled content? All stored edits in this browser will be discarded.'
        : 'Reset this project to bundled content? All stored edits in this browser will be discarded.';
      const confirmed = window.confirm(message);
      if (!confirmed) return;

      try {
        resetButton.disabled = true;
        inFlight += 1;
        await wasm.playground_reset_project(currentSlug);
        leavingByChoice = true;
        window.location.search = '?project=' + encodeURIComponent(currentSlug);
      } catch (error) {
        inFlight -= 1;
        leavingByChoice = false;
        resetButton.disabled = false;
        if (banner) banner.textContent = String(error);
      }
    });
  }

  if (exportButton) {
    // The export is answered on a later frame, so the button stays disabled from the
    // click until it settles: a second click would file a second archive of the same
    // world and download both.
    exportButton.addEventListener('click', async () => {
      exportButton.disabled = true;
      try {
        const bytes = await wasm.playground_export_zip();
        downloadBytes(bytes, `${currentSlug}.zip`);
      } catch (error) {
        if (banner) banner.textContent = String(error);
      } finally {
        exportButton.disabled = false;
      }
    });
  }

  if (importInput) {
    importInput.addEventListener('change', async () => {
      const file = importInput.files?.[0];
      if (!file) return;

      if (file.size > MAX_ARCHIVE_BYTES) {
        if (banner) banner.textContent = `${file.name} is over the 64 MiB import limit`;
        importInput.value = '';
        return;
      }

      // One store mutation at a time: a switch, reset or second import during the
      // drain-and-replace window would race it.
      const transitionControls = [importInput, projectSelect, resetButton, exportButton];
      const setTransitionControlsDisabled = (disabled: boolean) => {
        for (const control of transitionControls) {
          if (control) control.disabled = disabled;
        }
      };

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

        setTransitionControlsDisabled(true);
        inFlight += 1;
        const bytes = new Uint8Array(await file.arrayBuffer());
        const slug = await runFencedImport({
          locks: holdsLock() ? browserLocks() : null,
          targetSlug: wasm.playground_archive_slug(bytes),
          openSlug: currentSlug,
          importArchive: () => wasm.playground_import_zip(bytes),
        });
        leavingByChoice = true;
        window.location.search = '?project=' + encodeURIComponent(slug);
      } catch (error) {
        inFlight -= 1;
        setTransitionControlsDisabled(false);
        if (banner) banner.textContent = String(error);
        renderImportRejectionDownload(file, importRejectionActions);
      } finally {
        importInput.value = '';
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
    slug: () => currentSlug,
    title: () => projectSelect?.selectedOptions[0]?.textContent?.trim() || currentSlug || 'Preview',
    inFlight: () => inFlight,
    begin: () => { inFlight += 1; },
    end: () => { inFlight -= 1; },
    leaving: () => { leavingByChoice = true; },
  };
}
