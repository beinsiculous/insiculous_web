import assert from "node:assert/strict";
import { test } from "node:test";
import { createEditorStatus } from "../src/scripts/playground-editor-status.ts";

class FakeElement {
  constructor() {
    this.textContent = "";
    this.disabled = true;
    this.attributes = {};
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  addEventListener(type, listener) {
    if (type === "click") this.click = listener;
  }
}

globalThis.requestAnimationFrame = (callback) => {
  callback();
  return 1;
};

test("every pending error is announced and the newest remains copyable", async () => {
  const region = new FakeElement();
  const copyButton = new FakeElement();
  const feedbackRegion = new FakeElement();
  const mirror = {
    current: { revision: 3, text: "Saved", error: false },
    pending: [
      { revision: 1, text: "Error: First failure", error: true },
      { revision: 2, text: "Error: Second failure", error: true },
    ],
  };
  const bridge = { playground_status_text: () => JSON.stringify(mirror) };
  const copied = [];
  Object.defineProperty(globalThis, "navigator", {
    value: { clipboard: { writeText: async (text) => copied.push(text) } },
    configurable: true,
  });
  createEditorStatus(bridge, { region, copyButton, feedbackRegion }).poll();

  assert.equal(region.textContent, "Error: First failure\nError: Second failure");
  assert.equal(copyButton.disabled, false);
  await copyButton.click();
  assert.deepEqual(copied, ["Error: Second failure"]);
  assert.equal(feedbackRegion.textContent, "Status copied");
  assert.equal(region.textContent, "Error: First failure\nError: Second failure", "feedback never replaces the errors");

  mirror.pending = [];
  createEditorStatus(bridge, { region, copyButton, feedbackRegion }).poll();
  assert.equal(region.textContent, "", "an ordinary status leaves speech to its existing region");
});

test("a repeated identical error is announced again without losing keyboard focus", async () => {
  const region = new FakeElement();
  const copyButton = new FakeElement();
  const feedbackRegion = new FakeElement();
  const error = { revision: 1, text: "Error: Refused", error: true };
  const mirror = { current: error, pending: [error] };
  const bridge = { playground_status_text: () => JSON.stringify(mirror) };
  Object.defineProperty(globalThis, "navigator", {
    value: { clipboard: { writeText: async () => {} } },
    configurable: true,
  });
  createEditorStatus(bridge, { region, copyButton, feedbackRegion }).poll();
  assert.equal(region.textContent, "Error: Refused");

  error.revision = 2;
  mirror.pending = [{ ...error }];
  createEditorStatus(bridge, { region, copyButton, feedbackRegion }).poll();
  assert.equal(region.textContent, "Error: Refused", "the revision drives a fresh announcement");

  await copyButton.click();
  assert.equal(copyButton.disabled, false, "completion does not disable the focused button");
  assert.equal(copyButton.attributes["aria-disabled"], "false");
});
