// One writer at a time for this device's profiles, across tabs.
//
// The profiles are one stored record, and a browser can hand a second tab a copy that is a moment old.
// So everything that reads the record to change it does all of that inside withProfilesLock.
const LOCK_NAME = "beinsiculous.profiles";
/** A lock not granted by now is refused, and the change then never happens: an answer is always final. */
const LOCK_WAIT_MILLISECONDS = 4000;

/** Run `operation` alone and resolve to its result. It must read, change and save before it returns.
 *  A browser without Web Locks runs it at once. */
export async function withProfilesLock(operation) {
  const locks = globalThis.navigator?.locks;
  if (!locks?.request) return operation();
  // Some browsers have locks and not this signal. They wait however long the other tab takes.
  const options = AbortSignal.timeout ? { signal: AbortSignal.timeout(LOCK_WAIT_MILLISECONDS) } : {};
  try {
    return await locks.request(LOCK_NAME, options, operation);
  } catch (error) {
    if (error?.name === "TimeoutError") throw new Error("Another tab is saving. Try again.");
    throw error;
  }
}
