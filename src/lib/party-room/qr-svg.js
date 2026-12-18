// Zero-dependency ISO/IEC 18004 QR Code (Byte mode, ECC Level L, Versions 1–5)
// SVG generator for browser party-room invite links (up to 106 UTF-8 bytes).

const TEXT_ENCODER = new TextEncoder();
const QUIET_ZONE_MODULES = 4;

// Single-block ECC Level L tables from ISO/IEC 18004 (up to 106 UTF-8 bytes).
const VERSION_SPECS = Object.freeze([
  Object.freeze({ version: 1, size: 21, dataCodewords: 19, ecCodewords: 7, maxBytes: 17, alignment: [] }),
  Object.freeze({ version: 2, size: 25, dataCodewords: 34, ecCodewords: 10, maxBytes: 32, alignment: [6, 18] }),
  Object.freeze({ version: 3, size: 29, dataCodewords: 55, ecCodewords: 15, maxBytes: 53, alignment: [6, 22] }),
  Object.freeze({ version: 4, size: 33, dataCodewords: 80, ecCodewords: 20, maxBytes: 78, alignment: [6, 26] }),
  Object.freeze({ version: 5, size: 37, dataCodewords: 108, ecCodewords: 26, maxBytes: 106, alignment: [6, 30] }),
]);

// GF(256) lookup tables with QR primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D).
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let value = 1;
  for (let exponent = 0; exponent < 255; exponent += 1) {
    GF_EXP[exponent] = value;
    GF_LOG[value] = exponent;
    value = value << 1;
    if (value & 0x100) value ^= 0x11d;
  }
  for (let exponent = 255; exponent < 512; exponent += 1) {
    GF_EXP[exponent] = GF_EXP[exponent - 255];
  }
}

function gfMultiply(first, second) {
  if (first === 0 || second === 0) return 0;
  return GF_EXP[GF_LOG[first] + GF_LOG[second]];
}

function buildGeneratorPolynomial(degree) {
  let polynomial = [1];
  for (let index = 0; index < degree; index += 1) {
    const next = new Array(polynomial.length + 1).fill(0);
    const root = GF_EXP[index];
    for (let term = 0; term < polynomial.length; term += 1) {
      next[term] ^= polynomial[term];
      next[term + 1] ^= gfMultiply(polynomial[term], root);
    }
    polynomial = next;
  }
  return polynomial;
}

export function computeReedSolomonRemainder(dataBytes, ecCount) {
  const generator = buildGeneratorPolynomial(ecCount);
  const remainder = new Uint8Array(ecCount);
  for (let byteIndex = 0; byteIndex < dataBytes.length; byteIndex += 1) {
    const factor = dataBytes[byteIndex] ^ remainder[0];
    for (let index = 0; index < ecCount - 1; index += 1) {
      remainder[index] = remainder[index + 1];
    }
    remainder[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let index = 0; index < ecCount; index += 1) {
        remainder[index] ^= gfMultiply(generator[index + 1], factor);
      }
    }
  }
  return remainder;
}

export function computeFormatBitsLevelL(maskPattern) {
  // ECC Level L indicator is 0b01; generator polynomial is 0x537; XOR mask is 0x5412.
  const data = (0b01 << 3) | (maskPattern & 7);
  let remainder = data << 10;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((remainder >> bit) & 1) {
      remainder ^= 0x537 << (bit - 10);
    }
  }
  return ((data << 10) | remainder) ^ 0x5412;
}

const MASK_PREDICATES = Object.freeze([
  (row, column) => (row + column) % 2 === 0,
  (row) => row % 2 === 0,
  (_row, column) => column % 3 === 0,
  (row, column) => (row + column) % 3 === 0,
  (row, column) => (Math.floor(row / 2) + Math.floor(column / 3)) % 2 === 0,
  (row, column) => ((row * column) % 2) + ((row * column) % 3) === 0,
  (row, column) => (((row * column) % 2) + ((row * column) % 3)) % 2 === 0,
  (row, column) => (((row + column) % 2) + ((row * column) % 3)) % 2 === 0,
]);

function encodeDataCodewords(payloadBytes, spec) {
  const bits = [];
  const pushBits = (value, bitCount) => {
    for (let shift = bitCount - 1; shift >= 0; shift -= 1) {
      bits.push((value >> shift) & 1);
    }
  };

  // Byte mode indicator (0100) + 8-bit length + UTF-8 payload.
  pushBits(0b0100, 4);
  pushBits(payloadBytes.length, 8);
  for (let index = 0; index < payloadBytes.length; index += 1) {
    pushBits(payloadBytes[index], 8);
  }

  const maxBits = spec.dataCodewords * 8;
  const terminatorBits = Math.min(4, maxBits - bits.length);
  for (let index = 0; index < terminatorBits; index += 1) {
    bits.push(0);
  }
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = new Uint8Array(spec.dataCodewords);
  let byteOffset = 0;
  for (let bitIndex = 0; bitIndex < bits.length; bitIndex += 8) {
    let byte = 0;
    for (let offset = 0; offset < 8; offset += 1) {
      byte = (byte << 1) | bits[bitIndex + offset];
    }
    codewords[byteOffset] = byte;
    byteOffset += 1;
  }

  const padBytes = [0xec, 0x11];
  let padIndex = 0;
  while (byteOffset < spec.dataCodewords) {
    codewords[byteOffset] = padBytes[padIndex];
    padIndex ^= 1;
    byteOffset += 1;
  }
  return codewords;
}

