/** A small ZIP writer. Videos are already compressed, so they are stored as they are. */

const MAX_BYTES = 0xffffffff;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

/** Pass the last result back in to continue with the next piece of the same file. */
export function crc32(bytes: Uint8Array, previous = 0): number {
  let c = ~previous;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

export type ZipEntry = { name: string; data: Blob; crc: number };

export function zipBlob(entries: ZipEntry[], now = new Date()): Blob {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts: BlobPart[] = [];
  const directory: BlobPart[] = [];
  let offset = 0;
  let directorySize = 0;

  for (const { name, data, crc } of entries) {
    const label = new TextEncoder().encode(name);
    // The 26 bytes both headers share: version, UTF-8 names, stored, time, date, check, sizes, name length.
    const shared = new DataView(new ArrayBuffer(26));
    shared.setUint16(0, 20, true);
    shared.setUint16(2, 0x0800, true);
    shared.setUint16(6, time, true);
    shared.setUint16(8, date, true);
    shared.setUint32(10, crc, true);
    shared.setUint32(14, data.size, true);
    shared.setUint32(18, data.size, true);
    shared.setUint16(22, label.length, true);

    const place = new DataView(new ArrayBuffer(14));
    place.setUint32(10, offset, true);

    parts.push(new Uint8Array([0x50, 0x4b, 3, 4]), shared.buffer, label, data);
    directory.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), shared.buffer, place.buffer, label);
    offset += 30 + label.length + data.size;
    directorySize += 46 + label.length;
    if (offset + directorySize > MAX_BYTES) {
      throw new Error("These episodes are too big for one download. Download them one at a time.");
    }
  }

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end.buffer], { type: "application/zip" });
}
