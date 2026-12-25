// A browser can refuse to replace a guest's video source when the host switches to touch.
// The old track and the new crop must obey the same permission until nobody sees the old one.
export function createPictureGuard({ getPictureListener, onPictureHeld, onPictureError }) {
  const tracks = new Set();
  let allowed = false;
  let release = null;

  function retire(track) {
    if (tracks.delete(track)) track.stop();
  }

  function stop() {
    allowed = false;
    for (const track of tracks) retire(track);
    const unsubscribe = release;
    release = null;
    try {
      unsubscribe?.();
    } catch {
      onPictureError('The picture stopped. Reload the game if player names stay hidden.');
    }
  }

  function protect(track) {
    tracks.add(track);
    try {
      track.enabled = allowed;
      if (tracks.size > 1) return true;

      const listen = getPictureListener();
      if (!listen) {
        // Earlier games do not have local player names.
        allowed = true;
        track.enabled = true;
        return true;
      }

      let active = true;
      release = () => {
        active = false;
        listen(undefined);
      };
      listen(value => {
        if (!active) return;
        allowed = value === true;
        try {
          for (const current of tracks) current.enabled = allowed;
        } catch {
          stop();
          onPictureError('Picture sharing stopped. End the room and try again.');
          return;
        }
        onPictureHeld(!allowed);
      });
      return active;
    } catch {
      // A setter may install its callback and then throw. Retire it before the next attempt.
      stop();
      return false;
    }
  }

  return { protect, retire, stop, get allowed() { return allowed; } };
}
