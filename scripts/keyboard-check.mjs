// Keyboard walkthrough gate: serve dist/ locally, walk every page and opened-element
// scenario by Tab in Chromium, and assert keyboard accessibility invariants:
// 1. DOM order: Tab visits every visible focusable element in exact DOM order.
// 2. Focus visibility: activeElement.matches(":focus-visible") is true at every Tab stop.
// 3. Escape handling: Escape closes open disclosures (returning focus to summary) and modal dialogs.
// 4. MIDI Evil's canvas keeps one height across every stop of its Shift+Tab walk, whatever the
//    length of the current element's text under it, so the editor does not jump as focus moves,
//    and every stop's name, role and state, the text's first sentence, stay in sight: at the
//    sweep's window and again at a phone's width, where the current element reserves four lines.
// 5. With a finger, at five phone sizes: MIDI Evil's page has 44-pixel buttons that nothing covers,
//    one row over the editor and one under it, and the rest of the window is the editor's. With
//    Full description open the editor keeps its bars and some of what is under them. The same clear
//    of a notch and a home bar, and at twice the text the header's links never meet.
// 6. A task checked off with Space keeps the focus on its box and its tab on all fourteen days, and a
//    reset's pop-up opens on Cancel and closes by Escape back to its button. The Profile page's Delete
//    of a moss does the same, and leaves the focus on the panel's heading once the moss is gone.
//
// Focus-ring contrast against custom backgrounds cannot be verified mechanically here and stays
// a human visual check.
//
// Usage:
//   npm run build, then `npm run keyboard`
//   KEYBOARD_ONLY=games node scripts/keyboard-check.mjs   (substring filter, for iterating)

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { distRoutes, isRedirectStub, serveDist } from "./lib/serve-dist.mjs";
import {
  addPopulatedStateInitScript,
  OPENED_ELEMENT_ROUTES,
  SEEDED_PROFILE,
} from "./lib/a11y-scenarios.mjs";
import {
  editorHeightFindings,
  escapeDialogFindings,
  escapeDisclosureFindings,
  firstSentenceFindings,
  FOCUSABLE_SELECTOR,
  keyboardWalkFindings,
} from "./lib/keyboard-walk.mjs";
import { mossKey } from "../src/lib/moss/moss-store.js";
import { emptyMoss } from "../src/lib/moss/moss.js";

const DIST = resolve(import.meta.dirname, "..", "dist");

if (!existsSync(join(DIST, "index.html"))) {
  console.error("dist/ is not built — run `npm run build` first.");
  process.exit(1);
}

const allRoutes = distRoutes(DIST);
const only = process.env.KEYBOARD_ONLY;
const filteredRoutes = only ? allRoutes.filter((route) => route.includes(only)) : allRoutes;

if (only && filteredRoutes.length === 0) {
  console.error(`KEYBOARD_ONLY='${only}' matched no route. Routes:\n  ${allRoutes.join("\n  ")}`);
  process.exit(1);
}

const OVERVIEW_ROUTE = "/fortknight/";
const PROFILE_ROUTE = "/profile/";
const DAY_ROUTE = "/fortknight/days/3/";
const MIDI_EVIL_ROUTE = "/midi-evil/play/";
// The smallest phones the buttons under its canvas stay in view on, upright and on its side.
const MIDI_EVIL_SMALL_PHONES = [[320, 568], [640, 360], [390, 664], [664, 390], [568, 320]];
// The narrowest phone the site is held to, where MIDI Evil's current element reserves four lines.
const MIDI_EVIL_PHONE = { width: 320, height: 568 };
// A phone's notch and home bar, upright and on its side, and a tablet's home bar.
const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };
const MIDI_EVIL_NOTCHES = [
  [390, 844, { top: 47, right: 0, bottom: 34, left: 0 }],
  [844, 390, { top: 0, right: 47, bottom: 21, left: 47 }],
  [820, 1180, { top: 24, right: 0, bottom: 20, left: 0 }],
];

// What the bundle's shell.json says of the editor's page, carried on the page's wrapper: every id
// of the application's this check needs. Its sentinels hand focus to the canvas inside the same
// focus event, so they are no stops of their own.
function describedMidiEvil(page) {
  return page.evaluate(() => JSON.parse(document.querySelector(".midi-evil-play").dataset.shell));
}

