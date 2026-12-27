// Writing a zip archive in the browser, with no dependency: the other half of zip.js.
//
// A changed spreadsheet is the fort's own file with one or two parts replaced, so an entry arrives in
// one of two shapes. One that zip.js listed goes back with the bytes it had, never inflated and
// deflated again. One with `content` is new text for a part, deflated here by
// CompressionStream("deflate-raw"), which exists in every current browser and in Node.
//
// Every header carries its entry's sizes and checksum. Google Sheets writes them after the data
// instead and sets a flag to say so; that flag is cleared, because the data descriptor is not copied.

const LOCAL_FILE_HEADER = 0x04034b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const SIZES_FOLLOW_THE_DATA_FLAG = 0x0008;
const NAME_IS_UTF8_FLAG = 0x0800;
const DEFLATED = 8;
const VERSION_NEEDED = 20;
/** 1 January 1980, the first day a zip's date can say, for an entry that has no date of its own. */
const EARLIEST_DATE = 0x0021;

const CHECKSUM_TABLE = new Uint32Array(256);
for (let index = 0; index < 256; index += 1) {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  CHECKSUM_TABLE[index] = value >>> 0;
}

/** The CRC-32 of `bytes`, the checksum a zip keeps of each entry. */
export function checksumOf(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = CHECKSUM_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

async function deflate(content) {
  const stream = new Blob([content]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** An entry as the headers need it, deflating one that came with `content`. */
async function stored(entry) {
  if (entry.content === undefined) return entry;
  return {
    name: entry.name,
    flags: 0,
    method: DEFLATED,
    modifiedTime: entry.modifiedTime ?? 0,
    modifiedDate: entry.modifiedDate ?? EARLIEST_DATE,
    checksum: checksumOf(entry.content),
    uncompressedSize: entry.content.byteLength,
    compressedBytes: await deflate(entry.content),
  };
}

/** Write an archive of `entries`, in their order. Each is an entry as zip.js lists it, kept byte for
 *  byte, or `{ name, content }` with a Uint8Array to deflate (and, when it replaces an entry, that
 *  entry's `modifiedTime` and `modifiedDate`). Resolves a Uint8Array. */
export async function writeZip(entries) {
  const encoder = new TextEncoder();
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const given of entries) {
    const entry = await stored(given);
    const name = encoder.encode(entry.name);
    const flags = (entry.flags & ~SIZES_FOLLOW_THE_DATA_FLAG) | NAME_IS_UTF8_FLAG;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, LOCAL_FILE_HEADER, true);
    local.setUint16(4, VERSION_NEEDED, true);
    local.setUint16(6, flags, true);
    local.setUint16(8, entry.method, true);
    local.setUint16(10, entry.modifiedTime, true);
    local.setUint16(12, entry.modifiedDate, true);
    local.setUint32(14, entry.checksum, true);
    local.setUint32(18, entry.compressedBytes.byteLength, true);
    local.setUint32(22, entry.uncompressedSize, true);
    local.setUint16(26, name.byteLength, true);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, CENTRAL_DIRECTORY_ENTRY, true);
    central.setUint16(4, VERSION_NEEDED, true);
    central.setUint16(6, VERSION_NEEDED, true);
    central.setUint16(8, flags, true);
    central.setUint16(10, entry.method, true);
    central.setUint16(12, entry.modifiedTime, true);
    central.setUint16(14, entry.modifiedDate, true);
    central.setUint32(16, entry.checksum, true);
    central.setUint32(20, entry.compressedBytes.byteLength, true);
    central.setUint32(24, entry.uncompressedSize, true);
    central.setUint16(28, name.byteLength, true);
    central.setUint32(42, offset, true);

    parts.push(new Uint8Array(local.buffer), name, entry.compressedBytes);
    directory.push(new Uint8Array(central.buffer), name);
    offset += 30 + name.byteLength + entry.compressedBytes.byteLength;
  }
  const directoryBytes = directory.reduce((total, part) => total + part.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, END_OF_CENTRAL_DIRECTORY, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directoryBytes, true);
  end.setUint32(16, offset, true);

  const archive = new Uint8Array(offset + directoryBytes + 22);
  let position = 0;
  for (const part of [...parts, ...directory, new Uint8Array(end.buffer)]) {
    archive.set(part, position);
    position += part.byteLength;
  }
  return archive;
}
