// Reads the frames a game draws. A game exposes no state to the page, so the picture is the only
// witness to what happened in it.
//
// The frame is read back through WebGPU, straight after the game submits it: under the software
// Vulkan driver the gates use, the canvas itself is never composited, so a screenshot of it, or a
// 2D copy, comes back blank.

/** Installed before the page loads. */
export function watchFrames() {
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

  /** The next frame the game draws: its bytes, and which color comes first in each four. */
  window.nextGameFrame = () => new Promise((resolveFrame) => waiting.push(resolveFrame));

  /** The next frame as a PNG data URL. */
  window.nextGameFramePicture = async () => {
    const { data, width, height, bytesPerRow, blueFirst } = await window.nextGameFrame();
    const canvas = Object.assign(document.createElement("canvas"), { width, height });
    const picture = new ImageData(width, height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const [from, to] = [y * bytesPerRow + x * 4, (y * width + x) * 4];
        picture.data[to] = data[from + (blueFirst ? 2 : 0)];
        picture.data[to + 1] = data[from + 1];
        picture.data[to + 2] = data[from + (blueFirst ? 0 : 2)];
        picture.data[to + 3] = 255;
      }
    }
    canvas.getContext("2d").putImageData(picture, 0, 0);
    return canvas.toDataURL("image/png");
  };
}
