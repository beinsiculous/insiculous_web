// Pure rules for the keyboard walkthrough gate (scripts/keyboard-check.mjs).
//
// Verifies that Tab visits every focusable element in DOM order with :focus-visible
// matching at each step, that Escape closes open disclosures and modal dialogs
// while restoring focus where expected, that an editor's canvas keeps one height as
// the focus moves between its stops, and that each stop's name, role and state stay in sight.

export const FOCUSABLE_SELECTOR =
  "a[href], button:not(:disabled), input:not(:disabled):not([type=hidden]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]";

/** Format a recorded DOM or focused element for human-readable failure output. */
export function formatStepElement(element) {
  const tagName = element.tag || "element";
  const identifier = element.id ? `#${element.id}` : "";
  const label = element.label ? ` "${element.label}"` : "";
  return `<${tagName}${identifier}${label}>`;
}

/**
 * Check a recorded Tab walk against the expected DOM-ordered focusable list.
 *
 * Returns an array of human-readable failure descriptions (empty when compliant).
 */
export function keyboardWalkFindings({ expected, visited, isModal = false }) {
  if (expected.length === 0) {
    return ["no focusable elements found"];
  }

  const findings = [];
  const unexpectedSteps = [];
  const visitedIndices = new Set();

  for (let stepIndex = 0; stepIndex < visited.length; stepIndex += 1) {
    const visitedStep = visited[stepIndex];
    if (visitedStep.focusVisible !== true) {
      findings.push(
        `step ${stepIndex + 1} (${formatStepElement(visitedStep)}): focused without matching :focus-visible`
      );
    }
    if (visitedStep.index === -1) {
      unexpectedSteps.push(stepIndex);
      findings.push(
        `step ${stepIndex + 1} (${formatStepElement(visitedStep)}): unexpected focusable element outside DOM order list`
      );
    } else {
      visitedIndices.add(visitedStep.index);
    }
  }

  const missingElements = [];
  for (const expectedElement of expected) {
    if (!visitedIndices.has(expectedElement.index)) {
      missingElements.push(expectedElement);
      findings.push(
        `unreachable by Tab: ${formatStepElement(expectedElement)} (DOM position ${expectedElement.index + 1})`
      );
    }
  }

  if (unexpectedSteps.length === 0 && missingElements.length === 0 && visited.length === expected.length) {
    if (!isModal) {
      for (let stepIndex = 0; stepIndex < expected.length; stepIndex += 1) {
        if (visited[stepIndex].index !== stepIndex) {
          findings.push(
            `step ${stepIndex + 1}: Tab order diverged from DOM order — expected ${formatStepElement(expected[stepIndex])}, got ${formatStepElement(visited[stepIndex])}`
          );
          break;
        }
      }
    } else {
      // showModal() autofocuses an initial element inside the dialog, so the Tab walk wraps
      // around once from DOM index 0 to cover every element in the modal cycle.
      const startPosition = visited.findIndex((step) => step.index === 0);
      if (startPosition !== -1) {
        const rotated = [...visited.slice(startPosition), ...visited.slice(0, startPosition)];
        for (let position = 0; position < expected.length; position += 1) {
          if (rotated[position].index !== position) {
            const originalStep = ((startPosition + position) % visited.length) + 1;
            findings.push(
              `step ${originalStep}: modal Tab order diverged from DOM order — expected ${formatStepElement(expected[position])}, got ${formatStepElement(rotated[position])}`
            );
            break;
          }
        }
      }
    }
  }

  return findings;
}

/** Check that Escape closed a disclosure and returned focus to its summary element. */
export function escapeDisclosureFindings({ label, stillOpen, focusOnSummary, activeElement }) {
  const findings = [];
  if (stillOpen) {
    findings.push(`Escape on ${label}: disclosure remained open`);
  }
  if (!focusOnSummary) {
    const landing = activeElement ? formatStepElement(activeElement) : "nothing";
    findings.push(`Escape on ${label}: focus did not return to summary (landed on ${landing})`);
  }
  return findings;
}

/** Check that Escape closed an open modal dialog. */
export function escapeDialogFindings({ label, stillOpen }) {
  if (stillOpen) {
    return [`Escape on ${label}: dialog remained open`];
  }
  return [];
}

/**
 * Check that an editor canvas kept one height across a walk of its stops while the description
 * under it changed length. Each stop is `{ canvasHeight, textLines, text }`: the canvas's height in
 * pixels, the number of lines the description's text takes, and the text. A walk whose
 * descriptions all took the same number of lines is reported too: it cannot show the height held.
 */
export function editorHeightFindings(stops) {
  if (stops.length === 0) {
    return ["the walk measured no stop of the editor"];
  }

  const findings = [];
  const describe = (stop) =>
    `"${stop.text.slice(0, 60)}" (${stop.textLines} line${stop.textLines === 1 ? "" : "s"})`;
  const lineCounts = new Set(stops.map((stop) => stop.textLines));
  if (lineCounts.size < 2) {
    findings.push(
      `every description took ${stops[0].textLines} line${stops[0].textLines === 1 ? "" : "s"}, so the walk cannot show the canvas holding its height as a description grows`
    );
  }
  const first = stops[0];
  const moved = stops.find((stop) => stop.canvasHeight !== first.canvasHeight);
  if (moved) {
    findings.push(
      `the canvas was ${first.canvasHeight}px high at ${describe(first)} and ${moved.canvasHeight}px at ${describe(moved)}: the description under it moved it`
    );
  }
  return findings;
}

/**
 * Check that every stop's first sentence — its name, role and state, the description's text up to
 * the first ". " — is wholly in sight: it takes no more lines than the current element shows. Each
 * stop is `{ text, firstSentenceLines, shownLines }`. One finding per stop whose first sentence is
 * clipped.
 */
export function firstSentenceFindings(stops) {
  return stops
    .filter((stop) => stop.firstSentenceLines > stop.shownLines)
    .map(
      (stop) =>
        `"${stop.text.slice(0, 60)}": its name, role and state take ${stop.firstSentenceLines} lines and the current element shows ${stop.shownLines}`
    );
}
