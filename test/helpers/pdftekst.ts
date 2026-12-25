/** De tekst per bladzijde van een pdf, met de PDF.js uit web/pdf, in Node. */
import { pathToFileURL } from "node:url";
export async function pdfTekst(bytes: Uint8Array): Promise<string[]> {
  const map = `${process.cwd()}/web/pdf/`; (globalThis as any).DOMMatrix ??= class {}; (globalThis as any).Path2D ??= class {}; (globalThis as any).ImageData ??= class {};
  const lib = await import(pathToFileURL(`${map}pdf.min.mjs`).href); lib.GlobalWorkerOptions.workerSrc = pathToFileURL(`${map}pdf.worker.min.mjs`).href;
  const doc = await lib.getDocument({ data: new Uint8Array(bytes), useWasm: false }).promise, uit: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) uit.push((await (await doc.getPage(n)).getTextContent()).items.map((i: any) => i.str).join(" ")); return uit;
}
