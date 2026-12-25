// Reads where Tong's two tongs stand out of the frames `watchFrames` catches: the only witness that a
// guest's input moved player 2.

/** Installed before the page loads, beside `watchFrames`. */
export function watchTong() {
  // Each tong's grips are the only strong red (left) or cyan (right) in its part of the table.
  const isRed = (red, green, blue) => red > 150 && green < 90 && blue < 110;
  const isCyan = (red, green, blue) => red < 90 && green > 140 && blue > 170;
  function meanRow({ data, height, bytesPerRow, blueFirst }, fromX, toX, matches) {
    let [sum, count] = [0, 0];
    for (let y = 150; y < height - 30; y += 1) {
      for (let x = fromX; x < toX; x += 1) {
        const offset = y * bytesPerRow + x * 4;
        const [first, green, third] = data.subarray(offset, offset + 3);
        if (matches(blueFirst ? third : first, green, blueFirst ? first : third)) { sum += y; count += 1; }
      }
    }
    return count >= 12 ? sum / count : null;
  }

  /** The mean row, from the top of the 800 by 600 frame, of each tong's grips. */
  window.tongRows = async () => {
    const frame = await window.nextGameFrame();
    // Round where each tong starts. The coals to its left are red too, and so is a flame, drawn from x = 193 on.
    return { left: meanRow(frame, 150, 192, isRed), right: meanRow(frame, 500, 700, isCyan) };
  };
}