function createEmptyGrid(size) {
  return Array.from({ length: size }, () => new Uint8Array(size));
}

function setModule(modules, isFunction, row, column, isDark) {
  if (row < 0 || column < 0 || row >= modules.length || column >= modules.length) return;
  modules[row][column] = isDark ? 1 : 0;
  isFunction[row][column] = 1;
}

function placeFinderPattern(modules, isFunction, topRow, leftColumn) {
  for (let rowOffset = -1; rowOffset <= 7; rowOffset += 1) {
    for (let columnOffset = -1; columnOffset <= 7; columnOffset += 1) {
      const insideSquare = rowOffset >= 0 && rowOffset <= 6 && columnOffset >= 0 && columnOffset <= 6;
      const onOuterRing = rowOffset === 0 || rowOffset === 6 || columnOffset === 0 || columnOffset === 6;
      const inCenterBlock = rowOffset >= 2 && rowOffset <= 4 && columnOffset >= 2 && columnOffset <= 4;
      const isDark = insideSquare && (onOuterRing || inCenterBlock);
      setModule(modules, isFunction, topRow + rowOffset, leftColumn + columnOffset, isDark);
    }
  }
}

function placeAlignmentPattern(modules, isFunction, centerRow, centerColumn) {
  for (let rowOffset = -2; rowOffset <= 2; rowOffset += 1) {
    for (let columnOffset = -2; columnOffset <= 2; columnOffset += 1) {
      const distance = Math.max(Math.abs(rowOffset), Math.abs(columnOffset));
      setModule(modules, isFunction, centerRow + rowOffset, centerColumn + columnOffset, distance !== 1);
    }
  }
}

function writeFormatInformation(modules, isFunction, maskPattern) {
  const size = modules.length;
  const formatBits = computeFormatBitsLevelL(maskPattern);
  const bitAt = (index) => ((formatBits >> index) & 1) === 1;

  const topLeftCoords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  for (let index = 0; index < 15; index += 1) {
    const [row, column] = topLeftCoords[index];
    setModule(modules, isFunction, row, column, bitAt(14 - index));
  }

  for (let index = 0; index < 7; index += 1) {
    setModule(modules, isFunction, size - 1 - index, 8, bitAt(14 - index));
  }
  for (let index = 0; index < 8; index += 1) {
    setModule(modules, isFunction, 8, size - 8 + index, bitAt(7 - index));
  }
}

function buildFunctionTemplate(spec) {
  const size = spec.size;
  const modules = createEmptyGrid(size);
  const isFunction = createEmptyGrid(size);

  placeFinderPattern(modules, isFunction, 0, 0);
  placeFinderPattern(modules, isFunction, 0, size - 7);
  placeFinderPattern(modules, isFunction, size - 7, 0);

  for (let index = 8; index < size - 8; index += 1) {
    setModule(modules, isFunction, 6, index, index % 2 === 0);
    setModule(modules, isFunction, index, 6, index % 2 === 0);
  }

  // Dark module fixed at (4 * version + 9, 8).
  setModule(modules, isFunction, size - 8, 8, true);

  for (const centerRow of spec.alignment) {
    for (const centerColumn of spec.alignment) {
      const overlapsTopLeft = centerRow < 9 && centerColumn < 9;
      const overlapsTopRight = centerRow < 9 && centerColumn > size - 10;
      const overlapsBottomLeft = centerRow > size - 10 && centerColumn < 9;
      if (overlapsTopLeft || overlapsTopRight || overlapsBottomLeft) continue;
      placeAlignmentPattern(modules, isFunction, centerRow, centerColumn);
    }
  }

  // Reserve format info cells before placing data bits.
  writeFormatInformation(modules, isFunction, 0);
  return { modules, isFunction };
}

function placeDataBits(modules, isFunction, fullCodewords) {
  const size = modules.length;
  const totalBits = fullCodewords.length * 8;
  let bitCursor = 0;
  let upward = true;

  for (let rightColumn = size - 1; rightColumn >= 1; rightColumn -= 2) {
    if (rightColumn === 6) rightColumn = 5;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let columnOffset = 0; columnOffset < 2; columnOffset += 1) {
        const column = rightColumn - columnOffset;
        if (isFunction[row][column]) continue;
        let isDark = false;
        if (bitCursor < totalBits) {
          const byte = fullCodewords[bitCursor >> 3];
          isDark = ((byte >> (7 - (bitCursor & 7))) & 1) === 1;
          bitCursor += 1;
        }
        modules[row][column] = isDark ? 1 : 0;
      }
    }
    upward = !upward;
  }
}

