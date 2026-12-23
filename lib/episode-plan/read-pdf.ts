import { joinPages, MAX_PDF_BYTES, type Script } from "@/lib/episode-plan/screenplay";

/** Read a screenplay PDF in the browser. Free, and the file itself is never uploaded. */
export async function readPdf(file: File): Promise<Script> {
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") throw new Error("Choose a PDF file.");
  if (file.size > MAX_PDF_BYTES) throw new Error("This PDF is over 50 MB. Export a smaller one.");

  // Loaded only when someone picks a file, so pages stay fast.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const port = new Worker(new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url), {
    type: "module",
  });
  const worker = pdfjs.PDFWorker.create({ port });
  const loading = pdfjs.getDocument({ data: await file.arrayBuffer(), worker });
  try {
    const pdf = await loading.promise;
    const pages: string[] = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const { items } = await (await pdf.getPage(number)).getTextContent();
      pages.push(items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join(""));
    }
    return joinPages(file.name, pages);
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "PasswordException") throw new Error("This PDF has a password. Save a copy without one.");
    if (name === "InvalidPDFException") throw new Error("This PDF is damaged and can't be opened.");
    throw error;
  } finally {
    await loading.destroy();
    worker.destroy();
    port.terminate();
  }
}
