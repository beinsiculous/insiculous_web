// The loader's deadline counts only while the page is visible: a background tab draws no frame,
// so a healthy start there cannot have drawn its first one, and its hidden time says nothing about
// whether the start is stuck.
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { visibleDeadline } from "../src/scripts/visible-deadline.ts";

// A document whose visibility the test sets, and which tells its listeners as a browser does.
function pageThatIs(visibility) {
  const listeners = new Set();
  return {
    visibilityState: visibility,
    addEventListener: (type, listener) => type === "visibilitychange" && listeners.add(listener),
    removeEventListener: (type, listener) => type === "visibilitychange" && listeners.delete(listener),
    becomes(next) {
      this.visibilityState = next;
      for (const listener of [...listeners]) listener();
    },
    listening: () => listeners.size,
  };
}

function withFakeTime(context) {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  context.after(() => mock.timers.reset());
  return () => Date.now();
}

test("a page visible throughout expires at the deadline and not before", (context) => {
  const now = withFakeTime(context);
  const page = pageThatIs("visible");
  let expired = 0;
  visibleDeadline(page, 60_000, () => (expired += 1), now);
  mock.timers.tick(59_999);
  assert.equal(expired, 0);
  mock.timers.tick(1);
  assert.equal(expired, 1);
  assert.equal(page.listening(), 0, "the deadline stops listening once it has expired");
});

test("a page opened hidden past the deadline’s length does not expire, and has the whole deadline once shown", (context) => {
  const now = withFakeTime(context);
  const page = pageThatIs("hidden");
  let expired = 0;
  visibleDeadline(page, 60_000, () => (expired += 1), now);
  mock.timers.tick(300_000);
  assert.equal(expired, 0, "the hidden time was counted");
  page.becomes("visible");
  mock.timers.tick(59_999);
  assert.equal(expired, 0);
  mock.timers.tick(1);
  assert.equal(expired, 1);
});

test("the visible spans add up, however often the page is hidden between them", (context) => {
  const now = withFakeTime(context);
  const page = pageThatIs("visible");
  let expired = 0;
  visibleDeadline(page, 60_000, () => (expired += 1), now);
  mock.timers.tick(40_000);
  page.becomes("hidden");
  mock.timers.tick(120_000);
  page.becomes("visible");
  mock.timers.tick(19_999);
  assert.equal(expired, 0);
  mock.timers.tick(1);
  assert.equal(expired, 1);
});

test("a cancelled deadline never expires and stops listening", (context) => {
  const now = withFakeTime(context);
  const page = pageThatIs("visible");
  let expired = 0;
  const deadline = visibleDeadline(page, 60_000, () => (expired += 1), now);
  mock.timers.tick(30_000);
  deadline.cancel();
  page.becomes("hidden");
  page.becomes("visible");
  mock.timers.tick(120_000);
  assert.equal(expired, 0);
  assert.equal(page.listening(), 0);
});
