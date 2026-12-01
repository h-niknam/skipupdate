// A small zip writer and reader: per-language exports come as one .zip, and .xlsx files are zips too.
// Web-standard APIs only (CompressionStream / DecompressionStream "deflate-raw"), so it runs in Workers and Node.
// No ZIP64 and no encryption: neither is needed for text files of a few megabytes.

export class ZipError extends Error {}

export type ZipFile = { name: string; data: Uint8Array | string };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Runs bytes through a (de)compression stream; stops once the output passes `limit` bytes. */
async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array> {
  const reader = new Blob([data]).stream().pipeThrough(stream).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new ZipError("too big");
    }
    chunks.push(value);
  }
  return concat(chunks);
}

// ---------- writing ----------

type Entry = { name: string; raw: Uint8Array; data: Uint8Array; method: 0 | 8 };

/** Builds a zip; each file is deflated unless that doesn't make it smaller. */
export async function zip(files: ZipFile[]): Promise<Uint8Array> {
  const entries: Entry[] = [];
  for (const file of files) {
    const raw = typeof file.data === "string" ? encoder.encode(file.data) : file.data;
    const deflated = raw.length > 100 ? await pipe(raw, new CompressionStream("deflate-raw")) : null;
    entries.push(deflated && deflated.length < raw.length
      ? { name: file.name, raw, data: deflated, method: 8 }
      : { name: file.name, raw, data: raw, method: 0 });
  }
  return assemble(entries);
}


function assemble(entries: Entry[], date = new Date()): Uint8Array {
  // MS-DOS date and time, as zip stores them.
  const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  const day = ((Math.max(date.getUTCFullYear(), 1980) - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const flags = /^[\x20-\x7e]*$/.test(entry.name) ? 0 : 0x800; // bit 11: the name is UTF-8
    const crc = crc32(entry.raw);
    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true); // version needed: 2.0
    l.setUint16(6, flags, true);
    l.setUint16(8, entry.method, true);
    l.setUint16(10, time, true);
    l.setUint16(12, day, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, entry.data.length, true);
    l.setUint32(22, entry.raw.length, true);
    l.setUint16(26, name.length, true);
    local.set(name, 30);
    const header = new Uint8Array(46 + name.length);
    const h = new DataView(header.buffer);
    h.setUint32(0, 0x02014b50, true);
    h.setUint16(4, 0x0314, true); // made by Unix, 2.0, so unzip gives normal file permissions
    h.setUint16(6, 20, true);
    h.setUint16(8, flags, true);
    h.setUint16(10, entry.method, true);
    h.setUint16(12, time, true);
    h.setUint16(14, day, true);
    h.setUint32(16, crc, true);
    h.setUint32(20, entry.data.length, true);
    h.setUint32(24, entry.raw.length, true);
    h.setUint16(28, name.length, true);
    h.setUint32(38, 0o100644 * 0x10000, true); // -rw-r--r--
    h.setUint32(42, offset, true);
    header.set(name, 46);
    parts.push(local, entry.data);
    directory.push(header);
    offset += local.length + entry.data.length;
  }
  const directorySize = directory.reduce((size, header) => size + header.length, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, entries.length, true);
  e.setUint16(10, entries.length, true);
  e.setUint32(12, directorySize, true);
  e.setUint32(16, offset, true);
  return concat([...parts, ...directory, end]);
}

// ---------- reading ----------

type DirectoryEntry = { name: string; flags: number; method: number; crc: number; compressedSize: number; size: number; offset: number };

export type ZipReader = {
  /** File names in the order of the central directory. */
  names: string[];
  /** A file's bytes (the name is matched without regard to case), or null when it isn't there. */
  read(name: string, limit: number): Promise<Uint8Array | null>;
};

/** Opens a zip through its central directory, so sizes written after the data (bit 3) are no problem. */
export function readZip(bytes: Uint8Array): ZipReader {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipError("not a zip");
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  if (count === 0xffff || p === 0xffffffff) throw new ZipError("zip64");
  const entries: DirectoryEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > end || view.getUint32(p, true) !== 0x02014b50) throw new ZipError("damaged");
    const nameLength = view.getUint16(p + 28, true);
    entries.push({
      name: decoder.decode(bytes.subarray(p + 46, p + 46 + nameLength)),
      flags: view.getUint16(p + 8, true),
      method: view.getUint16(p + 10, true),
      crc: view.getUint32(p + 16, true),
      compressedSize: view.getUint32(p + 20, true),
      size: view.getUint32(p + 24, true),
      offset: view.getUint32(p + 42, true),
    });
    p += 46 + nameLength + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }

  const read = async (entry: DirectoryEntry, limit: number): Promise<Uint8Array> => {
    if (entry.flags & 1) throw new ZipError("encrypted");
    if (entry.size > limit) throw new ZipError("too big");
    const at = entry.offset;
    if (at + 30 > bytes.length || view.getUint32(at, true) !== 0x04034b50) throw new ZipError("damaged");
    const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
    if (start + entry.compressedSize > bytes.length) throw new ZipError("damaged");
    const raw = bytes.subarray(start, start + entry.compressedSize);
    let data: Uint8Array;
    if (entry.method === 0) data = raw;
    else if (entry.method === 8) {
      try {
        data = await pipe(raw, new DecompressionStream("deflate-raw"), limit);
      } catch (error) {
        if (error instanceof ZipError) throw error;
        throw new ZipError("damaged");
      }
    } else throw new ZipError("unsupported compression");
    if (crc32(data) !== entry.crc) throw new ZipError("damaged");
    return data;
  };

  return {
    names: entries.map((entry) => entry.name),
    async read(name, limit) {
      const wanted = name.replace(/^\//, "");
      const entry = entries.find((e) => e.name === wanted) ?? entries.find((e) => e.name.toLowerCase() === wanted.toLowerCase());
      return entry ? read(entry, limit) : null;
    },
  };
}