async function collectExpectedFocusables(page, isModal, focusRedirects = []) {
  return page.evaluate(
    ({ selector, modalOnly, redirects }) => {
      for (const tagged of document.querySelectorAll("[data-keyboard-step-index]")) {
        delete tagged.dataset.keyboardStepIndex;
      }

      const root = modalOnly ? document.querySelector("dialog[open]") : document;
      if (!root) {
        return [];
      }

      const describeElement = (element, index) => ({
        index,
        tag: element.tagName.toLowerCase(),
        id: element.id || "",
        label: (element.getAttribute("aria-label") || element.textContent || "")
          .trim()
          .replace(/\s+/g, " ")
          .slice(0, 48),
      });

      const isScrollableContainer = (element) => {
        if (element.getAttribute("tabindex") === "-1") {
          return false;
        }
        const style = getComputedStyle(element);
        const verticalScroll =
          (style.overflowY === "auto" || style.overflowY === "scroll") &&
          element.scrollHeight > element.clientHeight;
        const horizontalScroll =
          (style.overflowX === "auto" || style.overflowX === "scroll") &&
          element.scrollWidth > element.clientWidth;
        return verticalScroll || horizontalScroll;
      };

      // A radio group is one Tab stop: the chosen radio, or the first when none is. Arrows move inside it.
      const isRadioSkippedByTab = (element) => {
        if (element.type !== "radio" || !element.name) return false;
        const group = [...document.querySelectorAll('input[type="radio"]')]
          .filter((radio) => radio.name === element.name && radio.form === element.form && !radio.disabled);
        return element !== (group.find((radio) => radio.checked) ?? group[0]);
      };

      const expected = [];
      if (modalOnly && root instanceof HTMLElement && isScrollableContainer(root)) {
        const index = expected.length;
        root.dataset.keyboardStepIndex = String(index);
        expected.push(describeElement(root, index));
      }

      for (const element of root.querySelectorAll(selector)) {
        if (element.getAttribute("tabindex") === "-1" || redirects.includes(element.id)) {
          continue;
        }
        if (isRadioSkippedByTab(element)) {
          continue;
        }
        if (element.tagName === "SUMMARY") {
          const parent = element.parentElement;
          if (!parent || parent.tagName !== "DETAILS" || parent.querySelector(":scope > summary") !== element) {
            continue;
          }
        }
        if (!element.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true })) {
          continue;
        }
        if (element.closest("[inert]")) {
          continue;
        }
        const index = expected.length;
        element.dataset.keyboardStepIndex = String(index);
        expected.push(describeElement(element, index));
      }

      return expected;
    },
    { selector: FOCUSABLE_SELECTOR, modalOnly: isModal, redirects: focusRedirects }
  );
}

// Walks the editor's stops by `key` until the focus leaves it, and returns the id it left to.
// Each stop inside is measured into `stops` for editorHeightFindings and firstSentenceFindings:
// the canvas's height; the lines the current element's text takes, and its first sentence (to the
// first ". ", its name, role and state), each counted by the tops of its line boxes because the
// element's own height is reserved and says nothing of its text; and the lines the element shows.
async function walkMidiEvilFocus(page, key, canvasId, stops = []) {
  for (let stop = 0; stop < 120; stop += 1) {
    await page.keyboard.press(key);
    const { id, inEditor, focusVisible, measured } = await page.evaluate(async (canvasIdentifier) => {
      // The toolkit applies the key and moves focus on its animation frame.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const described = JSON.parse(document.querySelector(".midi-evil-play").dataset.shell);
      const current = document.getElementById(described.current);
      const text = current.textContent;
      const linesTo = (end) => {
        const range = document.createRange();
        range.selectNodeContents(current);
        if (current.firstChild?.nodeType === Node.TEXT_NODE) range.setEnd(current.firstChild, end);
        return new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size;
      };
      const sentenceStop = text.indexOf(". ");
      return {
        id: document.activeElement?.id,
        // The canvas, and the text entry the toolkit adds, are described by the current element.
        inEditor: document.activeElement?.getAttribute("aria-describedby") === described.current,
        focusVisible: document.activeElement?.matches(":focus-visible"),
        measured: {
          canvasHeight: document.getElementById(canvasIdentifier).getBoundingClientRect().height,
          textLines: linesTo(text.length),
          firstSentenceLines: linesTo(sentenceStop < 0 ? text.length : sentenceStop + 1),
          shownLines: Math.round(current.getBoundingClientRect().height / parseFloat(getComputedStyle(current).lineHeight)),
          text,
        },
      };
    }, canvasId);
    if (!inEditor) {
      if (stop === 0 && key === "Shift+Tab") {
        throw new Error("Shift+Tab from Leave the editor did not enter MIDI Evil");
      }
      return id;
    }
    if (!focusVisible) {
      throw new Error(`MIDI Evil focused #${id} without matching :focus-visible`);
    }
    stops.push(measured);
  }
  throw new Error(`${key} did not leave the MIDI Evil editor within 120 stops`);
}

// The id of MIDI Evil's canvas once its start has ended in success.
async function startedMidiEvilCanvas(page) {
  const canvas = page.locator(".midi-evil-shell canvas[data-start='started']");
  await canvas.waitFor({ state: "attached", timeout: 90_000 });
  return canvas.getAttribute("id");
}

