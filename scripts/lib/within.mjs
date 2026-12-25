// A time limit for a gate's wait, so what never comes fails the check and its cleanup still runs.
import { setTimeout as delay } from "node:timers/promises";

/** `work`, or a failure naming `what` once `milliseconds` have passed. */
export async function within(milliseconds, what, work) {
  const timer = new AbortController();
  const expiry = delay(milliseconds, null, { signal: timer.signal }).then(() => { throw new Error(`${what} took over ${milliseconds / 1000} s`); });
  try {
    return await Promise.race([work, expiry]);
  } finally {
    timer.abort();
    expiry.catch(() => {});
  }
}
