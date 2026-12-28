// taal: niet vertalen (dit gaat alleen naar het logboek van de server)
/**
 * Welk stuk van het programma hield de cloud op? stilstand.ts zegt waar de tijd bleef (de database, rekenen, de schijf), maar bij rekenen niet door wat.
 * Een eigen draad ernaast let op of de cloud nog tikt. Zwijgt die langer dan anderhalve tel, dan kijkt de draad mee welke functies lopen (dezelfde
 * meting als in de ontwikkeltools van een browser) en komt het zwaarste pad in het logboek. Zolang alles loopt meet hij niets, dus het kost dan ook niets.
 *
 * In het logboek komen alleen namen van functies en bestanden van het programma zelf, nooit waar ze mee bezig waren.
 */
import { Worker } from "node:worker_threads";

export interface Plek { functionName: string; url: string; lineNumber: number }
export interface Knoop { id: number; callFrame: Plek; children?: number[] }
export interface Meting { nodes: Knoop[]; samples: number[] }

const RUST = new Set(["(idle)", "(root)"]); // "(program)" telt mee: dat is werk van Node zelf, zonder een functie van ons
/** Van een heel adres naar iets korts: "werk/klanten.js", "node_modules/ical/lees.js", "node:fs". `eigen`: van Eigen Cloud zelf. */
function waarvan(url: string) {
  const pakket = /\/node_modules\/(.+)$/.exec(url), eigen = pakket ? null : /\/(?:dist|src)\/(.+)$/.exec(url);
  return { eigen: !!eigen, bestand: eigen?.[1] ?? (pakket ? `node_modules/${pakket[1]}` : url.startsWith("node:") ? url : url.split("/").pop()!.slice(-60)) };
}

/** Loopt van buiten naar binnen langs het zwaarste pad: de laatste drie eigen functies, en waar het daarin aan opging. Of null als er te weinig te zien was. */
export function zwaarstePad({ nodes, samples }: Meting): string | null {
  const op = new Map(nodes.map((n) => [n.id, n])), zelf = new Map<number, number>(), geheel = new Map<number, number>();
  for (const id of samples) if (!RUST.has(op.get(id)?.callFrame.functionName ?? "(idle)")) zelf.set(id, (zelf.get(id) ?? 0) + 1);
  const alles = [...zelf.values()].reduce((a, b) => a + b, 0); if (alles < 20) return null;
  // Een kind heeft altijd een hoger nummer dan zijn ouder.
  for (const n of [...nodes].sort((a, b) => b.id - a.id)) geheel.set(n.id, (zelf.get(n.id) ?? 0) + (n.children ?? []).reduce((som, k) => som + (geheel.get(k) ?? 0), 0));
  const pad: { naam: string; deel: number; eigen: boolean }[] = [];
  for (let hier = nodes[0]; ;) {
    const kind = (hier.children ?? []).map((k) => op.get(k)!).sort((a, b) => geheel.get(b.id)! - geheel.get(a.id)!)[0], deel = kind ? geheel.get(kind.id)! / alles : 0;
    if (deel < 0.3) break;
    const p = kind.callFrame, { eigen, bestand } = waarvan(p.url); hier = kind;
    pad.push({ naam: `${p.functionName || "(zonder naam)"}${bestand ? ` (${bestand}:${p.lineNumber + 1})` : ""}`, deel, eigen });
  }
  if (!pad.length) return null;
  // Na de laatste eigen functie hooguit twee van een ander: dan zie je ook dat het bijvoorbeeld om het lezen van een bestand ging.
  const eigen = pad.filter((x) => x.eigen).slice(-3), rest = pad.slice(eigen.length ? pad.lastIndexOf(eigen.at(-1)!) + 1 : 0).slice(-2);
  return `${Math.round((eigen.at(-1) ?? rest[0]).deel * 100)}% in ${[...eigen, ...rest].map((x) => x.naam).join(" > ")}`;
}

const WERK = `
const { workerData: tikken, parentPort } = require("node:worker_threads"), { Session } = require("node:inspector/promises");
const t = new Int32Array(tikken), even = (ms) => new Promise((r) => setTimeout(r, ms));
setInterval(() => {}, 60000); // wachten op een antwoord van de hoofddraad houdt deze draad zelf niet open
(async () => {
  for (let was = -1, stil = 0; ; await even(500)) {
    const nu = Atomics.load(t, 0); if (nu !== was) { was = nu; stil = 0; continue; }
    if (++stil < 3) continue;
    const s = new Session(); s.connectToMainThread();
    try {
      await s.post("Profiler.enable"); await s.post("Profiler.setSamplingInterval", { interval: 10000 }); await s.post("Profiler.start");
      // Hooguit een halve minuut: dan is er genoeg te zien, en de meting groeit niet door.
      for (let n = 0; n < 150 && Atomics.load(t, 0) === was; n++) await even(200);
      parentPort.postMessage((await s.post("Profiler.stop")).profile);
    } catch { /* dan weten we het deze keer niet */ } finally { s.disconnect(); }
    stil = 0;
  }
})();`;

/** `tik` elke halve seconde vanuit de hoofddraad (druk.ts); na een stilstand komt in `meld` waar hij mee bezig was. */
export function letOpStilstand(meld: (pad: string) => void) {
  const tikken = new SharedArrayBuffer(4), t = new Int32Array(tikken);
  const w = new Worker(WERK, { eval: true, workerData: tikken, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 64 } });
  w.on("error", () => { /* zonder deze draad werkt alles gewoon */ });
  w.on("message", (m: Meting) => { const pad = zwaarstePad(m); if (pad) meld(pad); });
  w.unref(); // pas na `on`: luisteren houdt het programma anders weer open
  return { tik: () => void Atomics.add(t, 0, 1), stop: () => void w.terminate() };
}
