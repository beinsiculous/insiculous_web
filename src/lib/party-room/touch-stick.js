// Floating analogue thumbstick math and DOM pointer binding for /join/.
//
// DRY twin: insiculous_2d/crates/engine_core/src/touch/stick.rs.
// Shared gesture fixtures: tests/fixtures/touch-stick-v1/gestures.json
// (mirrored at insiculous_2d/crates/engine_core/fixtures/touch-stick-v1/gestures.json).
//
// Separating logicalOrigin from visualAnchor ensures landing near any edge or corner
// produces neutral (0, 0) output until the thumb drags past STICK_DEAD_ZONE.

export const STICK_DEAD_ZONE = 0.18;
export const STICK_RING_FRACTION = 0.35;
export const STICK_PUCK_FRACTION = 0.145;

function clampWithin(value, low, high) {
  if (low > high) return (low + high) * 0.5;
  if (value < low) return low;
  if (value > high) return high;
  return value;
}

function clampPoint(point, bounds, inset) {
  return {
    x: clampWithin(point.x, bounds.x + inset, bounds.x + bounds.width - inset),
    y: clampWithin(point.y, bounds.y + inset, bounds.y + bounds.height - inset),
  };
}

export function stickRadii(bounds) {
  const shortestSide = Math.max(1, Math.min(bounds.width, bounds.height));
  const ringRadius = shortestSide * STICK_RING_FRACTION;
  const puckRadius = shortestSide * STICK_PUCK_FRACTION;
  const travelRadius = Math.max(1, ringRadius - puckRadius);
  return { ringRadius, puckRadius, travelRadius };
}

export function evaluateFloatingStick(bounds, currentOrigin, fingerPoint, aim = false) {
  const { ringRadius, puckRadius, travelRadius } = stickRadii(bounds);
  let logicalOrigin = currentOrigin ?? clampPoint(fingerPoint, bounds, 0);
  const rawOffsetX = fingerPoint.x - logicalOrigin.x;
  const rawOffsetY = fingerPoint.y - logicalOrigin.y;
  const rawLength = Math.hypot(rawOffsetX, rawOffsetY);

  // The aim origin stays under the initial contact even after overshooting the ring.
  if (!aim && rawLength > travelRadius) {
    const scale = travelRadius / rawLength;
    logicalOrigin = clampPoint(
      {
        x: fingerPoint.x - rawOffsetX * scale,
        y: fingerPoint.y - rawOffsetY * scale,
      },
      bounds,
      0
    );
  }

  const offsetX = fingerPoint.x - logicalOrigin.x;
  const offsetY = fingerPoint.y - logicalOrigin.y;
  const offsetLength = Math.hypot(offsetX, offsetY);
  const clampScale = offsetLength > travelRadius ? travelRadius / offsetLength : 1;
  const clampedOffsetX = offsetX * clampScale;
  const clampedOffsetY = offsetY * clampScale;
  const clampedLength = offsetLength * clampScale;

  const visualAnchor = clampPoint(logicalOrigin, bounds, ringRadius);
  const visualPuck = {
    x: visualAnchor.x + clampedOffsetX,
    y: visualAnchor.y + clampedOffsetY,
  };

  const distance = clampedLength / travelRadius;
  let aimX = 0;
  let aimY = 0;
  let deflected = false;
  if (distance > STICK_DEAD_ZONE && clampedLength > 0) {
    const scaled = Math.min(1, (distance - STICK_DEAD_ZONE) / (1 - STICK_DEAD_ZONE));
    // Screen coordinates increase downward while engine axes treat +Y as up.
    aimX = (clampedOffsetX / clampedLength) * scaled;
    aimY = -(clampedOffsetY / clampedLength) * scaled;
    deflected = true;
  }

  return {
    logicalOrigin,
    visualAnchor,
    visualPuck,
    ringRadius,
    puckRadius,
    travelRadius,
    axes: [aimX, aimY],
    deflected,
  };
}

/**
 * Attach single-owner floating stick pointer handling to `stickElement`.
 * Calls `setPointerCapture`, guards against mouse releases outside the box with
 * window-level listeners and `event.buttons === 0`, and evaluates the final
 * `pointerup` endpoint before releasing ownership.
 */
