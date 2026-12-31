// Where the dots of the graph sit: a small spring layout with no dependency, run once at build time so
// the page arrives already settled, and again in the browser while a dot is being dragged. It imports
// nothing, so the same file serves both. Positions are in the graph's own units; the page scales them.

export interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Held where it is: the dot under a finger. */
  pinned: boolean;
}

export interface Spring {
  a: number;
  b: number;
  /** How much the two have to do with each other; more pulls them closer and harder. */
  weight: number;
}

const REPULSION = 42000;
const CLOSEST_COMFORTABLE = 96;
const PULL_TO_THE_MIDDLE = 0.012;
const FRICTION = 0.62;
/** No dot moves further than this in one moment, so a doctor tied to a hundred others cannot be flung out. */
const FASTEST = 30;

/** A case worked together pulls as hard as this many episodes shared. */
const EPISODES_A_CASE_IS_WORTH = 4;

/** The spring between two doctors. Family, or a connection M typed, counts as twenty episodes, so they sit close. */
export function springOf(a: number, b: number, episodes: number, cases: number, connected: boolean): Spring {
  return { a, b, weight: episodes + cases * EPISODES_A_CASE_IS_WORTH + (connected ? 20 : 0) };
}

/** One person in common pulls two places together as hard as this many episodes pull two doctors. */
const EPISODES_A_SHARED_PERSON_IS_WORTH = 4;

/** The spring between two places with that many people in common. */
export function springOfPlaces(a: number, b: number, shared: number): Spring {
  return { a, b, weight: shared * EPISODES_A_SHARED_PERSON_IS_WORTH };
}

/** Dots start on a sunflower spiral, in list order, so the same data always settles the same way. */
export function startingBodies(count: number): Body[] {
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  return Array.from({ length: count }, (_, index) => {
    const distance = 60 * Math.sqrt(index + 1);
    return { x: distance * Math.cos(index * goldenAngle), y: distance * Math.sin(index * goldenAngle), vx: 0, vy: 0, pinned: false };
  });
}

/** One moment of the layout. heat runs from 1 (everything moves freely) down to 0 (still). */
export function tick(bodies: Body[], springs: Spring[], heat: number): void {
  for (let first = 0; first < bodies.length; first += 1) {
    const one = bodies[first];
    for (let second = first + 1; second < bodies.length; second += 1) {
      const other = bodies[second];
      let deltaX = other.x - one.x;
      let deltaY = other.y - one.y;
      let distance = Math.hypot(deltaX, deltaY);
      if (distance < 1) {
        // Two dots on one spot have no direction to part in, so they are given one that depends only on which they are.
        deltaX = Math.cos(first + second);
        deltaY = Math.sin(first + second);
        distance = 1;
      }
      let push = REPULSION / (distance * distance);
      if (distance < CLOSEST_COMFORTABLE) push += (CLOSEST_COMFORTABLE - distance) * 0.5;
      const pushX = (deltaX / distance) * push * heat;
      const pushY = (deltaY / distance) * push * heat;
      one.vx -= pushX;
      one.vy -= pushY;
      other.vx += pushX;
      other.vy += pushY;
    }
  }
  // A doctor tied to many is pulled by each of them a little, not by all of them at full strength: without
  // this the main cast, tied to nearly everyone, collapses into one spot and throws the rest outward.
  const tiesOf = new Array<number>(bodies.length).fill(0);
  for (const spring of springs) {
    tiesOf[spring.a] += 1;
    tiesOf[spring.b] += 1;
  }
  for (const spring of springs) {
    const one = bodies[spring.a];
    const other = bodies[spring.b];
    const deltaX = other.x - one.x;
    const deltaY = other.y - one.y;
    const distance = Math.hypot(deltaX, deltaY) || 1;
    const closeness = Math.log(1 + spring.weight);
    const restLength = Math.max(150, 400 - 52 * closeness);
    const shared = 1 + Math.max(tiesOf[spring.a], tiesOf[spring.b]) / 10;
    const pull = ((distance - restLength) * 0.012 * closeness * heat) / shared;
    one.vx += (deltaX / distance) * pull;
    one.vy += (deltaY / distance) * pull;
    other.vx -= (deltaX / distance) * pull;
    other.vy -= (deltaY / distance) * pull;
  }
  for (const body of bodies) {
    if (body.pinned) {
      body.vx = 0;
      body.vy = 0;
      continue;
    }
    body.vx = (body.vx - body.x * PULL_TO_THE_MIDDLE * heat) * FRICTION;
    body.vy = (body.vy - body.y * PULL_TO_THE_MIDDLE * heat) * FRICTION;
    const speed = Math.hypot(body.vx, body.vy);
    if (speed > FASTEST) {
      body.vx *= FASTEST / speed;
      body.vy *= FASTEST / speed;
    }
    body.x += body.vx;
    body.y += body.vy;
  }
}

/** The bodies after the layout has cooled from hot to still. */
export function settled(count: number, springs: Spring[], moments = 400): Body[] {
  const bodies = startingBodies(count);
  for (let moment = 0; moment < moments; moment += 1) {
    tick(bodies, springs, 1 - moment / moments);
  }
  return bodies;
}
