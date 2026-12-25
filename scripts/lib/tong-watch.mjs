// Reads where Tong's two tongs stand out of the frames the game draws. The game exposes no state
// to the page, so the picture is the only witness that a guest's input moved player 2.
//
// The frame is read back through WebGPU, straight after the game submits it: under the software
// Vulkan driver the gates use, the canvas itself is never composited, so a screenshot of it, or a
// 2D copy, comes back blank.

/** Installed before the page loads. */
export function watchTong() {
  let device = null;
  let texture = null;
  let waiting = [];

  const configure = GPUCanvasContext.prototype.configure;
  GPUCanvasContext.prototype.configure = function (configuration) {
    device = configuration.device;
    const usage = configuration.usage ?? GPUTextureUsage.RENDER_ATTACHMENT;
    return configure.call(this, { ...configuration, usage: usage | GPUTextureUsage.COPY_SRC });
  };
  const getCurrentTexture = GPUCanvasContext.prototype.getCurrentTexture;
  GPUCanvasContext.prototype.getCurrentTexture = function () {
    texture = getCurrentTexture.call(this);
    return texture;
  };

  async function readTexture() {
    const { width, height, format } = texture;
    const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
    const buffer = device.createBuffer({ size: bytesPerRow * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [width, height]);
    submit.call(device.queue, [encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const data = new Uint8Array(buffer.getMappedRange()).slice();
    buffer.destroy();
    return { data, width, height, bytesPerRow, blueFirst: format.startsWith("bgra") };
  }

  const submit = GPUQueue.prototype.submit;
  GPUQueue.prototype.submit = function (...parameters) {
    submit.apply(this, parameters);
    if (waiting.length === 0 || !texture) return;
    const resolvers = waiting;
    waiting = [];
    // A microtask runs once the game's whole frame is submitted, while its texture still lives.
    queueMicrotask(() => {
      const frame = readTexture();
      for (const resolveFrame of resolvers) resolveFrame(frame);
    });
  };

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
    const frame = await new Promise((resolveFrame) => waiting.push(resolveFrame));
    // Stay inside the grills but outside the flame pickup. It shares the grip red and
    // can reach x = 193 through 608 while the patty stays at center in this test.
    return {
      left: meanRow(frame, 150, 192, isRed),
      right: meanRow(frame, 609, 650, playerTwo === "remote" ? isRed : isCyan),
    };
  };
}
