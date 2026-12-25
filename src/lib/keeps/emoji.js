// The emoji a fort gives a row, read from the cell of its `Emoji` column. A wheel shows it in the row's
// slice, where it would otherwise show a number.

// A browser without the segmenter reads no emoji at all, and its wheels keep their numbers.
const ONE_AT_A_TIME = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
const A_FLAG = /^\p{Regional_Indicator}{2}$/u;
const A_KEYCAP = /^[0-9#*]\u{FE0F}?\u{20E3}$/u;
const STARTS_WITH_A_PICTOGRAPH = /^\p{Extended_Pictographic}/u;
/** The longest emoji joined from several, a family of four with skin tones, is under this many code
 *  units. Longer is a chain someone joined by hand, which is drawn as its parts side by side. */
const LONGEST_EMOJI = 28;
/** The marks that only say whether to draw an emoji in colour: two cells that differ by one hold the
 *  same emoji. */
const PRESENTATION_MARKS = /[\u{FE0E}\u{FE0F}]/gu;

/** The emoji a cell holds, or null: the cell must be one whole emoji and nothing else. A word in the
 *  column is not a picture for a slice, and neither is half a flag. */
export function emojiOfCell(value) {
  if (typeof value !== "string" || ONE_AT_A_TIME === null) return null;
  const written = value.trim();
  if (A_FLAG.test(written) || A_KEYCAP.test(written)) return written;
  const isOnePictograph = STARTS_WITH_A_PICTOGRAPH.test(written) && written.length <= LONGEST_EMOJI && [...ONE_AT_A_TIME.segment(written)].length === 1;
  return isOnePictograph ? written : null;
}

/** The emojis for a wheel's slices, one each, or null: every slice must have one and no two may share
 *  one, because the emoji is what tells a slice from its neighbour and ties it to its line in the key. */
export function emojisForSlices(emojis) {
  if (emojis.length === 0 || emojis.some((emoji) => emoji === null || emoji === undefined)) return null;
  const told = new Set(emojis.map((emoji) => emoji.replace(PRESENTATION_MARKS, "")));
  return told.size === emojis.length ? emojis : null;
}
