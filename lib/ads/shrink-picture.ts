/** Makes a chosen picture small enough to send, in the browser. A logo stays a PNG, so it keeps its clear background. */
export async function shrinkPicture(file: File, kind: "photo" | "logo"): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("This picture can't be opened. Use a JPG or PNG.");
  });
  const { width, height } = bitmap;
  const longest = Math.max(width, height);
  if (kind === "photo" && Math.min(width, height) < 300) {
    throw new Error("This photo is too small. Use one at least 300 pixels on each side.");
  }
  if (longest / Math.min(width, height) > (kind === "photo" ? 4 : 12)) {
    throw new Error("This picture is too long and thin. Crop it first.");
  }
  const scale = Math.min(1, (kind === "photo" ? 1280 : 600) / longest);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d")!;
  if (kind === "photo") {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return kind === "photo" ? canvas.toDataURL("image/jpeg", 0.88) : canvas.toDataURL("image/png");
}
