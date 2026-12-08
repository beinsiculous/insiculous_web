/**
 * Import a song, sample, SoundFont or Aseprite sprite into the open project.
 *
 * The bridge checks the file whole before it writes anything — its name, its size against
 * the loader's limit, then the loader itself — and answers where the file went. A taken
 * name is written only after the visitor confirms, the prompt naming every song whose
 * sidecar uses the file and, for a song, the sidecar whose map is kept when a song's score is replaced. A song is then
 * opened in the Conductor panel through the command API — whose answer lands in the command output,
 * so a dirty song's refusal is read there, not here; a sample or a SoundFont is announced as
 * reachable from Assets after Rescan. One import runs at a time.
 */

export interface FileImportBridge {
  playground_write_file_bytes: (name: string, bytes: Uint8Array, replace: boolean) => string;
  playground_aseprite_upload_limit?: () => number;
  playground_dispatch: (line: string) => boolean;
}

export interface FileImport {
  enable: () => void;
}

/** The page's count of imports in flight, which a file import joins while it runs. */
export interface InFlightCount {
  begin: () => void;
  end: () => void;
}

/** What the bridge answers for an import, as `crate::upload::UploadOutcome` serializes it. */
interface UploadOutcome {
  written: boolean;
  kind: 'Song' | 'Sample' | 'SoundFont' | 'Sprite';
  destination: string;
  referenced_by: string[];
  sidecar_lost: boolean;
}

/** The question asked before a taken name is replaced. */
export function replacePrompt(outcome: UploadOutcome): string {
  const lines = [`${outcome.destination} already exists. Replace it?`];
  if (outcome.referenced_by.length > 0) {
    lines.push(`Songs that use it: ${outcome.referenced_by.join(', ')}.`);
  }
  if (outcome.sidecar_lost) {
    lines.push(
      `Its song map ${outcome.destination}.ron is kept: the score will update under the existing bindings and instruments.`
    );
  }
  return lines.join('\n\n');
}

export function createFileImport(bridge: FileImportBridge, inFlight?: InFlightCount): FileImport {
  const input = document.getElementById('import-file-input') as HTMLInputElement | null;
  const status = document.getElementById('import-file-status') as HTMLOutputElement | null;
  let spriteByteLimit: number | undefined;
  const say = (message: string) => {
    if (status) status.textContent = message;
  };

  if (input) {
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      input.disabled = true;
      inFlight?.begin();
      try {
        if (spriteByteLimit !== undefined && /\.(aseprite|ase)$/i.test(file.name) && file.size > spriteByteLimit) {
          say(`${file.name} is ${file.size} bytes, over the ${spriteByteLimit / 1024} KiB limit for Aseprite files`);
          return;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        let outcome = JSON.parse(bridge.playground_write_file_bytes(file.name, bytes, false)) as UploadOutcome;
        if (!outcome.written) {
          if (!window.confirm(replacePrompt(outcome))) {
            say(`${file.name} was not imported: ${outcome.destination} kept as it was`);
            return;
          }
          outcome = JSON.parse(bridge.playground_write_file_bytes(file.name, bytes, true)) as UploadOutcome;
        }
        const assetPath = outcome.destination.replace(/^assets\//, '');
        if (outcome.kind === 'Song') {
          // Quoted: the command API's tokenizer splits on spaces outside double quotes. The
          // answer lands in the command output, so a dirty song's refusal is read there.
          const queued = bridge.playground_dispatch(`song open "${assetPath}"`);
          say(
            queued
              ? `${file.name} imported to ${assetPath}; the Conductor panel opens it unless a song with unsaved edits is open — the command output says so`
              : `${file.name} imported to ${assetPath} — open it from the Conductor panel's Songs list`
          );
        } else if (outcome.kind === 'Sprite') {
          say(`${file.name} imported to ${assetPath} — find it in Assets`);
        } else {
          const what = outcome.kind === 'Sample' ? 'sample' : 'SoundFont';
          say(`${file.name} imported as a ${what} at ${assetPath} — find it in Assets after Rescan`);
        }
      } catch (error) {
        say(String(error));
      } finally {
        inFlight?.end();
        input.disabled = false;
        input.value = '';
      }
    });
  }

  return {
    enable: () => {
      if (!input) return;
      spriteByteLimit = bridge.playground_aseprite_upload_limit?.();
      if (spriteByteLimit !== undefined) {
        input.accept = '.mid,.midi,.wav,.sf2,.aseprite,.ase';
        const label = input.labels?.[0];
        if (label) label.textContent = 'Import a song, sample, SoundFont or Aseprite sprite';
      }
      input.disabled = false;
    },
  };
}
