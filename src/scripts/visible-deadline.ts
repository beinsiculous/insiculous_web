/**
 * A deadline that counts only the time its page is visible. A background tab draws no frame, so a
 * start that waits for its first frame cannot end while the tab is hidden, and that time says
 * nothing about whether it is stuck: the deadline pauses while the page is hidden and goes on,
 * with what was left of it, when the page is shown.
 */

/** What the deadline reads of the page: whether it is visible, and when that changes. */
export interface PageVisibility {
  readonly visibilityState: string;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface VisibleDeadline {
  /** Ends the deadline without expiring it. */
  cancel(): void;
}

/** Calls `expired` once the page has been visible for `milliseconds` in all, unless cancelled. */
export function visibleDeadline(
  page: PageVisibility,
  milliseconds: number,
  expired: () => void,
  now: () => number = () => performance.now()
): VisibleDeadline {
  let remainingMilliseconds = milliseconds;
  let runningSince = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const pause = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    remainingMilliseconds -= now() - runningSince;
  };
  const resume = () => {
    if (timer !== undefined || page.visibilityState !== 'visible') return;
    runningSince = now();
    timer = setTimeout(() => {
      cancel();
      expired();
    }, Math.max(0, remainingMilliseconds));
  };
  const visibilityChanged = () => (page.visibilityState === 'visible' ? resume() : pause());
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
    page.removeEventListener('visibilitychange', visibilityChanged);
  };

  page.addEventListener('visibilitychange', visibilityChanged);
  resume();
  return { cancel };
}
