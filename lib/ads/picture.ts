/** A product photo or logo sent with a form. Pure code. */
export type AdPicture = { mediaType: "image/jpeg" | "image/png"; data: Buffer };
const MAX_BYTES = 1_200_000;

/** Checks what the file really is, whatever it claims to be. Null when none was sent. */
export function readPicture(value: unknown, name: string): AdPicture | null {
  if (value === null || value === undefined || value === "") return null;
  const match = typeof value === "string" ? value.match(/^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/) : null;
  if (!match) throw new Error(`The ${name} must be a JPG or PNG picture.`);
  const data = Buffer.from(match[1], "base64");
  if (data.length > MAX_BYTES) throw new Error(`The ${name} is too big. Choose a smaller picture.`);
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mediaType: "image/png", data };
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { mediaType: "image/jpeg", data };
  throw new Error(`The ${name} must be a JPG or PNG picture.`);
}
