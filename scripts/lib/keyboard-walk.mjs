// Pure rules for the keyboard walkthrough gate (scripts/keyboard-check.mjs).
//
// Verifies that Tab visits every focusable element in DOM order with :focus-visible
// matching at each step, and that Escape closes open disclosures and modal dialogs
// while restoring focus where expected.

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
