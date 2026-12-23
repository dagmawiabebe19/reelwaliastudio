/** Minimal MP4 reader: length, picture size and sound, from the file's own headers. */
export interface Mp4Info {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
  audioDurationSeconds: number | null;
}

type Box = { type: string; start: number; end: number };

function boxes(buffer: Buffer, start: number, end: number): Box[] {
  const found: Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) break;
      size = Number(buffer.readBigUInt64BE(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header || offset + size > end) break;
    found.push({ type, start: offset + header, end: offset + size });
    offset += size;
  }
  return found;
}

const child = (buffer: Buffer, parent: Box | undefined, type: string) =>
  parent ? boxes(buffer, parent.start, parent.end).find((box) => box.type === type) : undefined;

/** mvhd and mdhd share this layout. */
function headerDuration(buffer: Buffer, box: Box | undefined): number | null {
  if (!box) return null;
  const v1 = buffer.readUInt8(box.start) === 1;
  if (box.start + (v1 ? 32 : 20) > box.end) return null;
  const timescale = buffer.readUInt32BE(box.start + (v1 ? 20 : 12));
  const duration = v1
    ? Number(buffer.readBigUInt64BE(box.start + 24))
    : buffer.readUInt32BE(box.start + 16);
  return timescale > 0 ? duration / timescale : null;
}

export function probeMp4(buffer: Buffer): Mp4Info {
  const info: Mp4Info = {
    durationSeconds: null,
    width: null,
    height: null,
    hasVideo: false,
    hasAudio: false,
    audioDurationSeconds: null,
  };
  const moov = boxes(buffer, 0, buffer.length).find((box) => box.type === "moov");
  if (!moov) return info;
  info.durationSeconds = headerDuration(buffer, child(buffer, moov, "mvhd"));

  for (const trak of boxes(buffer, moov.start, moov.end).filter((box) => box.type === "trak")) {
    const mdia = child(buffer, trak, "mdia");
    const hdlr = child(buffer, mdia, "hdlr");
    if (!hdlr || hdlr.start + 12 > hdlr.end) continue;
    const handler = buffer.toString("latin1", hdlr.start + 8, hdlr.start + 12);
    if (handler === "soun") {
      info.hasAudio = true;
      info.audioDurationSeconds = headerDuration(buffer, child(buffer, mdia, "mdhd"));
    } else if (handler === "vide") {
      info.hasVideo = true;
      const tkhd = child(buffer, trak, "tkhd");
      if (tkhd && tkhd.end - tkhd.start >= 84) {
        // Width and height are the last two 16.16 fixed-point fields.
        info.width = buffer.readUInt32BE(tkhd.end - 8) >>> 16;
        info.height = buffer.readUInt32BE(tkhd.end - 4) >>> 16;
      }
    }
  }
  return info;
}

/** Returns a plain-language problem, or null when the merged film looks right. */
export function findExportProblem(
  info: Mp4Info,
  expected: { width: number; height: number; clips: Array<{ durationSeconds: number; hasAudio: boolean }> },
): string | null {
  const total = expected.clips.reduce((sum, clip) => sum + clip.durationSeconds, 0);
  const tolerance = Math.max(1, expected.clips.length * 0.25);
  if (!info.hasVideo || info.durationSeconds === null) return "The merged file has no readable video.";
  if (Math.abs(info.durationSeconds - total) > tolerance) {
    return `The film is ${info.durationSeconds.toFixed(1)}s but the shots add up to ${total.toFixed(1)}s.`;
  }
  if (info.width !== expected.width || info.height !== expected.height) {
    return `The film is ${info.width}x${info.height} instead of ${expected.width}x${expected.height}.`;
  }
  if (expected.clips.some((clip) => clip.hasAudio)) {
    if (!info.hasAudio) return "The film lost its sound.";
    if (
      info.audioDurationSeconds !== null &&
      expected.clips.every((clip) => clip.hasAudio) &&
      Math.abs(info.audioDurationSeconds - info.durationSeconds) > tolerance
    ) {
      return "The film's sound is not the same length as its picture.";
    }
  }
  return null;
}
