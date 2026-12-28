// Where the engine puts its on-screen controls, for the browser check that touches them. The rule is
// insiculous_2d's crates/engine_core/src/touch/placement.rs; this is the part of it two phone shapes
// need. A copy that drifts makes the check's fingers miss, so the check fails rather than passes.

export const PHONES = [
  { orientation: 'portrait', viewport: { width: 390, height: 844 } },
  { orientation: 'landscape', viewport: { width: 844, height: 390 } },
];

const MARGIN = 8;
const GAP = 8;
const PAD_SIDE = 132;
const BUTTON_HEIGHT = 48;
const MENU = { width: 72, height: 44 };

/** Each game's buttons in order, whether its pad only goes sideways, and its menus between the
    title and a match, a level card included: Menu on one leaves for the title. */
const GAMES = {
  tong: { buttons: ['action'], aims: true, sticks: true, menusToAMatch: 3 },
  'food-pyramid': { buttons: ['bite', 'open', 'action'], sideways: true, menusToAMatch: 2 },
  'toast-busters': { buttons: ['action'], sideways: true, menusToAMatch: 3 },
  bratdog: { buttons: ['action'], menusToAMatch: 2 },
  meatieroids: { buttons: ['thrust', 'action'], sideways: true, menusToAMatch: 2 },
  'chicken-coop': { buttons: ['action'], menusToAMatch: 2 },
};

function arrangement(box, design, slug) {
  const { buttons, aims = false, menusToAMatch } = GAMES[slug];
  const stack = buttons.length * BUTTON_HEIGHT + (buttons.length - 1) * GAP;
  const bottom = box.y + box.height - MARGIN;
  const right = box.x + box.width - MARGIN - PAD_SIDE;
  const wide = box.width > box.height;
  // The action is the last button of its stack.
  let action;
  let menu;
  let room;
  if (wide) {
    const besideAFullHeightPicture = (box.width - (box.height * design.width) / design.height) / 2;
    const column = Math.min(Math.max(besideAFullHeightPicture, PAD_SIDE + 2 * MARGIN), PAD_SIDE + 8 * MARGIN);
    room = { x: box.x + column, y: box.y, width: box.width - 2 * column, height: box.height };
    menu = { x: box.x + MARGIN + MENU.width / 2, y: box.y + MARGIN + 10 };
    action = aims
      ? { x: right + PAD_SIDE / 2, y: bottom - PAD_SIDE - GAP - 10 }
      : { x: right + PAD_SIDE / 2, y: bottom - 20 };
  } else {
    const height = aims ? PAD_SIDE : Math.max(PAD_SIDE, stack);
    room = { x: box.x, y: box.y, width: box.width, height: box.height - 2 * MARGIN - height };
    menu = { x: box.x + box.width / 2, y: bottom - MENU.height / 2 };
    action = aims ? { x: box.x + box.width / 2, y: bottom - height + 20 } : { x: right + PAD_SIDE / 2, y: bottom - 20 };
  }
  const scale = Math.min(room.width / design.width, room.height / design.height);
  const picture = {
    x: room.x + (room.width - design.width * scale) / 2,
    y: room.y + (room.height - design.height * scale) / 2,
    width: design.width * scale,
    height: design.height * scale,
  };
  const left = { x: box.x + MARGIN + 20, y: bottom - PAD_SIDE / 2 };
  const down = GAMES[slug].sideways ? null : { x: box.x + MARGIN + PAD_SIDE / 2, y: bottom - 20 };
  const moveCenter = { x: box.x + MARGIN + PAD_SIDE / 2, y: bottom - PAD_SIDE / 2 };
  const sticks = Boolean(GAMES[slug].sticks);
  return { action, menu, left, down, moveCenter, sticks, picture, menusToAMatch };
}

/** The controls to touch, in the page's CSS pixels. */
export function controlsOn(box, design, slug) {
  return arrangement(box, design, slug);
}

/** The middle of a pause row. */
export function pauseRow(box, design, slug, row) {
  const { picture } = arrangement(box, design, slug);
  // The six-row pause menu drops its 34-point hint when the full 298-point
  // panel would not fit. Both phone pictures have room for the title.
  const first = picture.height < 298 ? -49 : -66;
  const index = ['resume', 'players', 'settings', 'restart'].indexOf(row);
  if (index < 0) throw new Error(`Unknown pause row ${row}`);
  return { x: picture.x + picture.width / 2, y: picture.y + picture.height / 2 + first + index * 30 };
}

/** A second human adds a Seat row above Look and Gear, and a site profile adds Code and Color. Use the actual
    button order and the same card inset, heading and row height as Players. */
export function gearOnPause(picture, index) {
  if (index < 1 || index > 4) throw new Error(`Unexpected Gear row ${index}`);
  return { x: picture.x + picture.width * 0.65, y: picture.y + 6 + 52 + 34 * index + 16 };
}