function scoreMaskPenalty(modules) {
  const size = modules.length;
  let penalty = 0;

  // Rule 1: adjacent modules in row/column with same color.
  for (let row = 0; row < size; row += 1) {
    let rowRunColor = modules[row][0];
    let rowRunLength = 1;
    let columnRunColor = modules[0][row];
    let columnRunLength = 1;
    for (let index = 1; index < size; index += 1) {
      if (modules[row][index] === rowRunColor) {
        rowRunLength += 1;
      } else {
        if (rowRunLength >= 5) penalty += 3 + (rowRunLength - 5);
        rowRunColor = modules[row][index];
        rowRunLength = 1;
      }
      if (modules[index][row] === columnRunColor) {
        columnRunLength += 1;
      } else {
        if (columnRunLength >= 5) penalty += 3 + (columnRunLength - 5);
        columnRunColor = modules[index][row];
        columnRunLength = 1;
      }
    }
    if (rowRunLength >= 5) penalty += 3 + (rowRunLength - 5);
    if (columnRunLength >= 5) penalty += 3 + (columnRunLength - 5);
  }

  // Rule 2: 2x2 blocks of the same color.
  for (let row = 0; row < size - 1; row += 1) {
    for (let column = 0; column < size - 1; column += 1) {
      const color = modules[row][column];
      if (
        modules[row][column + 1] === color
        && modules[row + 1][column] === color
        && modules[row + 1][column + 1] === color
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 4: dark/light balance.
  let darkCount = 0;
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      darkCount += modules[row][column];
    }
  }
  const darkPercent = (darkCount * 100) / (size * size);
  const deviationSteps = Math.floor(Math.abs(darkPercent - 50) / 5);
  penalty += deviationSteps * 10;

  return penalty;
}

export function encodeQrMatrix(text) {
  if (typeof text !== 'string' || text.length === 0) {
    throw new Error('QR payload must be a non-empty string.');
  }
  const payloadBytes = TEXT_ENCODER.encode(text);
  const spec = VERSION_SPECS.find((candidate) => payloadBytes.length <= candidate.maxBytes);
  if (!spec) {
    throw new Error(`QR payload (${payloadBytes.length} bytes) exceeds Version 5-L limit (106 bytes).`);
  }

  const dataCodewords = encodeDataCodewords(payloadBytes, spec);
  const ecCodewords = computeReedSolomonRemainder(dataCodewords, spec.ecCodewords);
  const fullCodewords = new Uint8Array(dataCodewords.length + ecCodewords.length);
  fullCodewords.set(dataCodewords, 0);
  fullCodewords.set(ecCodewords, dataCodewords.length);

  const template = buildFunctionTemplate(spec);
  placeDataBits(template.modules, template.isFunction, fullCodewords);

  let bestModules = null;
  let bestMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;

  for (let maskPattern = 0; maskPattern < MASK_PREDICATES.length; maskPattern += 1) {
    const candidate = template.modules.map((row) => new Uint8Array(row));
    const predicate = MASK_PREDICATES[maskPattern];
    for (let row = 0; row < spec.size; row += 1) {
      for (let column = 0; column < spec.size; column += 1) {
        if (!template.isFunction[row][column] && predicate(row, column)) {
          candidate[row][column] ^= 1;
        }
      }
    }
    writeFormatInformation(candidate, template.isFunction, maskPattern);
    const penalty = scoreMaskPenalty(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = maskPattern;
      bestModules = candidate;
    }
  }

  return {
    version: spec.version,
    size: spec.size,
    mask: bestMask,
    modules: bestModules,
    dataCodewords,
    ecCodewords,
  };
}

function escapeXmlAttribute(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function renderQrSvg(text, options = {}) {
  const encoded = encodeQrMatrix(text);
  const quietZone = options.quietZone ?? QUIET_ZONE_MODULES;
  const totalSize = encoded.size + quietZone * 2;
  const label = options.label ?? 'QR code for party room invite link';

  const pathCommands = [];
  for (let row = 0; row < encoded.size; row += 1) {
    for (let column = 0; column < encoded.size; column += 1) {
      if (encoded.modules[row][column] === 1) {
        pathCommands.push(`M${column + quietZone},${row + quietZone}h1v1h-1z`);
      }
    }
  }

  // Always render dark modules on a pure white quiet-zone field so phone cameras scan reliably in dark mode.
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalSize} ${totalSize}" `
    + `role="img" aria-label="${escapeXmlAttribute(label)}" shape-rendering="crispEdges">`
    + `<rect width="${totalSize}" height="${totalSize}" fill="#ffffff"/>`
    + `<path d="${pathCommands.join('')}" fill="#0a0f0c"/>`
    + `</svg>`
  );
}