// The buttons under MIDI Evil's canvas that a window of this size does not show when the page opens.
async function midiEvilFoldFindings(page) {
  return page.evaluate(() => {
    const workspace = document.querySelector(".workspace");
    const bottom = Math.min(workspace.getBoundingClientRect().bottom, window.innerHeight);
    const canvas = document.querySelector(".midi-evil-shell canvas").getBoundingClientRect();
    return [...document.querySelectorAll(".midi-evil-shell button")]
      .map((button) => ({ name: button.textContent.trim(), box: button.getBoundingClientRect() }))
      .filter(({ box }) => box.top >= canvas.bottom && box.bottom > bottom + 0.5)
      .map(({ name, box }) => `'${name}' ends ${Math.round(box.bottom - bottom)} px below what the page shows when it opens`);
  });
}

// What a finger finds: every button and link round the editor inside the part of the window the
// insets leave, met by a press at its middle, and off the editor and each other. On a phone each is
// also 44 pixels each way, the editor is as wide as that part and has all its height but the two
// rows round it, and the lines that repeat what is under the finger are out of sight, though still
// the description; opened whole, they leave the editor its bars and some of what is under them.
async function midiEvilFingerFindings(page, canvasId, { insets = NO_INSETS, phone = true, whole = false } = {}) {
  const described = await describedMidiEvil(page);
  return page.evaluate(
    ([canvasId, currentId, insets, phone, whole]) => {
      const findings = [];
      const least = 44;
      const inside = { left: insets.left, top: insets.top, right: innerWidth - insets.right, bottom: innerHeight - insets.bottom };
      const meet = (one, other) => Math.min(one.right, other.right) - Math.max(one.left, other.left) > 0.5
        && Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top) > 0.5;
      const boxOf = (element) => element.getBoundingClientRect();
      const canvas = boxOf(document.getElementById(canvasId));
      const nameOf = (element) => element.getAttribute("aria-label") ?? element.innerText.trim();
      const pressed = [...document.querySelectorAll(".midi-evil-shell button, .app-bar summary, .app-bar a, .app-footer a")];
      for (const [index, element] of pressed.entries()) {
        const box = boxOf(element);
        const name = nameOf(element);
        const met = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
        if (!element.contains(met)) findings.push(`a press on '${name}' meets ${met?.tagName ?? "nothing"}`);
        if (meet(box, canvas)) findings.push(`'${name}' is over the editor`);
        for (const other of pressed.slice(index + 1)) {
          if (meet(box, boxOf(other))) findings.push(`'${name}' meets '${nameOf(other)}'`);
        }
        if (phone && (box.width < least - 0.5 || box.height < least - 0.5)) {
          findings.push(`'${name}' is ${Math.round(box.width)} by ${Math.round(box.height)}, less than a finger's 44`);
        }
        if (box.left < inside.left - 0.5 || box.right > inside.right + 0.5 || box.top < inside.top - 0.5 || box.bottom > inside.bottom + 0.5) {
          findings.push(`'${name}' is not wholly in the window`);
        }
      }
      if (!phone) return findings;
      const [wide, high] = [inside.right - inside.left, inside.bottom - inside.top];
      if (Math.abs(canvas.width - wide) > 1) findings.push(`the editor is ${canvas.width} wide in ${wide}`);
      const current = document.getElementById(currentId);
      if (whole) {
        const kept = innerWidth > innerHeight ? 140 : 220;
        if (canvas.height < kept) findings.push(`Full description leaves the editor ${Math.round(canvas.height)} pixels, under ${kept}`);
        if (boxOf(current).height < 40) findings.push("Full description is under two lines high");
        return findings;
      }
      if (high - canvas.height > 2 * least + 5) findings.push(`the page takes ${Math.round(high - canvas.height)} of the height from the editor`);
      if (boxOf(current.closest("section")).height > 1) findings.push("the current element is in sight");
      if (!document.getElementById(canvasId).getAttribute("aria-describedby")?.split(" ").includes(currentId)) {
        findings.push("the current element does not describe the editor");
      }
      return findings;
    },
    [canvasId, described.current, insets, phone, whole],
  );
}

// Where the header's links meet each other, its heading, or the window's edge, at a large text size.
function midiEvilHeaderFindings(page) {
  return page.evaluate(() => {
    const parts = [...document.querySelectorAll(".app-bar .wordmark, .app-bar summary, .app-bar .app-title, .app-footer a")];
    const findings = [];
    for (const [index, element] of parts.entries()) {
      const box = element.getBoundingClientRect();
      if (box.right > innerWidth + 0.5 || element.scrollWidth > element.clientWidth + 1 && element.clientWidth > 0) {
        findings.push(`'${element.innerText.trim()}' runs out of its room`);
      }
      for (const other of parts.slice(index + 1)) {
        const its = other.getBoundingClientRect();
        if (Math.min(box.right, its.right) - Math.max(box.left, its.left) > 0.5
          && Math.min(box.bottom, its.bottom) - Math.max(box.top, its.top) > 0.5) {
          findings.push(`'${element.innerText.trim()}' meets '${other.innerText.trim()}'`);
        }
      }
    }
    return findings;
  });
}

