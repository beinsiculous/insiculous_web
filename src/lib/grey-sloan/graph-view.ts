// A graph in the browser: looking about it, dragging a dot, picking one out and the slider that thins its
// lines. Both graphs use it, the doctors' and the places'; what a picked dot says is each page's own. It
// finds the markup GreySloanGraph.astro writes, by its ids.
import { tick } from './layout';
import type { Body, Spring } from './layout';

export interface GraphTie {
  a: number;
  b: number;
  spring: Spring;
  /** Drawn wherever the slider is. */
  always: boolean;
  /** What the slider is held against: the line shows from this many. */
  measure: number;
  /** A line of family, which the family tick box turns back into the line the two would have without it:
   *  alwaysWithoutFamily says whether that one is drawn wherever the slider is. */
  family?: boolean;
  alwaysWithoutFamily?: boolean;
}

export interface GraphLooking {
  /** Whether the line of that tie is drawn at the slider's setting. */
  tieShows(index: number): boolean;
  pick(index: number | null): void;
}

export interface GraphOptions {
  left: number;
  top: number;
  shownFrom: number;
  dots: { slug: string; x: number; y: number }[];
  /** In the order of the lines in the markup. */
  ties: GraphTie[];
  /** The slider's value in words: '40 episodes'. */
  saidFrom(shownFrom: number): string;
  /** Says what there is to say of the picked dot, or clears it for null. Called again when the slider moves. */
  tell(picked: number | null, looking: GraphLooking): void;
}