export function bindFloatingStickElement(
  stickElement,
  { windowTarget = null, latchEngagement = false, onChange, onRelease }
) {
  const wellElement = stickElement.querySelector?.('.pad-stick-well') ?? null;
  const puckElement = stickElement.querySelector?.('.pad-stick-puck') ?? null;

  let activePointerId = null;
  let logicalOrigin = null;
  let engaged = false;
  let destroyed = false;
  let lastMoveEvent = null;

  function clearVisuals() {
    if (stickElement.dataset) stickElement.dataset.active = 'false';
    if (wellElement?.style) {
      wellElement.style.left = '';
      wellElement.style.top = '';
      wellElement.style.width = '';
      wellElement.style.height = '';
    }
    if (puckElement?.style) {
      puckElement.style.left = '';
      puckElement.style.top = '';
      puckElement.style.width = '';
      puckElement.style.height = '';
    }
  }

  function applyVisuals(sample, bounds) {
    if (stickElement.dataset) {
      stickElement.dataset.active = engaged || sample.deflected ? 'true' : 'false';
    }
    if (wellElement?.style) {
      const diameter = sample.ringRadius * 2;
      wellElement.style.left = `${sample.visualAnchor.x - bounds.x}px`;
      wellElement.style.top = `${sample.visualAnchor.y - bounds.y}px`;
      wellElement.style.width = `${diameter}px`;
      wellElement.style.height = `${diameter}px`;
    }
    if (puckElement?.style) {
      const diameter = sample.puckRadius * 2;
      puckElement.style.left = `${sample.visualPuck.x - bounds.x}px`;
      puckElement.style.top = `${sample.visualPuck.y - bounds.y}px`;
      puckElement.style.width = `${diameter}px`;
      puckElement.style.height = `${diameter}px`;
    }
  }

  function readBounds() {
    const rect = stickElement.getBoundingClientRect();
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  }

  function finishOwner(pointerId, finalEvent, evaluateFinalPoint, interrupted = !evaluateFinalPoint) {
    if (activePointerId !== pointerId) return false;
    if (evaluateFinalPoint && finalEvent) {
      const bounds = readBounds();
      const sample = evaluateFloatingStick(bounds, logicalOrigin, {
        x: finalEvent.clientX,
        y: finalEvent.clientY,
      }, latchEngagement);
      logicalOrigin = sample.logicalOrigin;
      engaged = latchEngagement ? (engaged || sample.deflected) : sample.deflected;
      applyVisuals(sample, bounds);
      onChange?.(pointerId, sample.axes[0], sample.axes[1], engaged);
    }
    activePointerId = null;
    logicalOrigin = null;
    engaged = false;
    lastMoveEvent = null;
    clearVisuals();
    onRelease?.(pointerId, interrupted);
    return true;
  }

  const handlePointerDown = (event) => {
    if (destroyed || activePointerId !== null) return;
    if (typeof event.button === 'number' && event.button !== 0) return;
    event.preventDefault?.();
    activePointerId = event.pointerId;
    logicalOrigin = null;
    engaged = false;
    try {
      stickElement.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic events or detached nodes may refuse capture; window listeners still finish.
    }
    const bounds = readBounds();
    const sample = evaluateFloatingStick(bounds, null, { x: event.clientX, y: event.clientY });
    logicalOrigin = sample.logicalOrigin;
    engaged = sample.deflected;
    applyVisuals(sample, bounds);
    onChange?.(event.pointerId, sample.axes[0], sample.axes[1], engaged);
  };

  const handlePointerMove = (event) => {
    if (destroyed || event.pointerId !== activePointerId || event === lastMoveEvent) return;
    lastMoveEvent = event;
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      finishOwner(event.pointerId, event, false, false);
      return;
    }
    const bounds = readBounds();
    const sample = evaluateFloatingStick(bounds, logicalOrigin, { x: event.clientX, y: event.clientY }, latchEngagement);
    logicalOrigin = sample.logicalOrigin;
    engaged = latchEngagement ? (engaged || sample.deflected) : sample.deflected;
    applyVisuals(sample, bounds);
    onChange?.(event.pointerId, sample.axes[0], sample.axes[1], engaged);
  };

  const handlePointerUp = (event) => {
    if (event.pointerId !== activePointerId) return;
    finishOwner(event.pointerId, event, true);
  };

  const handlePointerCancel = (event) => {
    if (event.pointerId !== activePointerId) return;
    finishOwner(event.pointerId, event, false);
  };

  const handleLostCapture = (event) => {
    if (event.pointerId !== activePointerId) return;
    finishOwner(event.pointerId, event, false);
  };

  stickElement.addEventListener('pointerdown', handlePointerDown);
  stickElement.addEventListener('pointermove', handlePointerMove);
  stickElement.addEventListener('pointerup', handlePointerUp);
  stickElement.addEventListener('pointercancel', handlePointerCancel);
  stickElement.addEventListener('lostpointercapture', handleLostCapture);
  windowTarget?.addEventListener?.('pointermove', handlePointerMove, { capture: true });
  windowTarget?.addEventListener?.('pointerup', handlePointerUp, { capture: true });
  windowTarget?.addEventListener?.('pointercancel', handlePointerCancel, { capture: true });

  return {
    releasePointer(pointerId) {
      return finishOwner(pointerId, null, false);
    },
    reset() {
      activePointerId = null;
      logicalOrigin = null;
      engaged = false;
      lastMoveEvent = null;
      clearVisuals();
    },
    destroy() {
      destroyed = true;
      activePointerId = null;
      logicalOrigin = null;
      engaged = false;
      lastMoveEvent = null;
      clearVisuals();
      stickElement.removeEventListener?.('pointerdown', handlePointerDown);
      stickElement.removeEventListener?.('pointermove', handlePointerMove);
      stickElement.removeEventListener?.('pointerup', handlePointerUp);
      stickElement.removeEventListener?.('pointercancel', handlePointerCancel);
      stickElement.removeEventListener?.('lostpointercapture', handleLostCapture);
      windowTarget?.removeEventListener?.('pointermove', handlePointerMove, { capture: true });
      windowTarget?.removeEventListener?.('pointerup', handlePointerUp, { capture: true });
      windowTarget?.removeEventListener?.('pointercancel', handlePointerCancel, { capture: true });
    },
  };
}
