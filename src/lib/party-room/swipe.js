// Shared with engine_core/src/touch/swipe.rs via the touch-stick-v1 fixtures.
import { REMOTE_ACTION } from './protocol.js';

const { MOVE_UP, MOVE_DOWN, MOVE_LEFT, MOVE_RIGHT } = REMOTE_ACTION;

export function sampleSwipe(contact, clientX, clientY) {
  const across = clientX - contact.x;
  const along = clientY - contact.y;
  if (Math.max(Math.abs(across), Math.abs(along)) < 18) return;
  contact.x = clientX;
  contact.y = clientY;
  const [direction, reverse] = Math.abs(across) > Math.abs(along)
    ? (across < 0 ? [MOVE_LEFT, MOVE_RIGHT] : [MOVE_RIGHT, MOVE_LEFT])
    : (along < 0 ? [MOVE_UP, MOVE_DOWN] : [MOVE_DOWN, MOVE_UP]);
  if (contact.mask !== reverse) contact.mask = direction;
}

/** The video and the inset control share one owner, chosen by movement. */
export function bindSwipes(surfaces, windowTarget, onChange, onReset) {
  const contacts = new Map();
  let owner = null;
  const listeners = [];
  function listen(element, type, handler) {
    element.addEventListener(type, handler);
    listeners.push(() => element.removeEventListener(type, handler));
  }
  function releasePointer(pointerId) {
    contacts.delete(pointerId);
    if (owner === pointerId) {
      owner = null;
      onChange(pointerId, 0);
    }
  }
  function move({ pointerId, clientX, clientY, type, pointerType, buttons }) {
    if (type === 'pointermove' && pointerType === 'mouse' && buttons === 0) {
      releasePointer(pointerId);
      return;
    }
    const contact = contacts.get(pointerId);
    if (!contact) return;
    if (owner !== null && owner !== pointerId) {
      contact.x = clientX;
      contact.y = clientY;
      return;
    }
    const previous = contact.mask;
    sampleSwipe(contact, clientX, clientY);
    if (contact.mask !== previous) {
      owner = pointerId;
      onChange(pointerId, contact.mask);
    }
  }
  function reset() {
    onReset();
    owner = null;
    contacts.clear();
  }
  for (const surface of surfaces) {
    surface.dataset.swipe = 'true';
    listen(surface, 'pointerdown', event => {
      if (event.button !== 0) return;
      const { pointerId, clientX, clientY } = event;
      releasePointer(pointerId);
      contacts.set(pointerId, { x: clientX, y: clientY, mask: 0 });
      try { surface.setPointerCapture(pointerId); } catch { /* Window handles uncaptured lifts. */ }
      event.preventDefault();
    });
    listen(surface, 'lostpointercapture', event => releasePointer(event.pointerId));
  }
  listen(windowTarget, 'pointermove', move);
  listen(windowTarget, 'pointerup', event => {
    if (contacts.has(event.pointerId)) move(event);
    releasePointer(event.pointerId);
  });
  listen(windowTarget, 'pointercancel', event => releasePointer(event.pointerId));
  return {
    reset, releasePointer,
    destroy() {
      reset();
      for (const remove of listeners) remove();
      for (const surface of surfaces) delete surface.dataset.swipe;
    },
  };
}
