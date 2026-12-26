// Reads where Tong's two tongs stand out of the frames `watchFrames` catches: the only witness that a
// guest's input moved player 2.

/** Installed before the page loads, beside `watchFrames`. */
export function watchTong() {
  // A fresh match has candy stripes on P1 and ice checks on the local P2.
  // A remote P2 uses the base candy stripes instead of inheriting the local outfit.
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
  window.tongRows = async (playerTwo) => {
    const frame = await window.nextGameFrame();
    // Stay inside the grills but outside the flame pickup. It shares the grip red and
    // can reach x = 193 through 608 while the patty stays at center in this test.
    return {
      left: meanRow(frame, 150, 192, isRed),
      right: meanRow(frame, 609, 650, playerTwo === "remote" ? isRed : isCyan),
    };
  };
}
