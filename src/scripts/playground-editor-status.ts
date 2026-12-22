export interface EditorStatusBridge {
  playground_status_text: () => string;
}

interface EditorStatusElements {
  region: HTMLElement | null;
  copyButton: HTMLButtonElement | null;
  feedbackRegion: HTMLElement | null;
}

interface StatusReading {
  revision: number;
  text: string;
  error: boolean;
}

interface StatusMirror {
  current: StatusReading;
  pending: StatusReading[];
}

/** Mirror errors into the page and copy the latest status through a real DOM button. */
export function createEditorStatus(
  bridge: EditorStatusBridge,
  { region, copyButton, feedbackRegion }: EditorStatusElements
) {
  let lastRevision = -1;
  let lastCopyText = '';
  let copyPending = false;
  let statusAnnouncement = 0;
  let feedbackAnnouncement = 0;

  const announceStatus = (text: string) => {
    if (!region) return;
    const announcement = ++statusAnnouncement;
    region.textContent = '';
    if (text) {
      requestAnimationFrame(() => {
        if (announcement === statusAnnouncement) region.textContent = text;
      });
    }
  };

  const announceFeedback = (text: string) => {
    if (!feedbackRegion) return;
    const announcement = ++feedbackAnnouncement;
    feedbackRegion.textContent = '';
    requestAnimationFrame(() => {
      if (announcement === feedbackAnnouncement) feedbackRegion.textContent = text;
    });
  };

  const updateCopyAvailability = () => {
    if (!copyButton) return;
    copyButton.disabled = !lastCopyText;
    copyButton.setAttribute('aria-disabled', String(copyPending || !lastCopyText));
  };

  const poll = () => {
    if (typeof bridge.playground_status_text !== 'function') return;
    try {
      const mirror = JSON.parse(bridge.playground_status_text()) as StatusMirror;
      if (mirror.current.revision !== lastRevision || mirror.pending.length > 0) {
        lastRevision = mirror.current.revision;
        if (mirror.current.text) lastCopyText = mirror.current.text;
        const latestPendingError = mirror.pending.at(-1);
        if (latestPendingError) lastCopyText = latestPendingError.text;
        const errors = mirror.pending.map((error) => error.text);
        announceStatus(errors.join('\n'));
        updateCopyAvailability();
      }
    } catch {
      // The live region retries on the next tick without holding back the other feeds.
    }
  };

  copyButton?.addEventListener('click', async () => {
    const text = lastCopyText;
    if (copyPending || !text) return;
    copyPending = true;
    updateCopyAvailability();
    try {
      await navigator.clipboard.writeText(text);
      announceFeedback('Status copied');
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      announceFeedback(`Copy failed: ${reason}`);
    } finally {
      copyPending = false;
      updateCopyAvailability();
    }
  });

  return { poll };
}