export function graphView(options: GraphOptions): { pickBySlug(slug: string): void } {
  const view = document.getElementById('graph')!;
  const world = view.querySelector<HTMLElement>('.world')!;
  const dots = [...world.querySelectorAll<HTMLAnchorElement>('.dot')];
  const lines = [...world.querySelectorAll<SVGLineElement>('line')];
  const fromSlider = document.getElementById('graph-from') as HTMLInputElement;
  const fromSaid = document.getElementById('graph-from-said')!;
  /** Only a graph with family in it has the tick box. */
  const familyBox = document.getElementById('graph-family') as HTMLInputElement | null;
  const familyWidths = lines.map((line) => line.getAttribute('stroke-width'));
  const bodies: Body[] = options.dots.map((dot) => ({ x: dot.x, y: dot.y, vx: 0, vy: 0, pinned: false }));
  const springs = options.ties.map((tie) => tie.spring);
  const stillness = matchMedia('(prefers-reduced-motion: reduce)');

  let scale = 1;
  let panX = 0;
  let panY = 0;
  let shownFrom = options.shownFrom;
  let picked: number | null = null;

  view.classList.add('alive');
  for (const picture of world.querySelectorAll('img')) picture.draggable = false;

  // ---- what is drawn ----

  const familyShows = () => familyBox?.checked ?? true;
  const tieShows = (index: number) => {
    const tie = options.ties[index];
    const always = tie.family && !familyShows() ? Boolean(tie.alwaysWithoutFamily) : tie.always;
    return always || tie.measure >= shownFrom;
  };

  function drawFamily() {
    options.ties.forEach((tie, index) => {
      if (!tie.family) return;
      lines[index].classList.toggle('family', familyShows());
      lines[index].classList.toggle(lines[index].dataset.plainKind!, !familyShows());
      lines[index].setAttribute('stroke-width', familyShows() ? familyWidths[index]! : lines[index].dataset.plainWidth!);
    });
  }

  function drawLinesAndDots() {
    const around = new Set<number>();
    options.ties.forEach(({ a, b }, index) => {
      const touchesPicked = picked === null || a === picked || b === picked;
      const shows = tieShows(index) && touchesPicked;
      lines[index].style.display = shows ? '' : 'none';
      if (shows && picked !== null) around.add(a === picked ? b : a);
    });
    view.classList.toggle('one-picked', picked !== null);
    dots.forEach((dot, index) => {
      dot.classList.toggle('picked', index === picked);
      dot.classList.toggle('faded', picked !== null && index !== picked && !around.has(index));
    });
  }

  function place() {
    bodies.forEach((body, index) => {
      dots[index].style.left = `${(body.x - options.left).toFixed(1)}px`;
      dots[index].style.top = `${(body.y - options.top).toFixed(1)}px`;
    });
    options.ties.forEach(({ a, b }, index) => {
      if (lines[index].style.display === 'none') return;
      lines[index].setAttribute('x1', (bodies[a].x - options.left).toFixed(1));
      lines[index].setAttribute('y1', (bodies[a].y - options.top).toFixed(1));
      lines[index].setAttribute('x2', (bodies[b].x - options.left).toFixed(1));
      lines[index].setAttribute('y2', (bodies[b].y - options.top).toFixed(1));
    });
  }

  function pick(index: number | null) {
    picked = index;
    drawLinesAndDots();
    place();
    options.tell(picked, looking);
  }

  const looking: GraphLooking = { tieShows, pick };

  // ---- where the visitor is looking ----

  function look() {
    world.style.transform = `translate(${panX.toFixed(1)}px, ${panY.toFixed(1)}px) scale(${scale.toFixed(4)})`;
    view.classList.toggle('far', scale < 0.5);
  }

  const widestScale = () => Math.min(view.clientWidth / world.offsetWidth, view.clientHeight / world.offsetHeight);

  function showAll() {
    scale = widestScale();
    panX = (view.clientWidth - world.offsetWidth * scale) / 2;
    panY = (view.clientHeight - world.offsetHeight * scale) / 2;
    look();
  }

  /** Changes the scale while the point of the graph under (viewX, viewY) stays under it. */
  function zoomAbout(viewX: number, viewY: number, factor: number) {
    const next = Math.min(2.5, Math.max(widestScale() * 0.7, scale * factor));
    panX = viewX - ((viewX - panX) / scale) * next;
    panY = viewY - ((viewY - panY) / scale) * next;
    scale = next;
    look();
  }

  function centreOn(index: number) {
    scale = Math.max(scale, 0.9);
    panX = view.clientWidth / 2 - (bodies[index].x - options.left) * scale;
    panY = view.clientHeight / 2 - (bodies[index].y - options.top) * scale;
    look();
  }

  // ---- the web moving while a dot is dragged ----

  let heat = 0;
  let moving = false;
  let held: number | null = null;

  function move() {
    if (heat < 0.03) {
      moving = false;
      return;
    }
    tick(bodies, springs, heat);
    if (held === null) heat *= 0.93;
    place();
    requestAnimationFrame(move);
  }

  function warm(to: number) {
    heat = to;
    if (!moving) {
      moving = true;
      requestAnimationFrame(move);
    }
  }

  // ---- fingers and the mouse ----

  const fingers = new Map<number, { x: number; y: number }>();
  let pressedOn: number | null = null;
  let pressedAt = { x: 0, y: 0 };
  let travelled = false;
  let justDragged = false;

  const inView = (event: PointerEvent | WheelEvent) => {
    const frame = view.getBoundingClientRect();
    return { x: event.clientX - frame.left, y: event.clientY - frame.top };
  };

  view.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    fingers.set(event.pointerId, inView(event));
    const dot = (event.target as Element).closest('.dot');
    pressedOn = fingers.size === 1 && dot ? dots.indexOf(dot as HTMLAnchorElement) : null;
    pressedAt = inView(event);
    travelled = false;
    justDragged = false;
  });

  addEventListener('pointermove', (event) => {
    const before = fingers.get(event.pointerId);
    if (!before) return;
    const now = inView(event);
    if (fingers.size === 2) {
      const other = [...fingers.entries()].find(([id]) => id !== event.pointerId)![1];
      const spreadBefore = Math.hypot(before.x - other.x, before.y - other.y) || 1;
      const spreadNow = Math.hypot(now.x - other.x, now.y - other.y) || 1;
      zoomAbout((now.x + other.x) / 2, (now.y + other.y) / 2, spreadNow / spreadBefore);
      travelled = true;
    } else if (travelled || Math.hypot(now.x - pressedAt.x, now.y - pressedAt.y) > 6) {
      travelled = true;
      if (pressedOn !== null) {
        held = pressedOn;
        bodies[held].pinned = true;
        bodies[held].x = (now.x - panX) / scale + options.left;
        bodies[held].y = (now.y - panY) / scale + options.top;
        warm(0.45);
      } else {
        panX += now.x - before.x;
        panY += now.y - before.y;
        look();
      }
    }
    fingers.set(event.pointerId, now);
  });

  function letGo(event: PointerEvent) {
    if (!fingers.delete(event.pointerId)) return;
    if (held !== null) {
      bodies[held].pinned = false;
      held = null;
      heat = stillness.matches ? 0 : heat;
    }
    justDragged = travelled;
    if (!travelled && pressedOn === null && event.type === 'pointerup' && !(event.target as Element).closest('.dot')) pick(null);
  }
  addEventListener('pointerup', letGo);
  addEventListener('pointercancel', letGo);

  view.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const at = inView(event);
      zoomAbout(at.x, at.y, event.deltaY < 0 ? 1.15 : 1 / 1.15);
    },
    { passive: false },
  );

  dots.forEach((dot, index) => {
    // A first tap picks the dot out; a second, or Enter from the keyboard, follows its link.
    dot.addEventListener('click', (event) => {
      if (justDragged) {
        event.preventDefault();
        justDragged = false;
      } else if (event.detail > 0 && picked !== index) {
        event.preventDefault();
        pick(index);
      }
    });
    dot.addEventListener('focus', () => {
      if (picked !== index && dot.matches(':focus-visible')) pick(index);
    });
  });

  // ---- the controls ----

  fromSlider.addEventListener('input', () => {
    shownFrom = Number(fromSlider.value);
    fromSaid.textContent = options.saidFrom(shownFrom);
    drawLinesAndDots();
    place();
    options.tell(picked, looking);
  });

  familyBox?.addEventListener('change', () => {
    drawFamily();
    drawLinesAndDots();
    place();
    options.tell(picked, looking);
  });

  function pickBySlug(slug: string) {
    const index = options.dots.findIndex((dot) => dot.slug === slug);
    if (index < 0) return;
    pick(index);
    centreOn(index);
  }

  const middle = () => [view.clientWidth / 2, view.clientHeight / 2] as const;
  document.getElementById('graph-in')!.addEventListener('click', () => zoomAbout(...middle(), 1.4));
  document.getElementById('graph-out')!.addEventListener('click', () => zoomAbout(...middle(), 1 / 1.4));
  document.getElementById('graph-fit')!.addEventListener('click', showAll);

  const pickFromAddress = () => pickBySlug(decodeURIComponent(location.hash.slice(1)));
  addEventListener('hashchange', pickFromAddress);
  addEventListener('resize', () => look());

  // A browser keeps a tick box as it was left when the page is loaded again.
  if (!familyShows()) {
    drawFamily();
    drawLinesAndDots();
  }
  showAll();
  if (location.hash) pickFromAddress();
  return { pickBySlug };
}
