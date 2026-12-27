// taal: niet vertalen (fouten die alleen in deze code blijven)
/**
 * Documenten lezen in een eigen draad, met een grens aan tijd en geheugen. Een bestand komt vaak van een ander (een bijlage bij een mail), en kan
 * kapot of met opzet zo gemaakt zijn dat het lezen eindeloos duurt. Dan stopt alleen deze draad, en is dat bestand alleen op naam te vinden.
 */
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { leesDocumentTekst, type Vraag } from "./documentlezer.js";

const MERK = "eigen-document", STIL = 30_000;
/** Hoelang één document mag duren. Voor de proef te veranderen. */
export const grenzen = { tijd: 20_000 };
type Antwoord = { tekst: string } | { fout: string };

interface Draad { werk: Worker; klaar: ((fout: Error | null, tekst?: string) => void) | null }
let draad: Draad | null = null, rust: NodeJS.Timeout | undefined, rij: Promise<unknown> = Promise.resolve();
function stop(d: Draad) { if (draad === d) draad = null; void d.werk.terminate(); }
function begin(): Draad {
  const d: Draad = { werk: new Worker(new URL(import.meta.url), { workerData: MERK, resourceLimits: { maxOldGenerationSizeMb: 512 } }), klaar: null };
  const weg = (e: Error) => { if (draad === d) draad = null; d.klaar?.(e); };
  d.werk.on("message", (a: Antwoord) => d.klaar?.("fout" in a ? new Error(a.fout) : null, "tekst" in a ? a.tekst : ""));
  d.werk.on("error", weg); d.werk.on("exit", () => weg(new Error("gestopt")));
  return d;
}

function vraag(v: Vraag): Promise<string> {
  clearTimeout(rust);
  const d = (draad ??= begin());
  return new Promise<string>((goed, mis) => {
    const tijd = setTimeout(() => { stop(d); d.klaar?.(new Error("te lang")); }, grenzen.tijd);
    d.klaar = (fout, tekst = "") => {
      clearTimeout(tijd); d.klaar = null; d.werk.unref();
      rust = setTimeout(() => stop(d), STIL); rust.unref();
      if (fout) mis(fout); else goed(tekst);
    };
    d.werk.ref(); d.werk.postMessage(v);
  });
}
/** Eén tegelijk. Een fout betekent: niet te lezen. */
export function leesApart(v: Vraag): Promise<string> {
  const mijn = rij.then(() => vraag(v));
  rij = mijn.catch(() => {});
  return mijn;
}

if (!isMainThread && workerData === MERK) parentPort!.on("message", (v: Vraag) => {
  leesDocumentTekst(v).then((tekst): Antwoord => ({ tekst }), (e): Antwoord => ({ fout: String((e as Error)?.message ?? e).slice(0, 300) })).then((a) => parentPort!.postMessage(a));
});
