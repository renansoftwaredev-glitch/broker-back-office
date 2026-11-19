// Grant writer Phase 4 Task 19 (spec §15.2, P4-6; ruling T19-a): the ZIP writer for the DOCX parts and the client package. Each entry is
// stored as it is (method 0), never compressed: a download rebuilds the bytes and compares their hash (GR115), and a compressor's output can
// change with the Node build. Its CRC comes from zlib.crc32, and every entry carries the time given, read in UTC, so the same entries and
// time give the same bytes on any machine. A name is printable ASCII (no UTF-8 flag needed) and a path yauzl's strict reading takes as it is.
// ZIP32 only: Buffer's writes throw a RangeError for a size, offset or count past its field. Errors carry codes, never a name. Pure.
import { crc32 } from "node:zlib";

/** The MS-DOS time and date fields; a zip cannot hold a time before 1980 or after 2107. */
function dosTime(at: Date): [time: number, date: number] {
  const year = at.getUTCFullYear();
  if (!(year >= 1980 && year <= 2107)) throw new RangeError("zip_time"); // NaN, an invalid Date, fails too
  return [(at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1), ((year - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate()];
}

/** Printable ASCII, no backslash, not absolute, no ".." part (yauzl's strictFileNames rules), and not a name already given in any case. */
function checkName(name: string, seen: Set<string>) {
  const unsafe = !/^[\x20-\x7e]+$/.test(name) || name.includes("\\") || /^(\/|[a-z]:)/i.test(name) || name.split("/").includes("..");
  if (unsafe || seen.has(name.toLowerCase())) throw new RangeError("zip_name");
  seen.add(name.toLowerCase());
}

export function zip(entries: { name: string; data: Uint8Array }[], mtime: Date): Uint8Array {
  const [time, date] = dosTime(mtime);
  const seen = new Set<string>();
  const files: Uint8Array[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    checkName(name, seen);
    const nameBytes = Buffer.from(name, "latin1");
    // the 26 bytes a local header and its central directory record share, from "version needed" to the extra field's length (0)
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(10, 0); // version needed: 1.0, for a stored entry; the flags and method 0 (stored) after it stay 0
    shared.writeUInt16LE(time, 6);
    shared.writeUInt16LE(date, 8);
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(data.length, 14); // stored: the size in the zip is the size itself
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(nameBytes.length, 22);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    shared.copy(local, 4);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // made by: MS-DOS, 2.0; comment, disk and attributes stay 0
    shared.copy(central, 6);
    central.writeUInt32LE(offset, 42);
    files.push(local, nameBytes, data);
    directory.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const listing = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(listing.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...files, listing, end])); // a copy: Buffer.concat may hand back a slice of Node's shared pool
}
