/** HappyWan reads "Image 1"; fal models read "@Image1". Numbering follows the order sent. */
export function withImageReferences(
  style: "happywan" | "fal",
  prompt: string,
  labels: string[],
): string {
  if (!labels.length) return prompt;
  const refs = labels.map((label, index) =>
    style === "happywan" ? `Image ${index + 1} is ${label}` : `@Image${index + 1} for ${label}`,
  );
  return `${refs.join("; ")}. ${prompt}`;
}
