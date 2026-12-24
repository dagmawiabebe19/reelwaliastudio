/** Reads letter widths from a TrueType font, so a title can be sized before it is drawn. */
export function readFont(file: Buffer): (codePoint: number) => number | null {
  const tables = new Map<string, number>();
  for (let i = 0; i < file.readUInt16BE(4); i += 1) {
    const at = 12 + i * 16;
    tables.set(file.toString("latin1", at, at + 4), file.readUInt32BE(at + 8));
  }
  const table = (name: string) => {
    const at = tables.get(name);
    if (at === undefined) throw new Error(`The font has no ${name} table.`);
    return at;
  };
  const unitsPerEm = file.readUInt16BE(table("head") + 18);
  const metrics = file.readUInt16BE(table("hhea") + 34);
  const hmtx = table("hmtx");
  const cmap = table("cmap");
  let map = 0;
  for (let i = 0; i < file.readUInt16BE(cmap + 2); i += 1) {
    const at = cmap + file.readUInt32BE(cmap + 4 + i * 8 + 4);
    if (file.readUInt16BE(at) === 4) map = at;
  }
  if (!map) throw new Error("The font has no readable letter map.");
  const segments = file.readUInt16BE(map + 6) / 2;
  const ends = map + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const offsets = deltas + segments * 2;

  return (codePoint) => {
    if (codePoint > 0xffff) return null;
    for (let i = 0; i < segments; i += 1) {
      if (codePoint > file.readUInt16BE(ends + i * 2)) continue;
      const start = file.readUInt16BE(starts + i * 2);
      if (codePoint < start) return null;
      const delta = file.readUInt16BE(deltas + i * 2);
      const offset = file.readUInt16BE(offsets + i * 2);
      let glyph = codePoint;
      if (offset) {
        glyph = file.readUInt16BE(offsets + i * 2 + offset + (codePoint - start) * 2);
        if (!glyph) return null;
      }
      glyph = (glyph + delta) & 0xffff;
      if (!glyph) return null;
      return file.readUInt16BE(hmtx + Math.min(glyph, metrics - 1) * 4) / unitsPerEm;
    }
    return null;
  };
}