// From Leave the editor back through every stop of MIDI Evil by Shift+Tab: it leaves to the notes'
// button, its canvas keeps one height, and every stop's name, role and state are in sight.
async function midiEvilBackwardFindings(page, canvasId) {
  const findings = [];
  const described = await describedMidiEvil(page);
  await page.locator(`#${described.leave}`).focus();
  const editorStops = [];
  const exit = await walkMidiEvilFocus(page, "Shift+Tab", canvasId, editorStops);
  if (exit !== described.notesToggle) {
    findings.push(`Shift+Tab left MIDI Evil at #${exit}, expected #${described.notesToggle}`);
  }
  findings.push(...editorHeightFindings(editorStops), ...firstSentenceFindings(editorStops));
  findings.push(...(await midiEvilWholeDescriptionFindings(page, canvasId, described)));
  return findings;
}

// Full description, opened: the canvas keeps one height at every stop back through the editor, and
// Page Down, with the focus still in the editor, brings the last line of what is written under it
// into sight without passing any by.
async function midiEvilWholeDescriptionFindings(page, canvasId, described) {
  const findings = [];
  const canvasHeight = () => page.evaluate((id) => document.getElementById(id).getBoundingClientRect().height, canvasId);
  const closedHeight = await canvasHeight();
  await page.locator(`button[aria-controls="${described.current}"]`).press("Enter");
  // Opened, the description is a stop between the editor and Leave the editor.
  await page.locator(`#${described.current}`).focus();
  const stops = [];
  await walkMidiEvilFocus(page, "Shift+Tab", canvasId, stops);
  findings.push(...editorHeightFindings(stops).map((finding) => `with Full description open, ${finding}`));
  await page.locator(`#${canvasId}`).focus();
  const sight = () =>
    page.evaluate((id) => {
      const current = document.getElementById(id);
      return { top: current.scrollTop, bottom: current.scrollTop + current.clientHeight, whole: current.scrollHeight };
    }, described.current);
  let seen = await sight();
  for (let presses = 0; presses < 120 && seen.bottom < seen.whole - 1; presses += 1) {
    await page.keyboard.press("PageDown");
    const next = await sight();
    if (next.top > seen.bottom) findings.push(`Page Down passed text by in the open description, from ${seen.bottom} to ${next.top}`);
    if (next.bottom <= seen.bottom) break;
    seen = next;
  }
  if (seen.bottom < seen.whole - 1) {
    findings.push(`Page Down shows ${seen.bottom} of the open description's ${seen.whole} pixels`);
  }
  const sideways = await page.evaluate((id) => {
    const current = document.getElementById(id);
    const says = current.textContent;
    current.textContent = "x".repeat(400);
    const wide = current.scrollWidth > current.clientWidth;
    current.textContent = says;
    return wide;
  }, described.current);
  if (sideways) findings.push("a long name with no spaces runs out of the open description sideways, where no key scrolls it");
  await page.locator(`button[aria-controls="${described.current}"]`).press("Enter");
  // The toolkit draws the canvas at its new height over the next frames.
  await page.waitForTimeout(500);
  const closedAgain = await canvasHeight();
  if (closedAgain !== closedHeight) findings.push(`Full description closed leaves the canvas ${closedAgain} pixels high, not ${closedHeight}`);
  return findings;
}

