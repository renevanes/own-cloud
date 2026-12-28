// taal: niet vertalen (fouten die alleen in deze code blijven)
/**
 * Een pdf van een ander openen en er handtekeningen in zetten, in een eigen draad met een grens aan tijd en geheugen. Zo'n bestand kan kapot of met opzet
 * raar zijn; dan stopt alleen deze draad. De bladzijden zelf tekenen we niet opnieuw: wat er stond blijft precies zoals het was.
 */
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MERK = "eigen-tekenen";
/** Voor de proef te veranderen. */
export const grenzen = { tijd: 60_000, mb: 768 };
export const MAX_BLADEN = 300;
/** Zo groot is één handtekening in de stempels (bewijs.ts), in punten. Op de bladzijde wordt hij passend gemaakt. */
export const STEMPEL = { b: 200, h: 70 };

export interface Veld { blad: number; x: number; y: number; b: number; h: number }
export interface Bekeken { bladen: [number, number][]; getekend: boolean }
/** `stempels`: een pdf met op elke bladzijde linksboven één handtekening, en vanaf `bewijs` de bewijspagina's die er in hun geheel achteraan komen. */
export interface Zet { bytes: Uint8Array; stempels: Uint8Array; bewijs: number; op: { stempel: number; veld: Veld }[] }
type Vraag = { bekijk: Uint8Array } | { zet: Zet };
type Antwoord = { goed: Bekeken | Uint8Array } | { fout: string };

function vraag<T>(v: Vraag): Promise<T> {
  return new Promise<T>((goed, mis) => {
    const w = new Worker(new URL(import.meta.url), { workerData: MERK, resourceLimits: { maxOldGenerationSizeMb: grenzen.mb } });
    const klaar = (doe: () => void) => { clearTimeout(tijd); w.removeAllListeners(); w.on("error", () => {}); void w.terminate(); doe(); };
    const tijd = setTimeout(() => klaar(() => mis(new Error("te lang"))), grenzen.tijd);
    w.on("message", (a: Antwoord) => klaar(() => ("fout" in a ? mis(new Error(a.fout)) : goed(a.goed as T))));
    w.on("error", (e) => klaar(() => mis(e))); w.on("exit", () => klaar(() => mis(new Error("gestopt"))));
    w.postMessage(v);
  });
}
/** Hoe groot zijn de bladzijden, en staat er al een digitale handtekening in? Fouten: "slot" (wachtwoord), "te veel" (bladzijden), of iets anders (kapot). */
export const bekijk = (bytes: Uint8Array) => vraag<Bekeken>({ bekijk: bytes });
export const zetErin = (zet: Zet) => vraag<Uint8Array>({ zet });

// ───────── In de draad ─────────

const stand = (hoek: number) => ((hoek % 360) + 360) % 360;
/** Van een punt op de bladzijde zoals je hem ziet naar een punt in de pdf (dezelfde som als in web/shared/pdfschrijven.js). */
export function naarPdf(u: number, v: number, draai: number, { x, y, width: b, height: h }: { x: number; y: number; width: number; height: number }) {
  const [px, py] = draai === 90 ? [v, u] : draai === 180 ? [b - u, v] : draai === 270 ? [b - v, h - u] : [u, h - v];
  return { x: x + px, y: y + py };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf-lib staat als één bestand in web/pdf, zonder types */
async function open(bytes: Uint8Array): Promise<{ lib: any; doc: any }> {
  const lib: any = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../web/pdf/pdf-lib.min.mjs")).href);
  try { return { lib, doc: await lib.PDFDocument.load(bytes, { updateMetadata: false }) }; } catch (e) { throw new Error(/encrypt|password/i.test(String((e as Error)?.message)) ? "slot" : "kapot"); }
}
async function kijk(bytes: Uint8Array): Promise<Bekeken> {
  const { lib, doc } = await open(bytes), bladen = doc.getPages(); if (!bladen.length) throw new Error("kapot"); if (bladen.length > MAX_BLADEN) throw new Error("te veel");
  const vorm = doc.catalog.lookup(lib.PDFName.of("AcroForm")), vlag = vorm instanceof lib.PDFDict ? vorm.lookup(lib.PDFName.of("SigFlags")) : null;
  return { getekend: vlag instanceof lib.PDFNumber && (vlag.asNumber() & 1) === 1,
    bladen: bladen.map((p: any) => { const v = p.getCropBox(), dwars = stand(p.getRotation().angle) % 180 !== 0, m = [v.width, v.height].map((n: number) => Math.round(n * 100) / 100); return dwars ? [m[1], m[0]] : m; }) };
}
async function zet({ bytes, stempels, bewijs, op }: Zet): Promise<Uint8Array> {
  const { lib, doc } = await open(bytes), bron = await lib.PDFDocument.load(stempels, { updateMetadata: false }), bladen = doc.getPages(), hoog = bron.getPage(0).getHeight();
  for (const { stempel, veld } of op) {
    const p = bladen[veld.blad]; if (!p) throw new Error("plek");
    const v = p.getCropBox(), draai = stand(p.getRotation().angle), dwars = draai % 180 !== 0, B = dwars ? v.height : v.width, H = dwars ? v.width : v.height;
    // Passend in het vak, links onderin, net als op papier.
    const k = Math.min((veld.b * B) / STEMPEL.b, (veld.h * H) / STEMPEL.h), beeld = await doc.embedPage(bron.getPage(stempel), { left: 0, right: STEMPEL.b, top: hoog, bottom: hoog - STEMPEL.h });
    p.drawPage(beeld, { ...naarPdf(veld.x * B, (veld.y + veld.h) * H, draai, v), width: STEMPEL.b * k, height: STEMPEL.h * k, rotate: lib.degrees(draai) });
  }
  const erbij = Array.from({ length: bron.getPageCount() - bewijs }, (_, i) => bewijs + i);
  for (const p of await doc.copyPages(bron, erbij)) doc.addPage(p);
  return doc.save({ updateFieldAppearances: false });
}

if (!isMainThread && workerData === MERK) parentPort!.on("message", (v: Vraag) => {
  ("bekijk" in v ? kijk(v.bekijk) : zet(v.zet)).then((goed): Antwoord => ({ goed }), (e): Antwoord => ({ fout: String((e as Error)?.message ?? e).slice(0, 300) })).then((a) => parentPort!.postMessage(a));
});
