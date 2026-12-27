// Reading a zip archive in the browser, with no dependency: an .xlsx is a zip of XML files.
//
// Only what a spreadsheet export needs is here: stored and deflated entries, read through the central
// directory. DecompressionStream("deflate-raw") does the inflating, and exists in every current browser
// and in Node, which is how the tests drive this module.
//
// Sizes come from the central directory, never from an entry's local header: Google Sheets writes its
// entries as a stream, so the local header carries zeros and the real sizes follow the data. The local
// header is still read for one thing, where the data starts, because its extra field can differ in
// length from the central directory's copy.
//
// The file is whatever a visitor picked, so nothing in it is trusted. The inflated size is counted as
// the bytes come out, because the declared size is the archive's own claim and a small file can inflate
// without end.
//
// `entries()` lists what the archive holds as it holds it, for the writer (write-zip.js) that puts a
// changed spreadsheet back together: every entry it does not change goes back byte for byte.
import { SlabRefusal } from "./refusal.js";

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const END_RECORD_BYTES = 22;
const LONGEST_ARCHIVE_COMMENT = 0xffff;
const ENCRYPTED_FLAG = 0x0001;
const STORED = 0;
const DEFLATED = 8;

/** A spreadsheet has a few dozen parts. A file with thousands is not one. */
const MOST_ENTRIES = 2000;
/** Everything read from one archive, inflated. A household's slab is well under a megabyte. */
const MOST_INFLATED_BYTES = 64 * 1024 * 1024;

const NOT_A_SPREADSHEET = "That file is not a readable .xlsx spreadsheet.";
const TOO_LARGE = "That spreadsheet is too large to read here.";

function findEndRecord(view) {
  const earliest = Math.max(0, view.byteLength - END_RECORD_BYTES - LONGEST_ARCHIVE_COMMENT);
  for (let offset = view.byteLength - END_RECORD_BYTES; offset >= earliest; offset -= 1) {
    // The record ends with the archive's comment, and a comment may itself contain the signature. The
    // real record is the one whose comment length reaches exactly to the end of the file.
    const commentLength = view.byteLength - offset - END_RECORD_BYTES;
    if (view.getUint32(offset, true) === END_OF_CENTRAL_DIRECTORY && view.getUint16(offset + 20, true) === commentLength) {
      return offset;
    }
  }
  throw new SlabRefusal(NOT_A_SPREADSHEET);
}

function readCentralDirectory(bytes, view) {
  const endRecord = findEndRecord(view);
  const entryCount = view.getUint16(endRecord + 10, true);
  let offset = view.getUint32(endRecord + 16, true);
  // 0xffff and 0xffffffff mean the real numbers are in a zip64 record, which no slab is large enough to need.
  if (entryCount === 0xffff || offset === 0xffffffff) throw new SlabRefusal(TOO_LARGE);
  if (entryCount > MOST_ENTRIES) throw new SlabRefusal(TOO_LARGE);

  const decoder = new TextDecoder();
  const entries = new Map();
  const listed = [];
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > view.byteLength || view.getUint32(offset, true) !== CENTRAL_DIRECTORY_ENTRY) {
      throw new SlabRefusal(NOT_A_SPREADSHEET);
    }
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    if (offset + 46 + nameLength + extraLength + commentLength > view.byteLength) throw new SlabRefusal(NOT_A_SPREADSHEET);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    // Part names are matched without regard to letter case, as the package format says they are.
    const entry = {
      name,
      flags: view.getUint16(offset + 8, true),
      method: view.getUint16(offset + 10, true),
      modifiedTime: view.getUint16(offset + 12, true),
      modifiedDate: view.getUint16(offset + 14, true),
      checksum: view.getUint32(offset + 16, true),
      compressedSize: view.getUint32(offset + 20, true),
      uncompressedSize: view.getUint32(offset + 24, true),
      localHeaderOffset: view.getUint32(offset + 42, true),
    };
    entries.set(name.toLowerCase(), entry);
    listed.push(entry);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return { entries, listed };
}

/** Inflate raw deflate data, giving up the moment more than `allowance` bytes have come out. */
async function inflate(compressed, allowance) {
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > allowance) {
        await reader.cancel();
        throw new SlabRefusal(TOO_LARGE);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof SlabRefusal) throw error;
    throw new SlabRefusal(NOT_A_SPREADSHEET); // the stream rejects on data that is not deflate
  }
  const inflated = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) {
    inflated.set(chunk, position);
    position += chunk.byteLength;
  }
  return inflated;
}

/** Open an archive held in a Uint8Array. Returns `{ has(name), read(name), entries() }`, where `read`
 *  resolves the entry's bytes and `entries` lists every entry in the directory's order, each
 *  `{ name, flags, method, modifiedTime, modifiedDate, checksum, uncompressedSize, compressedBytes }`:
 *  its name in the letter case it was written in, and its data exactly as stored. Throws a SlabRefusal
 *  for anything that is not a readable zip. */
export function openZip(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < END_RECORD_BYTES) throw new SlabRefusal(NOT_A_SPREADSHEET);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const { entries, listed } = readCentralDirectory(bytes, view);
  let inflatedSoFar = 0;

  /** An entry's data as stored, found from its own local header. */
  function storedBytes(entry) {
    const header = entry.localHeaderOffset;
    if (header + 30 > view.byteLength || view.getUint32(header, true) !== LOCAL_FILE_HEADER) {
      throw new SlabRefusal(NOT_A_SPREADSHEET);
    }
    const dataStart = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > view.byteLength) throw new SlabRefusal(NOT_A_SPREADSHEET);
    return bytes.subarray(dataStart, dataEnd);
  }

  async function read(name) {
    const entry = entries.get(name.toLowerCase());
    if (!entry) throw new SlabRefusal(NOT_A_SPREADSHEET);
    if (entry.flags & ENCRYPTED_FLAG) throw new SlabRefusal(NOT_A_SPREADSHEET);
    const data = storedBytes(entry);

    const allowance = MOST_INFLATED_BYTES - inflatedSoFar;
    let content;
    if (entry.method === STORED) {
      if (data.byteLength > allowance) throw new SlabRefusal(TOO_LARGE);
      content = data;
    } else if (entry.method === DEFLATED) {
      content = await inflate(data, allowance);
    } else {
      throw new SlabRefusal(NOT_A_SPREADSHEET);
    }
    inflatedSoFar += content.byteLength;
    return content;
  }

  function listEntries() {
    return listed.map(({ localHeaderOffset, compressedSize, ...entry }) => ({ ...entry, compressedBytes: storedBytes({ localHeaderOffset, compressedSize }) }));
  }

  return { has: (name) => entries.has(name.toLowerCase()), read, entries: listEntries };
}