// The Overview's Tasks tab, on a profile whose moss is empty, worked by keys alone.
async function mossFindings(page) {
  const findings = [];
  const focused = () => page.evaluate(() => {
    const element = document.activeElement;
    return { name: (element?.getAttribute("aria-label") ?? element?.textContent ?? "").trim(), box: [...document.querySelectorAll("#fortnight .moss-box")].indexOf(element) };
  });
  const section = page.locator("#fortnight section.panel", { has: page.locator("h3", { hasText: /^Tasks$/ }) });
  const all = section.getByRole("button", { name: /^All 14 days/ });
  await all.focus();
  await page.keyboard.press("Enter");
  const boxCount = await section.locator(".moss-box").count();
  if (boxCount < 2) return [`all fourteen days of Tasks show ${boxCount} box(es)`];
  await section.locator(".moss-box").nth(1).focus();
  const before = await focused();
  await page.keyboard.press("Space");
  const wasSaid = await page.waitForFunction(() => document.getElementById("keepOverviewStatus").textContent.startsWith("Checked off: "), null, { timeout: 5000 }).then(() => true, () => false);
  if (!wasSaid) findings.push("Space on a task's box was not said in the page's status");
  const after = await focused();
  if (after.box !== before.box || after.box === -1) findings.push(`after a check the focus is on '${after.name}', not on the box`);
  if (!(await section.locator(".moss-box").nth(1).isChecked())) findings.push("Space did not check the task's box");
  if ((await all.getAttribute("aria-pressed")) !== "true" || (await section.locator(".moss-box").count()) !== boxCount) {
    findings.push("after a check the tab no longer shows all fourteen days");
  }

  await section.getByRole("button", { name: "Reset tasks" }).focus();
  await page.keyboard.press("Enter");
  if ((await page.locator("dialog[open]").count()) !== 1) return [...findings, "Enter on Reset tasks opened no pop-up"];
  const opened = await focused();
  if (opened.name !== "Cancel") findings.push(`the reset pop-up opens with the focus on '${opened.name}', not on Cancel`);
  await page.keyboard.press("Escape");
  if ((await page.locator("dialog[open]").count()) !== 0) findings.push("Escape did not close the reset pop-up");
  const closed = await focused();
  if (closed.name !== "Reset tasks") findings.push(`the reset pop-up closed to '${closed.name}', not to its button`);
  if (!(await section.locator(".moss-box").nth(1).isChecked())) findings.push("Escape from the reset pop-up unchecked a task");
  return findings;
}

// A temporary event typed on a day's page by keys alone: a refusal lands on its field, and what is saved
// leaves the focus on the heading of the list it is in.
async function temporaryFindings(page) {
  const findings = [];
  const focusedId = () => page.evaluate(() => document.activeElement?.id ?? "");
  await page.getByRole("button", { name: "Add a temporary event" }).focus();
  await page.keyboard.press("Enter");
  if ((await page.locator("dialog[open]").count()) !== 1) return ["Enter on Add a temporary event opened no form"];
  if ((await focusedId()) !== "mossTemporary-date") findings.push(`the form opens with the focus on '${await focusedId()}', not on its date`);
  await page.locator("#mossTemporary-start").focus();
  await page.keyboard.press("Enter");
  const isRefused = await page.waitForFunction(() => document.activeElement?.id === "mossTemporary-description", null, { timeout: 5000 }).then(() => true, () => false);
  if (!isRefused) return [...findings, `with no description the focus is on '${await focusedId()}', not on Description`];
  const said = await page.evaluate(() => {
    const field = document.activeElement;
    return field.getAttribute("aria-invalid") === "true" ? document.getElementById(field.getAttribute("aria-describedby"))?.textContent ?? "" : "";
  });
  if (!said.includes("needs a description")) findings.push(`the refused Description is described by '${said}'`);
  await page.keyboard.type("Dentist");
  await page.keyboard.press("Enter");
  const isSaved = await page.waitForFunction(() => document.querySelector("dialog[open]") === null && document.getElementById("dayStatus").textContent.startsWith("Added the temporary event Dentist"), null, { timeout: 5000 }).then(() => true, () => false);
  if (!isSaved) return [...findings, "Enter in the form did not save the event and say so"];
  if ((await focusedId()) !== "day-events") findings.push(`after an add the focus is on '${await focusedId()}', not on the heading of the events`);
  if ((await page.getByRole("checkbox", { name: "Dentist temporary" }).count()) !== 1) findings.push("the event that was added has no box on its day");
  return findings;
}

// The Profile page's Delete of the profile's moss, worked by keys alone.
async function mossDeleteFindings(page) {
  const findings = [];
  const remove = page.getByRole("button", { name: "Delete: the moss" });
  const focusedName = () => page.evaluate(() => (document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "").trim());
  const openPopUps = () => page.locator("dialog[open]").count();
  await remove.focus();
  await page.keyboard.press("Enter");
  if ((await openPopUps()) !== 1) return ["Enter on the moss's Delete opened no pop-up"];
  if ((await focusedName()) !== "Cancel") findings.push(`the pop-up opens with the focus on '${await focusedName()}', not on Cancel`);
  await page.keyboard.press("Escape");
  if ((await openPopUps()) !== 0) return [...findings, "Escape did not close the pop-up"];
  if ((await focusedName()) !== "Delete: the moss") findings.push(`the pop-up closed to '${await focusedName()}', not to its button`);
  if (!(await remove.isVisible())) return [...findings, "Escape from the pop-up deleted the moss"];
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  if ((await focusedName()) !== "Delete") return [...findings, `Tab from Cancel went to '${await focusedName()}', not to Delete`];
  await page.keyboard.press("Enter");
  const isSaid = await page.waitForFunction(() => /was deleted\.$/.test(document.getElementById("mossStatus").textContent), null, { timeout: 5000 }).then(() => true, () => false);
  if (!isSaid) return [...findings, "deleting the moss was not said in the panel's status"];
  if ((await focusedName()) !== "Moss") findings.push(`after the delete the focus is on '${await focusedName()}', not on the panel's heading`);
  if (await remove.isVisible()) findings.push("Delete is still offered with no moss to delete");
  return findings;
}

