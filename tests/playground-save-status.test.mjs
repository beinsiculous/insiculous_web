import assert from "node:assert/strict";
import { test } from "node:test";
import { createSaveStatus } from "../src/scripts/playground-save-status.ts";

test("the initial save state is visible and a later save announces it", () => {
  let state = "saved";
  const bridge = { playground_save_state: () => JSON.stringify({ state }) };
  const indicator = { textContent: "" };
  const announcement = { textContent: "" };
  const status = createSaveStatus(bridge, indicator, announcement);

  status.poll();
  status.poll();
  assert.equal(indicator.textContent, "Saved in this browser");
  assert.equal(status.current(), indicator.textContent);
  assert.equal(announcement.textContent, "");

  state = "unsaved";
  status.poll();
  assert.equal(announcement.textContent, "Unsaved changes");

  state = "saved";
  status.poll();
  assert.equal(announcement.textContent, "Saved in this browser");
});
