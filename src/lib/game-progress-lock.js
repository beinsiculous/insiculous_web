export const GAME_PROGRESS_LOCK = "beinsiculous.games.progress-writers";

export function gameProgressLocksAvailable() {
  return Boolean(globalThis.navigator?.locks?.request);
}

export function gameStorageWritable() {
  if (saveFenceInstalled) return false;
  const key = "beinsiculous.games.progress-probe";
  try {
    localStorage.setItem(key, "1");
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

let saveFenceInstalled = false;

/** Permanently keep game saves in memory for this document, while leaving unrelated stores alone. */
export function fenceGameSaves() {
  if (saveFenceInstalled) return;
  saveFenceInstalled = true;
  const original = Storage.prototype.setItem;
  Storage.prototype.setItem = function setItemWithGameFence(key, value) {
    if (String(key).startsWith("beinsiculous.games.")) return;
    return original.call(this, key, value);
  };
}

/** Acquire a shared hold that releases on pagehide or explicitly after a failed boot. */
export function acquireSharedGameProgressLock() {
  return new Promise((resolve, reject) => {
    let ready = false;
    const request = navigator.locks.request(GAME_PROGRESS_LOCK, { mode: "shared" }, async () => {
      let releaseHold;
      let released = false;
      const hold = new Promise((release) => { releaseHold = release; });
      const release = () => {
        if (released) return;
        released = true;
        window.removeEventListener("pagehide", release);
        releaseHold();
      };
      window.addEventListener("pagehide", release, { once: true });
      ready = true;
      resolve({ release });
      await hold;
    });
    request.catch((error) => {
      if (!ready) reject(error);
    });
  });
}

/** Run one synchronous mutation while excluding participating games and other Profile mutations. */
export async function withExclusiveGameProgressMutation(operation, { allowWithoutLock = false } = {}) {
  if (!gameProgressLocksAvailable()) {
    return allowWithoutLock
      ? { status: "ok", value: operation() }
      : { status: "unavailable" };
  }
  return navigator.locks.request(
    GAME_PROGRESS_LOCK,
    { mode: "exclusive", ifAvailable: true },
    async (lock) => {
      if (!lock) return { status: "busy" };
      return { status: "ok", value: operation() };
    }
  );
}