const SEGMENTED_INPUT_SELECTOR = 'input[type="date"], input[type="time"], input[type="datetime-local"]';

async function walkPageByTab(page, expectedCount, isModal, editorCanvasId, editorLeave) {
  if (!isModal) {
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    });
  }

  const visited = [];
  const seenIndices = new Set();
  // A date or a time input is one element with a Tab stop for each of its parts (the day, the month,
  // the year), so Tab stays on it for several presses before it moves on.
  const stopsInsideInputs = await page.evaluate(
    (selector) => document.querySelectorAll(selector).length * 6,
    SEGMENTED_INPUT_SELECTOR,
  );
  const maxSteps = expectedCount + 6 + stopsInsideInputs;

  for (let step = 0; step < maxSteps; step += 1) {
    if (editorCanvasId && visited.at(-1)?.id === editorCanvasId) {
      const exit = await walkMidiEvilFocus(page, "Tab", editorCanvasId);
      if (exit !== editorLeave) {
        throw new Error(`Tab left MIDI Evil at #${exit}, expected #${editorLeave}`);
      }
    } else {
      await page.keyboard.press("Tab");
    }
    const activeInfo = await page.evaluate((segmentedSelector) => {
      const activeElement = document.activeElement;
      if (!activeElement || activeElement === document.body || activeElement === document.documentElement) {
        return null;
      }
      const rawIndex = activeElement.dataset?.keyboardStepIndex;
      return {
        index: rawIndex !== undefined ? Number(rawIndex) : -1,
        tag: activeElement.tagName.toLowerCase(),
        id: activeElement.id || "",
        label: (activeElement.getAttribute("aria-label") || activeElement.textContent || "")
          .trim()
          .replace(/\s+/g, " ")
          .slice(0, 48),
        focusVisible: activeElement.matches(":focus-visible"),
        hasPartsOfItsOwn: activeElement.matches(segmentedSelector),
      };
    }, SEGMENTED_INPUT_SELECTOR);

    if (!activeInfo) {
      if (isModal) {
        continue;
      }
      break;
    }

    if (activeInfo.index !== -1 && seenIndices.has(activeInfo.index)) {
      // Still inside the same date or time input: the next press moves on.
      if (activeInfo.hasPartsOfItsOwn && activeInfo.index === visited.at(-1)?.index) continue;
      break;
    }
    if (activeInfo.index !== -1) {
      seenIndices.add(activeInfo.index);
    }
    visited.push(activeInfo);
  }

  return visited;
}

const { server, port } = await serveDist(DIST);
const failures = [];
let analyzedPages = 0;
const browser = await chromium.launch();

