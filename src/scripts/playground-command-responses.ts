import type { PlaygroundModule } from './playground-boot.ts';

type CommandBridge = Pick<PlaygroundModule, 'playground_dispatch' | 'playground_poll_responses'>;

export function createCommandResponses(wasm: CommandBridge, banner: HTMLElement | null) {
  const saveButton = document.getElementById('save-button') as HTMLButtonElement | null;
  const commandForm = document.getElementById('command-form') as HTMLFormElement | null;
  const commandInput = document.getElementById('command-input') as HTMLInputElement | null;
  const commandSubmit = document.getElementById('command-submit') as HTMLButtonElement | null;
  const commandOutput = document.getElementById('command-output');

  // The engine answers one JSON line per dispatched line, in order, so who asked is
  // a queue rather than anything read off the response: every accepted dispatch
  // pushes its asker, and each response line shifts one off. Reading the answer's
  // content to guess the asker would misattribute two commands with the same shape.
  type ResponseSink = 'console' | 'save' | ((line: string) => void);
  const responseSinks: ResponseSink[] = [];

  // A refusal the banner carries is cleared by the next save that goes through — and
  // only that refusal, so a banner some other failure wrote is left standing.
  let lastSaveError: string | null = null;
  const reportSaveResponse = (line: string) => {
    try {
      const parsed = JSON.parse(line);
      if (!parsed || !banner) return;
      if (parsed.ok === false) {
        lastSaveError = String(parsed.error);
        banner.textContent = lastSaveError;
      } else if (parsed.ok === true && lastSaveError !== null && banner.textContent === lastSaveError) {
        banner.textContent = '';
        lastSaveError = null;
      }
    } catch {
      // A response that is not JSON is still shown in the console below; the banner
      // only ever carries an error the engine named.
    }
  };

  const pollResponses = () => {
    const responses = wasm.playground_poll_responses();
    if (responses && responses.length > 0) {
      for (const line of responses) {
        const sink = responseSinks.shift() ?? 'console';
        if (typeof sink === 'function') {
          sink(line);
          continue;
        }
        if (sink === 'save') reportSaveResponse(line);
        if (commandOutput) {
          const row = document.createElement('div');
          row.className = 'response-line';
          row.textContent = line;
          commandOutput.appendChild(row);
        }
      }
      if (commandOutput) commandOutput.scrollTop = commandOutput.scrollHeight;
    }
  };

  if (saveButton) {
    // The same verb Ctrl+S sends inside the canvas, now visible — and its refusal
    // while a batch is open or a simulation is running lands on the banner instead
    // of only in the console.
    saveButton.addEventListener('click', () => {
      const accepted = wasm.playground_dispatch('save');
      if (!accepted) {
        // Save-owned like a refusal the engine names, so the next save that goes
        // through clears it.
        lastSaveError = 'The editor is busy — try saving again.';
        if (banner) banner.textContent = lastSaveError;
        return;
      }
      responseSinks.push('save');
    });
  }

  if (commandForm && commandInput) {
    commandForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const line = commandInput.value.trim();
      if (!line) return;

      const echoedRow = document.createElement('div');
      echoedRow.className = 'command-echo';
      echoedRow.textContent = `> ${line}`;
      commandOutput?.appendChild(echoedRow);

      const accepted = wasm.playground_dispatch(line);
      if (!accepted) {
        const errorRow = document.createElement('div');
        errorRow.className = 'error-line';
        errorRow.textContent = 'busy — try again';
        commandOutput?.appendChild(errorRow);
      } else {
        responseSinks.push('console');
        commandInput.value = '';
      }
      if (commandOutput) commandOutput.scrollTop = commandOutput.scrollHeight;
    });
  }

  return {
    addSink: (sink: ResponseSink) => { responseSinks.push(sink); },
    poll: pollResponses,
    enable() {
      if (saveButton) saveButton.disabled = false;
      if (commandInput) commandInput.disabled = false;
      if (commandSubmit) commandSubmit.disabled = false;
    },
  };
}