try {
  // 1. Main sweep across built routes
  const mainContext = await browser.newContext();
  await addPopulatedStateInitScript(mainContext);
  await mainContext.addInitScript(() => {
    localStorage.setItem("beinsiculous.achievements.profile-prompt", "dismissed");
  });
  const mainPage = await mainContext.newPage();

  for (const route of filteredRoutes) {
    if (isRedirectStub(DIST, route)) {
      console.log(`skip ${route} (redirect stub)`);
      continue;
    }

    await mainPage.goto(`http://localhost:${port}${route}`, { waitUntil: "networkidle" });
    const isMidiEvil = route === MIDI_EVIL_ROUTE;
    let editorCanvasId;
    let described;
    if (isMidiEvil) {
      editorCanvasId = await startedMidiEvilCanvas(mainPage);
      described = await describedMidiEvil(mainPage);
    }
    const expected = await collectExpectedFocusables(mainPage, false, described?.sentinels ?? []);
    const visited = await walkPageByTab(mainPage, expected.length, false, editorCanvasId, described?.leave);
    const findings = keyboardWalkFindings({ expected, visited, isModal: false });
    if (isMidiEvil) {
      findings.push(...(await midiEvilBackwardFindings(mainPage, editorCanvasId)));
    }

    analyzedPages += 1;
    for (const finding of findings) {
      failures.push(`${route}: ${finding}`);
    }
  }
  if (filteredRoutes.includes(OVERVIEW_ROUTE)) {
    await mainPage.goto(`http://localhost:${port}${OVERVIEW_ROUTE}`, { waitUntil: "networkidle" });
    await mainPage.waitForSelector("#fortnight .moss-reset", { timeout: 5000 });
    analyzedPages += 1;
    for (const finding of await mossFindings(mainPage)) failures.push(`${OVERVIEW_ROUTE} (checking off): ${finding}`);
  }
  if (filteredRoutes.includes(DAY_ROUTE)) {
    await mainPage.goto(`http://localhost:${port}${DAY_ROUTE}`, { waitUntil: "networkidle" });
    await mainPage.waitForSelector("#fortnight .moss-list-actions", { timeout: 5000 });
    analyzedPages += 1;
    for (const finding of await temporaryFindings(mainPage)) failures.push(`${DAY_ROUTE} (a temporary event): ${finding}`);
  }
  if (filteredRoutes.includes(PROFILE_ROUTE)) {
    await mainPage.goto(`http://localhost:${port}${PROFILE_ROUTE}`, { waitUntil: "networkidle" });
    await mainPage.evaluate(([key, text]) => localStorage.setItem(key, text), [mossKey(SEEDED_PROFILE.activeWeightsId), JSON.stringify(emptyMoss())]);
    await mainPage.reload({ waitUntil: "networkidle" });
    await mainPage.waitForSelector("#mossActions", { timeout: 5000 });
    analyzedPages += 1;
    for (const finding of await mossDeleteFindings(mainPage)) failures.push(`${PROFILE_ROUTE} (deleting the moss): ${finding}`);
  }
  await mainContext.close();

  // 2. MIDI Evil at a phone's width, where its current element reserves four lines: the same walk
  //    back through the editor, at the narrowest width the site is held to.
  if (filteredRoutes.includes(MIDI_EVIL_ROUTE)) {
    const phoneContext = await browser.newContext({ viewport: MIDI_EVIL_PHONE });
    await phoneContext.addInitScript(() => {
      localStorage.setItem("beinsiculous.achievements.profile-prompt", "dismissed");
    });
    try {
      const phonePage = await phoneContext.newPage();
      await phonePage.goto(`http://localhost:${port}${MIDI_EVIL_ROUTE}`, { waitUntil: "networkidle" });
      const canvasId = await startedMidiEvilCanvas(phonePage);
      const where = `${MIDI_EVIL_PHONE.width} by ${MIDI_EVIL_PHONE.height}`;
      for (const [width, height] of MIDI_EVIL_SMALL_PHONES) {
        await phonePage.setViewportSize({ width, height });
        // The toolkit draws the canvas at its new height over the next frames.
        await phonePage.waitForTimeout(500);
        for (const finding of await midiEvilFoldFindings(phonePage)) {
          failures.push(`${MIDI_EVIL_ROUTE} (${width} by ${height}): ${finding}`);
        }
      }
      await phonePage.setViewportSize(MIDI_EVIL_PHONE);
      await phonePage.waitForTimeout(500);
      for (const finding of await midiEvilBackwardFindings(phonePage, canvasId)) {
        failures.push(`${MIDI_EVIL_ROUTE} (${where}): ${finding}`);
      }
      analyzedPages += 1;
    } finally {
      await phoneContext.close();
    }

    const fingerContext = await browser.newContext({ viewport: MIDI_EVIL_PHONE, hasTouch: true, isMobile: true });
    try {
      const fingerPage = await fingerContext.newPage();
      await fingerPage.goto(`http://localhost:${port}${MIDI_EVIL_ROUTE}`, { waitUntil: "networkidle" });
      const canvasId = await startedMidiEvilCanvas(fingerPage);
      for (const [width, height] of MIDI_EVIL_SMALL_PHONES) {
        await fingerPage.setViewportSize({ width, height });
        await fingerPage.waitForTimeout(500);
        for (const whole of [false, true]) {
          if (whole) await fingerPage.getByRole("button", { name: "Full description" }).tap();
          for (const finding of await midiEvilFingerFindings(fingerPage, canvasId, { whole })) {
            failures.push(`${MIDI_EVIL_ROUTE} (a finger, ${width} by ${height}${whole ? ", Full description open" : ""}): ${finding}`);
          }
        }
        await fingerPage.getByRole("button", { name: "Full description" }).tap();
      }
      const session = await fingerContext.newCDPSession(fingerPage);
      for (const [width, height, insets] of MIDI_EVIL_NOTCHES) {
        await session.send("Emulation.setSafeAreaInsetsOverride", { insets });
        await fingerPage.setViewportSize({ width, height });
        await fingerPage.waitForTimeout(500);
        for (const finding of await midiEvilFingerFindings(fingerPage, canvasId, { insets, phone: Math.min(width, height) < 600 })) {
          failures.push(`${MIDI_EVIL_ROUTE} (a notch, ${width} by ${height}): ${finding}`);
        }
      }
      await session.send("Emulation.setSafeAreaInsetsOverride", { insets: NO_INSETS });
      for (const [width, height] of MIDI_EVIL_SMALL_PHONES) {
        await fingerPage.setViewportSize({ width, height });
        for (const text of ["125%", "150%", "200%"]) {
          await fingerPage.evaluate((size) => { document.documentElement.style.fontSize = size; }, text);
          await fingerPage.waitForTimeout(150);
          for (const finding of await midiEvilHeaderFindings(fingerPage)) {
            failures.push(`${MIDI_EVIL_ROUTE} (${width} by ${height}, text at ${text}): ${finding}`);
          }
        }
      }
      analyzedPages += 1;
    } finally {
      await fingerContext.close();
    }
  }

  // 3. Opened-element scenarios sweep
  for (const { route, seed, label, viewport, fontScale, open, waitFor } of OPENED_ELEMENT_ROUTES) {
    if (only && !route.includes(only)) {
      continue;
    }

    const scenarioContext = await browser.newContext(viewport ? { viewport } : {});
    await scenarioContext.addInitScript((records) => {
      for (const [key, value] of Object.entries(records)) {
        localStorage.setItem(key, value);
      }
      if (!Object.hasOwn(records, "beinsiculous.achievements")) {
        localStorage.setItem("beinsiculous.achievements.profile-prompt", "dismissed");
      }
    }, seed);
    if (fontScale) {
      await scenarioContext.addInitScript((scale) => {
        localStorage.setItem("beinsiculous.a11y", JSON.stringify({ fontScale: scale }));
      }, fontScale);
    }

    const scenarioPage = await scenarioContext.newPage();
    try {
      await scenarioPage.goto(`http://localhost:${port}${route}`, { waitUntil: "networkidle" });
      const openResult = await scenarioPage.evaluate(open);
      if (openResult !== true) {
        failures.push(`${route} (${label} open): failed to open disclosure — ${openResult}`);
        continue;
      }
      try {
        await scenarioPage.waitForSelector(waitFor, { timeout: 5000 });
      } catch {
        failures.push(`${route} (${label} open): did not reach ${waitFor}`);
        continue;
      }

      const isModal = await scenarioPage.evaluate(() => Boolean(document.querySelector("dialog[open]")));
      const expected = await collectExpectedFocusables(scenarioPage, isModal);
      const visited = await walkPageByTab(scenarioPage, expected.length, isModal);
      const findings = keyboardWalkFindings({ expected, visited, isModal });

      if (waitFor.includes("nav-stones") || waitFor.includes("a11y-controls")) {
        const disclosureSelector = waitFor.includes("nav-stones")
          ? "details.nav-stones"
          : "details.a11y-controls";
        const focusedInside = await scenarioPage.evaluate(
          ({ selector, narrowViewport }) => {
            if (narrowViewport) {
              const menu = document.querySelector("details.menu");
              if (menu instanceof HTMLDetailsElement) {
                menu.open = true;
              }
            }
            const disclosure = document.querySelector(selector);
            if (!(disclosure instanceof HTMLDetailsElement)) {
              return false;
            }
            disclosure.open = true;
            const innerControl = disclosure.querySelector("a[href], button:not(:disabled)");
            if (!(innerControl instanceof HTMLElement)) {
              return false;
            }
            innerControl.focus();
            return disclosure.contains(document.activeElement);
          },
          { selector: disclosureSelector, narrowViewport: Boolean(viewport && viewport.width < 640) }
        );

        if (!focusedInside) {
          findings.push(`Escape on ${disclosureSelector}: failed to focus control inside disclosure`);
        } else {
          await scenarioPage.keyboard.press("Escape");
          const escapeState = await scenarioPage.evaluate((selector) => {
            const disclosure = document.querySelector(selector);
            const summary = disclosure?.querySelector(":scope > summary");
            const current = document.activeElement;
            return {
              stillOpen: disclosure instanceof HTMLDetailsElement ? disclosure.open : false,
              focusOnSummary: current === summary,
              activeElement:
                current && current !== document.body && current !== document.documentElement
                  ? {
                      tag: current.tagName.toLowerCase(),
                      id: current.id || "",
                      label: (current.getAttribute("aria-label") || current.textContent || "")
                        .trim()
                        .replace(/\s+/g, " ")
                        .slice(0, 48),
                    }
                  : null,
            };
          }, disclosureSelector);
          findings.push(...escapeDisclosureFindings({ label: disclosureSelector, ...escapeState }));
        }
      } else if (isModal) {
        await scenarioPage.keyboard.press("Escape");
        const stillOpen = await scenarioPage.evaluate(() => Boolean(document.querySelector("dialog[open]")));
        findings.push(...escapeDialogFindings({ label, stillOpen }));
      }

      analyzedPages += 1;
      for (const finding of findings) {
        failures.push(`${route} (${label} open): ${finding}`);
      }
    } finally {
      await scenarioContext.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`keyboard-check FAILED — ${failures.length} finding(s) across ${analyzedPages} page(s):\n`);
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log(`keyboard-check: OK — ${analyzedPages} page(s) and scenario(s) verified`);
